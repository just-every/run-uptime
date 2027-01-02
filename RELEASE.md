# Release Uptime 0.5.121

**Uptime can use less space for passing checks while keeping the full history.** It reads fixed settings from the revision that ran and keeps the actual results, times and comparison addresses. Scheduled cleanup also helps reuse space in delivered handovers. No migration, new schedule, change in expiry or change to the 30-day storage warning.

**Budget for extra writes.** Catch-up can add up to 34,849 writes across 288 successful five-minute periods on the tested schema. After catch-up, one local run measured about 0.81 extra writes per new handover. A busy day of 16,560 agent checks already exceeded the 100,000-write reference in 0.5.120, with 882,870 writes compared with 896,337 now.

In local tests, allocated space grew 16.7% less including catch-up. After turnover, growth was about 4% lower with dense checks and 1.4% higher with sparse checks. History and audit records keep growing. Check your actual plan, usage and free space. These results promise no hosted savings. If writes fail, checks, results and alerts can be lost. There is no guaranteed last warning. See docs/data.md.

**Approval requests use plainer words.** Eleven actions have clearer titles in Uptime and on Today. The request shows intervals such as “Checks every 5 minutes”. The same permissions apply. Resolve waiting requests before changing versions. A changed summary can close a request without running it. Check the outcome before asking again.

**Erasing an operator now distinguishes similar addresses in agent dispatch keys.** Uptime checks each part of an existing key separately. Earlier versions could redact a neighbour’s decision and replay record. The fix cannot recover previously redacted records. Use opaque keys.

Before upgrading or returning, stop new console and agent work, schedules, runner polls, claims and dispatch. Agent Pause alone leaves paths open. Allow outstanding work to finish or expire. Reconcile pending and uncertain deliveries with the receiver. A committed send can still arrive. Preserve a matched backup.

To return, first run signed v0.5.120 alone on a stopped, isolated copy of the newest database, journals and matching settings with delivery independently blocked and no pending effects. That version reads the new history, writes larger checks, ignores page progress and shows the older wording. **Defer operator erasure until back on 0.5.121 or later.** Check history, grants, approvals, usage and receipts. Stop again and carry all later work forward. Reconcile before resuming once. Never rewind, replay jobs or resend alerts.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## Storage warnings and waiting requests in v0.5.120

**The owner and the owner’s agent can see when Uptime may run out of database space.** Open Monitors or call `uptime.monitors.list` with workspace-wide owner authority. When a limit is less than 30 days away at the observed pace, the warning shows an estimated date, the size, the rate and what to check. Monitoring keys and other roles do not receive the estimate.

Uptime samples D1 during scheduled work about every six hours. A rate needs at least a day of history and uses up to the past week. Uptime cannot see your plan. Check whether Free (500 MB) or Paid (10 GB) applies. A burst, a cleanup or missing runs can change the date. Growth remains unbounded. With mail configured, Uptime tries the owner’s sign-in address once after a confirming sample, sooner if a day or less remains. Delivery is uncertain if interrupted.

**Act before space runs out.** Verify your backup and independent monitoring. Review check intervals with the owner. Less frequent checks can delay detection. If writes fail, checks may stop, results may be lost, and even the agent listing or an alert may fail. There is no guaranteed last warning. When space returns, verify new scheduled results, incidents and delivery receipts. Missing checks stay unknown. See docs/data.md.

**Waiting for approval.** On MCP `2026-07-28`, the first call still gives `input_required`. A repeat with its own `requestState` while waiting gives `approval_required` with the original link and approval handle. It creates no second request and takes no action. Business clients on `2025-11-25` still see `approval_required` at once.

There is no migration, change to check intervals or change to incident routing. Before upgrading or returning, hold new work at the service boundary, including console and agent writes, schedules, runner polls, claims and dispatch. Agent Pause alone leaves paths open. Keep completion intake open until outstanding work finishes or expires. Reconcile pending and uncertain deliveries with the receiver and preserve a matched backup. A committed send can still arrive.

To return to signed v0.5.119, first try its code and settings on a stopped, isolated copy of the current database with delivery blocked and no notifications waiting. Keep all later work, settings and receipts. That version ignores the size history and may ask again on a waiting repeat. Check space separately and retain any approval link. Reconcile the queue before resuming once. Do not rewind data, replay jobs or resend alerts.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## Report identity and local credential files in v0.5.119

**A report now says for itself what it counts, which monitor it is about and how an incident ended.** Two people could hold Uptime reports for the same service and dates and read different figures, and the CSV did not explain why. No figure changes in this version. Every percentage, count and duration is the same as in v0.5.118.

**What a figure counts.** With history imported from UptimeRobot or Pingdom, a service can read 71.42% from Uptime’s own checks and 80% with the imported history added. Both are right, but the CSV did not say which was which. Reports with imported history now name the history they count and the cutover, with the time and who set it. You find this on the report page, in the PDF, CSV and JSON, in scheduled reports and in `uptime.reports.read`.

**Which monitor it is about.** After a monitor was renamed, an open report kept the old title while its CSV had the new title and the same file name. Another monitor could then take the old title. The report page now shows the monitor ID under the title. The name of each file you download there gives the monitor ID and the revision in that file. If the monitor was edited after you generated the report, the page tells you when you download the CSV or PDF. Match reports by monitor ID, not by title.

**How an incident ended.** An incident that recovered exactly at the end of a period read “Recovered in period”, although no check inside the period had passed. It now reads **Recovered at period end**. Minutes and counts were right and stay the same. In a PDF, an incident without an end now reads “still open when generated” instead of “Not reported”.

**If a script reads these files.** Existing columns and rows keep their names, order and values. With imported history, the service CSV gains the columns `source` and `cutover` at the end, the bulk CSV gains `figure_source` and `cutover` at the end, and the monitor CSV gains two `policy` rows, `figureSource` and `figureCutover`. A script that insists on an exact number of columns or rows must allow them. Without imported history, the contents of all three files stay as they were. The names of a monitor’s report files change for everyone. Files from the report page add the revision. A CSV or PDF read straight from its address was `uptime-report.csv` or `uptime-report.pdf` and now has the period, monitor ID and revision too. The service, bulk and scheduled report files keep their names.

Files you already downloaded, and scheduled reports already saved, keep their old wording. To get the new wording, make the report again for the same dates.

**Local credential files.** The security page said that a dev start never binds a credential file to a monitor. It can. The first `rer setup` or `rer dev` that uses a credential folder binds each valid unbound file that exactly one monitor names, and then marks the folder so that it happens only once. `rer preview` never does this. The behaviour is not new and has not changed here; the pages now describe it. To choose the monitor yourself, bind the file with the command in docs/runner.md before the first start.

**Storage.** Daily storage growth still has no upper bound, even with a fixed set of monitors. Ask an owner-authorized agent for `uptime.storage.read` regularly and compare `databaseBytes` with your plan’s limit.

There is no migration or change to monitoring, scheduling, contacts, incidents or delivery. Before upgrading or returning, hold new work at the service boundary, including console and agent writes, schedules, runner polls, claims and dispatch. Agent Pause alone leaves paths open. Keep completion intake open until outstanding work finishes or expires. Reconcile pending and uncertain deliveries with the receiver and preserve a matched backup. A committed send can still arrive.

To return to signed v0.5.118, follow RELEASE.md. First try the signed code and its settings on a stopped, isolated copy of the current database, never with notifications waiting to be sent. Keep that database with all later work and receipts, check the queue and resume once. Do not rewind data, replay jobs or resend alerts. On v0.5.118 the figures are the same, but reports no longer say what they count, and the report page no longer shows the monitor ID.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## Imported-history cutovers and dry runs in v0.5.118

**If you imported history from UptimeRobot or Pingdom, make the reports you rely on again.** From v0.5.100 to v0.5.117, the imported-history part of a monitor’s report could show the **Uptime** and **blended** figures wrong, normally too low. In a fictional test, Uptime read 91.30% or 85.71% where 96.82% was right, and the blended figure read 99.33% or 99.32% instead of 99.47%. After routine maintenance, the report forgot when Uptime’s first check ran and moved the cutover later. This affects installations where an agent has run any check, and monitors whose cutover no owner had chosen, including monitors a person started. The old service’s own figure, Uptime’s own uptime figure for the period, and the saved checks and incidents were right. Nothing was lost.

After the update, reports read the true cutover again. Make each report again for exactly the same dates, then compare the cutover and both percentages. Files you already downloaded keep the old figure. So does the imported-history section of a scheduled report that was saved before the update. If you quoted one of those figures, send the corrected one. If an owner chose a cutover after the date had moved, review it, because the older versions offered only the later part of the overlap.

**Dry runs.** When Uptime holds no check result for an outage and no recorded incident overlaps it, the case and the totals it affects are now unjudged. Before, a dry run counted that gap as a missed alert and could credit the old service with a win. Comparisons saved before this version keep their original scores and now carry a warning. Run `uptime.dry_runs.run` again with the same outages and receipts, and keep both links. Keep the old pager in service until you have confirmed who actually receives the alerts.

**Run now.** If the target passed but the external check could not run, the message now says **Unknown** and gives the reason. It used to say that the check could not run at all. Monitor status and alerts are unchanged.

**Storage.** Each scheduled check an agent runs now adds one entry to Uptime’s own audit instead of four. The agent’s decision for that check is still recorded, and every write still passes the same authority check. Entries already saved stay as they are. Daily storage growth still has no upper bound, even with a fixed set of monitors. Eight agent-made monitors checking every minute added about 60 MB of data a day in a short local test, which is not a forecast or a limit. Ask an owner-authorized agent for `uptime.storage.read` regularly and compare `databaseBytes` with your plan’s limit.

There is no migration or change to monitoring, scheduling, contacts, incidents or delivery. Before upgrading or returning, hold new work at the service boundary, including console and agent writes, schedules, runner polls, claims and dispatch. Agent Pause alone leaves paths open. Keep completion intake open until outstanding work finishes or expires. Reconcile pending and uncertain deliveries with the receiver and preserve a matched backup. A committed send can still arrive.

To return to signed v0.5.117, follow RELEASE.md. First try the signed code and its settings on a stopped, isolated copy of the current database. Keep that database with all later work and receipts, check the queue and resume once. Do not rewind data, replay jobs or resend alerts. On v0.5.117 the wrong imported-history figures come back, dry runs score gaps again without a warning, and each new agent check adds four audit entries. Do not send reports with imported history from that version.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## Corrected opening comparisons and check results in v0.5.117

**Keep the old pager in service.** Run `uptime.dry_runs.run` again with the corrected outage times and receipts. Keep the original export and link, then save the new link with the corrected export. Saved comparisons retain their original scores, including false wins from v0.5.116. Uptime keeps the newest 20 runs. Erasing a monitor or contact can also remove linked reports.

When a check confirms recovery at 10:28, a new outage starting at 10:28 needs its own opening alert. If the outages share an open incident, its opening counts once. If checking began partway through an outage, the comparison uses the recorded acceptance and leaves the earlier time unknown. A recovery is a separate event. Compare the old pager’s reported receipt with the first provider acceptance of the opening alert. A projection shows only what today’s rules would do. Even provider acceptance cannot tell you who received a page.

Read **Every case** in the full report. The agent’s examples can group gaps with different receipt histories. Set `alertedAt` to the first reported receipt, use `null` for confirmed silence and omit it if unknown. A gap with no retained checks cannot establish a pass or a missed page. Verify actual receipts and resolve gaps and possible duplicates before retiring a pager.

In **Recent checks**, a target can pass with HTTP 200 while the external check could not run. The overall result remains **Unknown**. Open **All checks** and expand the row to inspect the attempts.

**Weekly delivery counts.** In **Reports**, an incident counts in each period it overlaps. **Metrics** groups jobs by creation time and current state. **Sent alerts** can show just 200 of 201 jobs, hiding a retry across midnight. Use the retained delivery attempts in a private backup. Group by delivery ID and count each job once, in the week when its first accepted attempt finished. Include the start, exclude the end and use the same time zone for both weeks. In one example, a Sunday job succeeded on Monday after a retry. The six accepted jobs split 2 then 4 by creation and 1 then 5 by acceptance. A recovery and a second destination can each add a job without another outage. Leave missing outcomes unknown.

There is no migration or change to monitoring, scheduling, contacts, incidents or delivery. Before upgrading or returning, hold new work at the service boundary, including console and agent writes, schedules, runner polls, claims and dispatch. Agent Pause alone leaves paths open. Keep completion intake open until outstanding work finishes or expires. Reconcile pending and uncertain deliveries with the receiver and preserve a matched backup. A committed send can still arrive, as can older queued tests re-enabled before v0.5.115.

To return to signed v0.5.116, follow RELEASE.md. Verify the previous code and settings, keep the current database, later work and receipts, and resume once after checking the queue. Do not rewind data, replay jobs or resend alerts. On that version, check the individual attempts and avoid using new comparisons to decide who alerted first. It can credit an earlier opening to a different outage or hide a recorded acceptance behind a projection.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## Response times and saved alert identities in v0.5.116

In a monitor’s **Reports**, open **Response times** and choose **Show in table** beside **Slowest pass**. Follow **View raw samples** and choose **Show in table** again. Two probes can record the same duration at the same time under the same check ID. Match the probe and revision to see which passed and which timed out. A slow pass measures what that probe saw. It cannot tell you how long a visitor waited.

The maximum and percentiles still include failed final attempts. Missing samples stay unknown. Native per-monitor reports, uptime and response-time reads can request check details with `checks=1`. See docs/read-api.md for the result fields and CSV rows. Leave the option out for the previous format.

In **Settings › Alerts › Sent alerts**, open a row. Match the saved **Monitor ID** and **Incident ID** to a recovery. Use the **Event ID** to compare destinations and the **Delivery ID** to identify one delivery. **Accepted** means the provider or endpoint accepted the request. It does not prove a person saw it. An **Uncertain** delivery may have arrived. Check the receiver before acting. Check the incident itself if you cannot find a recovery in the latest 200 rows.

There is no migration or change to monitoring, routing or delivery. Before switching versions, stop requests and dispatch at the service boundary, including console actions, runner polls and claims, and scheduled work. Agent Pause alone leaves these paths open. Let outstanding work finish or expire, reconcile pending and uncertain deliveries and preserve a matched backup. A committed send may still arrive. If a destination was re-enabled before v0.5.115, older queued tests may still send.

To return to signed v0.5.115, follow RELEASE.md and keep the current database, private settings, later history and receipts. That version retains the queue protections but omits these details from reports and Sent alerts. Remove `checks=1` from requests and use the saved records to match incidents. Do not rewind data, replay jobs or resend alerts.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## Queued tests and disabled destinations in v0.5.115

In **Settings › Alerts**, turning off **Enabled** and saving a destination now cancels its waiting tests and drills. Turning it back on cannot restart them. Where **Send test** is available, you can still request a new test while disabled. That leaves automatic alerts off for that destination. Other enabled destinations and separate owner warnings still work.

Open **Sent alerts** to see what happened. **Not sent** explains a cancellation before submission. A test the relay refused shows **Failed** and keeps the attempt with no further retry after disable. A committed send may still arrive. Check the receiver before acting on **Uncertain**. An expired or returned claim alone cannot prove receipt.

On upgrade, the first private notification poll or hosted run cancels older waiting tests on disabled destinations. Enabling one before that run also cancels those tests. Old records cannot distinguish a deliberate test made while disabled. Request a new one only if still wanted. If someone already re-enabled a destination on older code, its queue may still send. Reconcile those jobs before restarting.

There is no migration. Before switching versions, stop new requests and dispatch at the service boundary, including console actions, private runner polls and claims, and scheduled work. Agent Pause alone leaves these paths open. Allow outstanding work to finish or expire, reconcile uncertain results and preserve a matched backup. Check test jobs separately from real incident and recovery alerts.

To return to signed v0.5.114, follow RELEASE.md and keep the current database, settings, later decisions and receipts. That version can send waiting tests after disable. Keep dispatch stopped until the queue is reconciled. Do not rewind data, replay jobs or resend alerts.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## Restored incident history in v0.5.114

After a portable restore, an incident that was open at backup appears as **Recovery unknown** in the monitor and period report. Its recorded duration stops at the last saved evaluation that still identified that incident as open. A period starting at that limit excludes the earlier interval. If no matching evaluation survives, the period containing the confirmation shows one historical incident and zero duration. A recorded recovery or closing pause keeps its original time.

Agent and API reads distinguish historical incidents from active ones. Use `historyThrough` for the evidence limit. The end and recovery stay empty. Incident list CSV adds `history_through` and `source_state`. Regenerate old reports to see the correction. A passing check can still be awaiting confirmation of recovery. For availability and SLA, use observed, failing and Unknown time. Zero incident time alone cannot establish health. Keep the original captures and their coverage dates. An upgrade cannot recreate missing observations.

A portable backup preserves history. The receiver starts paused with alerts inactive and handles future incidents separately. To continue an open incident under its original key, preserve the intact stopped installation with its database and private settings. Leave the monitor enabled and resume only that installation. Follow docs/data.md for a move.

There is no migration. Detection, recovery rules, coverage, SLA, alerts, delivery and billing are unchanged. Reconcile queued tests and uncertain deliveries before restarting. A queued test can still run after its destination is disabled.

To return to signed v0.5.113, follow RELEASE.md and keep the current data, later writes and settings. That version can list an unresolved import as Open and count all 30 seconds of a later fully passing 30-second period as incident time. Check the source evidence before relying on those totals. Do not rewind data or resend alerts.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## Check history, interrupted reads and local export in v0.5.113

A failed check can leave **Incidents** empty. Follow **A scheduled check failed** to see the result and the rule saved with it. If the rule needed three failures in a row, a pass between failures broke the sequence. Retries count as part of one check. **Unknown** means evidence is missing.

When a new outage appears and recent checks are still loading, Uptime clears the earlier measurement. If a read fails or falls behind the overview, use **Retry** beside the affected list. A failed read can’t establish that there were no incidents. Retry returns you to the linked check or incident when it’s still in the returned history.

Local export now lets the operating system assign the temporary port when the installation already has a saved origin. This avoids a startup failure if another process takes the port. The origin and archive format stay the same.

There is no migration. Monitoring decisions, notifications and billing are unchanged. To return to signed v0.5.112, follow RELEASE.md and keep the current database and settings. That version can show an earlier result or a false all-clear after an interrupted refresh. Verify the check time and result in **All checks**. Local export can also fail at startup on that version. Do not rewind data or resend alerts.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## Linked checks and report cutoffs in v0.5.112

Open a linked check in **Recent checks** and use Space to close or reopen it. If a late result moves it past the first 30 rows, **Linked check** keeps your place and your choice while the check remains in the returned history.

Compare **Unknown time** with **Longest Unknown interval**. A gap means missing evidence. It cannot establish downtime. The earliest gap wins a tie. Full native period reports add `longestUnknown` to JSON. A null value means no gap. An absent field means the interval is unavailable, including for selected source segments. CSV and PDF retain their coverage totals.

When a scheduled check spans two periods, each probe’s final target response counts in the period when it finished. The start is inclusive and the end is exclusive. The check must be complete and valid. A pending check contributes no samples or coverage. Once required external checks pass, coverage starts at the last target completion, even if the external check finished after the cutoff. Generate the report again to include late evidence. A saved JSON snapshot keeps its original figures.

In **Sent alerts**, the first Oncall acknowledgment belongs to the incident and destination version. On a later row, check **This delivery** for that job’s own intake time. Human receipt and response remain unknown.

For a local move, follow the backup guide in docs/data.md. Restore into a separate empty installation. Keep the original intact and stopped during handover. Reconnect locations, review contacts and confirm fresh scheduled results. The console backup limit is 2 MiB.

A failed incident or history refresh can show a false all-clear or an older cause. Retry the read and verify the matching result in **All checks**.

There is no migration. Monitoring schedules, alert delivery and billing are unchanged. To return to signed v0.5.111 on the same database, follow RELEASE.md. Reopen the check link if focus moves. That version lacks the gap detail and can miss samples and coverage at a cutoff. Check a wider raw range by completion time. For a recovery, match its event and delivery ID to the accepted attempt in the incident timeline. Do not rewind data or resend alerts.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## Returning to a report and reading probe locations, since v0.5.111

Browser Back and reload now run the last successful period report again. **Custom range** keeps the dates and time zone you chose. **Last 7 days** ends at the new generation time. While you edit or wait, or if the request fails, the buttons identify downloads for the previous report. Wait for success and check the dates and filters above the buttons before saving.

The response-time filter follows a probe ID and shows its current assignment. The report uses the location recorded for each check. If a day spans two locations, choose **Raw samples** to see where the probe ran. JSON saves the displayed snapshot. CSV and PDF read the range again, so compare generation times and sample counts. CSV identifies probes by ID only.

There is no migration. Monitoring, alerts and delivery are unchanged. To return to signed v0.5.110 on the same database, follow RELEASE.md. On that version, reselect **Custom range** after navigation, generate again and verify the monitor, dates, zone and filters in the JSON. Discard stale downloads after an error. Check probe IDs against the saved revisions before naming a region. Do not rewind the database or resend alerts.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## Delivery attempts and linked checks, since v0.5.110

When handing over an outage, check the delivery summary in `GET /api/incidents/{id}` against the timeline. A 429 followed by a successful Lamp retry now shows two attempts and private intake acceptance. A refused trigger and a recovery withheld without an attempt stay separate. Acceptance alone leaves publication and human receipt unknown.

Open the monitor’s check link on a phone or desktop to see the cited check and its attempts. A check outside the first 30 rows appears under **Linked check** if it is still in the 100 checks returned. If it has left that history, the page says it is unavailable.

There is no migration. Delivery, routing, settings and grants are unchanged. To return to signed v0.5.109 on the same database, follow RELEASE.md. On that version, rely on the timeline or `uptime.incidents.read` for attempts. The summary can still show zero attempts after delivery, and older links may not open. Do not resend to rebuild history.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## Incident history and routing, since v0.5.109

Returning to an outage? Find it with `uptime.incidents.list`, then use `uptime.incidents.read` to follow each recorded trigger, retry and recovery. An unscoped owner's agent can see saved contact names. Use `uptime.routes.read` to see who would be alerted today. These reads send nothing.

A provider can accept a retry while another contact refuses the alert and gets no recovery. Check each delivery. Acceptance leaves human receipt and publication unknown. HTTP 400 alone cannot explain a Lamp refusal. Agent results now hide address-like labels, and route results exclude contact addresses and webhook templates.

There is no migration. Delivery, settings and grants are unchanged. To return to v0.5.108, follow RELEASE.md and use the signed release with the same database. That version lacks the attempt history and some redaction. Limit agent access to routes and check **Sent alerts** before considering another send.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## Reading stacked locations, since v0.5.108

On a narrow screen, open a monitor and look under **Up or down**. When the table stacks, long location names now wrap so you can read the end of each name beside or above its result, even with enlarged text. Under **Responds within**, a reading of **0 ms** is still distinct from a dash (no reading).

This is a screen layout change only. Measurements, rules, alerts, printing and stored results are unchanged. There is no migration. You can return to v0.5.107 on the same database. On that version, widen the view to check the ends of similar names before deciding which location was slow.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## Field reports, check ages and maintenance previews, since v0.5.107

In **Settings → Backup and files**, Preview now returns focus before it shows a new field report. You can tab to Field report, press Enter to open it, then tab to Download field report JSON and press Enter. A slow overview refresh no longer leaves you tabbing past a disabled download.

The monitor list, the location columns in **Up or down** and individual attempts in **Recent checks → All checks** now use the same time as the monitor card. An 11:58 check in a noon overview reads “2m ago” even on a slow or fast device. Local clock times still use your device’s time zone. Later results are marked as after the overview. If refresh fails, ages refer to the last overview and current health is unknown.

In **Maintenance preview**, count visits under Starts. Seven dates with one skipped start and six 75-minute visits add up to 450 minutes, even for several monitors. Use the browser’s Print command to include the reviewed monitors and dates outside the visible list. A printed preview is a proposal. It doesn’t apply maintenance.

There is no migration. Monitoring, alerts, saved checks, import rules and period reports are unchanged. You can return to v0.5.106 on the same database. Wait for Preview to finish before opening a field report on that version. Its list and history can show device-dependent ages, and its maintenance printout can omit dates.

Keep the v0.5.105 coverage and PDF limits and the v0.5.104 file preview guidance in the release guide. Check older CSV readers for the extra report rows introduced in v0.5.103. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## Monitor card ages, since v0.5.106

A monitor can have a recorded check and still show Unknown. The monitor card now tells you how long ago the last check ran and explains that there is too little recent evidence to say whether the monitor is up or down. The passing rate covers only observed time.

The card measures check age at the time of the overview. If the last check was at 11:58 and the overview was taken at noon, the card shows “2m ago” even on a device whose clock is a few minutes slow or fast. This applies to the last check shown for both Up and Unknown.

- A check dated after the overview is still treated as unavailable. A monitor without a recorded check still waits for its first check. Jobs waiting for a check-in keep their own message.
- The age describes that snapshot. If the overview cannot refresh, the card warns you and hides the passing rate. Other views, including the monitor list, are unchanged.

There is no migration. This changes only the display. Monitoring, health decisions, stored checks, reports and alerts are unchanged. You can return to v0.5.105 on the same database. Its card can describe an existing check as missing on a slow device, and it does not explain the last check’s age when health is Unknown.

The release guide retains the v0.5.105 coverage and PDF limits, the v0.5.104 file preview guidance and the extra report CSV rows introduced in v0.5.103. Check older CSV importers before updating. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## Observed time and report pages, since v0.5.105

A monitor can show 100% passing after just three minutes of checks. The monitor card now tells you how much time Uptime actually observed. Every page of a period report also tells you which monitor and report it belongs to.

## Reading the monitor card

For a monitor created 12 hours ago, three minutes of passing checks and no other results now show “3 min observed” and “Unknown for 11 h 57 min”. A fully observed 12 hours shows “12 h observed”. Both can still show 100% passing. Only observed time counts toward that percentage.

- The card covers the last 24 hours, or the time since creation for a newer monitor. It does not follow your shift schedule. Observed time can span several revisions.
- Unknown means there was no result for that time. It excludes time before creation, pauses and maintenance. The card shows the total unknown time when it reaches five minutes. It does not tell you when each gap occurred.
- While history loads, or if the latest 100 revisions do not reach far enough back, the card can show observed time without a start time or gap. A missing gap label alone does not mean the entire day was measured. If the overview cannot refresh, the card hides the passing figure.

## Matching loose pages

Each PDF page includes the monitor name, ID and revision, when the report was generated, the time zone and the period. Match the ID and generation time before comparing rows on sheets with similar titles. A new download reads the range again and may include late results.

Long names and IDs wrap and can add pages. A report that exceeds 200 pages needs a shorter period or a coarser response-time resolution. Monitoring, calculations, saved data and the CSV and JSON formats are unchanged.

## Updating and going back

There is no migration. You can return to v0.5.104 on the same database. Its card can show the same passing figure for very different amounts of observed time. Keep its printed reports together because later pages can lose the monitor and generation time.

The v0.5.104 import guidance still applies. Check the original file and row when correcting a refused entry. An edited monitor can show its saved group. A UptimeRobot list with extra DNS checks can omit row locations. The release guide covers the preview JSON changes and returning to v0.5.103.

If you import the report CSV and update from v0.5.102 or earlier, check your importer first. Since v0.5.103 the CSV includes extra rows. Readers that rely on row positions, a fixed row count or a closed list of sections need updating.

Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## Monitor imports, since v0.5.104

When you preview a file of monitors, a refused row now says which row it is.

In a worksheet of Uptime monitors, a name may appear only once. The second row with the same name is refused. Until now the preview showed its row number but not its group, so two rows named “Fold” in different rooms were hard to tell apart.
- A row refused for a repeated name now shows its own group, from that row in your file. This still holds when you sort the file differently or the name appears more than twice. If the row has no group, none is shown.
- A saved monitor list from UptimeRobot, Better Stack or Site24x7 now shows the place of every entry, such as “Page 2, row 14”. With a single page it shows “Row 14”. Entries that are exactly the same each have their own place.
- You see this in the preview under Settings › Backup and files, and in the preview and validate commands.

What is imported does not change. The same rows are created, changed, left alone or refused, for the same reasons. A review or digest you made in v0.5.103 can still be applied. Previews still save no monitors.

Good to know
- A row refused for another reason, such as an address or interval that is not valid, shows its row number and no group.
- If a monitor was edited after an import, its refused row shows the group of the saved monitor, not the group in your file.
- A saved UptimeRobot list shows no places when one of its DNS monitors checks several record types, because Uptime then adds checks that are not in the list.
- If a script reads the preview as JSON: refused repeated rows can now have group, list entries have the new field sourcePosition, and sourcePath now points to the right entry when entries repeat.

There is no migration. Monitors, schedules, alerts, permissions and stored results do not change. This was tested with invented files on local databases. It was not tested on a hosted database.

Going back to v0.5.103. This is safe on the same database, without a restore. A review you made in v0.5.104 opens and applies there. But v0.5.103 shows a refused worksheet row without its group, and numbers a saved list through all its pages, for example “Monitor 2”. Compare that number with your file before you correct a row, and do not go by the name alone.

If you import the report CSV and update from v0.5.102 or earlier, check your importer first. Since v0.5.103 the CSV has extra rows between the old ones. An importer that reads fixed row numbers, expects a fixed number of rows, or refuses section names it does not know needs a change. The release guide lists the new rows.

The advice for v0.5.102 and v0.5.101 still applies. Before you go back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## Report times and the report CSV, since v0.5.103

A monitor report shows the time each response-time row really covers, also on days when the clocks change and for shifts that start part way through an hour. The totals are the same as before.

Uptime groups response times by fixed UTC hours or days. Until now the report printed the start of that UTC group, even when it was earlier than the period you asked for. For March 8, 2026 in Chicago, the 1 day report seemed to begin at 00:00 UTC. It now begins at 06:00 UTC, which is local midnight. A report from 09:17 to 10:45 at 1 hour now reads 09:17 to 10:00 and 10:00 to 10:45.
- The chart, the table and the PDF show the covered part of each group, and name the UTC group beside it. A row can still contain gaps. A group without samples has no row.
- Custom range is now in the monitor’s own report control. If a range is refused, or you change the dates while a report loads, your entries and the previous report stay on screen.
- The new guide “Compare the same week on two monitors” explains dates, repeated and skipped hours, and what to check before you share a report.

If you import the report CSV, check your importer before you update. The CSV has extra rows. The header, every earlier row with its values and order, the grouping keys and the JSON format are unchanged.
- An importer that reads fixed row numbers, expects a fixed number of rows, or refuses section names it does not know needs a change. The new rows are in between the old ones. Look rows up by section, metric, location and time instead.
- A real downloaded report with two hourly rows grew from 46 to 55 lines. A shorter test report without an incident summary grew from 30 to 37. Every report gets 6 or 7 extra rows, plus one for each hour or day group.
- The new sections are latency_window and incident_summary. There are new policy rows (generatedAt, monitorRevision, seriesTime and, except when you pick an imported source, availabilityPercentages) and a new slow row (episodeCount).
- The at value of a latency_series row is still the start of the UTC group. It is not the start of the covered time. To get that, find the latency_window row for the same monitor and location whose value equals that at. Its at and ended_at are the covered start and the end, which is not included.
- A file saved from the report screen now also has the monitor ID and the resolution in its name. Check any script that looks for the old name.
- With Raw samples there is no latency_window row. Each row is one completed check, and two locations can finish at the same moment.

None of the Run Edit Run products we searched reads this CSV. We cannot know about your own importers, spreadsheets or scripts.

Going back to v0.5.102, from v0.5.103 or later. This is safe on the same database, without a restore. The report then prints the UTC group start again, and the CSV loses the extra rows. If you changed an importer to need latency_window, change it back first.

## Interrupted monitor imports, since v0.5.102

You decide about a review that failed part way. Uptime does not close it for you.
- Keep the saved part: leave the old review where it is, and preview a file with only the rows that are still missing. The old review stays in the list as failed. There is no button to close it.
- Or choose Undo saved work.

On the command line, batches prints the same counts and the exact command that continues a local file. If the file or the installation changed since your preview, preview again. A digest from v0.5.101 also needs a new preview.

Going back to v0.5.101, from v0.5.102 or later. This is safe on the same database, without a restore. Never rewind the database or apply old files again to go back. First open Past imports in v0.5.102 or later and settle every review that is partly applied, failed or being undone. Finish it, undo it, or write down its batch ID and what is still pending, because v0.5.101 cannot show this.
- v0.5.101 calls a partly applied review applied. It shows the saved monitors but not the pending rows, and it cannot continue the review.
- Its Undo of a partial review works, but stops after about 20 monitors with the message “The import stopped”. Reload and choose Undo again until the button is gone.
- Do not upload the same file again there. The pending rows would be saved as a second import, and the first review can then no longer continue.
- A review that you leave alone is unchanged when you return to v0.5.102 or later, and can be continued.

## Reports from imported history, since v0.5.101

After the update from v0.5.100
- Compare your earlier reports. Figures for a period with an imported outage that was still open can change.
- If you imported a longer file and its observed time is missing, import the original file again. Read the preview first, then apply it. Uptime cannot find that time without the file.
- If a file shows the recovery of an outage that Uptime holds as open, it is still refused whole. Remove the import that holds the open outage, then import the newer file.

Going back past v0.5.101. Do not put v0.5.100 or an earlier version back on this database, and do not restore a v0.5.101 archive into one. They can count one outage twice and count healthy time after it as down. The stored rows stay intact, but the reports are wrong. Stay on v0.5.101 or later. The only safe way back is a matching build of v0.5.100 that can read this history. It is not public yet: ask the publisher for it, and stay on v0.5.101 or later until you have it. It runs on the same database. Never rewind the database or delete history to go back.

Three things to know while that matching build runs.
- It rounds as v0.5.100 did. A result exactly on the target can read Not met, with a budget a tiny fraction below zero. Downtime, unknown time and the number of incidents stay the same.
- It refuses a file that mentions an open outage it already holds, and a longer file with only known events adds no observed time. Keep every original file.
- After you return to v0.5.101, preview each kept file again, read what it would add, and only then apply it.

Never return to v0.5.88 or earlier after an agent has renamed a running monitor.

Before changing code, take a matched backup. Pause producers and new handoffs at the service boundary, including Cron, console kicks, agent and native writes, private claims, queue consumers and new heartbeat submissions. Leave completion intake open for outstanding work. Drain leases and reconcile uncertain deliveries before stopping the remaining writers. Do not pause each monitor individually. That would change its operational revision. Check the latest names, original assignment and sponsor, next due times, incident state and heartbeat sequences before reopening intake and scheduling. Resume normal work once.

Earlier limits still apply. During maintenance, a failed lookup still uses an attempt and a long window can exhaust retries. A fast runner clock near a window boundary can leave delivery uncertain. A notice already starting within about a tenth of a second of the acknowledgement may still send. Suspension can extend that interval.

Erasing a primary can also remove a backup’s queued recovery even if the backup accepted the fallback alert. Erasure leaves a delivery already handed over or on hold in place.

Before changing versions, stop writers and preserve a matched copy of the code and data. Keep later work separately. Returning to an earlier copy also returns to its delivery history. Reconcile uncertain sends before resuming delivery.

The upgrades to v0.5.119, v0.5.118, v0.5.117, v0.5.116, v0.5.115, v0.5.114, v0.5.113, v0.5.112, v0.5.111, v0.5.110, v0.5.109, v0.5.108, v0.5.107, v0.5.106, v0.5.105, v0.5.104, v0.5.103, v0.5.102 and v0.5.101 add no migration. The upgrade to v0.5.100 added migrations `0127_waiting_handoffs.sql` and `0128_restore_pages.sql`. The upgrade to v0.5.99 added migrations `0120_local_mail_authority.sql` to `0126_policy_receipt.sql`. The upgrade to v0.5.96 added migrations `0118_dry_runs.sql` and `0119_pingdom_import_authority.sql`, which are additive. The upgrade to v0.5.82 added migration `0116_region_probes.sql`, which is additive; returning to v0.5.81 or earlier still needs the matched copy of that Worker and its data taken before the v0.5.82 upgrade. The upgrade to v0.5.80 added migration `0115_runner_regions.sql`, which is additive. The earlier upgrade from v0.5.73 added migration `0114_drill_record.sql`, and the deployment kit cannot put v0.5.73 back across that change.

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Record this environment’s serving Worker version ID and signed source before upgrading. For v0.5.118, the source is `5d8f3d3f9013a32919e9e42464994fa0758d834b`. Match the serving Worker to the completed receipt and compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the pre-upgrade record. Both matches are necessary but cannot prove secret inheritance.

Stop on any mismatch, missing proof, changed settings or incomplete operation. Keep the serving Worker, D1, queues and current settings in place. Preserve the receipt, journal and private backups. Do not redeploy an old build, detach consumers manually or reconstruct a receipt.

For release builds, use the exact `@runeditrun/rer` version pinned in `package.json`,
Node 22.20.0, pnpm 10.12.4, Git, Python 3, Gitleaks 8.30.1 and the
Playwright Chromium browser required by the lockfile.

1. Review the changes since the previous release independently, including
   authentication, mail, archive restore and erasure. Walk the real signed-in
   application at desktop and mobile widths. A blocker or high finding stops
   the release.
2. Set the same next version in `package.json`, `seed.json` and `RELEASE.json`;
   move Unreleased changes into the dated CHANGELOG entry. Commit a current
   product screenshot and name its path in `RELEASE.json.publicReleaseNotes`.
   Refresh the edition source lock after staging the intended files.
3. Fetch and rebase onto the current remote main branch, retaining concurrent changes.
   Run Base's publication scanner against that exact commit with
   `--public-base https://github.com/just-every/run-uptime#main`. Read its result
   before a separate fast-forward push. Require Verify and Run site to pass
   on the exact pushed commit.
4. Stop local dev before production preparation. From a clean checkout, run
   the pinned producer, substituting the commit, next tag and a new absolute
   output directory outside the checkout:

   ```sh
   pnpm exec rer release --repo "$PWD" --ref COMMIT \
     --project "$(node -p "require('./rer-project.json').projectId")" \
     --repository https://github.com/just-every/run-uptime \
     --tag vVERSION --output /absolute/new-release-directory
   ```

   The producer frozen-installs and verifies a disposable exact-commit clone,
   runs release-only checks, scans source history and the final annotation,
   creates the local annotated tag, and emits the source archive and catalogue
   bundle. Inspect `release-receipt.json`; only `RELEASED` with `tag.created`
   true is publishable. Never move an existing tag or alter a blocked bundle.
5. With release authorization and a passing independent review, push the exact
   tag and read it back with `git ls-remote --tags origin refs/tags/vVERSION`.
   Sign the artifact with the enrolled publisher's private key through
   `rer release sign --artifact OUTPUT --key-file KEY_FILE`. Keep the key
   private and outside the repository. The signer writes `rer-release.dsse.json`.

Keep the complete bundle outside the source repository for catalogue import.
The producer leaves its presentation gallery empty; catalogue integration
must pin the committed screenshot from the release tag. Release production and
signing do not deploy the application. If Base's producer fails, retain its
failure output and stop; do not bypass its verification or publication checks.
