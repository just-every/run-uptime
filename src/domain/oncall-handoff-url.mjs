import {validateDestination} from '../base/modules/integrations/core/destination.ts';
// ONCALL_HANDOFF_URL names the company's own Oncall intake: the exact https address of Oncall's
// POST /api/ingress/intake:<key id>. Only the deploy sets it. It must already be canonical (no credentials, port,
// query or fragment, nothing a URL parser would rewrite), so nothing about it is normalised later; anything else
// reads as unset.
export function oncallHandoffUrl(value){
 if(typeof value!=='string'||/[?#]/.test(value))return null;
 try{const url=validateDestination(value);return url.href===value&&/^\/api\/ingress\/intake:[A-Za-z0-9_-]+$/.test(url.pathname)?url:null}catch{return null}
}
