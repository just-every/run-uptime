import {notificationRetryPolicy} from './notification-retry.ts'
import type {Bindings} from './control.server.ts'
import {auditStatement,type AuditActor} from './audit.server.ts'

// @ts-ignore Shared with the Node deploy check.
import {ianaTimeZone} from './time-zone.mjs'

// The deploy's UPTIME_TIME_ZONE is the installation's starting zone until someone saves another in Settings.
const deployTimeZone=(env:Bindings):string|null=>ianaTimeZone(env.UPTIME_TIME_ZONE)
export function notificationTimeZone(value:unknown):string {
 const timeZone=ianaTimeZone(value);if(timeZone===null)throw Error('Choose an IANA time zone, such as America/Chicago');
 return timeZone;
}
/** The installation's time zone: the one saved in Settings, else the deploy's. */
export async function installationTimeZone(env:Bindings):Promise<string>{
 const row=await env.DB.prepare('SELECT time_zone FROM notification_preferences WHERE singleton=1').first<{time_zone:string}>();
 return row?.time_zone??deployTimeZone(env)??'UTC';
}
export async function notificationPreferences(env:Bindings){
 const timeZone=await installationTimeZone(env);
 const policy=await env.DB.prepare('SELECT max_attempts,window_ms FROM notification_retry_settings WHERE singleton=1').first<{max_attempts:number;window_ms:number}>();
 return {timeZone,retryPolicy:{maxAttempts:policy?.max_attempts??6,windowMs:policy?.window_ms??600000}};
}
export async function saveNotificationPreferences(env:Bindings,input:any,actor:AuditActor){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['timeZone','retryPolicy'].includes(k))||(!Object.hasOwn(input,'timeZone')&&!Object.hasOwn(input,'retryPolicy')))throw Error('Supply the notification time zone or retry policy');
 const previous=await notificationPreferences(env),timeZone=input.timeZone===undefined?previous.timeZone:notificationTimeZone(input.timeZone),policy=input.retryPolicy===undefined?previous.retryPolicy:notificationRetryPolicy(input.retryPolicy),now=Date.now();
 await env.DB.batch([
  env.DB.prepare('INSERT INTO notification_preferences(singleton,time_zone) VALUES(1,?) ON CONFLICT(singleton) DO UPDATE SET time_zone=excluded.time_zone').bind(timeZone),
  env.DB.prepare('UPDATE notification_retry_settings SET max_attempts=?,window_ms=? WHERE singleton=1').bind(policy.maxAttempts,policy.windowMs),
  auditStatement(env,actor,input.retryPolicy===undefined?'notification_time_zone_change':'notification_retry_policy_change','notification',crypto.randomUUID(),'1=1',[],now),
 ]);
 return {timeZone,...(input.retryPolicy===undefined?{}:{retryPolicy:policy})};
}

// The browser's zone only seeds a fresh installation's default and never fails the read it rides on:
// a saved choice stands, a deploy-named zone stands, and an absent or unusable zone (Chromium reports +00:00 for GMT,
// or EST5EDT) seeds nothing.
export async function initializeNotificationTimeZone(env:Bindings,value:string){
 if(deployTimeZone(env)||await env.DB.prepare('SELECT singleton FROM notification_preferences WHERE singleton=1').first())return;
 const timeZone=ianaTimeZone(value);if(timeZone===null)return;
 await env.DB.prepare('INSERT INTO notification_preferences(singleton,time_zone) VALUES(1,?) ON CONFLICT(singleton) DO NOTHING').bind(timeZone).run();
}
