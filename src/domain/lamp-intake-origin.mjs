import {validateDestination} from '../base/modules/integrations/core/destination.ts';
// LAMP_INTAKE_ORIGIN names the company's own Lamp: the exact https origin of Lamp's public page host, where its
// Alerts › Connect Uptime address (https://<origin>/api/intake/<source id>/<token>) lives. Only the deploy sets it.
// It must be the origin alone (no path or trailing slash, credentials, port, query or fragment, nothing a URL parser
// would rewrite), so nothing about it is normalised later; anything else reads as unset.
export function lampIntakeOrigin(value){
 if(typeof value!=='string')return null;
 try{const url=validateDestination(value);return url.origin===value&&!url.port?url.origin:null}catch{return null}
}
