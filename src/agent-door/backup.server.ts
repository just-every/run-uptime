import { createPortability, canonicalJson } from '@runeditrun/rer/modules/portability'
// @ts-ignore Base's native export storage helpers are JavaScript.
import { job, readPart } from '@runeditrun/rer/modules/portability/storage'
import { ToolRefusal, type ToolContext, type ToolDefinition } from '../base/modules/agent-door/index.ts'
import { accessFence } from '../domain/access.server.ts'
import { authorizedDatabase } from '../domain/access-database.server.ts'
import { archiveTransferPolicy } from '../domain/archive-transfer-policy.ts'
import { CHUNK_BYTES } from '../domain/archive-transfer-limits.ts'
import type { Bindings } from '../domain/control.server.ts'
import { sha } from '../domain/runner-crypto.ts'
import { managerGrantFence, managerOwner } from './manager.server.ts'

// Job handles are correlation only. Token renewal preserves this identity. A
// different consent, client, agent or sponsor cannot use a handle it learns.
async function backupActor(ctx: ToolContext) {
  return 'agent:' + await sha(JSON.stringify([ctx.person.id, ctx.agent.id, ctx.clientId, ctx.consent]))
}

export function backupTools(env: Bindings, deliverRecords: boolean): ToolDefinition[] {
  const common = { scope: 'uptime:backup', clauses: ['ARCHIVE-001'], classes: ['sensitive'] as const,
    outputSchema: { type: 'object' }, untrusted: true, target: () => ({ kind: 'archive', id: 'installation' }) }
  const id = { type: 'string', minLength: 36, maxLength: 36 }
  const facts = () => [{ class: 'sensitive' as const, facts: { measure: 1, kind: 'installation-archive' } }]
  async function owned(ctx: ToolContext, handle: unknown) {
    const access = await managerOwner(env, ctx, 'uptime:backup'), actor = await backupActor(ctx)
    if (handle !== undefined && !await env.DB.prepare('SELECT 1 FROM rer_portability_jobs WHERE id=? AND kind=? AND actor=?')
      .bind(handle, 'export', actor).first()) throw new ToolRefusal('not_found')
    return { access, actor }
  }
  return [{
    ...common, classes: [...common.classes], name: 'uptime.backups.prepare', title: 'Prepare a portable backup',
    description: 'Start a native .rer export, advance from a completed part count, or release its capture after verification.',
    readOnly: false, inputSchema: { type: 'object', additionalProperties: false, required: ['action'],
      properties: { action: { type: 'string', enum: ['start','advance','release'] }, job: id, expectedPart: { type: 'integer', minimum: 0 } } },
    async classify(args, ctx) {
      if ((args.action === 'start') !== (args.job === undefined) || (args.action === 'advance') !== (args.expectedPart !== undefined))
        throw new ToolRefusal('invalid_arguments')
      await owned(ctx, args.job)
      return facts()
    },
    summary: args => ({ target: { name: 'Installation backup' }, items: [String(args.action), ...(args.job ? [String(args.job)] : [])] }),
    async run(args, ctx) {
      const { access, actor } = await owned(ctx, args.job)
      const db = authorizedDatabase(env, access, undefined, managerGrantFence(ctx))
      const policy = archiveTransferPolicy({ ...env, DB: db }, () => undefined, undefined, () => managerOwner(env, ctx, 'uptime:backup'))
      policy.partBytes = CHUNK_BYTES
      const service = (await createPortability({ db, policy })).exports
      if (args.action === 'start') return { result: { id: await service.create(actor) } }
      if (args.action === 'advance') return { result: await service.advance(String(args.job), { expectedPart: Number(args.expectedPart), maxParts: 16 }) }
      return { result: await service.abort(String(args.job)) }
    },
  }, {
    ...common, classes: [...common.classes], name: 'uptime.backups.read', title: 'Read a portable backup record',
    description: 'Read one verified-format .rer line. Line zero is the manifest, followed by the parts and the closing receipt.',
    readOnly: true, inputSchema: { type: 'object', additionalProperties: false, required: ['job','line'],
      properties: { job: id, line: { type: 'integer', minimum: 0 } } },
    async classify(args, ctx) { await owned(ctx, args.job); return facts() },
    async run(args, ctx) {
      const { access, actor } = await owned(ctx, args.job)
      const capture = await job(env.DB, args.job, 'export')
      if (capture.phase !== 'complete') throw new ToolRefusal('export_incomplete')
      const line = Number(args.line), count = capture.completed
      if (line > count + 1) throw new ToolRefusal('invalid_arguments')
      // Base stores the result of person-side approval. Only the current MCP
      // read may materialize bytes, including the agent's retry after approval.
      if (!deliverRecords) return { result: { job: args.job, line } }
      const record = line === 0 ? capture.metadata.manifest : line <= count ? await readPart(env.DB, args.job, line - 1) :
        { kind: 'closing', partCount: count, contentHash: capture.metadata.contentHash, archiveHash: capture.metadata.archiveHash }
      // Fence disclosure against a concurrent revoke, release or erasure.
      const native = accessFence(access), grant = managerGrantFence(ctx)
      if (!await env.DB.prepare(`SELECT 1 FROM rer_portability_jobs WHERE id=? AND kind='export' AND actor=? AND phase='complete'
        AND ${native.sql} AND ${grant.sql}`).bind(args.job, actor, ...native.params, ...grant.params).first())
        throw new ToolRefusal('backup_unavailable')
      return { result: { line: canonicalJson(record) + '\n' } }
    },
  }]
}
