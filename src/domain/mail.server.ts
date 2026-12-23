import {createMailSender,createOwnerRelaySender,MailValidationError} from '../base/modules/mail/index.mjs'
import {relayMailSender} from './relay-mail.server.ts'
import type {AuthBindings} from './operator-auth.server.ts'
// MAIL_RECIPIENTS=owner: every message this installation sends goes to OWNER_EMAIL alone. Any other recipient is refused before
// a provider is called, so invitations, member notices and other destinations can never reach anyone else. On the rer relay,
// Base's owner relay sender holds that guard; the other providers keep this one.
const mailbox=(value:string)=>{const text=value.trim(),open=text.lastIndexOf('<');return (text.endsWith('>')&&open>=0?text.slice(open+1,-1):text).trim().toLowerCase()};
const ownerOnlyMail=(env:AuthBindings)=>env.MAIL_RECIPIENTS==='owner'&&env.MAIL_PROVIDER!=='development';
// Where only the owner is mailed, sign-in asks for no other link: a teammate's address is answered like an unknown one, and
// a person no mail reaches is never asked to confirm by mail.
export function mailReach(env:AuthBindings){
 if(!ownerOnlyMail(env))return {};
 const reaches=({email}:{email:string})=>!!env.OWNER_EMAIL&&email===mailbox(env.OWNER_EMAIL);
 return {beforeMagicLink:reaches,mailReaches:reaches}
}
/** Whether mail from this installation reaches people besides the owner. Where it does not, the owner sets their sign-in address. */
export const teamMail=(env:AuthBindings)=>mailConfigured(env)&&env.MAIL_PROVIDER!=='development'&&env.UPTIME_LOCAL_REVIEW!=='true'&&!ownerOnlyMail(env);
function ownerOnly(env:AuthBindings,sender:any){
 if(env.MAIL_RECIPIENTS!=='owner')return sender;
 const owner=env.OWNER_EMAIL?mailbox(env.OWNER_EMAIL):'';
 return {...sender,async send(message:any){
  const recipients=[...(message.to??[]),...(message.cc??[]),...(message.bcc??[])];
  if(!owner||!recipients.length||recipients.some((value:string)=>mailbox(String(value))!==owner))throw new MailValidationError('recipient_not_owner');
  return sender.send(message)
 }}
}
export function mailSender(env:AuthBindings,dependencies:any={}){
 const sender=providerSender(env,dependencies);
 return sender&&(env.MAIL_PROVIDER==='rer'?sender:ownerOnly(env,sender))
}
function providerSender(env:AuthBindings,dependencies:any={}){
 const provider=env.MAIL_PROVIDER??'sendgrid';
 if(provider==='none')return null;
 if(!env.MAIL_FROM)return null;
 if(provider==='development'){
  let url;try{url=new URL(env.UPTIME_ORIGIN!)}catch{return null}
  if(env.RER_DEMO!=='1'&&(env.UPTIME_LOCAL_REVIEW!=='true'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)))throw Error('Development mail requires local runtime');
  return createMailSender({provider,mode:'development'})
 }
 if(provider!=='resend'&&provider!=='sendgrid'&&provider!=='cloudflare'&&provider!=='rer')throw Error('Invalid MAIL_PROVIDER');
 const apiKey=provider==='rer'?env.MAIL_API_KEY:provider==='sendgrid'?env.SENDGRID_API_KEY??env.MAIL_PROVIDER_API_KEY:provider==='cloudflare'?env.CLOUDFLARE_MAIL_API_KEY:env.MAIL_PROVIDER_API_KEY;
 if(!apiKey)return null;
 if(provider==='rer'){
  const {MAIL_RELAY_URL:relayUrl,OWNER_EMAIL:ownerEmail}=env;
  if(env.MAIL_RECIPIENTS==='owner'){
   if(!ownerEmail||!relayUrl)return null;
   return relayMailSender(observed=>createOwnerRelaySender({ownerEmail,relayUrl,apiKey},observed),dependencies)
  }
  return relayMailSender(observed=>createMailSender({provider,mode:'production',relayUrl,apiKey},observed),dependencies)
 }
 return createMailSender({provider,mode:'production',apiKey,...(provider==='cloudflare'?{accountId:env.MAIL_ACCOUNT_ID}:{})},dependencies)
}
export function mailConfigured(env:AuthBindings){try{return Boolean(mailSender(env))}catch{return false}}
// A copy on the owner's own computer records an email as sent and sends nothing. A demo says that about every message.
export const mailSimulated=(env:AuthBindings)=>env.MAIL_PROVIDER==='development'&&env.RER_DEMO!=='1'
