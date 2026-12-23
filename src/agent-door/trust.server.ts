import type {Trust} from '../base/modules/agent-door/index.ts'
import type {AuthBindings} from '../domain/operator-auth.server.ts'
/** What this installation believes a linked Business by, or null without a link. The agent door and sign-in read the same
 * four settings, so a Business that may bring a policy is the one whose signed Open shows the owner. */
export function installationTrust(env:AuthBindings):Trust|null{
 const values=[env.RER_OWNER_CLAIM_ISSUER,env.RER_OWNER_CLAIM_INSTALLATION_ID,env.RER_OWNER_CLAIM_APP_ORIGIN,env.RER_OWNER_CLAIM_PUBLIC_KEYS]
 if(values.every(value=>!value))return null
 if(values.some(value=>!value)||env.RER_OWNER_CLAIM_APP_ORIGIN!==env.UPTIME_ORIGIN)throw Error('agent_trust_invalid')
 const publicKeys=JSON.parse(env.RER_OWNER_CLAIM_PUBLIC_KEYS!)
 if(!publicKeys||Array.isArray(publicKeys)||!Object.keys(publicKeys).length)throw Error('agent_trust_invalid')
 return {issuer:env.RER_OWNER_CLAIM_ISSUER!,installationId:env.RER_OWNER_CLAIM_INSTALLATION_ID!,appOrigin:env.UPTIME_ORIGIN!,publicKeys}
}
