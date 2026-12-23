
Phase 0 watches an ordinary single-site installation. It does not keep checks running during a provider outage. Phase 1 adds independent runner vantages. Standby execution is a later phase.

## Watch setup

Keep `UPTIME_WATCH_WEBHOOK_URL` or `UPTIME_WATCH_SLACK_URL` only in the private runner's environment. After three minutes of unsuccessful polls, it posts an unreachable notice. Definite rejections retry on subsequent polls after a ten-second backoff. Accepted or uncertain unreachable notices start the hourly repeat interval; an uncertain send is never replayed as the same attempt. Restored-contact notices retry definite rejections; accepted or uncertain recovery closes the retained outage. Set `UPTIME_WATCH_AFTER_MS` and `UPTIME_WATCH_REPEAT_MS` in that environment to change the outage and repeat intervals. A stopped runner cannot report a stopped Worker, so keep it supervised on an independent host.

The Worker emails `OWNER_EMAIL` when an enrolled runner's authenticated contact becomes stale. The default is two minutes, configurable with `UPTIME_RUNNER_STALE_MS`; notices repeat hourly (`UPTIME_WATCH_REPEAT_MS` on the Worker). A hosted installation starts with one private location in its list that no runner has used yet; it is never reported as stale. A definite mail-provider rejection may retry in the same window after ten seconds. Accepted and uncertain outcomes do not automatically replay in that window. A fresh request proves contact, not target health.

### Let an outside service watch Uptime

Uptime cannot tell you that it stopped itself. A heartbeat service that runs elsewhere can:

1. At that service, create a check for Uptime that expects a call every 5 minutes, with a grace of at least 20 minutes: an update of Uptime can pause the calls that long. Say there who gets its alarm.
2. The owner enters the address it gives in **Settings › Alerts › When Uptime itself stops**. That asks for a second factor. It must be a public `https://` address, and not this Uptime's own.
3. After some minutes the same card says **Working**.

An agent can do the first part: `uptime.watcher.propose` saves the address, the card shows the name of the service, and Uptime calls it only after the owner chooses **Use it**. `uptime.watcher.read` says whether an address is set and whether the last call was taken, and `outsideWatcher` in `uptime.monitors.list` is `missing` while there is none. Whoever knows the address can report Uptime as working, so it is stored encrypted, and only the name of the service is ever shown. It is not part of an export: enter it again on another installation.

Whoever hosts Uptime can also set an address, in `UPTIME_HEARTBEAT_URL`. It goes on working, and when both are set Uptime calls both.

The Worker pings every five minutes (`UPTIME_HEARTBEAT_INTERVAL_MS`) only after it has run or queued the due checks and its `/health` self-check succeeds. A failed clean-up of expired records does not hold the ping back. It sends an empty GET and refuses redirects. Configure the external service's expected interval and grace period; that service sends the alarm when pings stop. No product or visitor data travels.

### When Uptime itself fails

One failing part of the scheduled run does not stop the others: checks, alerts and their delivery go on when housekeeping fails, and one broken monitor does not hold up the rest. After two minutes the owner gets one message, and one more when it works again. It goes to the email and Slack destinations whose recipient confirmed a drill, or to the owner's sign-in address when there is none or alerts themselves fail. A message that names a monitor whose check fails inside Uptime goes only to such a destination that hears of every monitor, or else to the owner's sign-in address. The console, `uptime.incidents.list` and `uptime.monitors.list` show what is failing and since when.

Uptime cannot notice from inside that its schedule never starts, that its database is down or that its configuration is refused. Nothing can send a message then. Two things can be read from outside: the public `/health` answer has `schedule.lastRunAt` and `schedule.lastCompleteRunAt`, and the [outside service](#let-an-outside-service-watch-uptime) gets no more calls and raises its alarm. Once the schedule runs again, the owner gets one message about the gap.

An update of Uptime can cause such a gap. A deployment may write the schedule again, and Cloudflare [can miss scheduled runs until that change has spread](https://developers.cloudflare.com/workers/configuration/cron-triggers/), up to 15 minutes by its documentation. When runs come again within 20 minutes after the update, the owner gets no message. The gap is recorded in `schedule.gaps` of `uptime.incidents.list`, `uptime.monitors.list` and `uptime.monitors.read`, with its start, end and cause, and its time stays Unknown. The owner is told as usual when it lasts longer, when no update explains it, or when runs were already overdue at the update. A second update within 20 minutes of the first starts the 20 minutes again. The outside service gets no call during a gap, so an outside service with a short grace period can still raise its own alarm.

The owner gets an all-healthy digest each week (`UPTIME_DIGEST_INTERVAL_MS`) when enrolled runners have fresh contact, active monitors are Healthy, and any configured external heartbeat was acknowledged. Failed checks produce no all-healthy digest. The digest says how many checks are paused. When more than half are, its subject gives that count instead of “all healthy”. A missing digest is a reason to investigate. Choose the receiving mailbox and phone on infrastructure independent of the hosting provider; testing here proves local service behavior, not human receipt.

## Check that monitoring is running

Look at a monitor that the hosted Worker checks and that is enabled and not paused. If its last check is much older than its interval, scheduled checks have stopped.

- **Console:** open **Monitors**. The line under each monitor's name ends with when it was last checked, such as "checked 6d ago". The monitor's own page says "No recent result. Waiting for the next check."
- **Agent:** call `uptime.monitors.list`, or `uptime.monitors.read` for one monitor. Compare `current.lastCheckAt`, in epoch milliseconds, with `definition.intervalMs` where `enabled` is true.
- **Metrics:** compare `uptime_last_check_timestamp_seconds` from `GET /api/v1/metrics` with the current time. With `format=json`, read `current.lastCheckAt` for each monitor.

The state becomes **Unknown** once the last result passes the monitor's **Unknown after** limit. During planned maintenance it shows **Maintenance** instead. The 24-hour passing figure can still look good for up to a day, because it counts only time with results. `/health` reports deployment and database readiness, not whether checks are running, and **Locations** still says **Hosted**. Saving a monitor or choosing **Run now** can start a few due checks, so wait a few intervals before you judge. A private runner can keep checking while the Worker's scheduled runs have stopped.

In v0.5.0 to v0.5.91, scheduled runs could stop about a week after someone signed in and used a second factor. Update to v0.5.92 or later. Checks start again at the first scheduled run after the update, with no data to edit. Missed checks are not filled in, so that time stays Unknown.

## When clearing expired records fails

Each scheduled run checks the due monitors and sends alerts first. It then clears expired records, such as old sessions and rate-limit counters. If part of that clean-up fails, checks, alerts and the other parts still run, and the failing part is tried again every minute. While it fails:

- **Console:** the Cloudflare Worker row on **Locations** says when clearing expired records started to fail, and names each failing part with its error class.
- **API:** the hosted row of `GET /api/runners` carries `housekeeping`, for example `{"failingSince":1797931997680,"failed":[{"part":"sessions","errorClass":"d1_constraint"}]}`. The field is absent when the latest clean-up succeeded.
- **Worker logs:** the run's `uptime_scheduler_summary` line is logged as an error and lists the same parts in `housekeepingFailures`. Its `errorClass` stays `null` unless the checks or background work failed too.

Expired sessions are refused whether or not their rows have been cleared. Up to v0.5.93, one failing clean-up statement stopped every scheduled check and alert.

## Runner identity and assignments

Migration 0022 copies the existing runner into the first `runners` row, then removes the old registration table. Rolling back requires the matching pre-upgrade database backup. The migrated runner retains its key from `UPTIME_RUNNER_KEY` and gives its network the default label `owner-network`. New runners are created in **Locations** or with the owner-only `POST /api/runners` body `{"networkLabel":"another-network"}`. Save the returned `runnerId` and one-time `key` privately. The list never returns the key. Each added key is encrypted under installation-local session-secret custody and can be revoked independently with `DELETE /api/runners/:id`. Revocation refuses future polls and results; it does not delete immutable evidence. Preserve `SESSION_SECRET` and back up local settings separately from product archives.

Set `UPTIME_RUNNER_ID`, `UPTIME_RUNNER_KEY`, `UPTIME_NETWORK_LABEL` and the exact `UPTIME_CONTROL_ORIGIN` on that runner. The legacy runner can omit its ID, and repeat enrolment returns its existing identity. Runners on the same labelled network count as one vantage, regardless of how many probe names they execute. Choose labels that reflect actual independent networks; a label is an owner's declaration, not a measured network fact.

Monitor settings assign each selected probe to one runner, and the monitor can have its own external check (canary) URL. Assignments and labels are frozen in each revision. The API uses `assignments: {"local-a":{"runnerId":"self-…"}}` with an optional `canaryUrl` per assignment, or one top-level `canaryUrl` for the monitor. An enabled production monitor needs two runner networks or an external check URL: a monitor on one network label with none of its own follows the installation's **External check URL**, which the owner sets in Settings (`GET`/`POST /api/external-check`) and which starts as `https://example.org/`. Choose a stable page you do not host. Such a revision says `"externalCheck":"settings"` and records the URL in force when it was saved; each of its checks is handed the URL in Settings when the check is claimed, so a change there reaches every follower's next check without a new revision. A URL you give a monitor yourself (`"externalCheck":"own"`) is kept, and monitors on two networks need none. Settings refuses a URL on the same site as a follower's target, or this installation's own address. Revisions saved before monitors followed Settings follow it too when their URL is the one in force at that upgrade (migration 0062). If the setting is absent the save is refused, naming it. The setting itself is installation-local and is not part of an archive. The settings show the number of recently contacted active vantages.

## C3 — State from stored attempts

A scheduled slot and the confirmation/recovery streaks are recalculated from immutable stored attempts in chronological slot order after every arrival. Reversed arrivals produce the same state. Retries are attempts in the same slot and do not increment streaks. Failing requires two distinct network labels reporting terminal failure, or one terminal failing vantage whose canary passed in the same slot. A failed canary removes its network from failure agreement; its target failure remains visible as Degraded. Missing or expired evidence is Unknown. Complete fresh passing evidence and the recovery streak are required for recovery. Manual checks never advance scheduled incident policy. Revisions created before runner assignments existed retain their historical selected-probe failure quorum, counting terminal failed probes, until the owner saves a new revision. The overview warns that these monitors need a second independent network or an external canary; owner watch mail includes only their count. New enabled production saves always enforce network agreement. Legacy runner contact contributes to the displayed active vantage count.

Projection groups attempts by slot and maintains a rebuildable installation-local checkpoint of expired acceptance windows. Complete slots whose windows remain open are replayed so late attempts and failed canaries still affect the result. Raw streak counters are retained without clamping; current freshness is evaluated separately. An upgraded history is folded once in bounded pages, then reads and arrivals fetch only the mutable tail. Checkpoints are excluded from archives and removed on monitor erasure; immutable evidence remains portable.

A retry decision requires every preceding attempt in its chain. A failing network contributes to agreement only after every configured canary probe on that network has terminal, complete evidence, because a later failed canary can remove the whole network. Probes without canaries and pending canaries on other networks do not delay an otherwise settled quorum. Partial passing retries cannot recover an incident.

## C4 — Assigned attempt authority

Attempt identity is `(slot, probe, attempt number)`. Only its assigned, unrevoked runner may submit it, with that runner's purpose-separated timestamped HMAC signature, inside the slot acceptance window. The first accepted copy wins; duplicates cannot overwrite it. There is no slot-wide lease owner and no requirement to submit every runner's probes in one result. Optimistic generation guards atomically store the new attempts, derived state and incident/destination events across concurrent arrivals. Historical lease columns remain in the archive schema for older records; they grant no live slot ownership.

C5's pinned address resolution and protected runner-local target credentials remain in force. Archives exclude runner keys, enrolment, contact and execution authority; historical revisions retain assignments as configuration, never as receiving-installation authority. Receiving owners assign active runners before resuming imported monitors.

## Mail

Setup selects Base's `MAIL_PROVIDER`: `resend`, `sendgrid` or `cloudflare`, with `MAIL_FROM`. Resend uses `MAIL_PROVIDER_API_KEY`; SendGrid retains `SENDGRID_API_KEY`; Cloudflare Email Sending uses `CLOUDFLARE_MAIL_API_KEY` and `MAIL_ACCOUNT_ID`. Development and demo email completes successfully without sending. Managed hosting supplies its scoped RER relay configuration automatically. There is no automatic fallback between providers. Production mail acceptance needs the owner's verified sender and receiving-mailbox proof.

## Durable auxiliary execution (OPS-001)

Worker stale-contact notices, external heartbeat requests, healthy digests and authentication mail retain attempt identity, lease, submission boundary and outcome in `auxiliary_attempts`. Expired unsubmitted claims become expired; a submitted send without a durable result becomes uncertain and is not replayed. A later heartbeat interval or a newly requested sign-in is a separate execution. The journal stores no recipients, message bodies, webhook addresses or credentials. Product archives carry these outcomes as history; open attempts restore terminal and inactive. Archive capacity remains the separate ARCHIVE-002 requirement.

The private runner keeps outage progress and attempts in a private SQLite journal in `watch/` beside its synthetic-grant file (normally `data/watch/`). Preserve that directory on the runner’s persistent volume. The filename is derived from installation/runner/endpoint identity without storing credentials or endpoint URLs. A hard stop after submission preserves uncertainty, and restart resumes the original outage and recovery without repeating that notice. Runner-local progress stays on its independent host; Worker product archives do not transfer runner authority or this local journal.
