import { ToolRefusal, type ToolContext, type ToolDefinition } from '../base/modules/agent-door/index.ts'
import { authorizedDatabase } from '../domain/access-database.server.ts'
import { agentActorRef } from '../domain/agent-actor.ts'
// @ts-ignore Shared native URL validator is JavaScript.
import { publicTarget } from '../domain/public-target.mjs'
import { get, save, type Bindings } from '../domain/control.server.ts'
import { type Context, authority, localAuthority, unavailable } from './authority.server.ts'
import { monitorCreateEffects } from './monitor-create-effects.server.ts'
import { monitorUpdateEffects } from './monitor-update-effects.server.ts'
import { delegation } from './work.server.ts'

export async function managerOwner(env: Bindings, ctx: Context & Pick<ToolContext, 'consent'>, scope: 'uptime:manage' | 'uptime:backup') {
  const action = scope === 'uptime:manage' ? 'check_write' : 'export'
  const credential = await localAuthority(env, ctx.clientId, ctx.person.id)
  if (credential) {
    if (ctx.consent || ctx.agent.id !== 'uptime-key:' + credential.id || !credential.tokenScopes.includes(scope) || credential.issuerRole !== 'owner' ||
        credential.resources.mode !== 'workspace' || credential.scopes.length || credential.environment !== null)
      throw new ToolRefusal('native_permission_required')
    return { ...credential, requiredScope: scope, action }
  }
  if (!ctx.consent) throw new ToolRefusal('native_permission_required')
  const access = await authority(env, ctx, 'owner', [], undefined, true)
  if (access.kind !== 'agent') throw new ToolRefusal('native_permission_required')
  return { ...access, action }
}

export function managerGrantFence(ctx: Pick<ToolContext, 'agent' | 'person' | 'consent'>) {
  return {
    sql: `EXISTS(SELECT 1 FROM agent_door_agents WHERE id=? AND sponsor=? AND revoked=0)
      AND NOT EXISTS(SELECT 1 FROM agent_door_state s, json_each(s.envelope,'$.revoked.agents') a WHERE s.id=1 AND a.value=?)
      AND NOT EXISTS(SELECT 1 FROM agent_door_state s, json_each(s.envelope,'$.revoked.consents') c WHERE s.id=1 AND c.value=?)
      AND (? IS NULL OR NOT EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=1))`,
    params: [ctx.agent.id, ctx.person.id, ctx.agent.id, ctx.consent ?? null, ctx.consent ?? null],
  }
}

// A bearer can carry both grants. Its immutable originating operation decides
// whether a later handoff still requires an owner sponsor.
export async function managerHandoff(env: Bindings, ctx: {scopes: readonly string[], operationId?: string}) {
  if (!ctx.scopes.includes('uptime:manage')) return false
  if (!ctx.scopes.includes('uptime:operate')) return true
  const origin = await env.DB.prepare("SELECT json_extract(row, '$.tool') AS tool FROM agent_door_audit WHERE id=?")
    .bind(ctx.operationId ?? null).first<{tool:string}>()
  if (!origin) throw new ToolRefusal('operation_mismatch')
  return origin.tool === 'uptime.manager.save'
}

export async function runnerAuthority(env: Bindings, ctx: Context & Pick<ToolContext, 'consent'>, id: string, manager: boolean) {
  if (!manager) return authority(env, ctx, 'respond', [id])
  if (!ctx.scopes.includes('uptime:manage')) throw new ToolRefusal('insufficient_scope')
  const access = await managerOwner(env, ctx, 'uptime:manage')
  return { ...access, action: 'respond', monitorIds: [id] }
}

export function managerMonitor(env: Bindings): ToolDefinition {
  const inputSchema = {
    type: 'object' as const, additionalProperties: false,
    properties: {
      id: { type: 'string', minLength: 1, maxLength: 512 },
      version: { type: 'integer', minimum: 1 },
      changes: {
        type: 'object', additionalProperties: false, minProperties: 1,
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 100 },
          url: { type: 'string', minLength: 1, maxLength: 2048 },
          intervalMs: { type: 'integer', minimum: 5000, maximum: 86400000 },
          enabled: { type: 'boolean' },
        },
      },
    }, required: ['changes'],
  }
  async function prepare(args: Record<string, unknown>, ctx: ToolContext) {
    const access = await managerOwner(env, ctx, 'uptime:manage')
    const id = args.id as string | undefined, changes = args.changes as Record<string, unknown>
    if ((id === undefined) !== (args.version === undefined) || (!id && (!changes.name || !changes.url)))
      throw new ToolRefusal('invalid_arguments')
    if (changes.url !== undefined) {
      try { publicTarget(changes.url) } catch { throw new ToolRefusal('invalid_arguments') }
    }
    const old = id ? await get(env, id) : null
    if (id && !old) throw unavailable()
    // Never repoint a credential, privileged check, TLS exception or followed catalogue entry.
    const before = old?.definition
    if (before && (before.type !== 'http' || before.network !== 'public' || !['GET','HEAD'].includes(before.method) ||
        before.request || before.privateGrantRef || before.tlsTrust || before.catalog)) throw new ToolRefusal('native_permission_required')
    const next = { ...(before ?? { type: 'http', network: 'public' }), ...changes }
    return { access, old, changes, next }
  }
  return {
    name: 'uptime.manager.save', title: 'Manage a public HTTP monitor',
    description: 'Create with a name and URL. Edit or pause with the monitor id, current version and changed fields. Requires the installation owner as sponsor.',
    scope: 'uptime:manage', readOnly: false, classes: ['standard', 'live', 'external'], clauses: ['MONITOR-001'],
    inputSchema, outputSchema: { type: 'object' },
    async classify(args, ctx, completed) {
      const { old, changes, next } = await prepare(args, ctx)
      if (completed) return [...completed]
      if (old && old.revision !== args.version) throw new ToolRefusal('revision_conflict')
      if (!old || (!old.definition.enabled && next.enabled)) return monitorCreateEffects(next)
      return monitorUpdateEffects(old.definition, changes)
    },
    async target(args, ctx) {
      const { old } = await prepare(args, ctx)
      return old ? { kind: 'monitor', id: old.id } : null
    },
    summary: args => ({ target: { name: 'Public HTTP monitor', ...(args.id ? { id: String(args.id) } : {}) },
      items: Object.entries(args.changes as object).map(([key, value]) => key + ' = ' + value) }),
    async run(args, ctx) {
      const { access, next } = await prepare(args, ctx)
      try {
        const record = await save({ ...env, DB: authorizedDatabase(env, access, undefined, managerGrantFence(ctx)) }, next, args.id as string | undefined,
          { kind: 'feature', ref: agentActorRef(ctx.agent.id), delegation: delegation(ctx) }, args.version as number | undefined)
        ctx.emit(args.id ? 'monitor.updated' : 'monitor.created', 'uptime://monitors/' + record!.id, { revision: record!.revision })
        return { result: { id: record!.id, revision: record!.revision, enabled: record!.definition.enabled } }
      } catch (error) {
        if ((error as {status?:number}).status === 409) throw new ToolRefusal('revision_conflict')
        throw error
      }
    },
  }
}
