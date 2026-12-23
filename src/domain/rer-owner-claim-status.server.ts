import type {Bindings} from './control.server.ts'
import {verifyRerGrant} from '../base/modules/import-kit/src/door/index.ts'
import {ownerClaimStatusResponse} from '../base/owner-claim-status.ts'
import {businessClaim,DOOR_KEY} from './business-import/context.server.ts'
import {finishRequest} from './business-import/door.server.ts'
import {businessImportsOpen} from './business-import/switch.server.ts'

/**
 * POST /api/rer/owner-claim-status: Run Edit Run's app.verify_owner read of this installation's native owner, answered by
 * Base's shared handler (src/base/owner-claim-status.ts) under the deploy's Business trust. An unpaired deploy (no
 * RER_OWNER_CLAIM_PUBLIC_KEYS) answers 404; the import switch it reports is the Business import door's own.
 */
export async function rerOwnerClaimStatus(env:Bindings,request:Request){
 return finishRequest(request,await ownerClaimStatusResponse(request,{trust:()=>env.RER_OWNER_CLAIM_PUBLIC_KEYS?businessClaim(env):null,
  verify:verifyRerGrant,db:env.DB,doorKey:DOOR_KEY,importDoor:await businessImportsOpen(env),deployment:env}))
}
