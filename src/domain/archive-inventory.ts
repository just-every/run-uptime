import {checkAgentArtifacts} from '../base/modules/agent-door/index.ts'
import {uptimeAgentArtifacts} from '../agent-door/erasure.server.ts'
import {businessImportLocalTables} from './business-import/inventory.server.ts'
import {TABLES,columns} from './archive-schema.ts'
/** Every permanent schema table has a portability decision. Unknown tables and
 * foreign integration namespaces refuse export rather than silently lose data. */
export const installationLocalTables:Record<string,string>={
 agent_door_installer_grants:'Installation-local installer authority and replay custody.',
 uptime_installer_issue_target:'Transaction-local deployment selection for signed grants.',
 dry_runs:'Installation answers to what Uptime would have done over an old service\'s history; run again from the same events, never evidence.',
 ...Object.fromEntries(['uptime_restores','uptime_restore_pages','uptime_restore_records'].map(name=>[name,'Installation-local state of a restore from a backup in pages; empty before it begins and after it ends.'])),
 pingdom_move_receipts:"Local idempotency receipt for the company move.",
 pingdom_move_stage:"Expiring encrypted Pingdom upload; never travels in an archive.",
 ...Object.fromEntries(['alert_drill_consents','alert_drill_schedules','alert_drill_runs','alert_drill_reminders'].map(name=>[name,'Installation-local scheduled drill consent, reminders and proposed corrections; never restored sending authority.'])),
 ...Object.fromEntries(['uptime_agent_revisions','uptime_agent_handoffs','uptime_agent_manual','uptime_agent_discoveries','uptime_agent_notifications'].map(name=>[name,'Installation-local originating agent, consent and one-time runner handoff custody; history retained, never restored execution authority.'])),
 uptime_monitor_drills:'Installation-local isolated sender credential, parent binding and admission. Never exported or restored.',
 uptime_monitor_drill_jobs:'Installation-local isolated delivery attempts and suppressed acknowledgments. Never replayed on restore.',
 uptime_agent_disposable_activity:'Creator route and manual-check provenance scoped to a local cleanup grant.',
 uptime_disposable_custody_epoch:'Installation-local transfer and attachment concurrency fence.',
 uptime_agent_disposable_receipts:'Installation-local binding for authenticated replay of a completed cleanup. Never exported or restored.',
 uptime_agent_disposable_monitors:'Creator-bound cleanup of a single monitor. Installation-local authority is never exported or restored.',
 uptime_agent_native_proof:'Installation-local native person proof references, exact action binding and expiry; never restored authentication.',
 ...Object.fromEntries(['agent_door_state','agent_door_agents','agent_door_audit','agent_door_calls','agent_door_usage','agent_door_approvals','agent_door_reviews','agent_door_events'].map(name=>[name,'Installation-local agent policy, consent, audit, retained outcome, events and approvals; never restored authority.'])),
 agent_door_relay:'Installation-private decision ids and Business id; signed pulls project current erasure-aware audit, never portable product history.',
 agent_door_replay_aliases:'Installation-private HMAC replay custody, never exported or accepted from an archive.',
 ...Object.fromEntries(['bs_settings','bs_team','bs_overrides','bs_logo','bs_audit','bs_assert','bs_retired'].map(name=>[name,'Installation-local signed Business settings and native people mapping; never restored authority.'])),
 report_recurrences:'Installation-local recurring report authority and owner admission; frozen scheduled report snapshots travel as inactive history.',
 report_occurrences:'Installation-local unique recurrence occurrence dispatch linkage; restored snapshots never authorize another send.',
 ...Object.fromEntries(['alert_named_routes','catalog_route_batches','catalog_route_batch_entries'].map(name=>[name,'Installation-local named route policy and undo authority; receiving owners review and configure routes independently.'])),
 ...Object.fromEntries(['uptime_credential_workspace','uptime_credential_grants','uptime_credential_limits'].map(name=>[name,'Installation-local API/CI credential identity, immutable grants and limits; never restored authority.'])),
 incident_mention_authority:"Installation-local live recipient version and scope admission; imported mentions never acquire sending authority.",
 ...businessImportLocalTables,
 ...Object.fromEntries(['alert_teams','alert_team_members','alert_recipient_consents','alert_team_deliveries'].map(name=>[name,'Installation-local team membership, recipient consent and live dispatch authority; receiving installations establish these explicitly.'])),
 ...Object.fromEntries(['policy','factors','challenges','proofs','recovery','limits','notices'].map(name=>['uptime_mfa_'+name,'Installation-local second-factor policy, sealed factors, challenges, session proof, recovery authority, rate limits or notice outcomes; never portable authentication.'])),
 uptime_member_roles:'Installation-local product role narrowings of live Base operator identities; never portable authority.',
 uptime_member_scopes:'Installation-local service/team permission scope; receiving owners establish their own membership.',
 failure_evidence_grants:'Installation-local per-monitor evidence-viewer grants; never portable access authority.',
 effect_grants:'Installation-local live-effect grants (API-004); execution authority a receiving owner grants again, never portable.',
 failure_snapshot_settings:'Installation-local literal masks, opt-in browser-artifact capture and bounded retention policy; restored HTTP/browser failure snapshots keep their original expiry, never execution or access authority.',
 notification_retry_settings:'Installation-owner retry limits; restored history cannot authorize a send.',
 notification_retry_policy:'Immutable installation retry-window snapshots; restored delivery history never replays.',
 notification_preferences:'Installation alert time zone; immutable event contexts preserve their own saved zone in archives.',
 slow_acknowledgements:'Installation Slow-notice acknowledgement and reminder authority; archived performance history never replays.',
 alert_contact_schedules:'Installation delayed-send and reminder dispatch authority; restored alert history never replays.',
 alert_fallback_chains:'Installation fallback-contact escalation authority (DELIVERY-002); fallback alerts and attempts travel as notification history and never replay.',
 alert_routes:'Installation alert recipient policy; a receiving owner configures local routes explicitly.',
 alert_route_changes:'Installation detailed route history; opaque routing audit entries travel separately.',
 alert_recovery_matches:'Installation dispatch pairing between a recovery and its original trigger job; never replay restored alerts.',
 public_rate_limits:'Installation public-path request counters; expire after their window.',
 rum_sites:'PERF-001 real-user beacon registrations; an imported installation starts with every beacon off until its owner registers and enables a site.',
 rum_aggregates:'PERF-001 anonymous real-user aggregates about the owner\'s site visitors; they stay with the installation that collected them.',
 rum_value_counts:'PERF-001 installation-local anonymous vital frequency counts and edge US subdivisions; never portable visitor data.',
 rum_dropped:'PERF-001 counts of beacons dropped as bots or excluded paths; they stay with the installation that collected them.',
 _cf_METADATA:'D1 installation metadata; never product records.',
 _rer_deploy_migrations:'Historical deployment migration ledger; installation-local permanent history, never portable product records.',
 d1_migrations:'Receiving installation migration ledger; never replace applied migration history.',
 rer_migrations:'Platform installation migration ledger; permanent destination history, never portable product records.',
 sessions:'Retired installation authentication sessions.',login_attempts:'Authentication rate-limit authority.',
 oa_operators:'Installation operator identities, roles and authorization.',oa_bootstrap:'Installation owner-claim authority.',
 oa_owner_signins:'Installation one-use hosted owner sign-in authority; never portable.',
 oa_owner_mailboxes:'Verified owner mailboxes belong to this installation and are never portable.',
 oa_local_mail_authority:'Installation proof of the current owner mailbox; never portable.',
 oa_business_opens:'Installation one-use Business Open authority; never portable.',
 uptime_policy_receipt:'Installation digest of the signed policy it holds; follows the policy, never restored authority.',
 agent_door_standing_approvals:'Installation-local owner choices for its agents, among them imports turned off; never restored authority.',
 oa_tokens:'Magic-link and invitation authentication authority.',oa_sessions:'Installation session authority.',
 oa_dev_credentials:'Installation record of credentials minted in a local dev session; never portable.',oa_external_identities:'Installation external authentication identities.',oa_limits:'Authentication rate limits.',oa_invitation_cancellations:'Invitation authorization and revocation ledger.',
 oa_domain_rules:'Installation sign-in provider policy; never portable authorization.',
 oa_step_up_challenges:'Installation session-bound step-up token authority; never portable.',
 runner_contact:'Installation runner contact, not product target evidence.',
 region_probes:'Installation record of where its own regional checks last ran and which Durable Object generation they use; rebuilt by checking again, never portable.',
 availability_bucket_history:'Installation-local record of backfilled evidence days.',
 availability_buckets:'Availability and latency projection of scheduled evidence, and the quiet Worker checks stored with it; an archive carries those checks as slots and observations, and a restore rebuilds the projection.',
 attempt_checkpoints:'Rebuildable installation-local scheduled evidence checkpoints.',
 runners:'Installation runner identities and encrypted per-runner keys.',runner_assignments:'Installation execution assignments; revisions retain their selected configuration.',evidence_generation:'Installation atomic evidence projection generations.',monitoring_watch:'Installation watch dispatch state; never portable authority.',
 cron_runs:'Installation record that Cron has started; a receiving installation records its own.',
 heartbeat_authority:'Installation heartbeat token and receipt authority.',heartbeat_claims:'Installation heartbeat execution snapshots.',heartbeat_limits:'Installation ingress rate limits.',
 notification_credentials:'Installation destination ciphertext, webhook/Slack URLs and signing keys; email definition is separately exported.',
 notification_claim_custody:'Installation dispatch reservation hashes and claim authorization; product attempts and outcomes are retained separately.',
 metrics_scrape_usage:'Installation metrics authorization receipts, including allowed and refused token use.',
 metrics_rate_hours:'Transient installation metrics request counters keyed by irreversible client digest and UTC hour.',
 integration_tokens:'Installation integration token authority.',integration_token_usage:'Installation token authorization audit.',integration_token_events:'Installation token administration audit.',
 rer_mail_development_outbox:'Retired pre-v2 development-capture table; excluded from product archives. Current local sign-in uses automatic owner entry, with no captured-mail inbox.',
 oc_owner_claims:'Installation signed owner admission ledger; retain permanently, never export credentials or authority.',
 uptime_first_run:'Installation first-run completion; a receiving owner completes setup independently.',
 uptime_first_website:'Installation record that the company website was offered as its first monitor; a receiving installation decides its own, and the monitor itself travels as an ordinary monitor.',
 alert_drills:'Installation alert drill history and confirmation capability hashes; a restored destination starts never proven.',
 external_check:'Installation External check URL: the receiving installation chooses its own network\'s default; restored monitors that follow Settings check it, and a monitor\'s own URL travels in its revisions.',
 discovery_jobs:'Installation discovery questions and the runner\'s derived answers (website checks and catalog status-source checks); transient, never evidence or definitions of record.',
 // dependency_acks is portable through archive-schema/dependency-archive; via_incident_id must name an extant trigger.
 catalog_review:'Installation record of the latest failed live check of a catalog status source; rebuilt by checking again, never a portable verdict.',
 oa_identity_providers:'Installation linked-provider pin and endpoints; a restored installation must link again.',oa_identity_provider_health:'Installation provider reachability.',oa_oidc_transactions:'Installation in-flight provider sign-in state; expires.',oa_oidc_limits:'Installation provider sign-in rate limits.',
 oa_auth_settings:'Installation provider sign-in setting; a restored installation starts with it off.',oa_auth_audit:'Installation record of owner changes to provider sign-in and links.',
 oa_provider_sessions:'Installation provider session provenance; never portable authority.',oa_provider_session_pins:'Installation provider pin of each provider session; never portable authority.',oa_logout_events:'Installation one-use back-channel logout tokens.',oa_credentials:'Installation minted credential authority; Uptime mints none.',oa_setup_links:'Installation first-setup provider approvals; expire.',
 rer_dependency_codes:'Installation one-use link handshake digests.',rer_dependency_installation:'Installation sector identity for the optional Auth link.',rer_dependency_keys:'Installation private link key; never exported.',rer_dependency_link:'Installation provider link record; a restored installation must link again.',rer_dependency_pending:'Installation pending link approvals; expire.',
 oc_idp_grants:'Installation one-use provider owner-claim grant ledger.',
};
/** Base-owned tables that travel through the installation archive itself, so they must never join installationLocalTables or any portability exclusion. */
export const installationArchiveTables:Record<string,string>={
 agent_door_access_revocations:'Signed grant denials travel in the installation archive and apply only to their original binding.',
 agent_door_retired_refs:'Value-free suppression digests and erasure markers keep an erased person reference retired across restore; they travel in the installation archive.',
};
/** SQLite's own sqlite_% tables and Cloudflare's _cf_% tables (real D1 adds _cf_KV and others) belong to the platform: never exported, never restored into, never refused. GLOB keeps the underscore literal. */
export async function assertArchiveInventory(db:D1Database){
 await checkAgentArtifacts(db,uptimeAgentArtifacts);
 const rows=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT GLOB '_cf_*' ORDER BY name").all<{name:string}>();
 for(const {name} of rows.results)if(!name.startsWith('rer_portability_')&&!TABLES.includes(name)&&!Object.hasOwn(installationLocalTables,name)&&!Object.hasOwn(installationArchiveTables,name))throw Error(`Archive unclassified table: ${name}`);
 const sourceColumns:Record<string,string[]>={...columns,
  // Replay identity stays on this installation. Archive rows use the portable comment columns.
  incident_comments:[...columns.incident_comments,'agent_origin'],
  monitors:[...columns.monitors,'hosted_slot','hosted_generation','hosted_checkpoint','hosted_availability_tail','hosted_claim'],
  slots:[...columns.slots,'hosted'],notification_destinations:['id','name','kind','enabled','credential_id','created_at','deleted_at','webhook_template'],notification_jobs:[...columns.notification_jobs,'credential_id','claim','claim_until'],integration_deliveries:[...columns.integration_deliveries,'fingerprint','destination_hash','claim','claim_until'],integration_replays:[...columns.integration_replays,'fingerprint']};
 const schemas=await db.batch(TABLES.map(name=>db.prepare(`PRAGMA table_info(${name})`)));
 for(let i=0;i<TABLES.length;i++){const name=TABLES[i],actual=schemas[i].results.map((r:any)=>r.name).sort().join(',');if(actual!==sourceColumns[name].slice().sort().join(','))throw Error(`Archive unsupported table columns: ${name}`)}
 for(const name of TABLES.filter(n=>n.startsWith('integration_'))){const row=await db.prepare(`SELECT COUNT(*) n FROM ${name} WHERE namespace <> 'uptime-notifications'`).first<{n:number}>();if(row?.n)throw Error(`Archive unsupported product namespace: ${name}`)}
}
