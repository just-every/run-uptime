import { saveOwnerDeclaration,selectMailDeclaration,withProviderKey } from './mail-config.mjs';
import { requiredConfiguration, validateConfiguration } from '../../src/domain/startup-config.mjs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ownerPlan, ownerWorkerName } from '@runeditrun/rer/modules/deploy-kit/owner';
import { packageBuild } from '@runeditrun/rer/modules/deploy-kit/prepare';
import { main, report } from '@runeditrun/rer/modules/deploy-kit/owner-cli';
import { ownerSecrets, ownerEnvironment, validateAccount } from './owner-settings.mjs';
import { prepareOwnerBuild, ownerProduct } from './owner-prepare.mjs';
import { missing, RerError } from '@runeditrun/rer/errors';
import { ownerDeploy } from '@runeditrun/rer/deploy';
import { ownerDeploy as deployController } from '@runeditrun/rer/internal/cli/deploy.mjs';
import { switchableDefaults } from '@runeditrun/rer/internal/cli/deploy-settings.mjs';
import { deployCommand } from '@runeditrun/rer/internal/cli/deploy-command.mjs';
import { ownerPairingSettings, pairingInputs } from '@runeditrun/rer/internal/modules/deploy-kit/pairing-inputs.mjs';
import { maskedValues, migrateSecrets, readSecrets, savedInputs } from './secret-custody.mjs';
import { configuredWorkerLimits, workersPaid, workerUploadWithSettings } from './worker-cpu-limit.mjs';
import { firstWebsiteLine } from './first-website.mjs';
function upload(lifecycle) {
 const sharedDeploy = ownerDeploy('deploy.json', lifecycle);
 return async context => {
  const { root, options, store, signal, operationToken } = context;
  if (options.remove || options.setSecret || options.unsetSecret) return sharedDeploy(context);
  const environment = options.environment ?? 'production';
  // The Worker learns its environment so first-run setup names that environment's settings file.
  const source = JSON.parse(await readFile(join(root, 'deploy.json'), 'utf8'));
  // rer passes the saved, nonsecret setup answers to the upload hook, and a deploy's own --answers over them. Only
  // these product choices carry into deployment. Hosted settings take priority.
  const answers = { ...context.input, ...context.answerInput?.answers };
  const firstRunAnswers = Object.fromEntries(['BUSINESS_NAME', 'UPTIME_FIRST_RUN', 'UPTIME_START_URL']
   .filter(name => typeof answers[name] === 'string' && answers[name]).map(name => [name, answers[name]]));
  const processEnv = withProviderKey({ MAIL_PROVIDER: source.vars.MAIL_PROVIDER, ...firstRunAnswers, ...process.env });
  const declaration = { ...source, vars: { ...source.vars, UPTIME_DEPLOY_ENVIRONMENT: environment } };
  const planningEnvironment = processEnv;
  const selectedDeclaration=selectMailDeclaration(declaration,planningEnvironment);
  const declared = new Set([declaration.originVar, ...ownerPairingSettings, ...selectedDeclaration.secrets.map(item => item.binding), ...declaration.d1.map(item => item.binding)]);
  for (const rule of requiredConfiguration({...planningEnvironment,UPTIME_LOCAL_REVIEW:'false'},'worker')) {
   if (!declared.has(rule.name)) throw new RerError('deploy_declaration_incomplete', `Missing deployment configuration declaration: ${rule.name}`, 3);
  }
  let secrets;
  try {
   // Owner deployments always use hosted mail, irrespective of local shell flags.
   // An empty value, as in a template not filled in yet, is an input still owed and not a wrong one.
   const hosted = { ...Object.fromEntries(Object.entries(processEnv).filter(([, value]) => !options.dryRun || value?.trim())), UPTIME_LOCAL_REVIEW: 'false' };
   validateConfiguration(hosted, { scope: 'deploy', suppliedOnly: true });
   if (!options.dryRun) {
    validateAccount(process.env, store);
    secrets = await ownerSecrets(root, environment, { env: processEnv, store });
    validateConfiguration({ ...hosted, ...secrets }, { scope: 'deploy' });
   }
  } catch (error) {
   if (error.message.startsWith('Invalid')) {
    if (options.dryRun) throw new RerError('deploy_inputs_invalid', `Dry run blocked. ${error.message}`, 3);
    throw missing(error.message);
   }
   if (error.message === 'missing-input') throw missing(`Required deployment configuration is missing: ${error.inputs.join(', ')}. See OPERATIONS.md.`);
   throw error;
  }
  const limits = await configuredWorkerLimits(root);
  const paid = !options.dryRun && await workersPaid(processEnv, signal);
  await lifecycle.run(root, {}, store, () => {}, signal, { verb: 'build', operationToken, privateSettings: ['data/local-secrets.json'] });
  await prepareOwnerBuild(root);
  const built = JSON.parse(await readFile(join(root, ownerProduct, 'dist/server/wrangler.json'), 'utf8'));
  if (built.limits?.cpu_ms !== limits.cpu_ms) {
   throw new RerError('built_worker_cpu_limit_mismatch', 'The compiled Worker configuration did not retain the configured CPU limit.', 1);
  }
  const worker = ownerWorkerName(declaration.project, environment);
  if (options.dryRun) {
   const artifact = await packageBuild({ root, source: { sha: '0'.repeat(40), tree: '0'.repeat(40) }, runIdentity: { id: '0', attempt: '1' }, productDirectory: ownerProduct });
   // Cloudflare assigns the origin during deployment. Validate the remaining
   // plan without inventing an origin, and name its pending variable explicitly.
   const { originVar, ...planningDeclaration } = selectedDeclaration;
   const validated = ownerPlan({ project: declaration.project, environment, worker }, planningDeclaration, artifact, { publicDefaults: await switchableDefaults(planningDeclaration) });
   const pairingSettings = Object.keys(pairingInputs(planningEnvironment));
   const plan = { ...validated, ...(pairingSettings.length ? { pairingSettings } : {}), workersPaidLimits: limits, d1: validated.d1.map(database => ({ ...database,
    migrations: database.migrations.map(({ sql, ...migration }) => migration),
   })) };
   const pendingVariables = originVar ? [originVar] : [];
   store.report([
    `deploy: resource plan for ${environment}`,
    `  Worker: ${plan.worker}`,
    `  Workers Paid CPU limit: ${limits.cpu_ms} ms (account plan checked at deployment)`,
    ...plan.d1.map(database => `  D1: ${database.name} (${database.migrations.length} migrations)`),
    ...plan.queues.map(queue => `  Queue: ${queue.name} (${queue.binding})`),
    `  Cron: ${plan.crons.join(', ')}`,
    `  Secret bindings: ${plan.secrets.map(secret => secret.binding).join(', ')}`,
    ...(originVar ? [`  Set by Cloudflare during deployment: ${originVar}`] : []),
   ].join('\n'));
   if (pairingSettings.length) store.report(`  Business pairing settings (set): ${pairingSettings.join(', ')}`, { names: pairingSettings });
   return { dryRun: true, deployed: false, environment, plan, pendingVariables };
  }
  const env = { ...ownerEnvironment({ ...processEnv, ...secrets }), ...pairingInputs(processEnv) };
  // The deploy kit binds shared mail inputs automatically. Direct providers already have their native key.
  if (env.MAIL_PROVIDER !== 'rer') delete env.MAIL_API_KEY;
  const selected=await saveOwnerDeclaration(root,declaration,env);
  const args = ['--declaration', selected, '--environment', environment, '--product', ownerProduct];
  const uploadFetch = workerUploadWithSettings(env.CLOUDFLARE_ACCOUNT_ID, worker, {
    limits: paid ? limits : undefined,
    observability: built.observability,
  });
  // A kit failure keeps its sanitized code and the stage it stopped in; its saved state lets the same command resume.
  const kit = async (stage, command) => {
   try { return await (context.ownerDeployKit ?? main)([command, ...args], env, { cwd: root, fetch: command === 'deploy' ? uploadFetch : undefined }); }
   catch (error) { const failure = report(error); throw new RerError('owner_deploy_failed', `Owner deployment stopped during ${stage}: ${failure.code}${failure.resource ? ` (${failure.resource})` : ''}. Its saved state in .rer/deploy/${environment}.json is kept; run the same command again to resume.`, 1); }
  };
  const result = await kit('provisioning, migrations and upload', 'deploy');
  await kit('the health check', 'health');
  store.report(`deploy: ${result.origin} (Worker ${result.worker}, environment ${environment})`);
  const watching = await firstWebsiteLine({ env, statePath: result.state, worker: result.worker });
  if (watching) store.report(watching);
  // rer claims the owner with this token when it cannot read the kit record, and never prints it.
  return { deployed: true, origin: result.origin, worker: result.worker, environment, state: result.state, setupToken: secrets.SETUP_TOKEN };
 };
}

// rer normally plans generated values before calling a custom upload hook. This
// boundary hands old custody over first, then uses that same real rer workflow.
export function deployment(lifecycle) {
 const sharedDeploy = ownerDeploy('deploy.json', lifecycle);
 // Base substitutes the public factory inside its credential-free build process.
 if (ownerDeploy !== deployController) return sharedDeploy;
 const hook = upload(lifecycle);
 return Object.assign(async context => {
  if (context.options.rotateSecret) return sharedDeploy(context);
  const targets = await migrateSecrets(context.root, { store: context.store, dryRun: context.options.dryRun });
  const inputs = await savedInputs(context.root, context.options.environment ?? 'production', targets);
  context.store.addSecrets?.(maskedValues(inputs));
  const previous = { ...process.env };
  try {
   // rer already loaded the pairing for this environment with --env-file taking precedence.
   Object.assign(process.env, Object.fromEntries(Object.entries(inputs).filter(([name]) => !ownerPairingSettings.includes(name))));
   // A dry run without every input still succeeds: rer lists what the real deploy needs, which refuses until it is there.
   return await deployCommand({ ...context, adapter: { ...context.adapter, deploy: Object.assign(hook, { acceptsDeployAnswers: true }) } });
  } finally {
   for (const name of Object.keys(process.env)) if (!Object.hasOwn(previous, name)) delete process.env[name];
   Object.assign(process.env, previous);
  }
 }, {
  managesHostedOwner: true, declaration: 'deploy.json', usesOwnerDeployKit: true, acceptsDeployAnswers: true,
  readSavedOwnerEmail: async (root, environment) => (await readSecrets(root, environment)).OWNER_EMAIL,
 });
}
