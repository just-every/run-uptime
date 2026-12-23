import {version as buildVersion} from '../../../package.json' with {type:'json'}
import type {Bindings} from '../../domain/control.server.ts'
import {credentialListing} from '../../domain/api-keys/listing.server.ts'
import {incidentNoteScope} from '../../domain/api-keys/model.server.ts'
import {boundedRequest} from '../bounded-body.server.ts'
import {localAuthority} from '../authority.server.ts'
import {installerJob, installerSettings} from './settings.server.ts'
import {INSTALLER_TOKEN, installerPrincipal, issueInstallerGrant, validateInstaller} from '../../base/modules/agent-door/installer-grants.ts'
import type {AgentDoorOptions} from '../../base/modules/agent-door/types.ts'

function grantOptions(env: Bindings, door: AgentDoorOptions, settings: NonNullable<ReturnType<typeof installerSettings>>) {
 // The native grant scope maps to this one tool. The ordinary MCP metadata
 // keeps its existing uptime:operate scope and per-credential action guards.
 const tools = door.tools.filter(tool => tool.name === 'uptime.incidents.note').map(tool => ({...tool, scope:incidentNoteScope}))
 const options: AgentDoorOptions = {...door, tools, installer:{
  keys:settings.keys, jobs:[{id:installerJob, title:'Record an incident note', scopes:[incidentNoteScope]}],
  async sponsor() {
   const row = await env.DB.prepare(`SELECT o.id FROM oa_bootstrap b JOIN oa_operators o ON o.id=b.claim_id
    WHERE b.singleton=1 AND o.role='owner' AND o.status='active'`).first<{id:string}>()
   return row ? door.people.person(row.id) : null
  },
 }}
 validateInstaller(options)
 return options
}

export async function issueResponder(env: Bindings, request: Request, door: AgentDoorOptions) {
 const settings = installerSettings(env)
 if (!settings || !door.trust) return new Response(null,{status:404, headers:{'cache-control':'no-store'}})
 if (!/^[a-f0-9]{40}$/.test(env.RER_DEPLOY_SOURCE ?? '') || env.RER_DEPLOY_VERSION !== buildVersion)
  return Response.json({code:'deployment_identity_unavailable'},{status:503,headers:{'cache-control':'no-store'}})
 const bounded = await boundedRequest(request,8192)
 if (!bounded) return Response.json({code:'grant_request_invalid'},{status:413})
 const options = grantOptions(env,door,settings)
 // The signed Base insert, its native grant trigger and the target all share
 // one D1 transaction. Concurrent issuers cannot read another request's row.
 const db = env.DB
 options.db = new Proxy(db,{get(target, key) {
  if (key === 'batch') return async (statements: D1PreparedStatement[]) => {
   const result = await db.batch([
    db.prepare('INSERT INTO uptime_installer_issue_target(singleton,monitor_id,installation,issuer) VALUES(1,?,?,?)')
      .bind(settings.monitor,settings.installation,settings.issuer),
    ...statements,
    db.prepare('DELETE FROM uptime_installer_issue_target WHERE singleton=1'),
   ])
   return result.slice(1,-1)
  }
  const value = Reflect.get(target,key)
  return typeof value === 'function' ? value.bind(target) : value
 }})
 let response
 try {
  response = await issueInstallerGrant({options,tools:options.tools,now:Date.now}, bounded)
 } catch (error) {
  if (!String(error).includes('installer_target_unavailable')) throw error
  return Response.json({code:'installer_target_unavailable'},{status:409,headers:{'cache-control':'no-store'}})
 }
 if (response.status !== 201) return response
 const {grant} = await response.json() as {grant:{id:string; token:string}}
 const [credential] = await credentialListing(db,grant.id)
 if (!credential || credential.revokedAt !== null || !INSTALLER_TOKEN.test(grant.token)) throw Error('installer_grant_unavailable')
 // One opaque secret in the native format that the controller already keeps.
 // The only stored digest uses Base's token domain, so older Workers cannot
 // admit this credential through their owner-issued int_ token path.
 return Response.json({grant:{...grant,token:'int_'+grant.token.slice(5),credential,origin:door.origin,installationId:settings.installation,sourceCommit:env.RER_DEPLOY_SOURCE,version:buildVersion}}, {status:201,headers:{'cache-control':'no-store'}})
}

export async function installerAuthority(env: Bindings, nativeToken: string, door: AgentDoorOptions) {
 const settings = installerSettings(env)
 if (!settings || !door.trust) return null
 const principal = await installerPrincipal(grantOptions(env,door,settings),'rerg_'+nativeToken.slice(4))
 const prefix = 'installer-grant:'
 if (!principal?.clientId?.startsWith(prefix) || principal.scopes.length !== 1 || principal.scopes[0] !== incidentNoteScope) return null
 const access = await localAuthority(env,'uptime-credential:'+principal.clientId.slice(prefix.length),principal.person.id)
 return access?.installer && access.requiredScope === incidentNoteScope ? access : null
}
