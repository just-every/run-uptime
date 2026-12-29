Notifications are how Uptime tells you a failure has been confirmed, and when it has recovered. You can send them to email, a signed JSON webhook or a Slack incoming webhook. This page covers adding a destination, testing it, and what a delivery result does and does not mean.

## Add a destination

Open **Settings › Alerts** in the console and add one or more destinations. Anything but the owner's own sign-in address asks for a [second factor](/docs/mfa), which the owner can add there with an authenticator app.

- **Hosted email** uses the same sender setup as sign-in: `MAIL_FROM` and the mail provider you chose with `MAIL_PROVIDER`, which is `resend`, `sendgrid` (the existing-install default) or `cloudflare`. Each has its own credential: `MAIL_PROVIDER_API_KEY`, `SENDGRID_API_KEY`, or `CLOUDFLARE_MAIL_API_KEY` with `MAIL_ACCOUNT_ID`. See [Deploy to Cloudflare](/docs/deploy). Development and demo runs report successful sends without sending email. On a hosted installation, an unconfigured sender shows a warning and a **Set up email** step.
- **Signed JSON webhook** posts a signed JSON event to a public HTTPS URL. Copy the signing secret when it is shown, because Uptime shows it only at creation or rotation.
- **Slack incoming webhook** posts to an exact incoming-webhook URL on `hooks.slack.com`. Slack has no Uptime signing secret.

Destinations are installation-wide. By default, enabled destinations apply to every monitor. A monitor’s alert route can select its contacts and fallbacks.

## How delivery works

Only scheduled incident changes produce notifications: a trigger when a failure is confirmed, and a recovery when it clears. [Maintenance](/docs/monitors#maintenance-and-manual-checks) opens no incident for a failure that begins during it; an incident from before it can still recover and say so. Manual checks never create these events.

On a hosted installation the Cloudflare Worker sends queued email, signed JSON and Slack requests itself, with no private runner needed. Owner-console requests prompt due checks and sends while you use it. The one-minute Cron schedule continues work afterwards, but Cloudflare can take up to about two hours to activate it after deployment; queued does not promise delivery within a minute. A [private runner](/docs/runner), if you keep one, also sends them when it polls; whichever claims a delivery first sends it, under the same claim and attempt rules. On your own computer the local runner sends signed JSON and Slack requests; development email completes without sending.

What Uptime does when a message is not taken depends on its kind:

- **Emails that say an outage began or ended** are [offered again](#when-the-mail-provider-does-not-take-an-email) until the mail provider takes them or nobody needs them any more.
- **Signed webhooks** about an incident are [offered again](#when-a-contact-does-not-take-an-alarm) with the same ID.
- **Everything else gets one attempt:** Slack messages, unsigned webhooks, tests, drills, reports and every other email, reminders included. A request that ends without a clear answer is Uncertain and is never sent again automatically. One exception: when the RER Managed relay returns 429 with Retry-After, the unaccepted email stays queued until that delay expires.

A route can name [fallback contacts](#fallback-contacts) for a failed or uncertain send.

## See how long it was down and who was told

- To see **who was told and when**, open **Sent alerts** on **Settings › Alerts**. Each row shows the saved destination name, channel, delivery result and when the record was created in your browser’s time zone. Open **All sent alerts** below the newest five to see older rows, up to 200 in total. **Notes and follow-up** on an incident shows the same for that incident alone. **Follow-up** says whether any contact took a notice of the outage. It lists what still waits, since when, why and the next try.
- **How long:** open **Incidents** on the monitor's page. **Started** is when the last of the required failed checks confirmed the outage, and **Ended** is when enough passing checks confirmed the recovery. With a check every minute, each can be a minute or two after the real change. **Recent checks** shows the first failed and the first passing check.

### Match the rows in Sent alerts

Open a row to see the original event time and what prompted the alert. **Test message** and **Test message (drill)** do not open or recover an incident. For an **Incident**, compare the **Monitor ID** and **Incident ID** to match an outage with its reminders and recovery. Two monitors can have the same name. A missing recovery in this list does not prove the outage is still open.

One **Event ID** can appear on several rows. Each destination has its own **Delivery ID**, result and attempt count. For example, the same alarm can be **Accepted** by email and **Uncertain** on Slack. Check the **Destination ID** when names match. An accepted request does not prove anyone saw the alert.

**Queued** means the delivery is waiting. **Not sent** means no attempt was made. **Failed** records an unsuccessful attempt. With **Uncertain**, the message may have arrived. Check the receiver and any scheduled retry shown in the row before acting, since a second copy could arrive.

### Review an incident without sending anything

Use an agent with `uptime:read`. Keep the incident record separate from today's route. These reads send no alerts and change no settings.

1. **Find the outage.** Call `uptime.incidents.list` with `{"monitorId":"<monitorId>","from":0}`. For more results, pass `nextCursor` as `cursor` with the same monitor and the returned `from` and `to`. Keep `restored` records separate. Record the `reason`, `startedAt`, `recoveryId` and `endedAt` when available.
2. **Check how it ended.** Call `uptime.incidents.read` with `{"id":"<triggerId>"}`. A `machineState` of `recovered` means scheduled checks confirmed recovery. A closure alone cannot establish recovery. Check `notices.waiting` for pending work.
3. **Follow each delivery.** In `transport.jobs`, pair the trigger and recovery by `destinationRef`. Only the unscoped owner's agent sees saved `destinationName` labels. For each `jobRef`, read `state`, `code` and `attemptHistory` in order. A retry can succeed after a refusal. A missing `startedAt` leaves the send unconfirmed. The code `trigger_not_accepted` means Uptime withheld the recovery.
4. **Read today's route.** Call `uptime.routes.read` with the incident's `monitorId` as `id`. Check the `effective` policy, selected recipients, eligibility and reasons, `readyCount`, `fallback` and `unheard`. A selected route can be empty. If access is refused, report today's route as unknown.

For example, the monitor can fail with HTTP 503, the mail provider can accept a retry, and Lamp can refuse the same alert with HTTP 400. Look for `lampRefused.status` when Uptime can match the recorded endpoint to the configured Lamp intake. A 400 alone cannot establish a missing component mapping. Only `acceptance.at` confirms provider or endpoint acceptance. An accepted email can lack a saved HTTP status. Human receipt and publication remain unknown.

Check every job even when `notices.reached` is `yes`. With `none`, no trigger job remains on record. Erasure can remove history. Check `transport.truncated` and each `attemptHistoryTruncated`. The read shows up to 100 jobs and the latest 10 retained attempts per job.

## Send a test

Use **Send test** on a destination to queue a separate test event. A test does not change monitor evidence, open an incident or recover one.

To stop waiting sends, open **Settings › Alerts**, choose **Edit** on the destination, clear **Enabled** and choose **Save destination**. This cancels queued alerts, tests and drills for that destination. In **Sent alerts**, expand **Not sent** to see why. Turning the destination back on does not send a cancelled test. A send already claimed may still arrive. Check the receiver before requesting another test if the result is **Uncertain**.

Where **Send test** is available, you can use it while the destination is disabled. This queues a new test and leaves the destination disabled. It does not enable automatic alerts, route drills or scheduled drills. A stale runner can still prompt a separate warning to the installation owner.

For hosted sends, "Accepted" means the provider or your endpoint acknowledged the request. It does not prove that a person read it or was woken up.

## Run an alert drill

For hosted sends, an alert drill asks the person at the other end to confirm receipt. Use **Send test** on a destination. Uptime sends one test event marked as a drill. It says who started the drill and when, and carries a one-time confirmation link. Ask whoever reads that inbox or channel to open the link and press **Confirm I received this drill**. They do not need to sign in. The page shows only the kind of destination and the drill time.

The destination's **Edit** dialog then shows the latest drill under **Latest test** as three separate lines, because each proves something different:

- **Submitted**: Uptime started sending it, at this time. It does not show the provider took it.
- **Acknowledged**: the provider or your endpoint answered, at this time, with its result. It does not show the message reached an inbox. If there was no clear answer, the line says **Uncertain**; if the request was refused, **Failed**. Either way it is not sent again.
- **Recipient confirmed**: someone used the link, at this time. This is what the recipient reported. It is not a check Uptime made itself.

Whether anyone acted on the alert is not measured, so there is no line for it.

A drill cancelled before submission because the destination was disabled says **No confirmation link was sent**. A sent drill that nobody confirms stays "not confirmed yet" until its link expires after 24 hours. It then reads "not confirmed within 24 hours", and nothing is sent again.

A destination's line in **Settings › Alerts** says **receipt confirmed** and how long ago when its latest drill was confirmed, or **receipt last confirmed** once that confirmation is old; otherwise it names its newest send. A proven destination says one message reached a person once. It says nothing about whether monitoring works, whether a later alert will arrive or whether anyone will respond. Changing an email address or webhook URL, or rotating a secret, clears the destination's receipt confirmation. So does restoring it from an archive, because drill history stays with the installation that ran it.

The link holds a random one-time capability. Uptime keeps only a hash of it, plus a sealed copy that is deleted once the single send is over. Opening the link only shows the page; the button on it is what confirms. Mail scanners and link previews that open links therefore cannot confirm a drill. A link that was already used, has expired or is not a real drill link gets the ordinary "Page not found".

A signed JSON webhook drill carries the link as an extra `drill` object (`startedBy`, `startedAt`, `expiresAt`, `confirmUrl`). Incident events never have this field, and their payload and signature are unchanged.

The owner's agent can do the same without opening Settings:

1. `uptime.routes.read` with a monitor's `id` lists its recipients and `readyCount`.
2. With no ready recipient, `uptime.destinations.connect_owner` sends alerts to the owner's own sign-in address and returns the destination's `id`. For another email address, `uptime.destinations.propose` saves it switched off. Nothing is sent to it until a person chooses **Review** in **Settings › Alerts**, ticks **Enabled** and saves with a second factor. A person adds Slack or a webhook there.
3. `uptime.destinations.drill` with that `id` sends the drill.
4. `uptime.destinations.read` shows `latestDrill` and `proof`. `state` is what the provider answered. `confirmation` becomes `confirmed` only when the recipient reports receiving the message. The agent does not open the link for them.

## Schedule drills with an agent

In a destination’s **Edit** dialog under **Settings › Alerts**, open **Scheduled drills**. A company owner explicitly consents to a finite window, drill interval and count, credential expiry when known, and a confirmation wait followed by a bounded reminder policy. Choose the internal route owner and a USD phone budget. These email, Slack and default JSON webhook drills incur zero phone charge; phone calls and custom webhook templates are unavailable here.

Give the saved consent ID and destination ID to the agent. `uptime.destinations.schedule_drills` takes `id` and `consent_id`; `uptime.destinations.drill_schedule` reads the saved schedule and its outcomes. Cron runs at most one current occurrence per due schedule, with no catch-up burst or retry of a sent drill. Each occurrence and the final transport boundary recheck current company policy, agent authority, consent, credential and window. Rotating a credential requires fresh company consent before that destination can be drilled again.

The history keeps provider acknowledgment separate from recipient confirmation. A declared expired credential produces an unsent failure. After the company’s confirmation wait, the internal route owner receives a reminder in this Settings history, up to the company’s limit. The assigned member can also read their own reminders through `GET /api/drill-reminders`, including when their role cannot open company Settings. This inbox exposes only their assigned destination and reminder; it accepts no person selector. Reminders do not send external messages. Unresolved gaps show a proposed replacement destination and affected route revisions, plus a suggestion to escalate through Oncall. Those suggestions never rotate a secret, send a page, change a route or contact a replacement recipient. Use the ordinary reviewed route controls to make an approved correction. **Decline proposal** records the refusal and stops its reminders; it creates no outbound work and no phone charge. **Revoke consent** cancels subsequent scheduling and prevents queued scheduled drills from starting.

Consent, schedules, internal reminders and proposals stay installation-local and are erased with their destination or internal owner. Attributed notification history is removed when its sponsoring person is erased; an earlier archive cannot restore that person through its attribution. Archives do not carry execution authority. The owner API uses the destination’s `drill-schedule` path for GET, POST consent and DELETE revocation; an occurrence’s `runs/{runId}/decline` subpath records a decline.

## Uncertain results

Slack, unsigned webhooks, test sends, drills and every email that does not say an outage began or ended get one automatic attempt. A server error, timeout, lost connection or unrecognized response stays Uncertain and is not resent automatically. An email about the beginning or end of an outage is [offered again](#when-the-mail-provider-does-not-take-an-email). Signed-webhook incident deliveries retry with the same stable ID; an alarm that was not taken is [offered on](#when-a-contact-does-not-take-an-alarm) until it is taken or the outage is over, unless you saved a limit of your own. Look at the receiver before taking manual action.

## Keep secrets safe

- Webhook and Slack URLs are never listed again after you save them, and email addresses are visible only to the signed-in owner.
- **Rotating** a webhook secret takes effect immediately and the old secret stops working. Copy the new secret from the dialog and update your receiver. Closing the dialog clears the secret from the browser, and it cannot be shown again.
- **Deleting** a destination cancels its queued sends and makes its stored URL credentials unrecoverable.
- If a destination says its credentials are unavailable, edit its email address or add a replacement webhook or Slack destination with the URL. A signed webhook gets a new one-time secret.

Stored credentials are encrypted using a key derived from your installation's `SESSION_SECRET`. Keep that secret across upgrades and restarts, and back up your private settings separately from the database.

## Use it with Lamp

Lamp can receive Uptime's signed JSON as a native alert source. Create an HMAC-SHA256 alert source in Lamp's **Alerts**, use the endpoint it displays, and set:

- timestamp header `x-lamp-timestamp`,
- signature header `x-lamp-signature`,
- deduplication path `$.incidentKey`,
- title path `$.title`,
- state path `$.state`, and
- recovered value `recovered`.

Use the destination's signing secret as literal UTF-8 bytes. A test event is not a valid Lamp incident, so verify the mapping with a real trigger and recovery. The full detail, including how the signature is built, is in the "Get told when a check fails" section of the Uptime README at https://github.com/just-every/run-uptime#get-told-when-a-check-fails.

## What notifications do not cover

There is no Teams, Discord, SMS, on-call paging, escalation or public status communication. See [What Uptime does not do](/docs/limits).

## Route an incident to the right contacts

**Who is told by default** in **Settings › Alerts** sets the installation default: all enabled destinations, or only the ones you tick, each with its own schedule under **Change**. It shows who would be told before **Apply** saves it, and names the monitors that choose their own route. For one monitor, open it and choose **Edit alert route** under **Alert recipients**. The first selected policy supplies the complete recipient list: monitor, then service, then group, then installation. Narrower scopes explicitly inherit until selected; the installation default selects all enabled destinations. An empty selected list deliberately leaves no recipient. New monitors with a service or group label inherit that label’s route. Catalog batch requests for a separately named route are not supported.

Choose the scope and contacts, then **Preview route**. Review every selected/excluded contact, unavailable credential or mail sender, and every affected monitor before **Apply reviewed route**. A narrower monitor route remains visible when editing a broader scope. A change to the route, a recipient, a credential or an affected monitor invalidates the preview. A change to another scope invalidates it only where it alters who an affected monitor tells, so several reviewed routes can be applied one after the other. Changes are audited, and the panel retains recent before/after selections.

A confirmed incident binds its trigger’s recipients and credential versions. Recovery waits for the outcome of that trigger and goes only to the same still-enabled contact and credential that accepted it, or that may have got it by email. Any other unsuccessful or uncertain trigger, a deleted/disabled contact or a rotated credential cannot receive an orphan recovery; only an email that waited until the outage was over is followed by one that [says so](#when-the-mail-provider-does-not-take-an-email); a newly selected contact cannot receive recovery for an incident it missed. Acceptance remains separate from human receipt. Pausing or changing the monitor never erases its observations.

Owner APIs are `GET /api/monitors/{id}/alert-route` and POST `.../preview` and `.../apply`. The installation default also has `GET /api/alert-route` and POST `/api/alert-route/preview` and `/api/alert-route/apply`, which take the same fields at installation scope (no `scope`, or `installation`); its read adds each destination's readiness and `overrides`, the monitors whose route is set at monitor, service or group scope. Preview accepts `scope` (monitor/service/group/installation), `mode` (inherit or selected; all replaces inherit for installation), `destinationIds`, an optional `fallback` (`{"destinationIds":[…],"deadlineSeconds":120}`) and the current `expectedRevision`. Apply adds the reviewed `digest`. Route configuration, detailed history and trigger/recovery matching remain installation-local; opaque action audit is portable, and restored monitoring stays inactive. Certificate and domain expiry warnings and renewals go once to the contacts and teams the route selects; its filters, delays, reminders, quiet hours and fallbacks do not apply to them.

## Alert time zone

In **Settings › General**, choose the installation's **Time zone**; alerts, reports, maintenance and job schedules use it. New installations start with your browser's zone. New incident email, Slack and signed JSON context carry the confirmed start in that zone with its UTC offset. Recovery preserves the original reason, failed locations, start and zone, and adds the confirmed recovery time and exact downtime. Changing the setting affects new incidents. Old saved messages retain their original rendering. Custom webhook templates can select their own display zone and use the same immutable incident values; see [Webhook requests](/docs/webhooks).

## Contact delays and reminders

On a monitor, choose **Edit alert route** and select destinations at monitor, service
or group scope; for the installation default, use **Change** beside a destination
ticked under **Who is told by default** in **Settings › Alerts**. Set each contact's
delay and repeat in minutes.
Delay ranges from 0 to 1,440 minutes. Repeats are off at 0, or run every 1 to
1,440 minutes, with an optional maximum repeat count. Choose whether to send
recovery and whether acknowledgement stops repeats. Preview shows each contact's
schedule before **Apply reviewed route** saves it. Changes apply to new incidents;
open incidents keep their confirmation-time policy and credential.

Delays start at confirmed failure. Recovery before a delay expires cancels that
contact's trigger and recovery. Recovery goes only to a contact that accepted the
trigger or one of its reminders, or that may have got one by email, with recovery
enabled. While an email trigger waits for its [next
try](#when-the-mail-provider-does-not-take-an-email), its reminders wait too. A
contact whose trigger failed or stayed uncertain and is not sent again
still gets its reminders, also when a [fallback
contact](#fallback-contacts) steps in. A notice that arrives late, for example
after quiet hours, also counts for the reminder due less than half an interval
after it. Every reminder is a new event with the
same incident key and its own delivery. Signed webhooks can retry that delivery
with the same stable ID; single-attempt destinations never replay an uncertain send. Worker restarts preserve schedules. Missed reminder windows produce one
due reminder after restart, then resume the confirmation-anchored cadence rather
than flooding contacts with every missed reminder. The incident shows the next
contact follow-up; stop, manual resolution, recovery, or the selected
acknowledgement policy ends reminders. Provider acknowledgement is not human
receipt.

**Import a saved contact schedule** accepts one saved UptimeRobot monitor (or a
single-monitor v3 page), using `assignedAlertContacts` entries with
`alertContactId`, `threshold` and `recurrence`. Map every source contact to a local
destination; no source credential is imported. Pingdom accepts a saved `check`
with `integrationids`, `resolution`, `sendnotificationwhendown`, `notifyagainevery`
and `notifywhenbackup`. Pingdom result counts multiply its resolution to become
minutes; Uptime starts that converted delay at confirmation, rather than at the
first failed check. Preview this difference before applying. Unsupported ranges
and unmapped contacts refuse the import.

Routes and active schedules stay installation-local. Archives carry reminder
events and delivery history as inactive records; they never resume reminders on
restore. Monitor and destination erasure remove their schedules.

## When a contact does not take an alarm

Signed webhook incident deliveries retry with the same stable webhook ID. The default is six attempts within ten minutes, with exponential backoff and at most 20% jitter. Retry-After is a minimum; a delay beyond the remaining window of a limit you saved fails with `retry_window_exhausted`. Other 4xx responses stop immediately and retain their HTTP code. Slack, unsigned webhook, test and drill sends keep one attempt: nobody can tell there whether a second message would arrive beside the first. Email has [rules of its own](#when-the-mail-provider-does-not-take-an-email), and the retry limit does not apply to it. An owner can PATCH `/api/notifications/preferences` with `{"retryPolicy":{"maxAttempts":6,"windowMs":600000}}` (1–10 attempts; 1000–86400000 ms). Changes apply to newly prepared deliveries.

With the default, Uptime does not give up on an alarm. When none of the six tries was taken, it offers the same alarm again about every five minutes in the first hour and about every fifteen minutes after that, until the receiver takes it or the outage is over. The webhook ID stays the same, so a receiver that did take an earlier try opens nothing twice. After the outage, a pause of the monitor or a stop of the incident's follow-up, it is not offered any more. **Sent alerts** keeps the first tries and the latest two. An alarm refused with another 4xx, or put off for more than 24 hours, is not offered again. If you save a limit other than six attempts in ten minutes, that limit is the end of the delivery. Recoveries, reminders and other messages keep the limit in both cases.

When a contact does not take an alarm, you are told in another way: at once if it is refused for good, otherwise about two minutes after the first try. One message names every such alarm of that moment, and there is at most one in five minutes. You get one more when the alarm is taken or over. It goes to the other email and Slack destinations whose recipient confirmed a [drill](#run-an-alert-drill), or to the owner's sign-in address when there is none. Because the message names monitors, only a destination that hears of every monitor gets it. This covers email and Slack contacts too. A Slack message is not sent twice; an email about the outage is offered again, and the message says so. While the mail provider does not take such emails, no other email contact is asked to pass the news on: the message goes to a Slack destination as above, or else to the owner's sign-in address, and if that is refused too, you are told later of the alarms that are still not taken. Without email and without such a destination, only **Sent alerts** and the incident show it. Your sign-in address uses the same mail provider as the alarms, so while that provider is down you may hear neither that an alarm was not taken nor how it ended. A Slack destination that hears of every monitor and confirmed a drill does not depend on it.

Retry times and attempt metadata survive restart, are included in inactive archives, and are erased with their destination or monitor.

## When the mail provider does not take an email

Uptime hands an email to your mail provider. When the provider does not take an email that says an outage began or ended, Uptime offers the same email again. An outage nobody hears of is worse than an email that comes twice. Reminders, reports, tests, drills and all other emails still get one attempt.

What happens next depends on the provider's answer:

| Answer | What Uptime does |
| --- | --- |
| Refused for good, such as HTTP 400 or an address, key or sender that is not valid | It does not try again. The first [fallback contact](#fallback-contacts) is told at once, and you are told the reason. |
| Out of service or too busy for now: HTTP 503, 521, 523, 525 or 429 | It tries again after about a minute, then with pauses that grow to 5 minutes in the first hour. After that it tries every 15 minutes, and every hour after the first day. If the RER Managed relay names a time with a 429, Uptime waits at least until then. |
| No clear answer: a timeout, a lost connection or another server error such as HTTP 500 | The email may have arrived. Uptime tries again after 2 minutes, then 4, 8, 16 and so on up to 4 hours, but no longer than the reminder interval you set for that contact, for as many tries as there would be reminders. |

**A second email can arrive.** After an answer that was not clear, the first email may already be in the inbox. Resend drops a second email with the same delivery ID for 24 hours, so with Resend Uptime keeps to the shorter pauses for the first 23 hours. We know of no such promise from SendGrid, Cloudflare Email Sending or the RER Managed relay: with them, the same "Down" email can arrive more than once.

**How long.** A "Down" email is offered until the provider takes it or the outage is over. It also stops when:

- somebody stops the incident's follow-up or resolves it;
- somebody acknowledges the incident, if you chose that acknowledgement stops this contact's reminders;
- the monitor is paused;
- the destination is disabled, deleted or given another address;
- for a fallback contact, the contact before it takes the alarm.

After a pause, the next fallback contact is still told at the deadline. After an acknowledgement it is told too, unless acknowledgement stops its own reminders.

A "Recovered" email is offered for at most 24 hours. When the answers are not clear, it is tried three times at most, except with Resend.

**Meanwhile.** This contact's reminders wait, so that nothing arrives beside the first email. Quiet hours hold the next try too. A fallback contact is told once the deadline in the route has passed since the first try. While the provider refuses, each run sends one waiting email to see whether it works again; the others keep their place. Emails that were never tried go first, then waiting "Down" emails, then waiting "Recovered" ones.

**When the outage is over.**

- A contact that took a notice, or may have got one, gets the "Recovered" email, if it is set to receive recoveries.
- A contact whose "Down" email was tried and never got through gets one email instead: "Was down:" with the monitor's name. It says from when to when it was down, whether it is up now, and that the mail provider did not take the earlier email. This contact gets it even if it is set to receive no recoveries.
- If the monitor is down again by the time a late email leaves, the email says so.
- A contact that was never tried, because of its delay or quiet hours, gets nothing. Nor does one whose email was stopped by a pause or a person before it could have arrived.

**Where you see it.** The incident's **Follow-up** says whether anybody took a notice, for example "Nobody has been told of this outage.", and lists what waits, why, and the time of the next try. **Sent alerts** shows the same for each email. An agent finds it under `notices` in `uptime.incidents.list` and `uptime.incidents.read`.

## Fallback contacts

A route that selects its contacts can also name up to three fallback contacts, in order, and an uncertain deadline (5 to 3600 seconds; 120 by default). Set them under **Fallback contacts** in **Edit alert route**, or send `fallback` to the route API.

When a selected contact's trigger fails, or is still uncertain at the deadline (a signed webhook or an email that is still being tried counts, from its first try), the first fallback gets the same incident with a line naming that contact and its outcome. If that fallback also fails or stays uncertain, the next one gets it. Each fallback keeps its own delay, quiet hours and recovery setting. Uptime messages only contacts the route names.

Open **Quiet hours** under a fallback contact to hold its alerts during a daily window. Choose start and end times and an IANA time zone, such as `Australia/Brisbane`. An end earlier than the start means overnight; equal times are refused. Quiet hours are off by default. The API accepts `contactSettings[contactId].quietHours` as `{"timeZone":"Australia/Brisbane","start":"22:00","end":"07:00"}`. Omit it to turn quiet hours off.

Quiet hours hold triggers, reminders and recoveries without changing the original delay or repeat cadence. **Sent alerts** shows the saved hold end. A restart retains that time, and a prepared send checks the quiet rule again immediately before handoff. Test sends and drills bypass contact schedules.

### Hours in which nobody would be told

Quiet hours of the contacts and of the route can together leave hours in which an outage tells nobody. A contact held by quiet hours has not failed, so no fallback contact steps in for it. The review in **Edit alert route**, the **Alerts** part of the monitor page and **Settings › Alerts** name these hours, for example: "Nobody would be told of an outage confirmed in these hours: Mon–Fri 18:00–20:00; Sat, Sun 08:00–20:00 (Europe/Amsterdam)." The times are in the time zone chosen in **Settings › General**. They count each contact's delay, and take every location of the monitor to fail. If the clocks change on different days in two time zones, the text also says from which date in the coming year the hours differ.

This informs you and never refuses a save. To close such a gap, shorten one contact's quiet hours or select a contact without any.

**Sent alerts** shows both sides: the earlier contact lists the fallback it started, and the fallback names the contact it followed. A later acceptance of the earlier contact does not recall a fallback; both stay visible. When the last fallback also fails, the history says the chain ended and follow-up is yours.

A followed provider's dependency notice starts the route's chain as a trigger does. Reminders, slow notices, tests and drills never start a chain. A dependency notice by email or Slack is still never resent. Every attempt, including email and fallback attempts, is kept with its scheduled and start times, outcome, code and any Retry-After, but never a request body or credential. Archives carry these records and webhook deliveries without webhook request bodies; restore rebuilds webhook bodies from their archived events and never sends anything. Other historical message data is preserved. Erasing a destination also erases fallback alerts that name it.

## Dependency notices

A provider you follow from the service catalog sends dependency notices, not incidents: one when its stated issue is confirmed and one when it states it is operational again. They use the followed service's alert route and reach every contact the route selects, under each contact's quiet hours, with the route's fallback contacts. Dependency notices do not repeat. Fallback contacts keep their saved delay from confirmation and their quiet hours; a recovery or primary acceptance before the fallback starts cancels it. Notification history labels them **Provider issue (dependency notice)** and **Provider recovered (dependency notice)**. A signed webhook receives `eventType` `uptime.dependency.firing` or `uptime.dependency.recovered` and a `dependency` object with the provider, component, stated status, status source, catalog entry and catalog version. The provider's statement is its own claim, never proof that your application is up or down. See [Following a third-party provider](/docs/monitors#following-a-third-party-provider).
