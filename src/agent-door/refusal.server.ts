import {answerFor,doorAnswers,type AnswerEntry} from '../base/modules/agent-door/answers.ts'
import {ToolRefusal as DoorRefusal} from '../base/modules/agent-door/errors.ts'

const reread='Read the record again. For a new change, pass the revision you read and a new idempotency_key.'
const person='Tell the person you work for, and carry on with other work.'
/** What Uptime's own refusals say when the refusing code gives no reason of its own: what happened, and what moves the
 * agent on. The shared door answers its own codes. */
export const uptimeAnswers:Record<string,AnswerEntry>={
 revision_conflict:f=>Array.isArray(f.changed)||f.asked_revision!==undefined||f.current_revision!==undefined?doorAnswers.revision_conflict(f):
  {message:'The record changed after it was read, so this call changed nothing.',next:reread},
 runner_protocol_required:{message:'This step does not run through the door this call came by, so it changed nothing.',next:person},
 native_permission_required:{message:'The person this agent acts for may not do this in Uptime.',next:'Carry on with other work. A person with that role does this step in Uptime.'},
 credential_revoked:{message:'This key was revoked, has expired or lost its access.',next:'Stop using this key. Ask the person who made it for a new one.'},
 business_link_required:{message:'Only an agent of the linked Business can save, start or run a browser flow or a cleanup monitor. This agent uses a key made in Uptime.',next:'Use an ordinary monitor, or ask a person to do this step in Uptime.'},
 stage_not_found:{message:'No staged Pingdom upload has this ID for this agent, or it expired.',next:'Stage the upload again, then preview it.'},
 stale_preview:{message:'The staged move no longer matches the digest that was previewed. Nothing was imported.',next:'Preview the stage again and pass the new digest.'},
 pingdom_move_refused:{message:'The staged Pingdom upload cannot be imported as it is.',next:'Correct the upload, then stage and preview it again.'},
 pingdom_move_conflict:{message:'The Pingdom move met another change and stopped. Nothing of this call was saved.',next:'Preview the stage again before applying it.'},
 native_operation_refused:{message:'Uptime refused this change. Nothing was saved.',next:'Read the current record and correct the arguments before a new call.'},
 no_reporting_location:{message:'No location can check this monitor now.',next:'Read uptime.regions.list, then choose a location that reports or ask a person to start a runner.'},
 monitor_paused:{message:'This monitor is paused, so it was not checked.',next:'Ask a person to resume the monitor before asking for a check.'},
 d1_overloaded:{message:'The database was overloaded and refused this call.',next:'Wait for retry_after seconds, then send the same call with the same idempotency_key.'},
 another_administrator_required:{message:'Another administrator must make this change.',next:person},
 active_flow_limit:{message:'All browser-flow slots are in use.',next:'Pause a browser flow you no longer need, or leave this one paused.'},
 owner_confirmation_required:{message:'The owner must confirm this address before an alert can go there.',next:person},
 owner_agent_required:{message:'Only the company owner’s own agent can do this.',next:person},
 lamp_address_required:{message:'This tool takes only an address made by the company’s own Lamp.',next:'Get the address from Lamp’s lamp.alerts.connect_uptime and pass it unchanged.'},
 incident_not_open:{message:'This incident is already closed.',next:'Read uptime.incidents.list for the incidents that are open now.'},
 pause_required:{message:'The monitor must be paused first.',next:'Pause the monitor, read its new revision and call again with a new idempotency_key.'},
 oncall_handoff_unavailable:{message:'The handoff to Oncall is not available for this monitor.',next:person},
 drill_already_bound:{message:'This monitor already belongs to a drill.',next:'Read the monitor and use the drill it belongs to.'},
 disposable_in_use:{message:'Something else now uses this monitor, so it was not removed.',next:'A workspace owner must remove it in Uptime.'},
 owner_removal_required:{message:'This monitor needs its owner to remove it.',next:'A workspace owner must remove it in Uptime.'},
}

/** The shared refusal, worded for a call that gives only a code: its reason, else the table's words. */
export class ToolRefusal extends DoorRefusal{
 constructor(code:string,message?:string,details:Record<string,unknown>={}){
  super(code,message??(typeof details.reason==='string'?details.reason:answerFor(code,details,uptimeAnswers)?.message??code),details)
 }
}
/** Every refusal the door knows, raised here or in the shared code. */
export const isRefusal=(error:unknown):error is DoorRefusal=>error instanceof DoorRefusal
