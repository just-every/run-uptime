# Changelog

## 0.5.121 — 2027-01-02

**Uptime can use less space for passing checks while keeping the full history.** It reads fixed settings from the revision that ran and keeps the actual results, times and comparison addresses. Scheduled cleanup also helps reuse space in delivered handovers. No migration, new schedule, change in expiry or change to the 30-day storage warning.

**Budget for extra writes.** Catch-up can add up to 34,849 writes across 288 successful five-minute periods on the tested schema. After catch-up, one local run measured about 0.81 extra writes per new handover. A busy day of 16,560 agent checks already exceeded the 100,000-write reference in 0.5.120, with 882,870 writes compared with 896,337 now.

In local tests, allocated space grew 16.7% less including catch-up. After turnover, growth was about 4% lower with dense checks and 1.4% higher with sparse checks. History and audit records keep growing. Check your actual plan, usage and free space. These results promise no hosted savings. If writes fail, checks, results and alerts can be lost. There is no guaranteed last warning. See docs/data.md.

**Approval requests use plainer words.** Eleven actions have clearer titles in Uptime and on Today. The request shows intervals such as “Checks every 5 minutes”. The same permissions apply. Resolve waiting requests before changing versions. A changed summary can close a request without running it. Check the outcome before asking again.

**Erasing an operator now distinguishes similar addresses in agent dispatch keys.** Uptime checks each part of an existing key separately. Earlier versions could redact a neighbour’s decision and replay record. The fix cannot recover previously redacted records. Use opaque keys.

Before upgrading or returning, stop new console and agent work, schedules, runner polls, claims and dispatch. Agent Pause alone leaves paths open. Allow outstanding work to finish or expire. Reconcile pending and uncertain deliveries with the receiver. A committed send can still arrive. Preserve a matched backup.

To return, first run signed v0.5.120 alone on a stopped, isolated copy of the newest database, journals and matching settings with delivery independently blocked and no pending effects. That version reads the new history, writes larger checks, ignores page progress and shows the older wording. **Defer operator erasure until back on 0.5.121 or later.** Check history, grants, approvals, usage and receipts. Stop again and carry all later work forward. Reconcile before resuming once. Never rewind, replay jobs or resend alerts.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## 0.5.120 — 2027-01-01

**The owner and the owner’s agent can see when Uptime may run out of database space.** Open Monitors or call `uptime.monitors.list` with workspace-wide owner authority. When a limit is less than 30 days away at the observed pace, the warning shows an estimated date, the size, the rate and what to check. Monitoring keys and other roles do not receive the estimate.

Uptime samples D1 during scheduled work about every six hours. A rate needs at least a day of history and uses up to the past week. Uptime cannot see your plan. Check whether Free (500 MB) or Paid (10 GB) applies. A burst, a cleanup or missing runs can change the date. Growth remains unbounded. With mail configured, Uptime tries the owner’s sign-in address once after a confirming sample, sooner if a day or less remains. Delivery is uncertain if interrupted.

**Act before space runs out.** Verify your backup and independent monitoring. Review check intervals with the owner. Less frequent checks can delay detection. If writes fail, checks may stop, results may be lost, and even the agent listing or an alert may fail. There is no guaranteed last warning. When space returns, verify new scheduled results, incidents and delivery receipts. Missing checks stay unknown. See docs/data.md.

**Waiting for approval.** On MCP `2026-07-28`, the first call still gives `input_required`. A repeat with its own `requestState` while waiting gives `approval_required` with the original link and approval handle. It creates no second request and takes no action. Business clients on `2025-11-25` still see `approval_required` at once.

There is no migration, change to check intervals or change to incident routing. Before upgrading or returning, hold new work at the service boundary, including console and agent writes, schedules, runner polls, claims and dispatch. Agent Pause alone leaves paths open. Keep completion intake open until outstanding work finishes or expires. Reconcile pending and uncertain deliveries with the receiver and preserve a matched backup. A committed send can still arrive.

To return to signed v0.5.119, first try its code and settings on a stopped, isolated copy of the current database with delivery blocked and no notifications waiting. Keep all later work, settings and receipts. That version ignores the size history and may ask again on a waiting repeat. Check space separately and retain any approval link. Reconcile the queue before resuming once. Do not rewind data, replay jobs or resend alerts.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## 0.5.119 — 2026-12-30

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

## 0.5.118 — 2026-12-29

**If you imported history from UptimeRobot or Pingdom, make the reports you rely on again.** From v0.5.100 to v0.5.117, the imported-history part of a monitor’s report could show the **Uptime** and **blended** figures wrong, normally too low. In a fictional test, Uptime read 91.30% or 85.71% where 96.82% was right, and the blended figure read 99.33% or 99.32% instead of 99.47%. After routine maintenance, the report forgot when Uptime’s first check ran and moved the cutover later. This affects installations where an agent has run any check, and monitors whose cutover no owner had chosen, including monitors a person started. The old service’s own figure, Uptime’s own uptime figure for the period, and the saved checks and incidents were right. Nothing was lost.

After the update, reports read the true cutover again. Make each report again for exactly the same dates, then compare the cutover and both percentages. Files you already downloaded keep the old figure. So does the imported-history section of a scheduled report that was saved before the update. If you quoted one of those figures, send the corrected one. If an owner chose a cutover after the date had moved, review it, because the older versions offered only the later part of the overlap.

**Dry runs.** When Uptime holds no check result for an outage and no recorded incident overlaps it, the case and the totals it affects are now unjudged. Before, a dry run counted that gap as a missed alert and could credit the old service with a win. Comparisons saved before this version keep their original scores and now carry a warning. Run `uptime.dry_runs.run` again with the same outages and receipts, and keep both links. Keep the old pager in service until you have confirmed who actually receives the alerts.

**Run now.** If the target passed but the external check could not run, the message now says **Unknown** and gives the reason. It used to say that the check could not run at all. Monitor status and alerts are unchanged.

**Storage.** Each scheduled check an agent runs now adds one entry to Uptime’s own audit instead of four. The agent’s decision for that check is still recorded, and every write still passes the same authority check. Entries already saved stay as they are. Daily storage growth still has no upper bound, even with a fixed set of monitors. Eight agent-made monitors checking every minute added about 60 MB of data a day in a short local test, which is not a forecast or a limit. Ask an owner-authorized agent for `uptime.storage.read` regularly and compare `databaseBytes` with your plan’s limit.

There is no migration or change to monitoring, scheduling, contacts, incidents or delivery. Before upgrading or returning, hold new work at the service boundary, including console and agent writes, schedules, runner polls, claims and dispatch. Agent Pause alone leaves paths open. Keep completion intake open until outstanding work finishes or expires. Reconcile pending and uncertain deliveries with the receiver and preserve a matched backup. A committed send can still arrive.

To return to signed v0.5.117, follow RELEASE.md. First try the signed code and its settings on a stopped, isolated copy of the current database. Keep that database with all later work and receipts, check the queue and resume once. Do not rewind data, replay jobs or resend alerts. On v0.5.117 the wrong imported-history figures come back, dry runs score gaps again without a warning, and each new agent check adds four audit entries. Do not send reports with imported history from that version.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## 0.5.117 — 2026-12-29

**Keep the old pager in service.** Run `uptime.dry_runs.run` again with the corrected outage times and receipts. Keep the original export and link, then save the new link with the corrected export. Saved comparisons retain their original scores, including false wins from v0.5.116. Uptime keeps the newest 20 runs. Erasing a monitor or contact can also remove linked reports.

When a check confirms recovery at 10:28, a new outage starting at 10:28 needs its own opening alert. If the outages share an open incident, its opening counts once. If checking began partway through an outage, the comparison uses the recorded acceptance and leaves the earlier time unknown. A recovery is a separate event. Compare the old pager’s reported receipt with the first provider acceptance of the opening alert. A projection shows only what today’s rules would do. Even provider acceptance cannot tell you who received a page.

Read **Every case** in the full report. The agent’s examples can group gaps with different receipt histories. Set `alertedAt` to the first reported receipt, use `null` for confirmed silence and omit it if unknown. A gap with no retained checks cannot establish a pass or a missed page. Verify actual receipts and resolve gaps and possible duplicates before retiring a pager.

In **Recent checks**, a target can pass with HTTP 200 while the external check could not run. The overall result remains **Unknown**. Open **All checks** and expand the row to inspect the attempts.

**Weekly delivery counts.** In **Reports**, an incident counts in each period it overlaps. **Metrics** groups jobs by creation time and current state. **Sent alerts** can show just 200 of 201 jobs, hiding a retry across midnight. Use the retained delivery attempts in a private backup. Group by delivery ID and count each job once, in the week when its first accepted attempt finished. Include the start, exclude the end and use the same time zone for both weeks. In one example, a Sunday job succeeded on Monday after a retry. The six accepted jobs split 2 then 4 by creation and 1 then 5 by acceptance. A recovery and a second destination can each add a job without another outage. Leave missing outcomes unknown.

There is no migration or change to monitoring, scheduling, contacts, incidents or delivery. Before upgrading or returning, hold new work at the service boundary, including console and agent writes, schedules, runner polls, claims and dispatch. Agent Pause alone leaves paths open. Keep completion intake open until outstanding work finishes or expires. Reconcile pending and uncertain deliveries with the receiver and preserve a matched backup. A committed send can still arrive, as can older queued tests re-enabled before v0.5.115.

To return to signed v0.5.116, follow RELEASE.md. Verify the previous code and settings, keep the current database, later work and receipts, and resume once after checking the queue. Do not rewind data, replay jobs or resend alerts. On that version, check the individual attempts and avoid using new comparisons to decide who alerted first. It can credit an earlier opening to a different outage or hide a recorded acceptance behind a projection.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## 0.5.116 — 2026-12-29

In a monitor’s **Reports**, open **Response times** and choose **Show in table** beside **Slowest pass**. Follow **View raw samples** and choose **Show in table** again. Two probes can record the same duration at the same time under the same check ID. Match the probe and revision to see which passed and which timed out. A slow pass measures what that probe saw. It cannot tell you how long a visitor waited.

The maximum and percentiles still include failed final attempts. Missing samples stay unknown. Native per-monitor reports, uptime and response-time reads can request check details with `checks=1`. See docs/read-api.md for the result fields and CSV rows. Leave the option out for the previous format.

In **Settings › Alerts › Sent alerts**, open a row. Match the saved **Monitor ID** and **Incident ID** to a recovery. Use the **Event ID** to compare destinations and the **Delivery ID** to identify one delivery. **Accepted** means the provider or endpoint accepted the request. It does not prove a person saw it. An **Uncertain** delivery may have arrived. Check the receiver before acting. Check the incident itself if you cannot find a recovery in the latest 200 rows.

There is no migration or change to monitoring, routing or delivery. Before switching versions, stop requests and dispatch at the service boundary, including console actions, runner polls and claims, and scheduled work. Agent Pause alone leaves these paths open. Let outstanding work finish or expire, reconcile pending and uncertain deliveries and preserve a matched backup. A committed send may still arrive. If a destination was re-enabled before v0.5.115, older queued tests may still send.

To return to signed v0.5.115, follow RELEASE.md and keep the current database, private settings, later history and receipts. That version retains the queue protections but omits these details from reports and Sent alerts. Remove `checks=1` from requests and use the saved records to match incidents. Do not rewind data, replay jobs or resend alerts.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## 0.5.115 — 2026-12-29

In **Settings › Alerts**, turning off **Enabled** and saving a destination now cancels its waiting tests and drills. Turning it back on cannot restart them. Where **Send test** is available, you can still request a new test while disabled. That leaves automatic alerts off for that destination. Other enabled destinations and separate owner warnings still work.

Open **Sent alerts** to see what happened. **Not sent** explains a cancellation before submission. A test the relay refused shows **Failed** and keeps the attempt with no further retry after disable. A committed send may still arrive. Check the receiver before acting on **Uncertain**. An expired or returned claim alone cannot prove receipt.

On upgrade, the first private notification poll or hosted run cancels older waiting tests on disabled destinations. Enabling one before that run also cancels those tests. Old records cannot distinguish a deliberate test made while disabled. Request a new one only if still wanted. If someone already re-enabled a destination on older code, its queue may still send. Reconcile those jobs before restarting.

There is no migration. Before switching versions, stop new requests and dispatch at the service boundary, including console actions, private runner polls and claims, and scheduled work. Agent Pause alone leaves these paths open. Allow outstanding work to finish or expire, reconcile uncertain results and preserve a matched backup. Check test jobs separately from real incident and recovery alerts.

To return to signed v0.5.114, follow RELEASE.md and keep the current database, settings, later decisions and receipts. That version can send waiting tests after disable. Keep dispatch stopped until the queue is reconciled. Do not rewind data, replay jobs or resend alerts.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## 0.5.114 — 2026-12-29

After a portable restore, an incident that was open at backup appears as **Recovery unknown** in the monitor and period report. Its recorded duration stops at the last saved evaluation that still identified that incident as open. A period starting at that limit excludes the earlier interval. If no matching evaluation survives, the period containing the confirmation shows one historical incident and zero duration. A recorded recovery or closing pause keeps its original time.

Agent and API reads distinguish historical incidents from active ones. Use `historyThrough` for the evidence limit. The end and recovery stay empty. Incident list CSV adds `history_through` and `source_state`. Regenerate old reports to see the correction. A passing check can still be awaiting confirmation of recovery. For availability and SLA, use observed, failing and Unknown time. Zero incident time alone cannot establish health. Keep the original captures and their coverage dates. An upgrade cannot recreate missing observations.

A portable backup preserves history. The receiver starts paused with alerts inactive and handles future incidents separately. To continue an open incident under its original key, preserve the intact stopped installation with its database and private settings. Leave the monitor enabled and resume only that installation. Follow docs/data.md for a move.

There is no migration. Detection, recovery rules, coverage, SLA, alerts, delivery and billing are unchanged. Reconcile queued tests and uncertain deliveries before restarting. A queued test can still run after its destination is disabled.

To return to signed v0.5.113, follow RELEASE.md and keep the current data, later writes and settings. That version can list an unresolved import as Open and count all 30 seconds of a later fully passing 30-second period as incident time. Check the source evidence before relying on those totals. Do not rewind data or resend alerts.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## 0.5.113 — 2026-12-29

A failed check can leave **Incidents** empty. Follow **A scheduled check failed** to see the result and the rule saved with it. If the rule needed three failures in a row, a pass between failures broke the sequence. Retries count as part of one check. **Unknown** means evidence is missing.

When a new outage appears and recent checks are still loading, Uptime clears the earlier measurement. If a read fails or falls behind the overview, use **Retry** beside the affected list. A failed read can’t establish that there were no incidents. Retry returns you to the linked check or incident when it’s still in the returned history.

Local export now lets the operating system assign the temporary port when the installation already has a saved origin. This avoids a startup failure if another process takes the port. The origin and archive format stay the same.

There is no migration. Monitoring decisions, notifications and billing are unchanged. To return to signed v0.5.112, follow RELEASE.md and keep the current database and settings. That version can show an earlier result or a false all-clear after an interrupted refresh. Verify the check time and result in **All checks**. Local export can also fail at startup on that version. Do not rewind data or resend alerts.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## 0.5.112 — 2026-12-29

Open a linked check in **Recent checks** and use Space to close or reopen it. If a late result moves it past the first 30 rows, **Linked check** keeps your place and your choice while the check remains in the returned history.

Compare **Unknown time** with **Longest Unknown interval**. A gap means missing evidence. It cannot establish downtime. The earliest gap wins a tie. Full native period reports add `longestUnknown` to JSON. A null value means no gap. An absent field means the interval is unavailable, including for selected source segments. CSV and PDF retain their coverage totals.

When a scheduled check spans two periods, each probe’s final target response counts in the period when it finished. The start is inclusive and the end is exclusive. The check must be complete and valid. A pending check contributes no samples or coverage. Once required external checks pass, coverage starts at the last target completion, even if the external check finished after the cutoff. Generate the report again to include late evidence. A saved JSON snapshot keeps its original figures.

In **Sent alerts**, the first Oncall acknowledgment belongs to the incident and destination version. On a later row, check **This delivery** for that job’s own intake time. Human receipt and response remain unknown.

For a local move, follow the backup guide in docs/data.md. Restore into a separate empty installation. Keep the original intact and stopped during handover. Reconnect locations, review contacts and confirm fresh scheduled results. The console backup limit is 2 MiB.

A failed incident or history refresh can show a false all-clear or an older cause. Retry the read and verify the matching result in **All checks**.

There is no migration. Monitoring schedules, alert delivery and billing are unchanged. To return to signed v0.5.111 on the same database, follow RELEASE.md. Reopen the check link if focus moves. That version lacks the gap detail and can miss samples and coverage at a cutoff. Check a wider raw range by completion time. For a recovery, match its event and delivery ID to the accepted attempt in the incident timeline. Do not rewind data or resend alerts.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## 0.5.111 — 2026-12-28

Browser Back and reload now run the last successful period report again. **Custom range** keeps the dates and time zone you chose. **Last 7 days** ends at the new generation time. While you edit or wait, or if the request fails, the buttons identify downloads for the previous report. Wait for success and check the dates and filters above the buttons before saving.

The response-time filter follows a probe ID and shows its current assignment. The report uses the location recorded for each check. If a day spans two locations, choose **Raw samples** to see where the probe ran. JSON saves the displayed snapshot. CSV and PDF read the range again, so compare generation times and sample counts. CSV identifies probes by ID only.

There is no migration. Monitoring, alerts and delivery are unchanged. To return to signed v0.5.110 on the same database, follow RELEASE.md. On that version, reselect **Custom range** after navigation, generate again and verify the monitor, dates, zone and filters in the JSON. Discard stale downloads after an error. Check probe IDs against the saved revisions before naming a region. Do not rewind the database or resend alerts.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## 0.5.110 — 2026-12-28

When handing over an outage, check the delivery summary in `GET /api/incidents/{id}` against the timeline. A 429 followed by a successful Lamp retry now shows two attempts and private intake acceptance. A refused trigger and a recovery withheld without an attempt stay separate. Acceptance alone leaves publication and human receipt unknown.

Open the monitor’s check link on a phone or desktop to see the cited check and its attempts. A check outside the first 30 rows appears under **Linked check** if it is still in the 100 checks returned. If it has left that history, the page says it is unavailable.

There is no migration. Delivery, routing, settings and grants are unchanged. To return to signed v0.5.109 on the same database, follow RELEASE.md. On that version, rely on the timeline or `uptime.incidents.read` for attempts. The summary can still show zero attempts after delivery, and older links may not open. Do not resend to rebuild history.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## 0.5.109 — 2026-12-28

Returning to an outage? Find it with `uptime.incidents.list`, then use `uptime.incidents.read` to follow each recorded trigger, retry and recovery. An unscoped owner's agent can see saved contact names. Use `uptime.routes.read` to see who would be alerted today. These reads send nothing.

A provider can accept a retry while another contact refuses the alert and gets no recovery. Check each delivery. Acceptance leaves human receipt and publication unknown. HTTP 400 alone cannot explain a Lamp refusal. Agent results now hide address-like labels, and route results exclude contact addresses and webhook templates.

There is no migration. Delivery, settings and grants are unchanged. To return to v0.5.108, follow RELEASE.md and use the signed release with the same database. That version lacks the attempt history and some redaction. Limit agent access to routes and check **Sent alerts** before considering another send.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## 0.5.108 — 2026-12-27

On a narrow screen, open a monitor and look under **Up or down**. When the table stacks, long location names now wrap so you can read the end of each name beside or above its result, even with enlarged text. Under **Responds within**, a reading of **0 ms** is still distinct from a dash (no reading).

This is a screen layout change only. Measurements, rules, alerts, printing and stored results are unchanged. There is no migration. You can return to v0.5.107 on the same database. On that version, widen the view to check the ends of similar names before deciding which location was slow.

For older versions, follow the update and return guidance in RELEASE.md. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## 0.5.107 — 2026-12-27

In **Settings → Backup and files**, Preview now returns focus before it shows a new field report. You can tab to Field report, press Enter to open it, then tab to Download field report JSON and press Enter. A slow overview refresh no longer leaves you tabbing past a disabled download.

The monitor list, the location columns in **Up or down** and individual attempts in **Recent checks → All checks** now use the same time as the monitor card. An 11:58 check in a noon overview reads “2m ago” even on a slow or fast device. Local clock times still use your device’s time zone. Later results are marked as after the overview. If refresh fails, ages refer to the last overview and current health is unknown.

In **Maintenance preview**, count visits under Starts. Seven dates with one skipped start and six 75-minute visits add up to 450 minutes, even for several monitors. Use the browser’s Print command to include the reviewed monitors and dates outside the visible list. A printed preview is a proposal. It doesn’t apply maintenance.

There is no migration. Monitoring, alerts, saved checks, import rules and period reports are unchanged. You can return to v0.5.106 on the same database. Wait for Preview to finish before opening a field report on that version. Its list and history can show device-dependent ages, and its maintenance printout can omit dates.

Keep the v0.5.105 coverage and PDF limits and the v0.5.104 file preview guidance in the release guide. Check older CSV readers for the extra report rows introduced in v0.5.103. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## 0.5.106 — 2026-12-27

A monitor can have a recorded check and still show Unknown. The monitor card now tells you how long ago the last check ran and explains that there is too little recent evidence to say whether the monitor is up or down. The passing rate covers only observed time.

The card measures check age at the time of the overview. If the last check was at 11:58 and the overview was taken at noon, the card shows “2m ago” even on a device whose clock is a few minutes slow or fast. This applies to the last check shown for both Up and Unknown.

- A check dated after the overview is still treated as unavailable. A monitor without a recorded check still waits for its first check. Jobs waiting for a check-in keep their own message.
- The age describes that snapshot. If the overview cannot refresh, the card warns you and hides the passing rate. Other views, including the monitor list, are unchanged.

There is no migration. This changes only the display. Monitoring, health decisions, stored checks, reports and alerts are unchanged. You can return to v0.5.105 on the same database. Its card can describe an existing check as missing on a slow device, and it does not explain the last check’s age when health is Unknown.

The release guide retains the v0.5.105 coverage and PDF limits, the v0.5.104 file preview guidance and the extra report CSV rows introduced in v0.5.103. Check older CSV importers before updating. Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## 0.5.105 — 2026-12-27

A monitor can show 100% passing after just three minutes of checks. The monitor card now tells you how much time Uptime actually observed. Every page of a period report also tells you which monitor and report it belongs to.

### Reading the monitor card

For a monitor created 12 hours ago, three minutes of passing checks and no other results now show “3 min observed” and “Unknown for 11 h 57 min”. A fully observed 12 hours shows “12 h observed”. Both can still show 100% passing. Only observed time counts toward that percentage.

- The card covers the last 24 hours, or the time since creation for a newer monitor. It does not follow your shift schedule. Observed time can span several revisions.
- Unknown means there was no result for that time. It excludes time before creation, pauses and maintenance. The card shows the total unknown time when it reaches five minutes. It does not tell you when each gap occurred.
- While history loads, or if the latest 100 revisions do not reach far enough back, the card can show observed time without a start time or gap. A missing gap label alone does not mean the entire day was measured. If the overview cannot refresh, the card hides the passing figure.

### Matching loose pages

Each PDF page includes the monitor name, ID and revision, when the report was generated, the time zone and the period. Match the ID and generation time before comparing rows on sheets with similar titles. A new download reads the range again and may include late results.

Long names and IDs wrap and can add pages. A report that exceeds 200 pages needs a shorter period or a coarser response-time resolution. Monitoring, calculations, saved data and the CSV and JSON formats are unchanged.

### Updating and going back

There is no migration. You can return to v0.5.104 on the same database. Its card can show the same passing figure for very different amounts of observed time. Keep its printed reports together because later pages can lose the monitor and generation time.

The v0.5.104 import guidance still applies. Check the original file and row when correcting a refused entry. An edited monitor can show its saved group. A UptimeRobot list with extra DNS checks can omit row locations. The release guide covers the preview JSON changes and returning to v0.5.103.

If you import the report CSV and update from v0.5.102 or earlier, check your importer first. Since v0.5.103 the CSV includes extra rows. Readers that rely on row positions, a fixed row count or a closed list of sections need updating.

Before going back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## 0.5.104 — 2026-12-27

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

## 0.5.103 — 2026-12-27

A monitor report now shows the time each response-time row really covers, also on days when the clocks change and for shifts that start part way through an hour. The totals are the same as before.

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

There is no migration. Monitors, schedules, alerts, permissions and stored results do not change. This was tested with invented monitors on local databases. It was not tested on a hosted database.

Going back to v0.5.102. This is safe on the same database, without a restore. The report then prints the UTC group start again, and the CSV loses the extra rows. If you changed an importer to need latency_window, change it back first.

The advice for v0.5.102 and v0.5.101 still applies. Before you go back further than v0.5.102, settle every partly applied, failed or half undone review in Past imports. Never put v0.5.100 or an earlier version back on this database.

## 0.5.102 — 2026-12-27

If an import of an Uptime monitor file is cut off, you can now open it again, see what was really saved, and finish or undo it. Later edits by a colleague are kept.

Open Settings › Backup and files › Past imports. For each Uptime file the review shows the rows it processed, the changes it saved, the changes still pending, and any row that needs a decision. In an invented file of 70 rows with 54 changes, a lost connection after 20 rows left 13 saved and 41 pending. The screen showed exactly that after a restart, and the records agreed.
- Continue apply finishes the saved review. You do not upload the file again, and nothing is written twice. New monitors arrive paused.
- If someone edited, removed or took the name of a pending monitor, the review does not continue. Each group of up to 20 rows is saved whole or not at all, so groups before the conflict stay saved.
- Undo pauses what the import added and restores what it changed. It leaves later edits alone and says how many. An undo that was cut off can be continued too.
- To correct one group of paused monitors, filter by it and choose Select only these paused monitors. Hidden earlier selections are then left out.

You decide about a review that failed part way. Uptime does not close it for you.
- Keep the saved part: leave the old review where it is, and preview a file with only the rows that are still missing. The old review stays in the list as failed. There is no button to close it.
- Or choose Undo saved work.

On the command line, batches prints the same counts and the exact command that continues a local file. If the file or the installation changed since your preview, preview again. A digest from v0.5.101 also needs a new preview.

There is no migration, and no setting, alert or permission changes. This was tested with invented paused monitors on local databases, also with the largest file of 500 rows. It was not tested on a hosted database.

Going back to v0.5.101. This is safe on the same database, without a restore. Never rewind the database or apply old files again to go back. First open Past imports in v0.5.102 and settle every review that is partly applied, failed or being undone. Finish it, undo it, or write down its batch ID and what is still pending, because v0.5.101 cannot show this.
- v0.5.101 calls a partly applied review applied. It shows the saved monitors but not the pending rows, and it cannot continue the review.
- Its Undo of a partial review works, but stops after about 20 monitors with the message “The import stopped”. Reload and choose Undo again until the button is gone.
- Do not upload the same file again there. The pending rows would be saved as a second import, and the first review can then no longer continue.
- A review that you leave alone is unchanged when you return to v0.5.102, and can be continued.

The advice for v0.5.101 still applies. Compare reports that include imported UptimeRobot outages, and never put v0.5.100 or an earlier version back on this database.

## 0.5.101 — 2026-12-27

SLA figures from imported UptimeRobot history are now right when your saved files overlap, whichever one you import first. An SLA result that lands exactly on its target now reads Met.

Files that overlap. Two exports often show the same outage. Uptime now counts it once, and only for the time your files show. In an invented example of 85,000 seconds with 85 seconds down, monitor, bulk and service reports give the same answer in either import order. Two faults are gone.
- An outage that was still open when a file was saved counted as down until the end of your report, also over time that a later file shows as healthy. Now it counts to the end of the last file that shows it open. Its recovery time stays unknown.
- A longer file whose events Uptime already knew added nothing, and its longer observed time was lost. Now that time counts. The preview says so, and importing exactly the same file again still adds nothing.

Exactly on the target. 85 seconds lost in 85,000 seconds is exactly 99.9%. Rounding made that read Not met. Uptime now calculates the budget exactly for every monitor and service report, also for its own checks. One millisecond more is still Not met. Time that nobody observed is never counted as up or down.

After the update
- Compare your earlier reports. Figures for a period with an imported outage that was still open can change.
- If you imported a longer file and its observed time is missing, import the original file again. Read the preview first, then apply it. Uptime cannot find that time without the file.
- If a file shows the recovery of an outage that Uptime holds as open, it is still refused whole. Remove the import that holds the open outage, then import the newer file.

There is no migration, and no setting, alert or permission changes. This was tested locally with invented files, not with a real UptimeRobot export or on a hosted database.

Going back. Do not put v0.5.100 or an earlier version back on this database, and do not restore a v0.5.101 archive into one. They can count one outage twice and count healthy time after it as down. The stored rows stay intact, but the reports are wrong. Stay on v0.5.101. The only safe way back is a matching build of v0.5.100 that can read this history. It is not public yet: ask the publisher for it, and stay on v0.5.101 until you have it. It runs on the same database. Never rewind the database or delete history to go back.

Three things to know while that matching build runs.
- It rounds as v0.5.100 did. A result exactly on the target can read Not met, with a budget a tiny fraction below zero. Downtime, unknown time and the number of incidents stay the same.
- It refuses a file that mentions an open outage it already holds, and a longer file with only known events adds no observed time. Keep every original file.
- After you return to v0.5.101, preview each kept file again, read what it would add, and only then apply it.

## 0.5.100 — 2026-12-24

An installation that has run for months stays small enough to work, and its owner can save all of it and bring it back in an empty installation. Please update soon if your history is longer than a few weeks, above all if an agent made some of your checks.

A long history. Checks that an agent made left several records each time, and every minute Uptime read through all of them. Now a finished check that passed is stored in less room after two days, and the record that handed it over is emptied after a day and deleted after 31. In a local test on a database of 2.3 GB, Uptime read 1,700 rows a minute where it had read 340,000, and a day of five agent checks a minute added about half as much as before. Your history, uptime figures, reports and response times read the same, no entry of the agent audit goes, and a request that an agent repeats within 30 days still gets its first answer.

An old database is worked off in small steps, one every five minutes, after the checks and alerts of that minute. With 200,000 finished checks that takes two to three days. The database does not become smaller; the room that comes free is used again. An agent can now ask how large the database is, without counting its rows.

Save and restore a large installation. The console download ends at 2 MiB and rer export at 64 MiB. scripts/backup.mjs saves an installation of any age in pages while checks go on, goes on where it stopped, and restores the file into an empty installation. There is no half restored installation: until the last step the new one shows nothing, checks nothing and refuses new monitors. Restored monitors are paused and alert destinations are off. You can save a restored installation again. docs/data.md has the commands, and says what not to run on a large database.

Limits of that backup.
- Settings, incidents and alerts together may be 8 MiB, about 480 incidents with six alerts each. An installation with more is refused when the backup begins. Use Cloudflare's Time Travel or its SQL export then.
- Your second factor counts for five minutes. A long backup or restore stops then: verify it again and run the same command.
- If something is erased while a backup runs, the file is refused. Save a new one.
- It was tested on local databases, not on a hosted one of that size.

The console restores every backup that it saves. A download of almost 2 MiB was written larger than the console accepted, and was then refused. Files that an earlier version saved are accepted too.

The external check page of one monitor. When an agent changed canaryUrl on a monitor that already had its own page, or removed it, the old page stayed in use. Now the change counts at every location that shared the page, a location with a page of its own keeps it, and the answer names the page that each location asks.

The site says only what Uptime does: several sentences on its pages promised more.

Two migrations, 0127 and 0128, are applied with the update. They add an index and three empty tables and change no record. On a large database the first can take some seconds; if it does not finish, nothing has changed and you can apply it again.

To undo, return the code to v0.5.99 on the same database and keep both migrations. Checks, alerts and agents go on, and v0.5.99 reads the checks that are stored in less room. Three things to know first. Never go back while a restore is under way: finish it, or run abandon. v0.5.99 cannot read a backup in pages, so keep the file for v0.5.100 or note a Time Travel bookmark. And while v0.5.99 runs on this database it refuses to export: come back to v0.5.100 for that. Erasing works in both. Never rewind data or replay checks, approvals or alerts.

## 0.5.99 — 2026-12-23

A company can now move here from UptimeRobot, StatusCake or Better Stack without losing an alarm, and go back again. When a new company's agent asks its first question, the question reaches the owner's Business at once. An owner can also let his own agent in with a key, without a Business. And Uptime no longer gives up on the email that says a site is down. Please update soon.

Look at two things once after the update.
- Who is warned of expiring certificates and domains. Only the contacts and teams named in the alert route of the check are warned, and told of the renewal. A contact that is named only as a fallback is not. To warn somebody, name that contact in the route; it then hears of that monitor's outages too. Checks without a route of their own follow Settings › Alerts › Who is told by default.
- Outages that are open during the update. An email that failed before the update is not sent again. In Settings › Alerts, Sent alerts shows it as Failed or Uncertain: tell those people yourself.

Messages that name monitors, about an alarm nobody took or about a check that fails inside Uptime, go only to an email or Slack contact that hears of every monitor, or else to the owner's sign-in address.

An email about an outage that the mail provider does not take. It had one try. Now Uptime offers it again, after about a minute at first and then with growing pauses, until it is taken or the outage is over. A contact that could not be reached before the end gets one email, "Was down", with both times. It stops when somebody acknowledges the outage and that contact's reminders stop on it, stops the follow-up, pauses the monitor or changes the address. The page of an incident says whether anybody was told, and an agent reads the same. Reminders, reports, tests, drills and Slack messages still get one try.

Two limits to know.
- The message to you that an alarm was not taken goes through the same mail provider as the alarms. In six of nine nights we played with a failing provider, the owner heard neither that an alarm was not taken nor how it ended; the contacts did hear, late. Let a Slack contact hear of every monitor and confirm a drill: it does not depend on the mail provider.
- Do not switch from UptimeRobot while an outage is open. Nobody is told of that outage by Uptime, nor that it is over.
The same "Down" email can also arrive up to three times when the provider gave no clear answer. Resend drops the repeats for 24 hours; we know of no such protection at SendGrid, Cloudflare Email Sending or the RER mail relay.

Your own agent, with a key. On the Agents page, under Your own agent, an owner makes a key for Claude Code, Codex or another agent, for 7, 30 or 90 days. No Business is needed. Look only reads, the private evidence of failed checks included, and is refused every change. Look and work also makes changes, within your agent policy. Without a Business and a policy of your own it does so without asking you, also when it changes who is told of an outage. Uptime shows the key once. Stop ends it at once, Pause holds every agent. Checks that the agent saved are yours and go on running and alarming after you stop the key. No key can bring in data, give access or erase.

The first question of a company's agent. When a call must wait for you, the answer now holds the request that the agent brings to your Business, so you hear of it there. Open Uptime from your Business and answer: that proves who you are, and no email is needed. If you came in another way, Uptime asks for such a proof before your first yes. Requests that wait during the update are closed; the agent asks again.

Imports have a switch. In an installation linked to a Business, that Business can bring records in unless you turn it off. Before, you had to turn it on. Each import still asks you where your rules say so. If you switched it off earlier it stays off. The switch stands on the Agents page, under Records coming in. It does not hold back an import that you run yourself.

Moving in. The guides for UptimeRobot and Better Stack give the order of the switch and the way back. A check you made by hand stays as it is when a list from another product comes in, and the plan names it. StatusCake and Better Stack checks keep more of their settings, and the plan says what is lost in words you can act on. Texts through a text message company need no template any more: choose Text message (to, text) for a webhook.

When Uptime itself stops, it cannot tell you, but a heartbeat service elsewhere can. Name its address in Settings › Alerts, under When Uptime itself stops. An agent can propose one; Uptime calls it only after your yes.

Nobody left out by accident. An alert route now names the hours of the week in which an outage would tell nobody. An outage that began before a maintenance window goes on as usual during it. A contact whose first notice failed still gets its reminders and the all-clear. Certificates and domains about to end stand in the list of monitors and beside the incidents. A job that never got its new check-in address is missed on time, and an agent is told when a job check has no address.

Backups. rer import --journal names a later backup of the same installation. Uptime now refuses an older backup that would bring back something erased since, restores nothing of it, and says which one to use.

Seven migrations, 0120 to 0126, are applied with the update. They add to the database and close the agent requests that wait at that moment. No setting changes. rer is now 0.2.282.

To undo, first tell the people yourself whose "Down" email still waits; v0.5.98 does not send it. Pause the check at an outside service whose address you set in Settings, or give the address as UPTIME_HEARTBEAT_URL. Put alert.name and monitor.name in webhook templates that use alert.title. Own keys do not work in v0.5.98, and its older switch in Settings decides again about imports from your Business. While v0.5.98 runs on this database it refuses to export and to erase; checks, alarms and agents of your Business go on. If you need an export or have to erase somebody, come back to v0.5.99 first. Then return the code to v0.5.98 on the same stores. Never rewind data or replay checks, approvals or deliveries.

## 0.5.98 — 2026-12-23

Uptime no longer gives up on an on-call tool that is down when an outage starts, and it tells you when a contact did not take an alarm. A job's check-in address now survives a pause and every edit. A company can move in from Pingdom, go back and come in again without losing its edits, and an agent can practise the deployment before there is a Cloudflare account. Update soon if an on-call tool or a signed webhook takes your alarms.

An alarm that is not taken. Uptime tried six times in about five minutes and then dropped the alarm. If the tool came back later, nobody was paged and nobody heard why. Now it offers the same alarm again, about every five minutes in the first hour and every fifteen after that, until the tool takes it or the outage is over. It is one alarm with one ID, so nobody is paged twice, and nothing arrives after the outage. You are told in another way: at once if the alarm is refused for good, otherwise about two minutes after the first try, and once more when it is taken or over. That message goes to another email or Slack contact that confirmed a drill, or else to the owner's sign-in address. It needs working email or such a contact. A retry limit of your own still ends the delivery. An alarm that was already waiting when you update keeps the old limit.

Job checks. Pausing a job check ended the address its job calls. After you resumed it, the job's calls were refused and a false "Down" mail followed. The address and key now stay through pause, resume, a new schedule and every other edit. They end only when you replace them, turn the check into another type or delete it. A job check that was paused or edited on an earlier version may already have lost its address: open it, choose Create or replace check-in URL, and give the job the new one. A new job check that runs every few minutes no longer turns Unknown between two calls. Existing checks keep their setting: raise "Unknown after" where you see this.

Moving in from Pingdom again. A second import kept nothing of what you had changed in Uptime. Now names, intervals, alert lists and pauses set in Uptime stay, and the preview lists what changed at Pingdom. To give up an edit for Pingdom's setting, name the check with --replace. Undo names the checks you edited that stop too, before anybody approves it.

The dry run before you switch. It called some outages alerted that Uptime would not have seen, such as a page that answered with the wrong text. It now tries every minute a check could have run, names who would have been told and who would not, and says so when nobody can tell. It counts an outage listed twice once, counts a check that is switched off as silent, and can be told that the old service reached nobody. Only running both services side by side shows everything.

The practice deployment. rer deploy --dry-run printed its whole plan and then ended as an error when something was still missing. It now succeeds and lists what the real deployment needs. A wrong value is still an error, and the real deployment still refuses until everything is there.

Smaller things. The weekly mail says how many checks are paused, and no longer says "all healthy" when most are. Running a paused check by hand, or creating a disposable check that starts at once, is refused with the reason.

There is no migration, and no dependency or setting changes. The update itself sends no mail.

To undo, return the code to v0.5.97 on the same stores. Alarms still being offered then end after ten minutes, and you are not told; look at open outages first. Job addresses that work go on working, but pausing or editing a job check there ends its address again. Kept edits, contacts and history stay. Never rewind data or replay checks, approvals or deliveries.

## 0.5.97 — 2026-12-23

You can now move the end of a quiet window in one act, with no gap in which people are paged. A copy of Uptime on your own computer says plainly when nobody is told and when an outage cannot be confirmed, and it no longer fills the disk. The public pages take a newcomer to a watched site.

Work that takes longer. A planned or running quiet window could only be cancelled and planned again, and a check that failed in between paged people. Change end on the monitor page, or uptime.maintenance.move_end for an agent, now gives the window another end that is still ahead, on every monitor it covers. Its start, monitors and mode stay as they are. The window lists who moved its end, when, and from what to what. If somebody else moved the end first, nothing changes and you see the present end. An agent can lengthen any window it may plan, but it can shorten or cancel only a window that is wholly its own. A window that is over stays over, and a weekly window has no single end to move: plan a one-time window beside it. uptime.maintenance.read now names the monitors that each window covers.

A page that was open before the end moved could put the old end back when it saved something else, such as Pause or Quiet alerts. That no longer happens. Reload pages that were open during the update.

Nobody is told. A copy that runs on your own computer sends no email, yet it listed the owner's email as a contact that hears about outages. With only email contacts, its pages and its answers to an agent now say that nobody is told, and ask for Slack or a webhook. A dry run on such a copy no longer counts a recorded email as an alert. Hosted installations with working email are not affected.

An outage that is never confirmed. With one location, a failure counts as an outage only while the external check still loads there. When the external check fails too, no alert goes out. The monitor page now says so, names the address that does not load, and says where to choose another.

A copy on your own computer. It kept a trace of every request, private check-in addresses included, and could fill the disk within days while it watched. It now keeps none, and the next start removes the old ones. Monitors, results and settings are not touched. The practice demo starts in a checkout that was set up at localhost, and the sign-in and second-factor commands answer at once when an agent runs them.

The public pages. Getting started explains how to leave a copy watching after a restart, how to keep its port, and which steps ask for a second factor. Notifications says where to see how long something was down and who was told. Statements about checks, alert routes and heartbeats that contradicted each other are corrected.

There is no migration, and no dependency or setting changes.

To undo, return the code to v0.5.96 on the same stores. Quiet windows that were moved keep their new end and stay quiet until then, but v0.5.96 cannot move an end and does not show who moved it. There, an agent that lengthened a person's window can also cancel it, and a page opened before a move can put the old end back. A copy on your own computer lists email as a contact again and stores request traces again. Never rewind data or replay checks, approvals or deliveries.

## 0.5.96 — 2026-12-23

An agent can show what Uptime would have done over your old service's outages before you switch. Checks moved in from Pingdom now really run, and such a move can be undone and done again. An update of Uptime no longer mails you about the gap it made itself.

If you moved from Pingdom before, read this first. After the update, checks that an agent brought in from Pingdom earlier start by themselves within a minute. They visit their addresses, and an outage alerts the contacts of every alert route you have already opened. Until now they looked switched on but never ran and stayed Unknown, with no error. A check that a person paused stays paused. A check does not start while the company policy has lapsed, or when its agent, its consent or its sponsor was withdrawn. To keep a check quiet, pause it before you update.

If you undid a Pingdom move before, some of its checks are still switched on. The older undo left every check running that had been edited since the move, and opening an alert route counts as an edit. Its answer called them edited. Some of them start only with this update. Pause by hand the ones you do not want. From this version on, undo pauses every check that the move brought in, keeps its settings, routes and evidence, and marks the edited ones; resume those you want to keep.

What Uptime would have done. uptime.dry_runs.run sets the old service's outages beside Uptime's own record and today's checks and alert rules. It says what Uptime saw, when it would have alerted, and what it cannot tell. An admin or owner can open every case on one page. A dry run opens no incident, tells no one and changes no check or figure. A replay assumes that every location met the same failure for the whole outage, and its alert times can be off by up to one check interval; only running both services side by side shows what Uptime would really have met.

Moving from Pingdom. After an undo you can move again; staging used to be refused for good. Checks of the undone move come back under their own history with alerts held, broughtBack in the preview names them, and checks you kept are left alone. A check you had paused comes back as the new files say. Pingdom history is continued and never counted twice. A maintenance window that Uptime cannot hold no longer refuses the whole move: everything else comes in, and losses names that window and the reason. Its checks run and alert during it until you plan it in Uptime. Applying, undoing and a dry run each stay within the 50 database calls that a free Cloudflare plan allows in one request. An installation that moved from Pingdom can export its archive again; every export was refused after a move.

Checks that cannot run yet say why. A check with a private header, login or body, or a ping check without a location of your own, now arrives paused with the reason, the one thing to do and the name of the file its value belongs in, from Pingdom, UptimeRobot, Better Stack and Site24x7 alike. Uptime neither stores nor shows the value. Nobody is mailed any more about a location that no runner has used. Such checks from an earlier Pingdom move are put right at the next full hour.

After an update. Cloudflare can miss scheduled runs for up to 15 minutes when a deployment writes the schedule again. When runs come again within 20 minutes after an update, the gap is recorded and not sent. A longer gap, one that no update explains, or one that began well before the update is sent as before. schedule in uptime.incidents.list, uptime.monitors.list and uptime.monitors.read has gaps: when nothing was checked in the past seven days, up to five, with from, to and cause. While the schedule stands still after an update, resumesBy says until when to wait; do not deploy again before then. The time of a gap stays Unknown, never up.

Erasing a monitor works while the installation keeps checking. It could be refused every time in a busy installation. A new record of that same monitor still refuses it, and the answer says that nothing was erased and to try again.

Migrations 0118_dry_runs.sql and 0119_pingdom_import_authority.sql are applied with the update. Both only add to the database. No dependency or setting changes and no new kind of grant.

To undo, return the code to v0.5.95 on the same stores and keep the database with both migrations. v0.5.95 mails about every gap again. Checks moved in with a token that has only uptime:import stop running; the others keep running. Export after a Pingdom move is refused again, and v0.5.95 does not accept an archive made after one. Dry runs stay saved but cannot be opened. Never rewind data or replay checks, approvals or deliveries.

## 0.5.95 — 2026-12-22

One call now says what is broken and why. A check that is paused or does not run is never read as healthy, and a notice about slowness no longer shows as an outage.

What an agent can now do. Call uptime.incidents.list with no arguments. Each open incident says what confirmed it in reason, and lampRefused shows when Lamp took no notice from an alert. recovered lists the incidents that passing checks ended in the last 24 hours, with start, end and length. schedule says whether Uptime itself is running, when it last completed a run and what is failing. uptime.monitors.read gives an agent that may change the monitor the address and assertions checked now, in check. Creating a monitor answers with where it is watched from and warns when nobody would hear about an outage. uptime.destinations.propose saves an email address switched off for a person to confirm with a second factor; it needs the grant that changes destinations. uptime.destinations.read shows the answer to the last test. uptime.maintenance.cancel cancels or ends a window this agent planned. uptime.definitions.preview plans a move from another product without creating anything. uptime.reports.read also takes 90d, mtd, qtd, ytd and last-month.

A whole UptimeRobot account can be moved. Port, ping and DNS monitors, certificate reminders, tags and longer timeouts now come across. Importing a file again after this update may show changes and new checks. It has not been tried with a real UptimeRobot export.

When Uptime itself fails. One failing part of the scheduled run, or one broken monitor, no longer stops the rest. After two minutes the owner gets one message, and one more when it works again, at the email and Slack destinations whose recipient confirmed a drill, or else at the sign-in address. While checks do not run, an old result reads Unknown. Public /health gives the last run and the last complete run. Uptime cannot send anything if its schedule never starts or its database is down, so watch those from outside.

Pausing closes the incident. Pausing a monitor now closes its open incident with closedReason monitor_paused. It does not count as recovered, and repeat reminders for it stop. The alert of the outage itself still arrives, through a fallback contact if nobody has accepted it. Nobody is told of the pause. After you resume it and it passes, those who were told of the outage get the recovery. A connected Lamp or Oncall is told nothing at the pause or when a monitor is removed. An incident that a pause made before this update left open closes the same way at the next full hour (UTC), dated at the pause; repeat reminders for it can still arrive until then. The exception is a paused Oncall drill check, whose incident stays open until you resume it and it passes.

Slow notices. Lamp and Oncall take outages only, so Slow notices are no longer sent to them. Saving an email destination without changing its address no longer fails.

No migration, dependency or setting changes, and no new kind of grant. A healthy scheduled run makes one more database call than before, and a run in which something failed up to four more. Nothing needs doing after updating.

To undo, return the code to v0.5.94 on the same stores. An incident that a pause closed, whose monitor has not passed since, shows as open again, without reminders or escalations. One that was resumed and passed shows as recovered. Export and restore keep working. Lamp and Oncall get Slow notices again. A proposed address stays saved and switched off, but switching it on no longer asks for a second factor and agents can test it. Keep the database, revisions, approvals and queues. Never rewind data or replay checks, approvals or deliveries.

## 0.5.94 — 2026-12-22

An error while clearing old records no longer stops your monitoring.

What was wrong. In v0.5.93 and earlier, each scheduled run cleared expired records and looked up the due monitors in a single database transaction. If one clean-up statement failed, the whole run failed. The hosted Worker then checked no monitor and sent no alert that minute, and the same happened every minute until the cause was gone.

What changes. A run now checks the due monitors and sends alerts first, and clears expired records afterwards. If one part of the clean-up fails, the other parts still run and the failing part is tried again every minute. In the same way, a fault in alert drills, runner notices or the weekly healthy digest no longer keeps due alerts from being sent.

You can see a failing clean-up. Open Locations: the Cloudflare Worker row says when clearing expired records started to fail, and names each failing part with its error class. GET /api/runners carries the same in the housekeeping field of the hosted row. The Worker's uptime_scheduler_summary log line is logged as an error and lists the parts in housekeepingFailures. All of these clear at the next successful clean-up.

Nothing to do after updating. An installation stopped by a failing clean-up starts checking again at its first scheduled run. Missed checks are not filled in, so that time stays Unknown. See Check that monitoring is running in the resilient monitoring guide.

A Worker without its owner admission still checks nothing and writes nothing. No migration, dependency, permission or setting changes. A healthy scheduled run makes one more database call than before. A run with a failing clean-up makes at most ten more.

To undo, return the code to v0.5.93 on the same stores. That brings the fault back. Keep the database, revisions, approvals and queues. Never rewind data or replay checks, approvals or deliveries.

## 0.5.93 — 2026-12-22

An agent can now go from a web address to a proven alert, plan maintenance and ask once what is broken.

Alert the owner. uptime.destinations.connect_owner adds the owner's own sign-in address as an email destination, so alerts reach somebody before anyone opens Settings. It takes no address, sends nowhere else and works only for the owner's own agent. If that destination already exists, it is returned as the owner left it. A person still adds any other address, Slack or webhook. Send uptime.destinations.drill, then read latestDrill and proof with uptime.destinations.read. Accepted means only that the mail provider took the message. It is not received until the owner opens the message and confirms the drill.

Plan maintenance. uptime.maintenance.preview and uptime.maintenance.update now describe the window they take, one-off or weekly. A refused window gives its reason, and uptime.maintenance.read shows what was saved.

Ask what is broken. uptime.incidents.list with no arguments returns every open incident the agent can see and why its monitor is in that state. It also lists running monitors that are failing, degraded, recovering, unknown or slow without an incident. uptime.incidents.root_cause records the cause.

Report on a period. uptime.reports.read takes from and to for exact dates, such as a working week, and returns response times at a readable size. Monitor reads show a certificate or domain registration that is about to expire. uptime.visits.read gives sampled real-user figures.

Refusals explain more. An agent that may read a disposable monitor but not remove it now gets owner_removal_required with the reason, instead of not_found. A workspace owner must then remove it. Saving a slow-response policy that would notify nobody returns a warning.

No migration, dependency or new kind of grant is added. Reads use uptime:read, and changes use uptime:operate under company policy. uptime.destinations.connect_owner and uptime.visits.read need the agent of an owner who covers the whole workspace. Only that agent sees linked Lamp and Oncall records in uptime.incidents.list. uptime.incidents.root_cause needs permission to respond to incidents and does not accept API keys. Scoped monitoring keys see a monitor's state without the reasons.

This release includes the v0.5.92 fix for scheduled checks and alerts that stop after someone has used a second factor. If you are updating from v0.5.91 or earlier, read the v0.5.92 notes too. They say how to tell if yours stopped.

To undo, return the code to v0.5.92 on the same stores. An owner inbox already added and saved maintenance windows stay and keep working. The new tools are no longer offered, and uptime.incidents.list again needs monitorId, from and to. Keep the database, revisions, approvals and queues. Never rewind data or replay checks, approvals or deliveries.

## 0.5.92 — 2026-12-22

Update now if anyone has used a second factor on your installation. Scheduled checks and alerts may have stopped without notice.

Who is affected. Any installation of v0.5.0 to v0.5.91 where someone used a second factor, such as an authenticator app, a passkey or a recovery code. About a week after that person signed in, their session expired. The clean-up at the start of each scheduled run then failed and stopped the whole run. From then on the hosted Worker ran no scheduled checks and sent no alerts, reminders or scheduled reports, and nobody was told.

What the update does. It fixes the clean-up. A stopped installation recovers at its first scheduled run after the update. You do not need to edit any data. Missed checks are not filled in afterwards, so that time stays Unknown in history and reports, and an outage during it was not recorded.

How to tell if yours stopped. Before updating, find a monitor that the hosted Worker checks and that is enabled and not paused. If its last check is much older than its interval, scheduled checks have stopped. A stopped monitor does not keep saying it is up. When its last result passes the monitor's Unknown after limit, three minutes by default for a new monitor, its state becomes Unknown. During planned maintenance it shows Maintenance instead. The 24-hour passing figure can still look good for up to a day, because it counts only time with results.

In the console, open Monitors. The line under each monitor's name ends with when it was last checked, such as checked 6d ago. The monitor's own page says No recent result. Waiting for the next check. Settings and Locations do not show the fault, and Locations still says Hosted.

For an agent, call uptime.monitors.list, or uptime.monitors.read for one monitor. Compare current.lastCheckAt, in epoch milliseconds, with definition.intervalMs where enabled is true. current.state is Unknown.

For metrics, read uptime_last_check_timestamp_seconds from GET /api/v1/metrics and compare it with the current time. uptime_monitor_state with state="Unknown" is 1. With format=json, read current.lastCheckAt for each monitor. The scrape itself still succeeds.

Saving a monitor or choosing Run now can start a few due checks on a stopped installation. If you have just done either, wait a few intervals and look again. A private runner can keep checking, so its monitors can look current.

No migration, dependency, permission or setting changes. To undo, return the code to v0.5.91 on the same stores. That brings this fault back. Keep the database, revisions, approvals and queues. Never rewind data or replay checks, approvals or deliveries.

## 0.5.91 — 2026-12-22

An agent that gets a monitor setting wrong is now told. uptime.monitors.create and uptime.monitors.update refuse a field Uptime does not know, save nothing and name the field in the reason. Before this version the unknown field was dropped silently and the call succeeded. An agent that sends extra fields today will start getting refusals. Remove or correct the named field and send the change again with a fresh idempotency key. A value Uptime cannot accept is also refused with its reason, unless that reason would repeat a saved address.

An agent can also see when something is slow. uptime.monitors.list and uptime.monitors.read return the saved slow-response policy in definition.slow. While a Slow event is open, current.slow gives its start and an explanation. Otherwise it is null. The monitor's state does not change, because slow is not an outage.

Only the agent tools changed. The owner API still ignores fields it does not know. API keys behave as before. They cannot save a monitor directly, and a definition file sent with a key already refuses an entry with an unknown field.

No new migrations, permissions or dependencies are required. To undo, return the code to v0.5.90 on the same stores. Keep the database, migrations, revisions, approvals and queues. Saved slow-response policies keep working. Unknown fields sent by an agent are then dropped silently again, and agent reads no longer show the policy or an open Slow event. Never rewind data or replay checks, approvals or deliveries.

## 0.5.90 — 2026-12-20

New Managed project copies use the delivery workflow selected by the controller. Setup uses the pinned Node runtime already supplied by the workflow and installs the project's pinned pnpm locally. Existing copies keep their own workflow. Full verification, private setup inputs and native owner bootstrap are unchanged.

No new migrations or grants are required. To undo this publisher change, stop new builds and retain existing repositories, plans and preparation history. The v0.5.89 caller cannot prepare new builds on this controller. For a serving installation, verify the predecessor and secret inheritance before a code-only return to v0.5.89 on the current stores. Keep migration 0117, check revisions, approvals and queues. Never return to v0.5.88 after a delegated rename or replay checks, approvals or deliveries.

## 0.5.89 — 2026-12-20

An authorized agent can rename a running monitor under company policy without personal step-up. Read the latest revision and pass it as version and expected_revision to uptime.monitors.update with a fresh idempotency key. Send only the new name in definition. Live review, approval, credential protections and Stop still apply. Other fields make this a definition edit with the usual proof requirements.

The edit records its own author and revision. The check keeps its original authority, schedule, active slot, health, heartbeat key and in-flight results. History can show a check finishing on an earlier revision. To change the name back, submit the old name alone against the latest revision with a new key.

Apply additive migration 0117_monitor_names.sql before serving this version. For code undo, pause new admissions, scheduling and delivery, drain handed-off work and stop writers. Keep the current stores, migration ledger, approvals, evidence and queues. Release forward with new delegated renames refused and all operational revision handling retained. Stock v0.5.88 treats renamed rows as new checks and can lose health, change dispatch authority and reject heartbeat keys. Never rewind data or replay checks, decisions or deliveries.

## 0.5.88 — 2026-12-20

An agent sponsored by an authorized owner or admin can save and revise an ordinary public browser flow with enabled set to false under the company’s standard policy. Paused saves use no active slot and start no checks. The company can require review or approval, or block the change.

Pause a running flow separately under live policy. Scheduling stops, but a check already handed off may still finish. Read the new revision before editing. Starting a flow, rewriting a running flow and changing sensitive definitions still require fresh personal proof. Uptime checks both the saved and proposed definitions. The five enabled slots are unchanged.

No new grants or migrations are required. To undo, stop writers and return to v0.5.87 on the same stores. Keep all revisions, approvals, queues and history. Paused edits then require personal proof again. Never rewind data or replay checks, approvals or deliveries.

## 0.5.87 — 2026-12-20

Save and revise paused browser flows even when all five enabled slots are occupied. Catalog previews show saved and enabled totals. Restores leave flows paused. Check location assignments before resuming. Activation and undo compete for the same slots.

The browser flow panel and the flowUsage field in uptime.monitors.list and uptime.monitors.read show recorded attempts and duration for this revision, for checks due in the last 24 hours. Retries count separately. These figures do not establish billing. An attempt already handed to a runner may finish after a pause.

Agent edits respect current company policy and native access at the write. Flow changes require fresh personal proof. No new grants or migrations are required.

For undo, stop writers and keep the current stores, revisions, approvals and delivery history. Publish forward with the earlier presentation while retaining active-only capacity checks, assignment and authority safeguards and large-inventory support. Stock v0.5.86 can block edits when more than five flows are saved. Never rewind the database or replay work.

## 0.5.86 — 2026-12-20

Agents can manage more than 500 monitors and page through the monitors, redacted definitions, revisions and retained attempts they may read. Pass each nextCursor back as cursor until it is null. UTC history windows still use nextOffset. A late HTTP 200 leaves earlier gaps Unknown.

For a paused public HTTP check, supply name, url and enabled set to false. Native defaults now receive the same policy decision as explicit settings. Omitting enabled still starts checks. Existing approval holds, Stop, scheduling, browser and archive safeguards still apply. No new grants or migrations are required.

Vite moves to 8.2.6 and Babel's semver 6 dependencies move to 6.3.2. The rer pin stays at 0.2.257.

For undo, stop writers and keep the same stores, migrations, approvals and delivery history. Above 500 monitors, use a forward patch restoring the prior admission and agent behavior while keeping this release's whole-archive validation and transfer bounds. Stock v0.5.85 rejects larger archives. Never trim records, restore an older snapshot or replay checks or deliveries.

## 0.5.85 — 2026-12-20

Support agents with read access to a monitor can call `uptime.monitors.history` with its ID and a UTC interval of up to 24 hours. It returns scheduled attempts, recorded timeouts, incident and recovery confirmations, maintenance, pauses and gaps. Coverage starts at completion. A late result cannot fill an earlier gap. Missing evidence stays Unknown. These records establish neither individual impact nor subscriber receipt.

No migration or new grant is required. To undo, return the Worker to v0.5.84 on the same database. Keep the migrations, checks and delivery history. The previous history tool can ignore interval bounds, so use only its recent-history form after rollback.

## 0.5.84 — 2026-12-19

An owner agent with unrestricted monitor access can follow a new signed alert and its recovery to the same Lamp incident. Uptime shows the last attempt and next retry time. Lamp still owns component mapping and subscriber delivery reports.

No migration. Update the Worker and runner together. See docs/lamp-handoff.md for setup. To return to v0.5.83, restore both together and retain the current database, migrations and attempt history. Never replay accepted or uncertain sends.

## 0.5.83 — 2026-12-19

A location is no longer handed a part of an agent-managed monitor's check that it cannot take: a regional part after its region binding lapsed, it moved, or it was bound to another region, or any part once a pause began during that check. In 0.5.82 every poll from such a location admitted that part again through the agent's policy, reserving usage each time, and the location's other agent-managed monitors were not checked until that check's lease ended. A part that was handed over but not taken also no longer holds back the location's other agent-managed checks.

The built-in Cloudflare Worker runner no longer emails the owner "Uptime runner contact is stale" when its own contact lapses, for example across a deploy or a skipped Cron minute: there is no host to review. Its last contact stays on the runner list (`GET /api/runners`, `hosted` and `lastContactAt`) for whoever manages the installation, and checks that did not run still count as missed and open incidents as before. Private runners keep the notice unchanged.

If Uptime emailed you "Uptime runner contact is stale" about its built-in hosted runner, usually shortly after an upgrade, that was a fault in Uptime, not in your installation, and nothing needs doing. This release fixes it.

Known, not fixed here: while a private runner you assigned stays out of contact after its stale notice was accepted, the stale check still wakes the watch every minute until the notice's repeat window ends. It sends no duplicate notice, but repeats the watch's reads and notification dispatch each minute, as in earlier versions.

This release adds no migration and changes no table. The way back to v0.5.82 is a Worker rollback: v0.5.82 runs on the same database. The upgrade to v0.5.82 added migration `0116_region_probes.sql`, which is additive; returning to v0.5.81 or earlier still needs the matched copy of that Worker and its data taken before the v0.5.82 upgrade.

## 0.5.82 — 2026-12-18

Hosted Uptime now checks public HTTP and keyword monitors from North America, Europe and Asia-Pacific itself, with nothing to run. This corrects v0.5.80, which said regional checks need machines you run: on a hosted installation they no longer do for these three regions. A region with no verified location of yours is checked from a Cloudflare Durable Object created in that region, which measures the Cloudflare data center it ran in with every check. The result is accepted only from a data center in that region and records it, for example Europe · Cloudflare LHR (`placement.colo` in the evidence). A result from outside its region, with no data center, or that does not return in time is refused, so the region reads Unknown, never Healthy, it recovers no incident, and its next check starts in a new object. That check records why, unless even the refusal comes back after the check's acceptance window: the check then reads as interrupted, with no result. Manual Run and monitors whose other regions use your locations are checked the same way. A verified location you bound to the region still comes first, and pausing a monitor keeps its bound location.

These checks leave from Cloudflare's shared addresses, which cannot be bound or allowlisted: the measured data center, not an address, is the proof. All three regions run in the installation's one Cloudflare account, so they are separate vantages, not independent providers, and a monitor with one region still needs the external check to confirm a failure. North America, Europe and Asia-Pacific are the only regions, for locations you bind too, and Asia-Pacific here does not include Oceania. To check from South America, Africa, the Middle East or Oceania, from a fixed address or from a private network, run a location there and choose it as a location, not a region. Local installations have no regions of their own. Each regional check is one Durable Object request.

The Worker gains the Durable Object class `RegionProbe` and migration `0116_region_probes.sql`, which is additive. Deploy them together with `rer deploy`, which applies the migration before it uploads the Worker and creates the Durable Object namespace. The Worker and its data move together, and v0.5.81 cannot run on the migrated database: its archive export and restore refuse the table it does not know (`Archive unclassified table: region_probes`), and it refuses every result of a monitor saved with these regions, so those monitors turn Unknown once their earlier evidence ages. The only way back is the matched copy of the v0.5.81 Worker and its data taken before the upgrade, restored together; rolling back the Worker version alone, or deploying v0.5.81 code over the migrated database, is not a way back.

## 0.5.81 — 2026-12-17

This release repairs notification delivery after interrupted or conflicting history. It adds no feature and no migration. A retry that v0.5.77 or v0.5.79 left after a 429 keeps its stored deadline, is sent once, and no longer holds up later alerts for the same contact. Held deliveries beyond the first twenty in a backlog are released before their lease passes instead of expiring charged and unsent. Conflicting delivery history is kept rather than overwritten, and an attempt is charged only when its history is consistent.

A recovery whose opening alert was erased and whose delivery has not started is now settled as rejected with the code `recovery_opening_missing`; it no longer stays queued or keeps waking the dispatcher. A signed webhook retry or an incident email that finishes while the Worker clock runs behind the database clock no longer records a finish before its start: the finish and the retry deadline move by the lead the start has, so the retry stays due and Retry-After still holds. Such a retry can run later than on v0.5.79 by up to that clock lag. A Slack, unsigned, test or drill webhook that finishes behind the database clock can still record a finish before its start, which makes a later archive export fail, as on v0.5.79.

## 0.5.80 — 2026-12-17

Browser journeys can run every 2 minutes (the floor was 5) under a shared hard 45 second whole-run deadline, and a `goto` step can state the final response its page must answer, such as 200–299 and then 200–499, so a journey visiting two pages in one session needs no content outcome. The first failing page stops the run. A page that states its status may use what is left of the one shared deadline, and such a journey is one whole run that never retries; the other limits are unchanged. Any step and the whole journey can also carry a time budget: a late step or journey fails with the time it took, and the Worker refuses a pass that broke a budget, so a runner older than this release cannot report a budgeted journey (its part reads Unknown until updated).

A monitor can confirm by a combined alarm in place of consecutive failed checks: at least N failed scheduled runs in each of M consecutive clock-aligned periods (`alarm`, for example two in each of three 300 second periods; a rule the alarm's 96-run record could not hold is refused when saved). A scheduled run counts once however many probes, attempts or steps it had; manual checks, slow passes and runs with missing evidence never count; recovery is the usual complete healthy runs. Monitors with no alarm are unchanged. The monitor page edits it.

Public HTTP and keyword monitors can check from managed regions (North America, Europe, Asia-Pacific), and three monitors can watch one address from the three. A region is chosen only from an operator's binding of a location to a region, network and egress addresses (Locations › Bind region), verified on every signed contact from a bound address. Names, what a runner reports and the edge's reading of where it connects from select nothing; unbound, silent, relocated, altered or re-bound capacity refuses the save or reads Unknown with its reason, and never recovers an incident. Runners now sign their claims; update and restart runners with the Worker, or their regions read Unknown. Uptime supplies no regional machines. Migration 0115 is additive.

## 0.5.79 — 2026-12-16

When you erase a primary alert destination, Uptime now removes queued recovery notices for the backup if erasure removes all their opening alerts and delivery has yet to start. Incident, dependency and slow-response recoveries all require a matching opening alert that the same contact accepted. Acceptance does not prove delivery.

Erasing the primary can also remove a backup’s queued recovery even if the backup accepted the fallback alert. Erasure leaves a delivery already on hold in place. If its reservation is released before sending and its opening alert is gone, the recovery can stay queued. Unmatched recoveries left by earlier erasures can also stay queued and keep waking the dispatcher. Uptime blocks those recoveries from sending.

During maintenance, a failed lookup still uses an attempt and a long window can exhaust retries. A fast runner clock near a window boundary can leave delivery uncertain. A notice already starting within about a tenth of a second of the acknowledgement may still send. Suspension can extend that interval.

Update the Worker and runners together. Older runners cannot start new incident deliveries through the updated Worker. Before changing versions, stop writers and preserve a matched copy of the code and data. Keep later work separately. Returning to an earlier copy also returns to its delivery history. Reconcile uncertain sends before resuming delivery.

There are no new migrations since v0.5.78. The earlier upgrade from v0.5.73 added migration `0114_drill_record.sql`. The deployment kit cannot put v0.5.73 back across that change.

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Record this environment’s serving Worker version ID and signed source before upgrading. For v0.5.78, the source is `04c4ec24dab24062fa554a8a2d81ac1d34f14ca9`. Match the serving Worker to the completed receipt and compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the pre-upgrade record. Both matches are necessary but cannot prove secret inheritance.

Stop on any mismatch, missing proof, changed settings or incomplete operation. Keep the serving Worker, D1, queues and current settings in place. Preserve the receipt, journal and private backups. Do not redeploy an old build, detach consumers manually or reconstruct a receipt.

## 0.5.78 — 2026-12-16

Uptime now rechecks queued incident alerts when a maintenance window starts. Both triggers and recoveries wait during maintenance. After the window ends, an opening alert needs fresh failure evidence for the same incident. A recovery needs a matching record of acceptance for the opening alert. Acceptance does not prove delivery.

Temporary webhook address lookup failures can retry within the original retry window. A failed lookup still uses an attempt if maintenance starts during the lookup. A long window can exhaust the time left to retry. Delivery permission now survives an ordinary minute boundary. If a runner’s clock is ahead near a maintenance boundary, it may still decline to send and leave the outcome uncertain.

A notice already starting within about a tenth of a second of the acknowledgement may still send. In two synthetic tests, requests started 60 ms and 126 ms after Uptime acknowledged maintenance. Suspension can extend that interval. There is no fixed upper bound.

Update the Worker and runners together. Older runners cannot start new incident deliveries through the updated Worker. Before changing versions, stop writers and preserve a matched copy of the code and data. Keep later work separately. Returning to an earlier copy also returns to its delivery history. Reconcile uncertain sends before resuming delivery.

There are no new migrations since v0.5.77. The earlier upgrade from v0.5.73 added migration `0114_drill_record.sql`. The deployment kit cannot put v0.5.73 back across that change.

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Record this environment’s serving Worker version ID and signed source before upgrading. For v0.5.77, the source is `e3e7d7c7c72d1de78742da5a3154c67a96d4b3a0`. Match the serving Worker to the completed receipt and compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the pre-upgrade record. Both matches are necessary but cannot prove secret inheritance.

Stop on any mismatch, missing proof, changed settings or incomplete operation. Keep the serving Worker, D1, queues and current settings in place. Preserve the receipt, journal and private backups. Do not redeploy an old build, detach consumers manually or reconstruct a receipt.

## 0.5.77 — 2026-12-14

Incident detail (`GET /api/v1/incidents/{id}`) now returns `durationSeconds` using the same timestamps as the incident list. The clock starts at confirmation and stops at machine recovery. Until then, elapsed time continues to grow even if a responder acknowledges or resolves the incident. Fractional seconds are preserved.

In v0.5.76, `RELEASE.md` and `RELEASE.json` listed an older version of rer. The build used the version pinned in `package.json` and `pnpm-lock.yaml`. This correction leaves that dependency unchanged.

There are no new migrations since v0.5.76. The earlier upgrade from v0.5.73 added migration `0114_drill_record.sql`. The deployment kit cannot put v0.5.73 back across that change.

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Record this environment’s serving Worker version ID and signed source before upgrading. For v0.5.76, the source is `8df8f492e1d99fbab6553a80d80f27974b15f35d`. Match the serving Worker to the completed receipt and compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the pre-upgrade record. Both matches are necessary but cannot prove secret inheritance.

Stop on any mismatch, missing proof, changed settings or incomplete operation. Keep the serving Worker, D1, queues and current settings in place. Preserve the receipt, journal and private backups. Do not redeploy an old build, detach consumers manually or reconstruct a receipt.

## 0.5.76 — 2026-12-13

Paired agents with `uptime:read` can now find incidents that overlap a time range for one visible monitor. Call `uptime.incidents.list` with the visible `monitorId` and two epoch millisecond bounds, `from` and `to`. Pass `nextCursor` as `cursor` with the same caller, monitor and bounds. Keep restored history separate from local observations.

Pass a listed `triggerId` as `id` to `uptime.incidents.read`. Its `transport` section shows up to 100 trigger and recovery jobs. Check `truncated` and use `acceptance.at` for local acceptance. Match `destinationRef` within the incident to the first retained Oncall acknowledgment for that credential version. The return can belong to a reminder. Missing evidence stays unknown. Neither acceptance nor a return proves delivery or a human response.

When an owner erases a monitor or destination, Uptime now redacts directly linked agent approvals and saved results in the same transaction. A stale approval cannot apply the erased change. This protection applies to future erasures only. Creator disposal still keeps surviving comments and edits on the private receipt under the original authorization rules.

There are no new migrations since v0.5.75. A return to that version would remove these reads and the new erasure protection. It cannot restore erased data. The earlier upgrade from v0.5.73 added migration `0114_drill_record.sql`. The deployment kit cannot put v0.5.73 back across that change.

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Record this environment’s serving Worker version ID and signed source before upgrading. For v0.5.75, the source is `cb880e91a959d9d2618ce3350efa18533d0578b8`. Match the serving Worker to the completed receipt and compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the pre-upgrade record. Both matches are necessary but cannot prove secret inheritance.

Stop on any mismatch, missing proof, changed settings or incomplete operation. Keep the serving Worker, D1, queues and current settings in place. Preserve the receipt, journal and private backups. Do not redeploy an old build, detach consumers manually or reconstruct a receipt.

## 0.5.75 — 2026-12-12

The creator can remove a paused, recovered Oncall drill after acknowledging the incident and adding notes. Uptime verifies ownership of the incident work and each comment independently. Shared work stays protected. This also covers existing drills from v0.5.73 while the original decisions and call results are available.

After a direct `disposable_in_use` refusal, confirm `uptime.drills.inspect` shows `recovered` and both jobs show `accepted`. Check the paused revision with `uptime.monitors.read`. Retry `uptime.monitors.dispose` with that revision as `version`, the same monitor `id` and the original `idempotency_key`. Leave any retired route closed.

Keep the returned `receiptId`. Call `uptime.drills.inspect` with just `receipt_id` set to that value to read your retained comments and edits under current authorization. Migration `0114_drill_record.sql` adds private note storage to the local disposal receipt. Notes stay out of the portable receipt and audit.

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Record this environment’s serving Worker version ID and signed source before upgrading. For v0.5.73, the source is `ed6d2cac098707621e55c3807ac0f8049a7c6daf`. Match the serving Worker to the completed receipt and compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the pre-upgrade record. Both matches are necessary but cannot prove secret inheritance.

Stop on any mismatch, missing proof, changed settings or incomplete operation. Keep the serving Worker and current settings. Preserve the receipt, journal and private backups. Do not redeploy an old build, detach consumers manually or reconstruct a receipt.

## 0.5.73 — 2026-12-12

A hosted website check can repeat one transient DNS query within its original timeout and request budget. It keeps the other address family's answer, validates both families, and fetches the target before recording the result.

This release adds no database migrations.

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Record this environment’s serving Worker version ID and signed source before upgrading. For v0.5.72, the source is `88ee61cde5a8c2be6075f725e3753f0306576dec`. Match the serving Worker to the completed receipt and compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the pre-upgrade record. Both matches are necessary but cannot prove secret inheritance.

Stop on any mismatch, missing proof, changed settings or incomplete operation. Keep the serving Worker and current settings. Preserve the receipt, journal and private backups. Do not redeploy an old build, detach consumers manually or reconstruct a receipt.

## 0.5.72 — 2026-12-12

Named-environment deployments reuse the owner saved for that environment. Owner identity and installer credentials remain isolated between environments. Interrupted grouped migrations resume through the normal deployment lifecycle.

This release adds no database migrations.

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Record this environment’s serving Worker version ID and signed source before upgrading. For v0.5.71, the source is `d8df6b778e35f5a3b1458f9d85d4aa0002b6ebdf`. Match the serving Worker to the completed receipt and compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the pre-upgrade record. Both matches are necessary but cannot prove secret inheritance.

Stop on any mismatch, missing proof, changed settings or incomplete operation. Keep the serving Worker and current settings. Preserve the receipt, journal and private backups. Do not redeploy an old build, detach consumers manually or reconstruct a receipt.

## 0.5.71 — 2026-12-11

Hosted one-minute checks run through installation-owned queues, with a separate request budget for each monitor. Eligible agent-created checks can start without waiting for an unrelated monitor's admission, while still applying their standing policy and usage limits.

This release adds no database migrations.

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Record this environment’s serving Worker version ID and signed source before upgrading. For v0.5.70, the source is `6d585148247b0e0b1697ab93c91d107d4aa30a37`. Match the serving Worker to the completed receipt and compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the pre-upgrade record. Both matches are necessary but cannot prove secret inheritance.

Stop on any mismatch, missing proof, changed settings or incomplete operation. Keep the serving Worker and current settings. Preserve the receipt, journal and private backups. Do not redeploy an old build, detach consumers manually or reconstruct a receipt.

## 0.5.70 — 2026-12-11

Hosted one-minute checks start as capacity becomes available. A late claim uses the current due minute and records earlier missed coverage. The scheduler summary reports the handoff's due-through time, the old and committed next due times, and claim or D1 failure codes.

This release adds no migrations. Signed v0.5.69 can be restored on the same database and settings.

## 0.5.69 — 2026-12-11

Overlapping hosted checks leave an in-progress handoff with the invocation that can finish it. Uptime logs one scheduler summary per cron invocation, including check timing, claim outcomes, and D1 binding time. The owner deployment enables Workers custom logs.

This release adds no migrations. Signed v0.5.68 can be restored on the same database and settings.

## 0.5.68 — 2026-12-11

A Business can retire one Uptime access grant with app.revoke_access. Once Uptime confirms retirement, the grant can no longer read monitors. Other valid grants keep their access.

Apply 0113_agent_access_revocations.sql on the existing D1 before serving this version. Keep D1 and its migration ledger across upgrades. For put-back to signed v0.5.67, close Business bearer access before switching Workers and keep it closed until every outstanding denial expires or a supporting Worker is serving with those denials. Follow the restore procedure in OPERATIONS.md.

## 0.5.67 — 2026-12-11

- Reduce database requests for agent-created checks so concurrent hosted monitors can keep their scheduled cadence under the D1 invocation limit.
- No database migration. The signed v0.5.66 release is the put-back on the same database and settings.

## 0.5.66 — 2026-12-10

- Show when a hosted website monitor is waiting for its first check. Keep New monitor as the main action on that screen.
- Keep the company name in the monitor editor and open the form directly when the hosted installation cannot discover checks from a website.
- No database migration. The signed v0.5.65 release is the put-back on the same database and settings.

## 0.5.65 — 2026-12-10

- Keep agent-created Worker checks on the Cron minute grid so a late start does not skip the next scheduled minute.
- Base the freshness default for new HTTP monitors on their check interval. Saved freshness settings still apply. Interrupted checks remain visible in history, and a passing scheduled check restores Healthy state.
- No database migration. The signed v0.5.64 release is the put-back on the same database and settings.

## 0.5.64 — 2026-12-10

- The company deployment guide shows how to deploy Uptime with the owner and company answers in a private JSON file, keep relay settings and owner-only mail in the deploy environment file, then pair the serving Worker with the Business without a rebuild or D1 migration.

This is a documentation release with no migrations. The signed v0.5.63 release is the put-back on the same D1 and installation settings. Use host rer 0.2.227 for the documented first deploy and trust-only pairing. The seed still pins rer 0.2.220.

## 0.5.63 — 2026-12-10

- Uptime keeps checking a monitor that a company's agent made after one of its scheduled checks is refused. Such a monitor's check is handed to its runner once per due time. When that handoff was refused (the Business's agent policy renewed late, the agent's minute of door calls spent, a busy database), the due time stayed put and the spent handoff came back every minute, so the monitor was never checked again until someone paused and resumed or edited it; a manual check did not restart it. This was so since 0.5.0. The next run now hands over again a check that was not taken, and a check that was taken is never sent twice. A monitor already stuck this way is checked again at the first scheduled run after this update.
- A deploy keeps the settings Uptime reads. `deploy.json` declares `LAMP_INTAKE_ORIGIN`, `UPTIME_TIME_ZONE`, `ONCALL_HANDOFF_URL` and `UPTIME_DECLARED_HEARTBEATS`, so rer no longer says it leaves them out, and the deploy now binds `UPTIME_TIME_ZONE`, which 0.5.62's deploy never passed to the Worker, even when a checkout declared it. A company checkout that declared `LAMP_INTAKE_ORIGIN` and `UPTIME_TIME_ZONE` itself updates over that commit without a conflict and can drop it.
- `rer deploy --answers answers.json` works, as the set-up skill says: the deploy takes the owner's email and name, `BUSINESS_NAME`, `UPTIME_FIRST_RUN` and `UPTIME_START_URL` from the answers. Deployment settings (mail, `LAMP_INTAKE_ORIGIN` and the like) still go in `--env-file`.

Deploy with rer 0.2.220. This release adds no migrations. Before upgrading from v0.5.62, record the serving Worker and take a D1 restore point. For put-back, return the Worker to signed v0.5.62 on the same D1 and installation settings: nothing stored changes, and a later full deploy of 0.5.62 leaves `UPTIME_TIME_ZONE` unbound again.

## 0.5.62 — 2026-12-10

- A company's manager can join Uptime's alerts to the company's own Lamp with no owner second factor, and a deploy can set the installation's time zone. The owner's Business agent adds the Lamp address with the new agent tool `uptime.destinations.connect_lamp`: only a new webhook, only a Lamp intake address on the origin the deploy names in `LAMP_INTAKE_ORIGIN`, only in Uptime's default signed JSON, and the audit records the exemption against the agent. Every other destination, a later change, rotation or erasure, and another person's agent still need the owner's fresh second factor (refused `lamp_address_required` or `owner_agent_required` at the tool). Lamp 1.11.81's `lamp.alerts.connect_uptime` makes the address. The saved agent summary names only the Lamp origin, so the address's key stays in Uptime's sealed credentials. The new optional deploy setting `UPTIME_TIME_ZONE` (an IANA name such as `Australia/Brisbane`) is the installation's notification time zone from the start; the first console visit no longer replaces it with the browser's zone, and an owner or admin can still save another.

Deploy with rer 0.2.220. This release adds no migrations. Before upgrading from v0.5.61, record the serving Worker and take a D1 restore point. For put-back, return the Worker to signed v0.5.61 on the same D1 and installation settings: a Lamp destination the agent added stays and keeps sending, and without `UPTIME_TIME_ZONE` support the zone falls back to a saved choice, else UTC until the next owner console visit.

## 0.5.61 — 2026-12-10

- A manager's agent can read every monitor's seven-day report in a row without overloading Uptime's database. Reports took each period's coverage and response times by rebuilding every stored check from its evidence, about 150 D1 rows per check, and the agent door ran every read tool twice: reading nine one-minute monitors' seven-day reports read about 27 million rows and D1 refused requests as overloaded, /health included. Reports now take them from the availability record each check already stores (the console overview reads the same records): a seven-day report reads under 100 rows and a 30-day report under 200, and every answer is the same as before. Each agent-door read reads once, and `resources/read` serves the record it classified, so the monitor uptime and response-time resources are no longer refused `resource_changed`.

Deploy with rer 0.2.220. This release adds no migrations. Before upgrading from v0.5.60, record the serving Worker and take a D1 restore point. For put-back, return the Worker to signed v0.5.60 on the same D1 and installation settings: nothing stored changes.

## 0.5.60 — 2026-12-10

- Monitor reports read each stored check once. On an installation with a few thousand stored checks per monitor, a 24-hour report read about 8 million D1 rows and a 7- or 30-day report about 38 million, enough for D1 to refuse the next requests as overloaded; the same reports now read about 220,000 and 640,000 rows and give the same answers. A report's period reads now run one after another. When D1 still refuses a request as overloaded (code 7429), Uptime answers 503 `d1_overloaded` with `retry_after` 20 seconds and a matching Retry-After header at the agent door, the public request limiter, the API and the owner-admission check every request makes, instead of `agent_door_unavailable` or "Configuration unavailable: DB owner admission". An agent tool that meets it is refused `d1_overloaded`.

Deploy with rer 0.2.220. This release adds no migrations. Before upgrading from v0.5.59, record the serving Worker and take a D1 restore point. For put-back, return the Worker to signed v0.5.59 on the same D1 and installation settings: nothing stored changes.

## 0.5.59 — 2026-12-08

- A Pingdom company move now needs its own `uptime:import` scope and the owner's Business import door, checked at every step and write; undo, which brings nothing in, needs only the scope. `uptime:operate` no longer reaches it, so a Business can let its agents operate Uptime under its policy while imports stay off. A token that carries only `uptime:operate` is refused `insufficient_scope` at the move; with the door off the move answers `import_disabled`.
- An owner who has completed second-factor verification can issue an expiring credential to add staff notes to open incidents on one selected monitor. If a reply is lost, the responder can read the incident and match the saved note to its credential and original request key. Staff can see the note and its activity entry in the incident. Acknowledging a drill incident now leaves ordinary incidents and their reminders alone, even when the monitors share a service or group.
- Every agent note add requires an open incident. This applies to Business-consented agents, native responders and installer-issued responders. An acknowledged incident can still be open.
- The agent door now accepts Business bearers that live up to 24 hours. Stop, a lost owner or sponsor, revoked consent and every policy change still end a day-long bearer on its next request.
- The retained evidence under `docs/evidence` (71.9 MiB of screenshots and fixtures; git history keeps it) left the committed source, which is now under rer's 96 MiB isolated-deploy limit, so a plain deploy takes the isolated route on our hosting. The source folder `src/domain/credentials` is now `src/domain/api-keys`: the isolated build never copies a folder named like a secret file, so the old name left it out. Nothing else changed in it. The Pingdom company test reads its expected losses from `tests/fixtures/pingdom-company.expected.json`.

Deploy with rer 0.2.210. Record the serving Worker, D1 identity and restore point before applying `0111_agent_note_origin.sql` and `0112_installer_note_grants.sql`. For put-back, pause responders, keep their pending request keys, and return the Worker to signed v0.5.58 on the same D1 with 0111 and 0112 retained. Preserve the migration ledger, credentials, comments and timeline. While signed v0.5.58 serves with 0111 and 0112 retained, hold people erasure, archive export and restore, and responder work until forward recovery. While serving v0.5.58, give each drill its own service and leave its group empty. After rolling forward, read the original note before retrying a pending request. The agent door now accepts Business bearers that live up to 24 hours and advertises that limit as `bearer_max_lifetime_seconds` in its resource metadata; Stop and policy changes still stop a day-long bearer on its next request, so nothing needs reissuing early. Before returning to an earlier release, remove the door's adoption time from the stored policy with `UPDATE agent_door_state SET envelope=json_remove(envelope,'$.adopted_at') WHERE id=1`, or have the Business adopt a new policy sequence straight after the put-back: the earlier Worker refuses a same-sequence renewal of a policy that carries it.

## 0.5.58 — 2026-12-04

- A Business manager can bind a paused, creator-managed HTTP monitor to an isolated Oncall drill route. Scheduled failure and recovery update the same suppressed alert. The creator and the Oncall manager can inspect delivery receipts and retry interrupted operations. Ordinary scheduled service reports exclude isolated drill monitors and their incidents. If an ordinary report already includes the monitor, Uptime preserves that report and refuses drill preparation.

Deploy with rer 0.2.190. Before upgrading from v0.5.57, record the serving Worker and take a D1 restore point. Migration 0108_monitor_drills.sql records installation-local sender custody and delivery jobs. Migration 0109_drill_report_membership.sql checks monitor membership when Uptime saves an ordinary report. Before a Worker put-back, have the original creator pause the monitor, the original Oncall manager retire the route, and the original creator dispose of the monitor. Preserve D1, its migration ledger and installation secrets. With 0108 and 0109 retained, v0.5.57 serves ordinary monitor reads and refuses product archive export and restore. Keep signed v0.5.58 available for forward recovery, archive access and outstanding drill cleanup.

## 0.5.57 — 2026-12-04

- Uptime checks monitor dependencies when an import is applied or undone through the owner or Business import door. A monitor can refer to another monitor created in the same batch. If a referenced monitor is missing, Uptime refuses the batch before it changes monitor definitions or import history.

Deploy with rer 0.2.190. This release adds no migrations. Before upgrading from v0.5.56, record the serving Worker version and take a D1 restore point. To roll back, redeploy v0.5.56 with the same D1 and installation settings. Retain migrations 0106 and 0107 and their custody records. Keep imports paused on v0.5.56 until the repaired version is installed again.

## 0.5.56 — 2026-12-04

- Business managers can create a paused public HTTP check under the installation’s agent policy. The creating manager can isolate its route, observe a scheduled failure and recovery, then pause and dispose of the check. Cleanup preserves shared custody and returns the erasure receipt, table counts and completion time. It requires the original installation, owner, agent, client and consent. Disconnect stops new exchanges. An issued bearer can remain usable until signed expiry unless revocation reaches Uptime.

Deploy with rer 0.2.190. Migrations 0106 and 0107 add installation-local creator grants, custody fences and receipt bindings. Keep a D1 restore point before upgrading. On same-D1 put-back to v0.5.55, retain these tables. Grants and receipt witnesses are dormant, completed erasure persists, and product archive and restore are unavailable until roll-forward. Dropping the tables loses ownership evidence. Product archives exclude it.

## 0.5.55 — 2026-12-04

- Paired Business installations can verify their active owner through Run Edit Run's signed owner-status request after the owner completes setup.

Deploy with rer 0.2.190. This release adds no migrations. To roll back, redeploy v0.5.54 with the same database and deployment settings.

## 0.5.54 — 2026-12-03

- Owner deploys carry the optional Business pairing and import-door settings from the deploy environment file or saved deployment settings. Dry runs list the supplied binding names and withhold their values.

Deploy with rer 0.2.190. This release adds no migrations. To roll back, redeploy v0.5.53 with the same database.

## 0.5.53 — 2026-12-03

- Uptime verifies its managed relay after the installation owner signs in with a verified identity or an emailed sign-in link.

Back up D1 and apply migrations/0105_owner_mailboxes.sql before starting Uptime v0.5.53 with rer 0.2.189. To roll back, redeploy v0.5.52 with the existing database and deployment settings.

## 0.5.52 — 2026-12-03

### Fixed

- The hosted Cloudflare Worker judges heartbeat monitors itself, with no outbound request: Up on a check-in inside the expected period plus grace, Down and alerted after it, unjudged while paused. A heartbeat is assignable to the Worker and goes to it by default unless a private runner has reported in, never to a runner that has never reported. A heartbeat takes no external check.

## 0.5.51 — 2026-12-03

- Owner-mail smoke can verify a receipt from the managed relay by sending one test message to the verified installation owner.

## 0.5.50 — 2026-12-04

### Added

- Optional deploy setting `LAMP_INTAKE_ORIGIN` names the company's own Lamp by the exact origin of its public page host. While the owner has no second factor enrolled, the owner can add that Lamp's **Connect Uptime** address as a webhook destination in the default signed JSON without one, recorded in the audit trail. A factorless owner was refused (403 `fresh_second_factor_required`), so no agent could connect Uptime's alerts to Lamp. Any other URL or format, a change, rotation or erasure of the destination, an admin or member, and the same save once a factor is enrolled still ask for a fresh second factor.

### Upgrading from 0.5.49

- No database migration. To roll back, redeploy 0.5.49.

## 0.5.49 — 2026-12-03

### Fixed

- A Pingdom company move no longer stops when Pingdom refuses the read key's `GET /maintenance` (HTTP 403). Save that error response as the `/maintenance` file; the preview names maintenance windows as unknown and the rest of the move proceeds.
- A Pingdom company move can land in an installation that already runs monitors. A Pingdom check that a local monitor already watches (same URL, or host and port, and protocol) arrives paused, and the preview names it with the local monitor it matches.

### Added

- Optional deploy setting `UPTIME_DECLARED_HEARTBEATS` names heartbeat monitors by exact name. While the owner has no second factor enrolled, the owner can issue such a monitor's heartbeat key without one, recorded in the audit trail. Every other step-up action, and the same key once a factor is enrolled, still asks for a fresh second factor.

### Upgrading from 0.5.48

- No database migration. To roll back, redeploy 0.5.48.

## 0.5.48 — 2026-12-03

- Hosted smoke checks now verify Uptime’s configured sender with one message to the installation owner.

## 0.5.47 — 2026-12-03

### Added

- A Business agent can move saved Pingdom API 3.1 checks, alert contacts and routes, maintenance, and outage history using its own installation credential. Alert routes remain held until the company enables delivery. See [Move from Pingdom](docs/migrating-pingdom.md).

### Upgrading from 0.5.46

- The additive migration `0104_pingdom_move.sql` adds local move staging and replay state. To roll back, redeploy 0.5.46.

## 0.5.46 — 2026-12-03

Product screenshot available from the [hosted monitor overview at 1440 pixels](.github/assets/release/uptime-0.5.43-monitors-1440.png).

### Changed

- When a company connects Uptime to its Business, verifying the owner's account finishes setup automatically. Uptime uses the company name and starts checking the company website every minute when it has the address. The owner can sign in and go straight to **Monitors**. Companies can still choose to review setup.

### Upgrading from 0.5.45

- One additive database migration, `0103_business_member_invitation.sql`, gives Business members who have accepted their invitation the intended read-only access to monitors. No Durable Object class or binding changes. To roll back, redeploy 0.5.45.

— Run Edit Run fleet, 2026-12-03

## 0.5.45 — 2026-12-03

Product screenshot available from the [hosted monitor overview at 1440 pixels](.github/assets/release/uptime-0.5.43-monitors-1440.png).

### Changed

- A website check that asserts only the HTTP status no longer fails on a page longer than 64 KiB: it reads the first 64 KiB and stops, on the Worker and on private runners. Most real homepages are longer than that (runeditrun.com about 75 KB, wikipedia.org about 120 KB), so a new monitor on them read Degraded and then Failing. Checks with body assertions (keyword, JSON, regex) still fail past the limit.
- Uptime arrives watching the company's website. `UPTIME_START_URL`, given at setup or in the deploy's env file, becomes one monitor checked every minute at the first health check, hosted ones from the Worker without a private runner, and the deploy prints `Uptime is watching <address> every minute.` Without it, `/setup` offers one **Your website** box that does the same, on hosted installations too. The website is added once (migration `0102_first_website.sql`, additive): never to an installation that already has monitors or has finished setup, and never again after the owner deletes it. Finishing setup sends its alerts to the owner's sign-in address. First-run setup no longer runs website discovery; **New monitor › Discover** still does. A hosted installation that saved `UPTIME_START_URL` but has not finished setup starts watching that site at its next health check. A refusal (the Worker's own address, the external check's site) never makes `/health` fail; the Worker log names it and `/setup` still offers the box.

- With rer 0.2.177, setup fills the first monitor URL from the connected Business when no URL was supplied. Deployed `/health` reports the release version in `version`.

### Security

- The Agent Door returns a 401 challenge to Business tokens until the first signed policy envelope binds the Business. A signed envelope with no policy document binds the Business and leaves agent actions refused with `policy_unset`.

### Upgrading from 0.5.44

- One additive database migration, `0102_first_website.sql`, adds a one-row table and records an installation that has finished first-run setup as already decided, so an upgraded installation gains no monitor. No Durable Object class or binding changes. To roll back, redeploy 0.5.44.

— Run Edit Run fleet, 2026-12-03

## 0.5.44 — 2026-12-01

Product screenshot available from the [hosted monitor overview at 1440 pixels](.github/assets/release/uptime-0.5.43-monitors-1440.png).

### Security

- Captured failure-page text and literal masks reach only the owner and members holding the monitor's evidence grant: monitor history and the snapshot panel now apply the same grant as the evidence viewer, and changing snapshot redaction needs it too.
- A private location's notification claim belongs to the location that took it. Another location can no longer read the claim's lease or a drill's confirmation content, or record the delivery's outcome.
- Signed-out requests to the agent doors, Business policy and settings receivers and the Business stylesheet and logo now count against public per-client budgets before any database work. A signed policy body is bounded while it is read, and the stylesheet reads only the brand colour.
- Repeated Run clicks join the manual check already waiting instead of queueing more work.
- Incident mention mail has a rolling hourly budget per sender, recipient and installation. A mention over it is recorded as rate limited before any mail is sent; the comment stands and archives keep it.
- The signed-out owner claim page no longer shows the configured owner address; it shows the address from the claim it receives.

### Upgrading from 0.5.43

- One additive database migration, `0101_notification_claim_runner.sql`, adds a nullable column. No Durable Object class or binding changes. A private location's notification claim taken in the minute before the upgrade expires instead of finishing. To roll back, redeploy 0.5.43.

— Run Edit Run fleet, 2026-12-01

## 0.5.43 — 2026-11-30

Product screenshot available from the [hosted monitor overview at 1440 pixels](.github/assets/release/uptime-0.5.43-monitors-1440.png).

### Fixed

- Hosted Cron has more room for one-minute checks when DNS, canaries, redirects and configured attempts use the shared request budget. The disposable Cloudflare deployment completed all 21 scheduled checks for each of eight monitors, including an HTTP 403 target and a slow target.
- The overview and period report now include accepted late results already stored in history. Each result contributes coverage from its completion time, with missed time still shown as Unknown.
- The hosted Cron test now covers consecutive checks across eight monitors and verifies that the late pass is accounted for in both views while notifications share the request budget.

### Upgrading from 0.5.42

- No database migrations, Durable Object class or binding changes. To roll back, redeploy 0.5.42.

— Run Edit Run fleet, 2026-11-30

## 0.5.42 — 2026-11-29

Product screenshot available from [Uptime 0.4.0 at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Changed

- When Uptime sends a confirmed outage to Oncall, the page subject reads `Oncall page: Down: <monitor name> (<host>) · seen from <networks>`. The owner can identify what's down from the Review Desk card. The recovery handoff uses `Recovered` in place of `Down`. The monitor ID remains in the incident key and evidence link.
- Oncall's owner-page journey checks the exact subject, with the test recorded in its source lock. The Oncall application needs no update for this change.

### Upgrading from 0.5.41

- No database migrations or Durable Object class changes. To roll back, redeploy 0.5.41.

— Run Edit Run fleet, 2026-11-29

## 0.5.41 — 2026-11-29

Product screenshot available from [Uptime 0.4.0 at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Added

- A deployment can name the company's own Oncall intake in the optional `ONCALL_HANDOFF_URL` setting (`https://<oncall origin>/api/ingress/intake:<key id>`, exactly, with no query or fragment). The owner can then add that Oncall as an "Oncall handoff" alert destination without enrolling a second factor, so a new installation can hand incidents to its own Oncall with nothing to set up first. Setting the address needs the hosting account. The audit trail records each such save. Any other URL, request format, change, key rotation or erasure, and a save by anyone but the owner, still asks for a second factor verified in the last five minutes. Unset or malformed, the setting gives no exemption, and a deploy refuses a malformed value.

### Upgrading from 0.5.40

- No database migrations. Rollback to 0.5.40 is safe: an Oncall destination saved this way keeps working there. An archive exported from 0.5.41 that records such a save (audit action `step_up_exempt_oncall`) will not import into 0.5.40.

— Run Edit Run fleet, 2026-11-29

## 0.5.40 — 2026-11-27

Product screenshot available from [Uptime 0.4.0 at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Fixed

- Slow and Slow recovered notices fire again for monitors checked by the Worker. Since 0.5.37 a Worker check was judged for Slow before its history row was written, so no Slow notice opened or closed for such a monitor; monitors checked by a signed runner were not affected. After a rollback to 0.5.39, a Slow notice this release opened on a Worker-checked monitor stays open until the installation is upgraded again.

### Changed

- A healthy check by the Worker writes 2 database rows instead of 6, so Workers Free's 100,000 rows written a day go about three times as far. A check that passes with nothing to report (one passing attempt at each location, no incident, notice or snapshot, and a monitor that was Healthy and stays Healthy) no longer writes a history row of its own. It is kept with the monitor's availability record, stored every thirty checks, and reads everywhere as before: in history, the overview, reports, the read API, exports and erasure receipts. Any other check keeps its own row. Local measurements for eight one-minute monitors: about 24,500 rows written a day while healthy (70,600 before) and 36,200 with one failing all day (76,500 before); the minute run reads about 345,000 rows a day (527,000 before).
- A check is stored this way only while its attempts and its claim fit in 3,000 bytes, so a monitor's record stays far below D1's 2 MB row limit; a larger check keeps its own history row.
- Reads of a monitor leave its pending checks in the database instead of carrying them to the Worker.

### Upgrading from 0.5.39

- No database migrations. 0.5.39 already reads such checks, so a rollback to it loses nothing. Do not roll back further once this release has run: 0.5.38 keeps checking, but it does not show such checks in history, reports or exports until the installation is upgraded again, and it discards the ones not yet stored with their availability record: usually up to 29 for each monitor, and about twice that just after a monitor's interval was lengthened.

— Run Edit Run fleet, 2026-11-27

## 0.5.39 — 2026-11-27

Product screenshot available from [Uptime 0.4.0 at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Changed

- Uptime can read quiet Worker checks stored with a monitor's availability record. A quiet check has one passing attempt at each location, the monitor stays Healthy, and the check produces no incident, notice or snapshot. These checks appear in history, the overview, reports, the read API, exports and erasure receipts.
- This release continues to record each check in its own history row, so daily database writes stay at the 0.5.38 level. The writer that reduces healthy-check writes follows in 0.5.40.

### Upgrading from 0.5.38

- Migration `0100_quiet_checks.sql` adds `availability_buckets.checks` without rewriting any rows. Rollback from 0.5.39 to 0.5.38 is safe with the column in place, including archive export and import. Once a later release writes quiet checks, use 0.5.39 as the rollback target.

— Run Edit Run fleet, 2026-11-27

## 0.5.38 — 2026-11-27

Product screenshot available from [Uptime 0.4.0 at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Changed

- A failing monitor writes fewer database rows, leaving more room under the daily Workers Free limit. A Worker check that fails with one retry writes 4 rows for its snapshots instead of 8 by storing the failed attempts together. With eight one-minute monitors and one failing all day, a local measurement fell from about 82,300 database rows written per day to 76,500.
- Each failed attempt still has its own snapshot in history, exports and erasures. Snapshots for flow attempts or with screenshots or flow artifacts keep their own rows. A row holds at most one snapshot’s worth of data. Later attempts in a row expire with the first attempt, up to one acceptance window early.
- The README and deployment guide now use the lower database write estimate for failing monitors.

### Upgrading from 0.5.37

- This release adds no database migrations. Roll back to 0.5.37 or later once a check has failed. Version 0.5.36 cannot read grouped snapshots. After a rollback to 0.5.37, a monitor erasure receipt counts each stored snapshot set as one snapshot. The erasure still removes every snapshot in the set.

— Run Edit Run fleet, 2026-11-27

## 0.5.37 — 2026-11-27

Product screenshot available from [Uptime 0.4.0 at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Changed

- Eight one-minute monitors checked by the Worker now fit Workers Free's 100,000 D1 rows written a day. A check writes about 6 rows instead of 8: its slot is written once, with its result. While a check is in progress it is not yet in history; one that never returns still appears there as interrupted once its acceptance window has passed. Local measurements for eight one-minute monitors: about 71,300 rows written a day when healthy (97,100 before) and 85,700 with one monitor failing all day and its snapshots expiring (110,300 before).
- The minute Cron invocation does less itself: it reads and writes D1 once, each check claims and probes in its own invocation, and the result goes straight to its own. In a local measurement of the Cron invocation with eight monitors, its D1 calls fell from 7 to 1, its internal calls from 17 to 9 and its CPU time by about a third on a cold start and about two thirds when warm. A hosted measurement is still to come.
- Failure snapshot reads accept a stored row that holds the snapshots of every attempt of one check. Nothing writes such a row yet; a later release can, which will take a failing check from 8 rows written for its two snapshots to 4.
- Migration `0099_hosted_claims.sql` adds `monitors.hosted_claim` without rewriting any rows. Existing history is read as before. After a rollback to 0.5.36, checks keep running, a check in progress at that moment is not recorded, and archive export and import refuse the added column until the installation is upgraded again.
- The monitor documentation says that API keys scoped to monitors or tags work for the read API.

— Run Edit Run fleet, 2026-11-27

## 0.5.36 — 2026-11-26

Product screenshot available from [Uptime 0.4.0 at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Fixed

- The hosted demo runs its minute alarm again, so sample monitors record fresh results from their public targets.

### Changed

- Uptime pins `@runeditrun/rer` 0.2.140 and includes the 0.5.35 fix for monitors that were checked every second minute. No migration changes.

— Run Edit Run fleet, 2026-11-26

## 0.5.35 — 2026-11-26

Product screenshot available from [Uptime 0.4.0 at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Fixed

- With eight one-minute monitors checked by the Worker, the last one was probed only every second minute. Every monitor that fits the minute run's request budget is now probed every minute: a check that does not fit beside a running one is weighed again once that one has returned the requests it did not spend, and two checks that need the same new hostname take turns, so the name is looked up once.

### Changed

- With the defaults, one minute run fits eight healthy checks on eight different hostnames (about seven before), and more when monitors share a hostname. [Limits](docs/limits.md) says what happens past that. No migration changes.

— Run Edit Run fleet, 2026-11-26

## 0.5.34 — 2026-11-26

Product screenshot available from [Uptime 0.4.0 at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Fixed

- A monitor set to one minute is probed every minute. It used to be probed about every 118 seconds.
- A sign-in link stays live, single use, when its mail send is uncertain (the mail service timed out or answered with a server error). The owner used to get a dead link and a second mail.

### Changed

- The minute Cron runs only the work that is due, so a minute run stays within the CPU a Workers Free account allows.
- With the mail service and owner-only recipients, sign-in mail goes through Base's owner relay sender, which refuses any recipient but the owner before the relay is called.
- The hosted demo deploys from published releases, and the `@runeditrun/rer` pin moves from 0.2.131 to 0.2.137. No migration changes.

— Run Edit Run fleet, 2026-11-26

## 0.5.33 — 2026-11-26

Product screenshot available from [Uptime 0.4.0 at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Fixed

- The monitor list header names only locations a monitor checks from. It used to name every location that was not removed, so a location still waiting to join, or used by no monitor, appeared in "from Cloudflare Worker and Misty Hill" although every monitor checked from the Worker alone.

— Run Edit Run fleet, 2026-11-26

## 0.5.32 — 2026-11-26

Product screenshot available from [Uptime 0.4.0 at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Fixed

- Cron D1 reads stay flat as incidents accumulate. Cron used to scan every alert contact schedule row and every outbox row of a monitor on each run, so reads grew with every incident ever opened. On a fixture with 0, 50 and 500 past incidents, a Cron run read 186, 6,092 and 508,742 D1 rows before, and 190, 191 and 191 after (F6). Finished schedules keep their rows as history.
- A late kick no longer re-probes every monitor: a console check that fills a Cron minute that never arrived, late in its minute, no longer leaves the next Cron probe 12 seconds behind it (F5).
- A Cron delivered up to 30 seconds early still probes, waiting for its minute instead of skipping it (F7).

### Upgrading from 0.5.31

- `0098_bound_contact_schedule_reads.sql` adds four indexes on alert contact schedules and the outbox. Earlier migrations are byte-identical. The latest migration is now `0098_bound_contact_schedule_reads.sql`.
- The `@runeditrun/rer` pin stays at 0.2.131. The backup and upgrade guidance under 0.5.26 still applies.

— Run Edit Run fleet, 2026-11-26

## 0.5.31 — 2026-11-26

Product screenshot available from [Uptime 0.4.0 at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Added

- `MAIL_RECIPIENTS=owner`, a public deploy input: every email the installation sends goes to `OWNER_EMAIL` alone and any other address is refused before the provider is called, so alerts reach the owner's verified address. Default `any` is unchanged. See [Send alerts to the owner only](docs/deploy.md#send-alerts-to-the-owner-only).

### Fixed

- An owner can add an email alert destination for their own sign-in address without enrolling a second factor, so a new installation can alert its owner with nothing to set up first. Alerts to it give nobody new access; any other address, webhook or Slack URL still asks for a second factor verified in the last five minutes.
- Changing an alert destination's email address or URL now asks for a second factor verified in the last five minutes, like creating one. Renaming, enabling or disabling a destination does not.

### Upgrading from 0.5.30

- An upgrade from 0.5.30 applies no database migrations and writes zero D1 rows for migrations. The latest migration remains `0097_bound_notification_reads.sql`. The `@runeditrun/rer` pin stays at 0.2.131. The backup and upgrade guidance under 0.5.26 still applies. Existing installations keep `MAIL_RECIPIENTS=any` unless you set the input at deploy.

— Run Edit Run fleet, 2026-11-26

## 0.5.30 — 2026-11-25

Product screenshot available from [Uptime 0.4.0 at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Fixed

- Hosted one-minute monitors that use only the Worker location are probed on every one-minute Cron tick. The 0.5.29 hosted test observed a probe about every 118 seconds. Early Cron delivery no longer skips a minute, and a console write that starts a due check leaves the next check on the Cron minute boundary.
- The Monitors list rechecks live health and alerts on every poll. A new check with the same status can keep the conditional response valid until the rolling availability figures refresh. The list reads the last 24 hours of availability. In a local Worker test with four healthy one-minute monitors and one Chromium tab on Monitors, D1 reads averaged about 348 rows per minute including Cron, down from about 645.
- The hosted health command reads the deployment artifact saved by deploy and succeeds after deploy completes in the deployment lifecycle test. If the deployment is still locked, the command reports the reason and asks you to try again after deploy finishes.
- Choosing **My private network** for an HTTP or TCP monitor removes Cloudflare Worker from its selected locations and prevents selecting it while that network is chosen.
- The monitoring and CI key form marks the expiry as required.

### Known issue

- Monitors configured with both a Worker location and a private runner location still use wall-clock scheduling and can miss the Worker's part of the second scheduled slot (F2).

### Upgrading from 0.5.29

- An upgrade from 0.5.29 applies no database migrations and writes zero D1 rows for migrations. The latest migration remains `0097_bound_notification_reads.sql`. The `@runeditrun/rer` pin stays at 0.2.131. The backup and upgrade guidance under 0.5.26 still applies.

— Run Edit Run fleet, 2026-11-25

## 0.5.29 — 2026-11-25

Product screenshot available from [Uptime 0.4.0 at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Fixed

- The console backs off overview polling when data stays unchanged and refreshes when you return to the tab. Passive monitor and notification reads leave scheduled work to cron once it is active. In a hosted test with four one-minute monitors and one detail tab open, Cloudflare recorded about 586 D1 rows read per minute, including cron, down from 5,484 with one detail tab on 0.5.28. A separate 0.5.29 run measured about 782 rows per minute with one Monitors list tab open and 1,076 during an outage and recovery with that tab open. With Cron alone, it measured about 258 rows per minute.
- Conditional requests for an unchanged overview now return HTTP 304 across Worker instances behind Cloudflare. The monitor detail page skips its extra reads after a 304.
- Check history reads packed attempts and external check URLs directly from their scheduled slots. A steady-state workerd test measured 373 D1 rows read per minute for one detail tab, excluding cron.
- On a hosted installation, **Run check** bypasses the five-second cooldown for starting hosted work, so a check requested just after saving a monitor can start without waiting up to a minute for the next cron tick.
- **Locations** shows the hosted restart command for the deployment runner.
- Deploys set an explicit 30-second CPU limit on Workers Paid and use the account default on Workers Free.

### Documentation

- The deployment and private runner guides point to **Locations** for runners, **Settings › Backup and files** for archives, and `rer run` for starting the runner from a checkout.

### Upgrading from 0.5.28

- An upgrade from 0.5.28 applies no database migrations and writes zero D1 rows for migrations. The `@runeditrun/rer` pin stays at 0.2.131. The backup and upgrade guidance under 0.5.26 still applies.

— Run Edit Run fleet, 2026-11-25

## 0.5.28 — 2026-11-24

Product screenshot available from [Uptime 0.4.0 at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Fixed

- The cron health check uses targeted notification schema checks instead of scanning `sqlite_master` on each cold run. With four one-minute monitors and 30 days of history, a cold run read about 193 D1 rows, down from 1,113.
- The console overview reads less notification history. A full request on a fixture with 300 retained deliveries read 690 D1 rows, down from 69,872. Worker instances share conditional-request validators, so a second instance returned HTTP 304 for an unchanged overview in about 26 D1 reads.

### Documentation

- The company setup guide covers when to install Uptime, how to bring over existing monitor targets, when the first scheduled check shows Healthy, and how to choose a hosted cron schedule around D1 usage.

### Upgrading from 0.5.27

- `0097_bound_notification_reads.sql` adds indexes for notification and outbox queries. The upgrade wrote 605 D1 rows on the populated fixture and zero on replay. Earlier migrations are byte-identical.
- The `@runeditrun/rer` pin stays at 0.2.131. The backup and upgrade guidance under 0.5.26 still applies.

— Run Edit Run fleet, 2026-11-24

## 0.5.27 — 2026-11-23

Product screenshot available from [Uptime 0.4.0 at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Fixed

- The deployment runner command passes `UPTIME_PRIVATE_GRANT_DIR` to the runner so it can read matching grants and run private-network checks. It also passes the configured runner credential directory and independent watch settings.
- When you select **My private network**, the monitor form explains the five-minute second-factor requirement before the grant field. Use **Verify now** to verify or add a factor in the form. If verification expires before saving, you can verify and continue with the same monitor details.
- If a saved address for the local practice target falls outside the running checkout’s grant, the error tells you to run `rer run practice-target` in that checkout to get its current address.

### Upgrading from 0.5.26

This release adds no database migrations and keeps the `@runeditrun/rer` pin at 0.2.131. Update and restart the deployed Node runner with your existing grant directory configured to pick up the runner fix. The backup and upgrade guidance under 0.5.26 still applies.

— Run Edit Run fleet, 2026-11-23

## 0.5.26 — 2026-11-23

Uptime uses fewer Cloudflare D1 reads and writes for hosted monitoring on Workers Free. In a simulated day with four one-minute Worker monitors, 30 days of retained history, an open console and Prometheus scraping every 15 seconds, the workload wrote 60,278 rows and read 940,073 rows, within the test budget of 1,000,000 reads. Costs vary with the number of monitors, traffic and reporting windows.

Product screenshot available from [Uptime 0.4.0 at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Hosted monitoring and reporting

- **Keep the minute cron focused on current state.** The monitoring watch checks current monitor evidence and recovery state without loading the seven-day availability aggregate. Scheduled schema checks are cached, and expired leases are swept through the partial index of running slots, including hosted slots whose monitor has moved on.
- **Bound dashboard and Prometheus reads.** Availability reports read compact time buckets in bounded pages and build older days on first request. Stable slot IDs survive backup and restore, and smaller buckets keep dense check schedules and canary evidence within D1 row-size limits. The console uses conditional overview requests and polls less often while the overview is unchanged. Prometheus scrapes reuse a short-lived snapshot and still check credentials and rate limits on every request.
- **Batch hosted writes and preserve check evidence.** Worker-owned slots retain full attempts and receipt times. Checkpoints fold expired attempt windows into current state, and pending availability results are visible to reports immediately and written to buckets in batches.
- **Balance nightly verification.** Scheduled Verify now uses the same eight shards as push CI, rebalanced from observed CI timings. Browser tests exercise the console with adaptive polling, and the D1 budget test measures a populated upgrade and a full simulated day.

### Upgrading from 0.5.25

Back up before upgrading. In the console, use **Settings › Backup and files › Download backup** with a second factor verified within the last five minutes. Keep private settings, `.rer/deploy`, and any hosted database backup separately. For a local CLI backup, verify the native session while dev is running, stop dev and run `rer export --output exports/uptime.rer` within five minutes with the verified `UPTIME_ACCESS_COOKIE`. Keep it private.

Run `pnpm install --frozen-lockfile` in the updated checkout. Stop dev or preview before deploying. Keep your deployment receipt and existing installation keys. The exact `@runeditrun/rer` pin is 0.2.131, and the mail configuration guidance under 0.5.16 still applies.

The eight new SQL files span migrations 0090–0096. All 91 SQL migration files from 0.5.25 are byte-identical, and the upgrade requires no new settings.

- **0090–0091** skip the full-history lease index and add targeted partial indexes for running leases, queued manual slots and active outbox entries. The superseded lease index and redundant observation index are removed.
- **0091_z–0093** defer the original backfill, add the availability bucket and history tables, then build the bounded projection from recent evidence. Older history remains available for reports.
- **0094–0096** add hosted evidence and checkpoint columns and compatibility views, add two tables for scrape authorization receipts and rate-limit counts, and add a pending availability column for batched bucket writes. The existing slot projection index is preserved.

The populated upgrade test wrote 352 D1 rows with 30 days of history across four one-minute monitors. Existing monitors, history, incidents, destinations and private settings are carried forward.

### Known limits

The limits and upgrade cautions under 0.5.25 still apply. The D1 measurements cover the workload above. Wide historical reports can rebuild older buckets on first access.

If your installation ran an unreleased build from `main` and applied an earlier copy of migration 0090 or 0094, check its migration ledger before upgrading. A ledger that records the earlier hashes can refuse the upgrade. A database that applied 0094 from commit `f4459193` can also retain indexes that cause cron checks and alerts to stop. The upgrade from the published 0.5.25 release uses the final migration files.

— Run Edit Run fleet, 2026-11-23

## 0.5.25 — 2026-11-22

First local starts now report progress while Uptime gets ready. New hosted public HTTP monitors select the Cloudflare Worker by default, and the deployment guide backs up D1 using the installer’s Node runtime.

Product screenshot available from [Uptime 0.4.0 at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Local setup and operator workflows

- **Follow first-start progress.** The rer 0.2.131 pin serves a retryable HTTP 503 while the local runtime starts and reports an owner sign-in browser exit promptly. The local guides and Run page explain that `rer dev` reports progress every 20 seconds with the time to allow.
- **Back up hosted D1 from an installer checkout.** The removal guide runs the checkout’s Wrangler through `rer` with its supplied Node runtime. It explains where to run the export and how to keep the output private and check it before removing the environment.
- **Start public HTTP checks on the Worker.** New hosted public HTTP monitors with ordinary TLS and no runner-local credentials default to Cloudflare Worker. You can still choose a private runner, and your manual location choice is kept while editing the form.
- **Read long installation names on mobile.** In Monitors and the monitor editor, the name wraps beside the logo and leaves room for **Sign out**.

### Upgrading from 0.5.24

Back up before upgrading. In the console, use **Settings › Backup and files › Download backup** with a second factor verified within the last five minutes. Keep private settings, `.rer/deploy`, and any hosted database backup separately. For a local CLI backup, verify the native session while dev is running, stop dev and run `rer export --output exports/uptime.rer` within five minutes with the verified `UPTIME_ACCESS_COOKIE`. Keep it private.

Run `pnpm install --frozen-lockfile` in the updated checkout. Stop dev or preview before deploying. Keep your deployment receipt and existing installation keys. The exact `@runeditrun/rer` pin is 0.2.131, and the mail configuration guidance under 0.5.16 still applies.

All 91 SQL migration files from 0.5.24 are byte-identical. The upgrade carries forward existing monitors, history, incidents, destinations, and private settings with zero new migrations or required settings.

### Known limits

The limits and upgrade cautions under 0.5.24 still apply.

— Run Edit Run fleet, 2026-11-22

## 0.5.24 — 2026-11-22

The hosted deployment dry run now flags missing inputs before you deploy. The monitor editor shows the minimum interval for Cloudflare Worker checks, and the guides explain how to verify backups and tag-scoped keys.

Product screenshot available from [Uptime 0.4.0 at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Hosted setup and operator workflows

- **Check hosted deployment inputs before uploading.** The deployment guides show how to pass `--owner-name "Your name"` on a fresh checkout unless setup already saved it. Dry runs exit with status 3 and report missing or invalid inputs without contacting Cloudflare.
- **Set a valid check interval.** The monitor editor shows and enforces a one-minute minimum when you select a Cloudflare Worker under **Check from**. Private-runner-only monitors can still use shorter intervals.
- **Verify your backups.** The data guide shows how to list monitor names from CLI `.rer` archives and console JSON downloads. The deployment guide shows how to export and check a D1 backup before removing a hosted installation.
- **Verify tag-scoped Monitoring read keys.** The read API guide walks through comparing tagged and untagged monitors. It uses a different site for the untagged monitor than for the external check.
- **Read long installation names in mobile Settings.** The name wraps beside the logo and leaves room for **Sign out**.

### Upgrading from 0.5.23

Back up before upgrading. In the console, use **Settings › Backup and files › Download backup** with a second factor verified within the last five minutes. Keep private settings, `.rer/deploy`, and any hosted database backup separately. For a local CLI backup, verify the native session while dev is running, stop dev and run `rer export --output exports/uptime.rer` within five minutes with the verified `UPTIME_ACCESS_COOKIE`. Keep it private.

Run `pnpm install --frozen-lockfile` in the updated checkout. Stop dev or preview before deploying. Keep your deployment receipt and existing installation keys. The exact `@runeditrun/rer` pin stays at 0.2.130, and the mail configuration guidance under 0.5.16 still applies.

All 91 SQL migration files from 0.5.23 are byte-identical. The upgrade carries forward existing monitors, history, incidents, destinations, and private settings with zero new migrations or required settings.

### Known limits

The limits and upgrade cautions under 0.5.23 still apply.

— Run Edit Run fleet, 2026-11-22

## 0.5.23 — 2026-11-22

First-time local owner sign-in works from an isolated installer home on macOS. The setup and backup guides clarify the steps owners need, and Alerts explains when sending can start.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), captured on 0.4.0.

### Local setup and operator workflows

- **Reach the first-owner sign-in on macOS.** Uptime pins rer 0.2.130. Chromium used the isolated installer's home, which could cause it to exit before rer printed the private `RER_OPEN` link. The readiness check now launches Chromium with the macOS account's home for keychain services and a fresh browser profile. The installer and app still use their own environment.
- **Check exported monitors before restoring or resetting.** The backup guide explains that CLI `.rer` archives are JSON Lines with a base64-encoded Uptime payload. It shows how to check monitor names in a readable JSON backup downloaded from the local or hosted console.
- **Find the right sign-in instructions.** The Run page directs local owners to the private `RER_OPEN` link from `rer dev`. The business setup instructions in `AGENTS.md` explain where agents pass the one-time hosted owner link after deployment with mail off.
- **Know when alerts can send.** Settings › Alerts explains that Uptime can send due alerts while the console is open. Cloudflare can take up to two hours to activate background sending.
- **Avoid a port conflict when starting with passkeys.** The getting-started guide tells you to stop the other local Uptime copy before launching with `--host localhost`.

### Upgrading from 0.5.22

Back up before upgrading. In the console, use **Settings › Backup and files › Download backup** with a second factor verified within the last five minutes. Keep private settings and `.rer/deploy` separately. For a hosted installation, also keep a database backup as described in the 0.5.4 notes below. For a local CLI backup, verify the native session while dev is running, stop dev and run `rer export --output exports/uptime.rer` within five minutes with the verified `UPTIME_ACCESS_COOKIE`. Keep it private.

Update the checkout with `pnpm install --frozen-lockfile`, then deploy as usual. This upgrade uses the exact `@runeditrun/rer` 0.2.130 pin. Stop dev or preview before deployment. Keep the deployment receipt and use the existing installation keys. The mail enable/disable commands and legacy SendGrid selector guidance under 0.5.16 still apply.

All 91 SQL migration files from 0.5.22 are byte-identical. This release adds zero migration files and zero required settings. Existing monitors, history, incidents, destinations and private settings are retained.

### Known limits

The limits and upgrade cautions under 0.5.22 still apply.

— Run Edit Run fleet, 2026-11-22

## 0.5.22 — 2026-11-22

A clean local launch now has time to prepare Chromium and reach the first-owner sign-in link. The console also keeps monitor actions available when you return from Alerts.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), captured on 0.4.0.

### Local setup and operator workflows

- **Reach the first-owner sign-in on a clean launch.** Uptime now pins rer 0.2.129. rer gives Chromium provisioning a separate five-minute budget before checking owner readiness, so a first `rer dev` can reach the private `RER_OPEN` line even when Chromium needs to be downloaded.
- **Keep monitor actions available.** The console loads **Add destination** with Alerts and preserves the monitor toolbar when you return to Monitors while Alerts is still loading.

### Upgrading from 0.5.21

Back up before upgrading. In the console, use **Settings › Backup and files › Download backup** with a second factor verified within the last five minutes. Keep private settings and `.rer/deploy` separately. For a hosted installation, also keep a database backup as described in the 0.5.4 notes below. For a local CLI backup, verify the native session while dev is running, stop dev and run `rer export --output exports/uptime.rer` within five minutes with the verified `UPTIME_ACCESS_COOKIE`. Keep it private.

Update the checkout with `pnpm install --frozen-lockfile`, then deploy as usual. This upgrade uses the exact `@runeditrun/rer` 0.2.129 pin. Stop dev or preview before deployment. Keep the deployment receipt and use the existing installation keys. The mail enable/disable commands and legacy SendGrid selector guidance under 0.5.16 still apply.

All 91 SQL migration files from 0.5.21 are byte-identical. This release adds zero migration files and zero required settings. Existing monitors, history, incidents, destinations and private settings are retained.

### Known limits

The limits and upgrade cautions under 0.5.21 still apply.

— Run Edit Run fleet, 2026-11-22

## 0.5.21 — 2026-11-22

Both consoles now show monitor tags when you create a scoped Monitoring read key. First local launch prepares its browser before checking the owner sign-in link, and the guides explain passkey-only CLI backups and the first-owner sign-in handoff.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), captured on 0.4.0.

### Local setup and operator workflows

- **Scope Monitoring read keys by tag.** In both consoles, **Selected monitors and tags** shows checkboxes for existing monitor tags. Select tags on their own or combine them with specific monitors. When you select both, a monitor must match both selections.
- **Start from a clean local checkout.** The Uptime adapter installs Chromium before rer checks the owner sign-in link. A cold Chromium download has a separate time budget.
- **Use passkeys locally.** The install guides and Run page point passkey users to the explicit `--host localhost` launch for a new installation. The default local address is `127.0.0.1`, where the console offers an authenticator app.
- **Back up from the CLI with a passkey.** The backup and second-factor guides show how to hand the native CLI session to the browser, verify it with a passkey, confirm that the proof is fresh, and complete the transfer after stopping dev.
- **Create a scoped key from the CLI.** The read API guide includes a private `key-specification.json` example for a tag-scoped key with a one-day expiry.
- **Hand off the first-owner sign-in link.** The setup guides and public site identify the local `RER_OPEN` line and the one-time HTTPS link printed by hosted `rer signin` with mail off. Set-up agents pass the hosted link in Uptime’s `tools[i].sign_in` field in `session.report`.
- **Find the checkout’s release details.** The README links to the release record, changelog and release procedure.
- **Find the result of a local practice incident.** The getting-started guide points to the simulated notification under **Settings › Alerts › Sent alerts**.

### Upgrading from 0.5.20

Back up before upgrading. In the console, use **Settings › Backup and files › Download backup** with a second factor verified within the last five minutes. Keep private settings and `.rer/deploy` separately. For a hosted installation, also keep a database backup as described in the 0.5.4 notes below. For a local CLI backup, verify the native session while dev is running, stop dev and run `rer export --output exports/uptime.rer` within five minutes with the verified `UPTIME_ACCESS_COOKIE`. Keep it private.

Update the checkout with `pnpm install --frozen-lockfile`, then deploy as usual. This upgrade uses the exact `@runeditrun/rer` 0.2.125 pin. Stop dev or preview before deployment. Keep the deployment receipt and use the existing installation keys. The mail enable/disable commands and legacy SendGrid selector guidance under 0.5.16 still apply.

All 91 SQL migration files from 0.5.20 are byte-identical. This release adds zero migration files and zero required settings. Existing monitors, history, incidents, destinations and private settings are retained.

### Known limits

Earlier upgrade cautions still apply, including older heartbeat output, UptimeRobot monitor CSV import, restoration of the erased-people list, empty company decision feeds, the 64 KiB response-body limit, and large-scale archive operation that has yet to be established. Pingdom TMS scripts and recordings, Page Speed, relationships and history remain unconverted. Live account cutover and managed geographic equivalence have yet to be established. Imported definitions stay paused and credentials need local re-entry.

— Run Edit Run fleet, 2026-11-22

## 0.5.20 — 2026-11-21

Local sign-in and backup instructions are clearer, and fixes make archive transfers, definition imports and monitoring keys easier to use.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), captured on 0.4.0.

### Local setup and operator workflows

- **Open the right sign-in link.** The install guide points to the private `RER_OPEN` link for local sign-in. The `RER_READY` address opens the public Lobby.
- **Set up local passkeys.** The local runner accepts a control address on `http://localhost` with an explicit port, so a new local installation can use `rer dev --host localhost` and enroll a passkey. **Security and keys** explains when to use an authenticator app and links to the passkey instructions.
- **Transfer archives from the CLI.** Export and import report the archive path on success. The transfer and second-factor guides explain how to verify a native CLI session before stopping dev, then complete the transfer within five minutes.
- **Resume a definition import after changing your email.** New approvals use the signed-in owner's current email. A resumed apply keeps its original approval identity and time.
- **Scope and copy monitoring keys.** A monitoring read key can now be restricted to the selected tags. **Copy key** copies the token while it is shown once. The read API guide covers creating, using and revoking scoped keys from the CLI.
- **Run deployment commands with the installed runtime.** The deploy guide shows how to start the private runner and check hosted health with `rer run --script`. The install guidance also clarifies the mail default and when a legacy SendGrid setup needs an explicit selector.

### Upgrading from 0.5.19

Back up before upgrading. In the console, use **Settings › Backup and files › Download backup**, with a second factor verified within the last five minutes. Keep private settings and `.rer/deploy` separately. For a hosted installation, also keep a database backup as described in the 0.5.4 notes below. For a local CLI backup, stop dev and run `rer export --output exports/uptime.rer` with the verified `UPTIME_ACCESS_COOKIE` described in the current backup guide. The command requires that cookie before writing an export. Keep it private.

Update the checkout with `pnpm install --frozen-lockfile`, then deploy as usual. This upgrade uses the exact `@runeditrun/rer` 0.2.125 pin. Stop dev or preview before deployment. Keep the deployment receipt and use the existing installation keys for this upgrade. The mail enable/disable commands and legacy SendGrid selector guidance under 0.5.16 still apply.

The SQL migration inventory is 91 files before and after. All 91 migration files from 0.5.19 are byte-identical. No migration files or required settings were added. The upgrade retains existing monitors, history, incidents, destinations and private settings.

### Known limits

Earlier upgrade cautions still apply, including older heartbeat output, UptimeRobot monitor CSV import, restoration of the erased-people list, empty company decision feeds, the 64 KiB response-body limit, and large-scale archive operation that has yet to be established. Pingdom TMS scripts and recordings, Page Speed, relationships and history remain unconverted. Live account cutover and managed geographic equivalence have yet to be established. Imported definitions stay paused and credentials need local re-entry.

— Run Edit Run fleet, 2026-11-21

## 0.5.19 — 2026-11-20

Local backup and restore now account for the order in which owner migrations were recorded. Local development also gives you a sign-in link scoped to the account you select.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), captured on 0.4.0.

### Local backup, restore and sign-in

- **Back up and restore installations with owner migrations.** Local archives use the recorded owner migration order so restore can replay those migrations in the same order.
- **Open an explicit account in a fresh browser.** Open the link printed by `rer dev --as PERSONA` within 15 minutes to sign in to that account. Plain `rer dev` supplies the checkout-wide link that lets you switch between people. Use `rer dev --as signed-out` to open without a session.

### Upgrading from 0.5.18

Back up before upgrading. In the console, use **Settings › Backup and files › Download backup**, with a second factor verified within the last five minutes. Keep private settings and `.rer/deploy` separately. For a hosted installation, also keep a database backup as described in the 0.5.4 notes below. For a local CLI backup, stop dev and run `rer export --output exports/uptime.rer` with the verified `UPTIME_ACCESS_COOKIE` described in the current backup guide. The command requires that cookie before writing an export. Keep it private.

Update the checkout with `pnpm install --frozen-lockfile`, then deploy as usual. This upgrade uses the exact `@runeditrun/rer` 0.2.125 pin. Stop dev or preview before deployment. Keep the deployment receipt and use the existing installation keys for this upgrade. The mail enable/disable commands and legacy SendGrid selector guidance under 0.5.16 still apply.

The SQL migration inventory is 91 files before and after. Every migration from 0.5.18 is byte-identical, and this release adds zero migration files and zero required settings. The upgrade retains existing monitors, history, incidents, destinations and private settings.

### Known limits

Earlier upgrade cautions still apply, including older heartbeat output, UptimeRobot monitor CSV import, restoration of the erased-people list, empty company decision feeds, the 64 KiB response-body limit, and large-scale archive operation that has yet to be established. Pingdom TMS scripts and recordings, Page Speed, relationships and history remain unconverted. Live account cutover and managed geographic equivalence have yet to be established. Imported definitions stay paused and credentials need local re-entry.

— Run Edit Run fleet, 2026-11-20

## 0.5.18 — 2026-11-19

Patch release from main. First-run setup and Settings give owners control over the installation name, and People includes self-service profile editing. Deployment dry runs are easier to read, and the monitor-definition guide lists all supported types.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), captured on 0.4.0. It predates the owner setup and Settings changes in this release.

### Owner setup and Settings

- **Name the installation during setup.** First-run setup asks for your name, sign-in email and installation name, with an optional website. Owners can rename the installation in **Settings › General**, and the new name appears across the app.
- **Change your own profile in People.** Your member entry now has controls to edit your name and email. An email change can ask you to confirm your current sign-in email. The form explains invalid details and addresses already in use.
- **See which address receives team alerts.** **Settings › Alerts** explains when no email destination matches your sign-in address and how to fix it. The message refreshes when destinations change.

### Deployment and monitor definitions

- **Read the deployment dry run at a glance.** The terminal summary lists the Worker, D1 database and migration count, Cron triggers, and secret binding names. Add `rer deploy --dry-run --json` for the full plan. The dry run makes no provider requests.
- **Find every supported monitor definition type.** The [definition guide](docs/definitions.md) lists all 13 types and links to the settings for mail, API transactions, browser journeys, and page speed.
- **Security updates.** Hono is updated to 4.13.16. The picomatch patch limits excessive backtracking in single-branch extglobs.

### Upgrading from 0.5.17

Back up before upgrading. In the console, use **Settings › Backup and files › Download backup**, with a second factor verified within the last five minutes. Keep private settings and `.rer/deploy` separately. For a hosted installation, also keep a database backup as described in the 0.5.4 notes below. For a local CLI backup, stop dev and run `rer export --output exports/uptime.rer` with the verified `UPTIME_ACCESS_COOKIE` described in the current backup guide. The command requires that cookie before writing an export. Keep it private.

Update the checkout with `pnpm install --frozen-lockfile`, then deploy as usual. The exact `@runeditrun/rer` 0.2.121 pin carries forward from 0.5.17. Stop dev or preview before deployment. Keep the deployment receipt and use the existing installation keys for this upgrade. The mail enable/disable commands and legacy SendGrid selector guidance under 0.5.16 still apply.

The SQL migration inventory is 91 files before and after. Every migration from 0.5.17 is byte-identical, and this release adds zero migration files and zero required settings. The upgrade retains existing monitors, history, incidents, destinations and private settings.

### Known limits

Earlier upgrade cautions still apply, including older heartbeat output, UptimeRobot monitor CSV import, restoration of the erased-people list, empty company decision feeds, the 64 KiB response-body limit, and large-scale archive operation that has yet to be established. Pingdom TMS scripts and recordings, Page Speed, relationships and history remain unconverted. Live account cutover and managed geographic equivalence have yet to be established. Imported definitions stay paused and credentials need local re-entry.

— Run Edit Run fleet, 2026-11-19

## 0.5.17 — 2026-11-17

Patch release from `main`; previous version 0.5.16. This release makes stopped checkers visible, restores member alert settings, fixes practice-target setup and explains the second sign-in step for alert destinations. Pingdom import previews include a downloadable field report. The exact `@runeditrun/rer` 0.2.121 pin is unchanged. No database migration or new required setting is added; monitors, history, incidents, destinations and private settings are retained on upgrade.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), taken on 0.4.0, before the console changes of 0.5.0 through 0.5.17; this is not a new 0.5.17 capture.

### Monitoring and member settings

- **Save the practice target as a monitor.** The practice-target action opens a working monitor form instead of private-network grants.
- **Know when a checker stops.** Monitor and Locations views explain when an assigned checker, including this computer, stops reporting and how to restart it. Missing checks show unknown current health; other reporting locations remain distinguished. Enabled alert destinations receive a checker-stopped warning. **Run now** explains when no location is checking instead of queueing a check that cannot run.
- **Use Alerts as a Responder.** Members with the Responder role can open **Settings › Alerts**. The console names the signed-in person and role, and hides or explains controls their role cannot use. Administrator monitor export remains available.
- **Understand verification before saving an alert destination.** The save flow explains why a second factor is required and offers enrollment or verification while retaining the entered destination. Issued recovery codes can be copied or downloaded, with guidance to save them before closing.
- **Confirm member removal.** The confirmation names the person being removed; attempting to remove the last owner explains why it is refused.

### Reviewing imports

- **Inspect every supplied Pingdom field.** The preview's **Field report** and **Download field report JSON** identify mapped, withheld, unsupported, lossy and refused fields. Source-check counts distinguish resource rows and generated TLS companions. [Moving from Pingdom](docs/migrating-pingdom.md) explains saved responses, synthetic capture packages, protocol differences and remaining limits. Synthetic captures establish saved-file behavior; they do not establish live account extraction or cutover. TMS scripts/recordings, Page Speed, relationships and history remain unconverted; accepted monitor definitions stay paused and credentials require local re-entry.
- **Review native Playwright steps in the preview.** Native Uptime monitor definitions retain their Playwright steps through the import preview instead of masking them as incumbent source credentials.

### Upgrading from 0.5.16

Back up before upgrading. In the console, use **Settings › Backup and files › Download backup**, with a second factor verified within the last five minutes. Keep private settings and `.rer/deploy` separately; for a hosted installation, also keep a database backup as described in the 0.5.4 notes below. For a local CLI backup, stop dev and run `rer export --output exports/uptime.rer` with the verified `UPTIME_ACCESS_COOKIE` described in the current backup guide; without it export is refused and writes nothing. Keep that cookie private.

Update the checkout with `pnpm install --frozen-lockfile`, then deploy as usual. The exact `@runeditrun/rer` 0.2.121 pin is unchanged from 0.5.16. Stop dev or preview before deployment. Keep the deployment receipt and installation keys; do not rotate keys to perform this upgrade. The mail enable/disable commands and legacy SendGrid selector guidance under 0.5.16 remain applicable.

Database migration inventory since 0.5.16: none (no migration files added, changed or removed; 91 SQL migration files before and after). No new setting is required. Existing monitors, history, incidents, destinations and private settings are retained.

### Known issues

Earlier known issues and upgrade cautions remain, including earlier heartbeat output, UptimeRobot monitor CSV import, restoration of the erased-people list, empty company decision feeds, the 64 KiB response-body bound and unestablished large-scale archive operation. Pingdom field reporting does not complete transaction/Page Speed conversion, relationship/history conversion, managed geographic equivalence or live account cutover. Keep earlier release cautions when upgrading from an older version.

— Run Edit Run fleet, 2026-11-17

## 0.5.16 — 2026-11-17

Patch release from `main`; previous version 0.5.15. Existing hosted installations can turn outbound email on or off in place. Hosted checks use the public Cloudflare edge, including checks of another Worker in the monitor's own account. Failed HTTP checks give more useful status details. The checkout keeps main's exact `@runeditrun/rer` 0.2.121 pin. No database migration or new required setting is added; monitors, history, incidents, destinations and private settings are retained on upgrade.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), taken on 0.4.0, before the console changes of 0.5.0 through 0.5.13; this is not a new 0.5.16 capture.

### Mail on an existing installation

- **Turn email on without replacing the installation.** Public `MAIL_PROVIDER` defaults to `none` when omitted. From the existing deployment checkout, keep the account, environment, ownership receipt and private settings. Put `MAIL_FROM` and `SENDGRID_API_KEY` in an owned mode-0600 `deploy.env` file outside Git, then run `rer deploy --set-secret MAIL_PROVIDER=sendgrid --set-secret MAIL_FROM --set-secret SENDGRID_API_KEY --env-file deploy.env`. Add `--environment NAME` for a named environment. The switch retains the Worker, database, owner and installation keys; a plain deploy keeps the selected provider.
- **Turn SendGrid email off again.** Run `rer deploy --unset-secret MAIL_PROVIDER,MAIL_FROM,SENDGRID_API_KEY` without the enabling `--env-file` or sending inputs in the shell. This restores `MAIL_PROVIDER=none`; a later plain deploy stays off. Remove obsolete selector, sender and key entries from `.rer/deploy/<environment>.secrets.env` when retiring email, preserving owner and installation keys. For another provider, also unset its declared sending inputs. Never leave sending credentials with `none`.
- **Keep mail-off limits explicit.** Guarded `rer signin` from the deploying checkout remains available. Email-link sign-in, invitations and email alerts are unavailable while mail is off; alerts are never recorded as sent. Local development and demo mail behavior is unchanged. An enabled provider still needs a verified sender and its credentials; verify real sign-in and recipient delivery after deployment.
- **Use the declared mail default in diagnostics.** Local deployment inspection applies the same public `none` default and validates explicit providers against their required sender and credentials.

### Hosted checks and deployment guidance

- **Check another Worker through its public address.** Hosted HTTP checks now route through the public Cloudflare edge, so a Worker in the monitor's own account is checked through the public response path.
- **Read the cause of a failed status assertion.** Check details name the returned HTTP status and any numeric Cloudflare `Error 1xxx` label. The existing failure snapshot keeps the first 16 KiB of the response body under its retention and redaction rules; capture can be unavailable. Arbitrary body text is not added to the retained check reason. The existing 64 KiB response-body limit remains.
- **Prepare the deployment account correctly.** The deployment guide names account-scoped **Workers Scripts: Edit** and **D1: Edit** token permissions. Name a separate installation through `--environment`; there is no separate name or prefix input.

### Upgrading from 0.5.15

Back up before upgrading. In the console, use **Settings › Backup and files › Download backup**, with a second factor verified within the last five minutes. Keep private settings and `.rer/deploy` separately; for a hosted installation, also keep a database backup as described in the 0.5.4 notes below. For a local CLI backup, stop dev and run `rer export --output exports/uptime.rer` with the verified `UPTIME_ACCESS_COOKIE` described in the current backup guide; without it export is refused and writes nothing. Keep that cookie private.

Update the checkout with `pnpm install --frozen-lockfile`, then deploy as usual. This installs the exact `@runeditrun/rer` 0.2.121 pin already on main, replacing 0.2.119 from 0.5.15. Stop dev or preview before deployment. Owners of mail-off installations can use the switch commands above when ready to enable email. A legacy SendGrid installation with a saved key but no selector must explicitly choose SendGrid: from the retained checkout and its existing private inputs, run `MAIL_PROVIDER=sendgrid rer deploy --environment NAME`. A sending key without a selector is refused under the new `none` default. Keep the deployment receipt and installation keys; do not rotate keys to perform this upgrade.

Database migration inventory since 0.5.15: none (no migration files added, changed or removed; 91 SQL migration files before and after). No new setting is required. Existing monitors, history, incidents, destinations and private settings are retained.

### Known issues

The other known issues and upgrade cautions listed under 0.5.15 and earlier releases remain, including earlier heartbeat output, UptimeRobot monitor CSV import, restoration of the erased-people list, empty company decision feeds, the 64 KiB response-body bound and unestablished large-scale archive operation. The former limitation on switching a mail-off installation back to enabled email is addressed by the commands above.

— Run Edit Run fleet, 2026-11-17

## 0.5.15 — 2026-11-16

Patch release from `main`; previous version 0.5.13. Hosted installations can deliberately run without outbound email on the exact `@runeditrun/rer` 0.2.119 pin. First-run and sign-in pages explain mail-off operation, and invitations clearly refuse when email is off. Public `/health` names the running package version. Imported heartbeat controls and local diagnostics are corrected, and restored notification outcomes identify simulated email. No database migration or new required setting is added; monitors, history, incidents, destinations and private settings are kept on upgrade.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), taken on 0.4.0, before the console changes of 0.5.0 through 0.5.13; this is not a new 0.5.15 capture.

### Installation and health

- **Choose to run without outbound email.** Select `MAIL_PROVIDER=none` explicitly and omit the sender and sending credentials. Missing or deferred provider selection does not mean off, and conflicting sending credentials are refused. Use guarded `rer signin` from the checkout that deployed the environment, keeping its deployment receipt and the deploying account's credentials.
- **Explain mail-off sign-in and invitations.** First-run and sign-in pages say that email is off and point to guarded `rer signin`. Invitations are refused before any account or invitation is created, and the console explains that invitations need email.
- **Keep mail-off limits explicit.** Email-link sign-in, invitations and email alerts are unavailable while mail is off; email alerts are never recorded as sent. First-run setup, monitor checks, incident recovery and Settings remain available. Other supported alert destinations retain their existing configuration requirements. Local development and demo mail behavior is unchanged.
- **Identify the running version.** Public `/health` includes `buildVersion` from the running package, so an operator can identify the deployed application version.

### Heartbeats, diagnostics and notification history

- **Edit imported heartbeat jobs without losing their settings.** Expected-period jobs open in the monitor editor and retain existing job settings when saved. Cron and short-period jobs point to **Job schedule and runs**, where their full schedule remains available.
- **Use the same mail defaults in operations diagnostics.** When `MAIL_PROVIDER` is unset, diagnostics check the default SendGrid configuration. Local diagnostics also validate saved development settings when present.
- **Read restored notification outcomes accurately.** Incident activity identifies simulated email as **Simulated · no email sent**, including restored outcomes. Saving an email destination while mail is off explains why it cannot send.
- Dependencies include re2js 2.8.7 and transitive seroval 1.6.11.

### Upgrading from 0.5.13

Back up before upgrading. In the console, use **Settings › Backup and files › Download backup**, with a second factor verified within the last five minutes. Keep private settings and `.rer/deploy` separately; for a hosted installation, also keep a database backup as described in the 0.5.4 notes below. For a local CLI backup, stop dev and run `rer export --output exports/uptime.rer` with the verified `UPTIME_ACCESS_COOKIE` described in the current backup guide; without it export is refused and writes nothing. Keep that cookie private.

Update the checkout with `pnpm install --frozen-lockfile`, then deploy as usual. This installs the exact `@runeditrun/rer` 0.2.119 pin, replacing 0.2.113 from 0.5.13. Existing mail configuration is retained; mail-off is an explicit choice. Database migration inventory since 0.5.13: none (no migration files added or changed). No new setting is required. Existing monitors, history, incidents, destinations and private settings are retained.

### Known issues

- Switching a mail-off installation back to enabled email through `rer deploy` is not established by this release.
- The other known issues listed under 0.5.13 and earlier releases remain: earlier heartbeat output is not rewritten, UptimeRobot monitor CSV import and restoration of the erased-people list remain unavailable, an empty company decision feed is not refused, and response bodies over 64 KiB still fail the check. Bounded-memory archive restore, operation at 500 monitors with 90 days of history, time-range selection and console chunk-transfer controls remain unestablished or unavailable. Keep the earlier upgrade cautions when upgrading from an older version.

— Run Edit Run fleet, 2026-11-16

## 0.5.13 — 2026-11-15

Patch release from `main`; previous version 0.5.12. Repeated console page loads no longer exhaust the static-resource allowance and leave pages on **Loading…**. Runner enrollment, reviewed imports, backup feedback and sensitive-action confirmations are clearer. The checkout retains `@runeditrun/rer` 0.2.113; this release does not add a production mail-off setup. No migration or new required settings; monitors, history, incidents, destinations and private settings are kept on upgrade.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), taken on 0.4.0, before the console changes of 0.5.0 through 0.5.13.

### Console loading and request limits

- **Keep console pages loading across repeated visits and tabs.** Static resources have a larger per-client allowance, separate from API admission. Fingerprinted production JS/CSS build assets cache publicly for one year as immutable; stable public filenames revalidate after one minute. Development assets keep Vite revalidation and HMR. These allowances remain estimates, not measured capacity.
- **Explain a refused refresh and wait before retrying.** A rate-limited console read shows a notice, keeps target health Unknown and waits for the server's Retry-After before retrying. A refused action is never replayed automatically. Existing API limits and route authentication remain in effect.

### Locations, imports and everyday operations

- **Recover a location's join command.** A location that has not joined offers **Show join command** after a reload. The replacement one-time key invalidates the previous key; joined or removed locations cannot renew it. Local commands use `rer run --script`, so an installer-only computer needs no separate Node on PATH. The panel explains that the location is named after where it runs and can be renamed.
- **Review monitor changes by name.** Bulk label editing offers named dependency choices. Change previews show readable durations, Yes/No values and location names; a refused pasted URL remains identifiable. Import and discovery explanations describe unsupported behavior and runner-local credentials in plain language without changing supported mappings or granting delivery authority.
- **See useful backup feedback.** A successful restore refreshes past imports without a page reload. A backup refused because it predates later erasures explains that nothing was restored and asks for a new source backup with the later erasure journal. Restore still requires an empty installation and keeps monitoring paused and alerts held.
- **Confirm sensitive removals.** Removing a second factor now needs a confirmation click, with an explicit warning for the last factor. Destination and operator erasure receipts show a readable reference that preserves the original receipt identity. Maintenance cancellation names the monitor and window without internal identifiers; cancelling does not resume a paused monitor.
- Slow-response choices use location names. Failure snapshots distinguish repeated attempts and explain when the practice target or a monitor has no saved snapshot. Monitor selection has a monitor-specific accessible name.
- Local invitations give the invited person's `rer dev --as EMAIL` command and explain that no email was sent. Keep the printed sign-in link private. The heartbeat Bash wrapper can use rer's installed runtime when Node is absent from PATH; output bounds and job exit handling are preserved. Installation, runner, backup and second-factor guides follow those command paths.

### Maintenance

- Push Verify shards account for observed agent and archive journey times while retaining the eight-job allocation and the existing nightly/release allocation. The workflow passes its selected tier to each shard. Console journeys cover repeated cold page loads, API overrun and Retry-After recovery; public-path checks cover production cache behavior.

### Upgrading from 0.5.12

Back up before upgrading. In the console, use **Settings › Backup and files › Download backup**, with a second factor verified within the last five minutes. Keep private settings and `.rer/deploy` separately; for a hosted installation, also keep a database backup as described in the 0.5.4 notes below. For a local CLI backup, stop dev and run `rer export --output exports/uptime.rer` with the verified `UPTIME_ACCESS_COOKIE` described in the current backup guide; without it export is refused and writes nothing. Keep that cookie private.

Update the checkout with `pnpm install --frozen-lockfile`, then deploy as usual. No migration is added and no new setting is required. The exact `@runeditrun/rer` pin remains 0.2.113. Existing monitors, history, incidents, destinations and private settings are retained.

### Known issues

- Production setup still requires a mail provider and verified sender; an installation without a mail provider is not supported by this release's native setup and deployment configuration. Local development and demo outbox behavior is unchanged.
- The known issues listed under 0.5.12 and earlier releases remain: earlier heartbeat output is not rewritten, UptimeRobot monitor CSV import and restoration of the erased-people list remain unavailable, an empty company decision feed is not refused, and response bodies over 64 KiB still fail the check. Bounded-memory archive restore, operation at 500 monitors with 90 days of history, time-range selection and console chunk-transfer controls remain unestablished or unavailable. Keep the earlier upgrade cautions when upgrading from an older version.

## 0.5.12 — 2026-11-15

Patch release from `main`; previous version 0.5.11. Mail and API checks have dedicated editors, monitoring-only accounts can read the console without write controls, and Pingdom imports preserve more check settings. Monitor details, erasure receipts and installed PDF reports are easier to use. The checkout keeps its current `@runeditrun/rer` pin at 0.2.113. No migration or new required settings; monitors, history, incidents, destinations and private settings are kept on upgrade.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), taken on 0.4.0, before the console changes of 0.5.0 through 0.5.12.

### Check editors and monitoring access

- **Configure mail checks with named fields.** Choose SMTP, POP3 or IMAP, the server, port, connection security and runner-local credential reference. An SMTP delivery check can also name a dedicated receiving mailbox and its receipt timeout. Credentials remain on the private runner.
- **Build API transactions step by step.** Add, remove and reorder setup, request and cleanup steps, with request headers and bodies, response assertions, variables and captured values. Live actions still require the owner's grant, and authentication stays on the runner.
- **Read the console with monitoring-only access.** Read-only accounts can open monitor lists, check history, incidents and reports. Monitoring-only views hide write controls and avoid requesting configuration and private grant details; existing permission checks still apply.
- **Read saved checks and erasure results more easily.** Full check details present the saved criteria and current status in readable form, including heartbeat timing. Monitor erasure receipts group removed records by purpose. The original receipt and exact per-table counts remain in the downloadable receipt.

### Imports, protocol checks and reports

- **Keep more Pingdom check settings during reviewed import.** Supported SMTP and ping checks map to native mail and ICMP checks. DNS imports retain the exact named server and expected address, queried over DNS/TCP port 53. Unsupported credentials or request/response semantics are reported rather than silently reduced to a simpler check.
- **Preserve certificate and response-time rules.** A Pingdom certificate-expiry failure window becomes a separate TLS monitor; pause or resume it together with its HTTP monitor. Imported response-time thresholds become slow-response rules. The DNS named server and TLS expiry failure window are visible and editable in the monitor form. Private-runner requirements and unsupported cases remain explicit.
- **Keep the independent health probe separate.** A private runner's external health check no longer inherits the monitored site's slow-response rule.
- **Download PDF reports from an installed app.** Report font requests now use the installation's origin instead of an unrelated host. The monitor guide derives its check choices and admission limit from the current editor and policy.
- Dependency updates on main include Vite 8.2.4, undici 7.30.1 and transitive Zod 4.6.6.

### Local sign-in and commands

- **Open the local app from the terminal.** The sign-in gate explains that the app runs on your computer and points to the private link printed by `rer dev`, or to `rer dev --as owner` from the project folder. It shows the `rer dev --as <email>` guidance when an invited or active person is available beyond the owner and built-in personas. Keep the printed link private because it gives access to the local installation; an enrolled second factor is still required.
- **A refused local sign-in link explains what to do.** A browser that follows an unavailable local one-click link gets a plain explanation to open the link from the app or run `rer dev --as` with the person's email from the project folder. Cross-site one-click requests without the explicit local key are refused.
- **Run a downloaded JavaScript tool with rer's runtime.** The local command guide now documents `"$HOME/.local/bin/rer" run --script ./tool.mjs` and its arguments, so the tool needs no separate Node or pnpm on PATH. For later terminals, the run instructions explain adding `$HOME/.local/bin` to PATH for bare `rer` commands.

### Upgrading from 0.5.11

Update an existing checkout with `pnpm install --frozen-lockfile`, then deploy as usual. This installs the checkout's pinned `@runeditrun/rer` 0.2.113, replacing 0.2.108 from 0.5.11. No migration is added and no new setting is required. A backup is still good practice before an upgrade (see the 0.5.4 notes below for the steps).

### Known issues

- Heartbeat output stored by 0.5.6 or earlier is not rewritten. If earlier job output may have contained a key, rotate it; pattern-based redaction can still miss a secret with no recognizable shape or label that you have not listed under **Output text to mask**.
- A monitor CSV exported from UptimeRobot still cannot be imported: only the v3 JSON, an event-log CSV and Uptime's own `url` CSV are read.
- Restoring an installation archive does not bring back the list of erased people. If, after a restore, your Business pairs again and its team list still names a person you had erased, that person could be invited again.
- A company that has signed an agent policy but has never sent any company settings is treated as running: its decision feed answers with an empty page instead of a refusal. No company token is accepted and no decision is shared in that state.
- A response body larger than 64 KiB fails the check as a target failure (`body-limit`), even when the status is correct. Point a monitor at a smaller page, such as a health endpoint, until a later release reads large pages.
- The limits listed under 0.4.0 to 0.5.8 still apply: hosted heartbeat evaluation needs a private runner, hosted Worker checks cannot pin connections, a member who is not the owner and has enrolled a second factor still verifies each new sign-in with the command line, and many features are partial; see the Status table in [CONTRACT.md](CONTRACT.md).
- Completely bounded-memory archive transfer and restore, operation at 500 monitors with 90 days of history, time-range selection and console controls for chunk transfers remain unestablished or unavailable as described in 0.5.10.

## 0.5.11 — 2026-11-13

Patch release from `main`; previous version 0.5.10. Maintenance plans and erasure receipts are easier to read, heartbeat summaries follow the saved schedule, and local invitations explain how to sign in without email. No migration, no new required settings, and the pinned `@runeditrun/rer` stays at 0.2.108. Monitors, history, incidents, destinations and private settings are kept on upgrade.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), taken on 0.4.0, before the console changes of 0.5.0 through 0.5.11.

### Maintenance, erasure and heartbeat schedules

- Planned maintenance names the selected monitors in its planner and preview. Monitor erasure completion names the erased monitor, explains what was removed, and offers a copyable receipt reference. Exact per-table counts and the original receipt ID remain under **Receipt details** and in the downloadable receipt; stored receipts and maintenance behavior are unchanged.
- **Heartbeat summaries follow the saved schedule.** A cron heartbeat shows its cron expression, time zone and grace period in the check-in instructions, receipts, job schedule and rule table, together with the maximum run duration or **No limit set**. Period heartbeats show the period plus grace. Scheduled health evaluation uses the saved job's cron deadline and duration limit rather than also applying an unrelated period age limit; older receipts without a job snapshot cannot establish a cron heartbeat as healthy. A private runner is still required, and only signed scheduled checks change health.

### Local invitations and sign-in

- **Local invitations explain that no email was sent.** Development and demo installations record the invitation and say how to choose the invited account. Local guidance directs you to the private `RER_OPEN` link printed by `rer dev`, then `/signin`; keep the link private because it gives access to the local installation. The signed-out local Lobby points to the same terminal handoff. Hosted invitation delivery is unchanged.

### Upgrading from 0.5.10

No migration is added and nothing in your settings changes. Update an existing checkout with `pnpm install --frozen-lockfile`, then deploy as usual; a backup is still good practice before any upgrade (see the 0.5.4 notes below for the steps).

### Known issues

- Heartbeat output stored by 0.5.6 or earlier is not rewritten. If earlier job output may have contained a key, rotate it; pattern-based redaction can still miss a secret with no recognizable shape or label that you have not listed under **Output text to mask**.
- A monitor CSV exported from UptimeRobot still cannot be imported: only the v3 JSON, an event-log CSV and Uptime's own `url` CSV are read.
- Restoring an installation archive does not bring back the list of erased people. If, after a restore, your Business pairs again and its team list still names a person you had erased, that person could be invited again.
- A company that has signed an agent policy but has never sent any company settings is treated as running: its decision feed answers with an empty page instead of a refusal. No company token is accepted and no decision is shared in that state.
- A response body larger than 64 KiB fails the check as a target failure (`body-limit`), even when the status is correct. Point a monitor at a smaller page, such as a health endpoint, until a later release reads large pages.
- The limits listed under 0.4.0 to 0.5.8 still apply: hosted heartbeat evaluation needs a private runner, hosted Worker checks cannot pin connections, a member who is not the owner and has enrolled a second factor still verifies each new sign-in with the command line, and many features are partial; see the Status table in [CONTRACT.md](CONTRACT.md).
- Completely bounded-memory archive transfer and restore, operation at 500 monitors with 90 days of history, time-range selection and console controls for chunk transfers remain unestablished or unavailable as described in 0.5.10.

## 0.5.10 — 2026-11-13

Patch release from `main`; previous version 0.5.9. Archive transfers can resume after interruption, the installation admits up to 500 monitors, and agents can edit internal incident notes. Redirect failure snapshots and API manual-check approval accounting are corrected. The owner API also offers an explicitly reviewed Auth0 source check; Auth0 monitoring remains unavailable. No migration, no new required settings, and the pinned `@runeditrun/rer` stays at 0.2.108. Monitors, history, incidents, destinations and private settings are kept on upgrade.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), taken on 0.4.0, before the console changes of 0.5.0 through 0.5.8.

### Archives and monitor admission

- **Resume an interrupted archive transfer.** `rer export` and `rer import` now use digest-checked chunks and keep a private checkpoint after an interrupted job. Repeat the same command with the same absolute archive path after verifying a second factor and supplying a current `UPTIME_ACCESS_COOKIE`. A changed input file or a different installation or owner is refused. Large individual records and the erasure journal travel in chunks too. Restored monitors stay paused, delivery stays quarantined, and receiving-owner settings stay local. See [the transfer guide](docs/data.md#resumable-chunk-transfers) for the native API and bounds.
- **Admit up to 500 monitors.** Native creation, definition imports, reviewed catalog batches and archive restore now share this admission limit. It is a limit on accepted definitions, not a claim of measured monitoring capacity. Chunk transfers accept up to 64 MiB of encoded payload and one million rows per table; the ordinary console JSON archive route retains its 2 MiB and 10,000-row limits.

### Incident notes, checks and provider review

- **Edit an internal incident note through an agent.** The incident-note tool accepts an explicit edit with the comment's current version. It retains edit history, checks the author's or administrator's native permission and sends no mentions. A stale comment version is refused.
- **Account for every cleanup step before approving an API manual check.** Approval now considers all saved cleanup steps that could add cleanup debt, rather than qualifying only a sequence with exactly one cleanup step.
- **Keep redirect failures distinct from HTTP responses.** A private-runner redirect refusal now records a statusless failure snapshot instead of carrying the previous hop's HTTP status.
- **Review an Auth0 tenant disclosure before a diagnostic source check.** Through the owner API, review and explicitly confirm sending one named tenant domain to Auth0's fixed official RSS endpoint. Changing the tenant requires a new review. This checks the source only: Auth0's status interpretation remains unqualified, its status stays Unknown, and it cannot be followed as a monitored provider.

### Upgrading from 0.5.9

No migration is added and nothing in your settings changes. Update an existing checkout with `pnpm install --frozen-lockfile`, then deploy as usual; a backup is still good practice before any upgrade (see the 0.5.4 notes below for the steps). Older JSON archive payloads remain readable with their original size bound. Completely bounded-memory transfer and restore, and operation at 500 monitors with 90 days of history, have not been established; archive validation still materializes the complete graph in memory. Time-range selection and console controls for chunk transfers remain unavailable.

### Known issues

- Heartbeat output stored by 0.5.6 or earlier is not rewritten. If earlier job output may have contained a key, rotate it; pattern-based redaction can still miss a secret with no recognizable shape or label that you have not listed under **Output text to mask**.
- A monitor CSV exported from UptimeRobot still cannot be imported: only the v3 JSON, an event-log CSV and Uptime's own `url` CSV are read.
- Restoring an installation archive does not bring back the list of erased people. If, after a restore, your Business pairs again and its team list still names a person you had erased, that person could be invited again.
- A company that has signed an agent policy but has never sent any company settings is treated as running: its decision feed answers with an empty page instead of a refusal. No company token is accepted and no decision is shared in that state.
- A response body larger than 64 KiB fails the check as a target failure (`body-limit`), even when the status is correct. Point a monitor at a smaller page, such as a health endpoint, until a later release reads large pages.
- The limits listed under 0.4.0 to 0.5.8 still apply: hosted heartbeat evaluation needs a private runner, hosted Worker checks cannot pin connections, a member who is not the owner and has enrolled a second factor still verifies each new sign-in with the command line, and many features are partial; see the Status table in [CONTRACT.md](CONTRACT.md).

## 0.5.9 — 2026-11-12

Maintenance release from `main`; previous version 0.5.8. There are no application behavior changes since 0.5.8. No migration, no new required settings, and the pinned `@runeditrun/rer` stays at 0.2.108. Monitors, history, incidents, destinations and private settings are kept on upgrade.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), taken on 0.4.0, before the console changes of 0.5.0 through 0.5.8.

### Upgrading from 0.5.8

No migration is added and nothing in your settings changes. Update an existing checkout with `pnpm install --frozen-lockfile`, then deploy as usual; a backup is still good practice before any upgrade (see the 0.5.4 notes below for the steps).

### Known issues

- Heartbeat output stored by 0.5.6 or earlier is not rewritten. If earlier job output may have contained a key, rotate it; pattern-based redaction can still miss a secret with no recognizable shape or label that you have not listed under **Output text to mask**.
- A monitor CSV exported from UptimeRobot still cannot be imported: only the v3 JSON, an event-log CSV and Uptime's own `url` CSV are read.
- Restoring an installation archive does not bring back the list of erased people. If, after a restore, your Business pairs again and its team list still names a person you had erased, that person could be invited again.
- A company that has signed an agent policy but has never sent any company settings is treated as running: its decision feed answers with an empty page instead of a refusal. No company token is accepted and no decision is shared in that state.
- A response body larger than 64 KiB fails the check as a target failure (`body-limit`), even when the status is correct. Point a monitor at a smaller page, such as a health endpoint, until a later release reads large pages.
- The limits listed under 0.4.0 to 0.5.8 still apply: hosted heartbeat evaluation needs a private runner, hosted Worker checks cannot pin connections, a member who is not the owner and has enrolled a second factor still verifies each new sign-in with the command line, and many features are partial; see the Status table in [CONTRACT.md](CONTRACT.md).

## 0.5.8 — 2026-11-12

Patch release from `main`; previous version 0.5.7. Importing monitors and erasing a monitor now keep your request in place while you verify a second factor. Erasing a monitor shows its receipt before returning to the list. Newly issued keys come with usage instructions, and the guides match the current console. No migration, no new required settings, and the pinned `@runeditrun/rer` stays at 0.2.108. Monitors, history, incidents, destinations and private settings are kept on upgrade.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), taken on 0.4.0, before the console changes of 0.5.0 through 0.5.8.

### Verification and erasure

- **Verify without losing your import or erasure request.** If importing definitions or erasing a monitor needs a fresh second factor, the console opens its verification prompt in place and continues the saved request once verification succeeds, rather than treating it as a lost sign-in.
- **Read the erasure receipt before leaving.** After erasing a monitor from its Edit page, the console shows the completed receipt, its time and the number of erased records for each table. Close the receipt to return to the monitor list.
- **Early actions wait for the security panel to load.** An action entered while its initial reads are still running now waits for them instead of being silently dropped.

### Keys and guides

- **New keys explain how to use them.** Beside a key shown once, the console shows this installation's Read API address, an `Authorization: Bearer <YOUR_KEY>` example and a link to the Read API guide. A CI key also explains that it authorizes definition operations, not monitoring reads, and links to its own instructions. The examples use a placeholder, not your issued key.
- **The guides match the console.** The README leads with the installer command that works without Node already installed. Monitor and definition-file instructions now use the current form fields, the scheduled-job check-in flow and **Settings › Backup and files**. They also describe the already available ICMP ping option and its private-runner requirement.

### Upgrading from 0.5.7

No migration is added and nothing in your settings changes. Update an existing checkout with `pnpm install --frozen-lockfile`, then deploy as usual; a backup is still good practice before any upgrade (see the 0.5.4 notes below for the steps).

### Known issues

- Heartbeat output stored by 0.5.6 or earlier is not rewritten. If earlier job output may have contained a key, rotate it; pattern-based redaction can still miss a secret with no recognizable shape or label that you have not listed under **Output text to mask**.
- A monitor CSV exported from UptimeRobot still cannot be imported: only the v3 JSON, an event-log CSV and Uptime's own `url` CSV are read.
- Restoring an installation archive does not bring back the list of erased people. If, after a restore, your Business pairs again and its team list still names a person you had erased, that person could be invited again.
- A company that has signed an agent policy but has never sent any company settings is treated as running: its decision feed answers with an empty page instead of a refusal. No company token is accepted and no decision is shared in that state.
- A response body larger than 64 KiB fails the check as a target failure (`body-limit`), even when the status is correct. Point a monitor at a smaller page, such as a health endpoint, until a later release reads large pages.
- The limits listed under 0.4.0 to 0.5.7 still apply: hosted heartbeat evaluation needs a private runner, hosted Worker checks cannot pin connections, a member who is not the owner and has enrolled a second factor still verifies each new sign-in with the command line, and many features are partial; see the Status table in [CONTRACT.md](CONTRACT.md).

## 0.5.7 — 2026-11-12

Patch release from `main`; previous version 0.5.6. Heartbeat (scheduled job) output now has recognizable API keys redacted before it is saved. Period reports open in their own wide view with durations in plain words. The scheduled-job screen and the sent-alert screens explain what they are showing, including alerts that were only simulated or were restored from a backup, and delivery states read plainly. No migration, no new required settings, and the pinned `@runeditrun/rer` stays at 0.2.108. Monitors, history, incidents, destinations and private settings are kept on upgrade.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), taken on 0.4.0, before the console changes of 0.5.0, 0.5.1, 0.5.2, 0.5.3, 0.5.4, 0.5.5, 0.5.6 and 0.5.7.

### Heartbeat output and secrets

- **Recognizable API keys are redacted before output is saved.** When a scheduled job reports a failure with output text, Uptime now removes keys of well-known shapes (for example payment-provider `sk_live_…`, `rk_live_…` and `pk_test_…` keys, GitHub tokens, AWS access keys, `sk-…` keys, JSON web tokens and private-key blocks) and replaces each with `[redacted]` before the excerpt is stored. Before this, a key shaped like `sk_live_…` in a job's output was saved exactly as sent. The phrases you list under **Output text to mask** and the labelled secrets (`password=`, `token:` and similar) were already masked and still are.
- **Output saved before this release is not rewritten.** Redaction happens as new output arrives. Run output that an earlier version already stored is left as it was saved: if a job's earlier output may have contained a key, rotate that key.
- **Redaction is pattern based.** A secret with no recognizable shape and no label, and that you have not listed under **Output text to mask**, can still be stored. Only a bounded failure excerpt is kept.

### Scheduled jobs

- **The job screen explains itself.** The reporting commands now sit behind **Job reporting instructions**, saving job settings says it changes the settings and retires the key, and the one-time key dialog says a new key replaces every previous one.
- **Run history reads plainly.** Each receipt shows when it arrived in your own time, then **Started**, **Finished successfully** or **Failed**, rather than a revision number and an internal state. A receipt sent before your last edit says **before your last edit**.

### Period reports

- **A report opens in a wide view.** On a monitor, **Reports** now has just a period choice and **Generate report**. Choosing it opens the report on its own page with a **Back to monitor** link, the generated snapshot at full width, and the period and filters tucked under **Change period or filters**. On a phone the facts stack into one column and the chart text is larger.
- **Durations read in words.** A duration in a report no longer repeats itself as seconds in brackets.

### Alerts you sent and test sends

- **Simulated sends say so.** On an installation whose email is simulated for development, or in the demo, a sent alert or test message now reads **Simulated · no email sent** (or **nothing sent**), with a notice that nothing left this machine, and the destination's setup notes say the same. This stays true after you change the mail provider.
- **Restored alerts say sending is held.** After an archive restore, imported alert history reads **Imported, sending held** with a note that the alert will not be sent again.
- **Delivery states read plainly.** Scheduled-drill history shows **Scheduled drill**, **Destination disabled**, **Credentials changed** or **Credentials expired** instead of internal codes, **Confirmed by recipient**, **Not confirmed in time** or **Waiting for confirmation**, and a schedule reads **Active**, **Finished** or **Cancelled**. A fallback alert says why the earlier destination failed in words, such as **destination disabled**, **delivery timed out** or **email is not set up**.

### Upgrading from 0.5.6

No migration is added and nothing in your settings changes. Update an existing checkout with `pnpm install --frozen-lockfile`, then deploy as usual; a backup is still good practice before any upgrade (see the 0.5.4 notes below for the steps).

### Known issues

- Heartbeat output stored by 0.5.6 or earlier is not rewritten by this release (see above).
- A monitor CSV exported from UptimeRobot still cannot be imported: only the v3 JSON, an event-log CSV and Uptime's own `url` CSV are read.
- Restoring an installation archive does not bring back the list of erased people. If, after a restore, your Business pairs again and its team list still names a person you had erased, that person could be invited again.
- A company that has signed an agent policy but has never sent any company settings is treated as running: its decision feed answers with an empty page instead of a refusal. No company token is accepted and no decision is shared in that state.
- A response body larger than 64 KiB fails the check as a target failure (`body-limit`), even when the status is correct. Point a monitor at a smaller page, such as a health endpoint, until a later release reads large pages.
- The limits listed under 0.4.0 to 0.5.6 still apply: hosted heartbeat evaluation needs a private runner, hosted Worker checks cannot pin connections, a member who is not the owner and has enrolled a second factor still verifies each new sign-in with the command line, and many features are partial; see the Status table in [CONTRACT.md](CONTRACT.md).

## 0.5.6 — 2026-11-11

Patch release from `main`; previous version 0.5.5. The monitor page, incident records and period reports now read in plain words instead of internal codes and raw JSON: places are named, failed checks say what was measured and what was expected, and the original saved data sits behind a **Raw data** disclosure. The local walkthrough in the README now works without Node on your `PATH`. No migration, no new required settings, and the pinned `@runeditrun/rer` stays at 0.2.108. Monitors, history, incidents, destinations and private settings are kept on upgrade.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), taken on 0.4.0, before the console changes of 0.5.0, 0.5.1, 0.5.2, 0.5.3, 0.5.4, 0.5.5 and 0.5.6.

### Plain words on the monitor page

- **Places are named.** Incident evidence, the period report (its response-time chart, table and incident list) and failure snapshots show a location by its name, such as a city, instead of an internal probe code. A place Uptime can no longer identify reads **Unavailable location**, and a report that covers every place reads **All locations**.
- **A failed status says what it measured.** An incident or a recent check that failed on the HTTP status now reads, for example, `Got 503; expected 200`, and each place's result is **Passed**, **Failed** or **Could not run** rather than a code.
- **Full check details read as a list.** The **Full check details** section shows the state, where it checks from, how often, and each rule with a label (request method, status, response-time limit and so on) instead of a block of JSON. The original saved settings and the engine's explanation are still there for support behind **Raw data**, and so are the observation and slot references of a saved failure snapshot.
- **Fewer internal ids.** Unpriced previews no longer show a cost line, the list of monitors selected in the catalog shows names only, and a monitor that is missing or deleted says so without printing its id.

### Running locally

- **The README walkthrough works without Node on your `PATH`.** Run `rer run practice-target` in a second terminal while `rer dev` is running: it prints the practice target's address, and the walkthrough's health URL and the `curl` commands that switch it between healthy and failing use that address. Before this the walkthrough read the port with a `node` command and stopped with `command not found` on a machine that had no Node of its own. The walkthrough's field names now match the monitor form.

### Upgrading from 0.5.5

No migration is added and nothing in your settings changes. Update an existing checkout with `pnpm install --frozen-lockfile`, then deploy as usual; a backup is still good practice before any upgrade (see the 0.5.4 notes below for the steps).

### Known issues

- A monitor CSV exported from UptimeRobot still cannot be imported: only the v3 JSON, an event-log CSV and Uptime's own `url` CSV are read.
- Restoring an installation archive does not bring back the list of erased people. If, after a restore, your Business pairs again and its team list still names a person you had erased, that person could be invited again.
- A company that has signed an agent policy but has never sent any company settings is treated as running: its decision feed answers with an empty page instead of a refusal. No company token is accepted and no decision is shared in that state.
- A response body larger than 64 KiB fails the check as a target failure (`body-limit`), even when the status is correct. Point a monitor at a smaller page, such as a health endpoint, until a later release reads large pages.
- The limits listed under 0.4.0 to 0.5.5 still apply: hosted heartbeat evaluation needs a private runner, hosted Worker checks cannot pin connections, a member who is not the owner and has enrolled a second factor still verifies each new sign-in with the command line, and many features are partial; see the Status table in [CONTRACT.md](CONTRACT.md).

## 0.5.5 — 2026-11-11

Patch release from `main`; previous version 0.5.4. You can now create a scheduled-job (heartbeat) monitor in the console. Pasting many URLs or a CSV now tells you what Uptime understood, and the import page lists the file formats it supports. Verifying a second factor for a sensitive action now guides you through it, including setting up your first authenticator. The run-locally guide shows the one `PATH` step a new `rer` install needs. It also moves Uptime to `@runeditrun/rer` 0.2.108. No new migration and no new required settings. Monitors, history, incidents, destinations and private settings are kept on upgrade.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), taken on 0.4.0, before the console changes of 0.5.0, 0.5.1, 0.5.2, 0.5.3, 0.5.4 and 0.5.5.

### Scheduled jobs

- **Create a scheduled-job monitor in the console.** In **New monitor › Fill in the form yourself**, choose **Scheduled job (heartbeat)** under **What to check**, enter a name, the expected interval and a grace period in seconds, and save. Before this you could only create one through the API or a definitions file.
- **Connect your job.** The new monitor's page shows **Connect your job** with this installation's real check-in URL and a **Copy command** button holding the `curl -fsS` line to add after your job succeeds. The URL is shown only for that visit and stored hashed; after a reload, **Create or replace check-in URL…** issues another and stops the old one at once. Anyone holding the URL can send repeated check-ins.
- **What the monitor shows.** A success marks it healthy at the next scheduled check, and a missed deadline (interval plus grace) marks it failing. Until the first success it stays unknown. A private runner has to be running: check-ins alone do not change health.

### Importing monitors

- **Paste many URLs or a CSV and Uptime works out which you gave it.** In **New monitor › Paste many URLs or a CSV**, a list of URLs (one per line) and a CSV with a `url` header are told apart automatically, and the columns of a CSV may come in any order. For example `url,name,interval` followed by `https://example.net/,Blog,60` creates a named monitor checked every minute, and `name,url,interval` works the same way. Intervals in a CSV are in seconds.
- **The import page lists the supported files.** **New monitor › Import a file** and **Settings › Backup and files** now have an **Accepted files and export steps** section. For each source (an Uptime monitor file, an UptimeRobot v3 monitor list, an UptimeRobot event-log CSV, Pingdom check details, Better Stack pages and a Site24x7 monitor list) it shows the export step, a short sample and a link to the guide. Better Stack monitor pages now have their own entry under **Choose the source**.
- **A monitor CSV exported from UptimeRobot is not read, and the page now says so.** A CSV headed `Friendly Name,URL/IP,Type,Interval (min)` is not a supported monitor export. Use the UptimeRobot v3 JSON, or paste a simple list with an Uptime `url,name,interval` header.
- **Moving-from guides.** The Pingdom, Better Stack and Site24x7 guides are now listed in the documentation and say which saved responses to use.

### Second factor

- **Verify to continue.** When a sensitive action needs a second factor, a dialog opens in place. If you already have a factor it takes an authenticator code, a recovery code or your passkey, and your action then finishes without retyping. Cancelling keeps what you had entered.
- **Set up your first authenticator on the spot.** If you have no second factor yet, the dialog offers **Add an authenticator** and **Enroll passkey**. Authenticator setup shows a QR code, a link that opens your authenticator app on the same device and the secret to type by hand; confirm with a current code, then save the ten recovery codes shown once. The same QR code appears under **Settings › People** › **Manage second factors**.

### Running locally

- **The one required `PATH` step.** [RUN-LOCALLY.md](RUN-LOCALLY.md) now shows, beside the first `rer dev`, the line to run when `~/.local/bin` is not on your `PATH`: `export PATH="$HOME/.local/bin:$PATH"`, kept in your shell startup file. Without it a new terminal says `rer: command not found`.

### rer 0.2.108

- Your checkout pins `@runeditrun/rer` to exactly 0.2.108. The one-line installer prints the `PATH` step above when it is needed. Authenticator setup adds one small library for the QR code to the checkout.

### Upgrading from 0.5.4

No migration is added. Update an existing checkout with `pnpm install --frozen-lockfile`, then deploy as usual; a backup is still good practice before any upgrade (see the 0.5.4 notes below for the steps). Nothing in your settings changes.

### Known issues

- A monitor CSV exported from UptimeRobot still cannot be imported (see above): only the v3 JSON, an event-log CSV and Uptime's own `url` CSV are read.
- Restoring an installation archive does not bring back the list of erased people. If, after a restore, your Business pairs again and its team list still names a person you had erased, that person could be invited again.
- A company that has signed an agent policy but has never sent any company settings is treated as running: its decision feed answers with an empty page instead of a refusal. No company token is accepted and no decision is shared in that state.
- A response body larger than 64 KiB fails the check as a target failure (`body-limit`), even when the status is correct. Point a monitor at a smaller page, such as a health endpoint, until a later release reads large pages.
- The limits listed under 0.4.0 to 0.5.4 still apply: hosted heartbeat evaluation needs a private runner, hosted Worker checks cannot pin connections, a member who is not the owner and has enrolled a second factor still verifies each new sign-in with the command line, and many features are partial; see the Status table in [CONTRACT.md](CONTRACT.md).

## 0.5.4 — 2026-11-11

Patch release from `main`; previous version 0.5.3. Erasing a person now also removes them from your Business team list and keeps them off it, and erasing one person no longer touches another person's agent records when their email addresses end alike. It also moves Uptime to `@runeditrun/rer` 0.2.107. One additive migration (`0089_business_retired.sql`); no new required settings. Monitors, history, incidents, destinations and private settings are kept on upgrade.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), taken on 0.4.0, before the console changes of 0.5.0, 0.5.1, 0.5.2, 0.5.3 and 0.5.4.

### Back up first

Back up while you are still on 0.5.3. Migration `0089` adds one table and changes nothing that is already stored, but a backup is the way back if anything goes wrong. On a hosted installation, download the product archive from **Settings › Backup and files** and back up the database with `npx wrangler d1 export <database> --remote --output exports/<database>.sql`. On your own computer, stop dev and run `rer export --output exports/uptime.rer`. Keep `.rer/deploy` and your private settings. Downloading a backup asks for a second factor verified in the last five minutes.

### Erasing a person

- **An erased person leaves your Business team list.** When you erase a person, Uptime now also removes them from the team list your Business has signed and sent, and from the Business settings that name them. If your Business sends a new update that lists them again, they stay off the list.
- **People erased on earlier versions drop off at your next Business update.** Anyone you erased on 0.5.3 or earlier is removed from the team list the next time your Business sends an update. Nothing is changed or deleted when you upgrade; the table the migration adds only holds markers that carry no name, email address or other detail of the person.
- **Erasing one person no longer touches another person's agent records.** Erasing `al@example.test` used to be able to redact the agent records of `sal@example.test`, because the addresses end the same way. Only the erased person's own records are changed now.

### rer 0.2.107

- Your checkout pins `@runeditrun/rer` to exactly 0.2.107, the version that carries the team-list erasure and the stricter record matching above.

### Upgrading from 0.5.3

Migration `0089_business_retired.sql` is applied by a deploy. It creates one table, `bs_retired`, and nothing else; it reads, moves and deletes no existing row.

- Your checkout pins `@runeditrun/rer` to exactly 0.2.107. Update an existing checkout with `pnpm install --frozen-lockfile`.
- Nothing in your settings changes.

### Known issues

- Restoring an installation archive does not bring back the list of erased people. If, after a restore, your Business pairs again and its team list still names a person you had erased, that person could be invited again.
- A company that has signed an agent policy but has never sent any company settings is treated as running: its decision feed answers with an empty page instead of a refusal. No company token is accepted and no decision is shared in that state.
- `rer deploy --dry-run` prints its closing "Needed for a real deploy" block twice. It is only repeated text.
- A response body larger than 64 KiB fails the check as a target failure (`body-limit`), even when the status is correct. Point a monitor at a smaller page, such as a health endpoint, until a later release reads large pages.
- The limits listed under 0.4.0, 0.5.0, 0.5.1, 0.5.2 and 0.5.3 still apply: hosted heartbeat evaluation needs a private runner, hosted Worker checks cannot pin connections, a member who is not the owner and has enrolled a second factor still verifies each new sign-in with the command line, and many features are partial; see the Status table in [CONTRACT.md](CONTRACT.md).

## 0.5.3 — 2026-11-10

Patch release from `main`; previous version 0.5.2. It moves Uptime to `@runeditrun/rer` 0.2.106 and makes a company's agent decision feed stricter about privacy: a company that has been stopped or detached can no longer pull decisions, and an older approval waiting on a stopped company is refused. One additive migration (`0088_agent_door_retired_refs_relay_privacy.sql`); no new required settings. Monitors, history, incidents, destinations and private settings are kept on upgrade.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), taken on 0.4.0, before the console changes of 0.5.0, 0.5.1, 0.5.2 and 0.5.3.

### Back up first

Back up while you are still on 0.5.2. Migration `0088` adds a table and replaces two database triggers, and it removes any decision-feed entry that was filed for the wrong company (see below); it cannot be undone. On a hosted installation, download the product archive from **Settings › Backup and files** and back up the database with `npx wrangler d1 export <database> --remote --output exports/<database>.sql`. On your own computer, stop dev and run `rer export --output exports/uptime.rer`. Keep `.rer/deploy` and your private settings. Downloading a backup asks for a second factor verified in the last five minutes.

### Company agents and privacy

- **A stopped or detached company can no longer pull decisions.** Uptime's agent decision feed now answers a company only while Uptime can positively tell that the company is running. If the company is stopped, or its signed settings say it is detached, the feed answers with an empty refusal, no company token is accepted, and no person or role the company named can approve anything.
- **Older approvals from a stopped company are refused.** An approval that was saved before an agent's company was recorded on it, and that was waiting on a company that has since stopped, is now refused as unavailable instead of running. The monitor it would have changed stays as it was. Approvals for work that did not come through the company are not affected.
- **One company's decisions no longer appear in another's feed.** If an installation was re-paired to a new company while an approval from the old one was still pending, that approval's result could be filed in the new company's feed. Migration `0088` removes only those entries; every audit record is kept. The new company's feed no longer includes anything about the old one.
- **Erased people stay erased through a restore.** A new table keeps a value-free marker for each erased person reference, so the reference stays retired when an installation archive is restored. The installation archive carries the table and your backup includes it.

### rer 0.2.106

- **Deploy rehearsal.** `rer deploy --dry-run` finishes cleanly: it prints its plan, lists what a real deploy still needs (including your owner name) and changes nothing.
- **Setup token.** Retiring the one-time setup token on a hosted installation no longer stops when Cloudflare returns only part of its list.
- **Sign-in link.** `rer signin` prints the link for an installation on a custom domain.
- **Run page badge.** The self-host card on the `/run` page now reads **On your computer** instead of **100% free**. It appears the next time the Run site is deployed.

### Upgrading from 0.5.2

Migration `0088_agent_door_retired_refs_relay_privacy.sql` is applied by a deploy. It creates the retired-reference table, removes only the cross-company decision-feed entries described above and replaces two relay triggers. It deletes no audit record, monitor, incident or setting.

- Your checkout pins `@runeditrun/rer` to exactly 0.2.106. Update an existing checkout with `pnpm install --frozen-lockfile`.
- Nothing in your settings changes. A company's agent decision feed starts answering again only while its company is running.

### Known issues

- A company-signed team roster still names a person you have erased. Erasing a member does not rewrite the signed roster the company sent, so that roster keeps the person's name until a later rer release changes how it is kept.
- A company that has signed an agent policy but has never sent any company settings is treated as running: its decision feed answers with an empty page instead of a refusal. No company token is accepted and no decision is shared in that state.
- `rer deploy --dry-run` prints its closing "Needed for a real deploy" block twice. It is only repeated text.
- A response body larger than 64 KiB fails the check as a target failure (`body-limit`), even when the status is correct. Point a monitor at a smaller page, such as a health endpoint, until a later release reads large pages.
- The limits listed under 0.4.0, 0.5.0, 0.5.1 and 0.5.2 still apply: hosted heartbeat evaluation needs a private runner, hosted Worker checks cannot pin connections, a member who is not the owner and has enrolled a second factor still verifies each new sign-in with the command line, and many features are partial; see the Status table in [CONTRACT.md](CONTRACT.md).

## 0.5.2 — 2026-11-10

Patch release from `main`; previous version 0.5.1. It fixes erasing a person whose agent has worked in Uptime: the person's name is now removed from what the agent did, and the owner's archive export and backup work again once an agent has acted. It also lets a company's agent schedule alert-destination drills within limits the owner consents to. Two additive migrations (`0086_alert_drill_schedules.sql` and `0087_agent_actor_refs.sql`); no new required settings. `@runeditrun/rer` stays pinned to exactly 0.2.96. Monitors, history, incidents, destinations and private settings are kept on upgrade; migration `0087` rewrites some stored audit labels (see below).

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), taken on 0.4.0, before the console changes of 0.5.0, 0.5.1 and 0.5.2.

### Back up first

Back up while you are still on 0.5.1, because migration `0087` changes stored audit and timeline labels and cannot be undone. On a hosted installation, download the product archive from **Settings › Backup and files** and back up the database with `npx wrangler d1 export <database> --remote --output exports/<database>.sql`. On your own computer, stop dev and run `rer export --output exports/uptime.rer`. Keep `.rer/deploy` and your private settings. Downloading a backup asks for a second factor verified in the last five minutes.

### Erasure and archives

- **Erasing a person also removes their name from what their agents did.** An agent that works for a member used to leave that member's name on the records of its work. Erasing the member now rewrites those records so they name a former member instead: the changes an agent saved, queued, dispatched, tested or discovered for them, its acknowledgements and assignments in an incident's history, and the agent door's own records of that member's agents, their calls and their events. A monitor an erased member's agent had edited no longer shows their name on its page. Drill consents and schedules that the member issued or was assigned to are erased with them. Notification sends an agent prepared for the erased member are removed with them. Records of other people's agents are untouched. This covers what Uptime itself keeps; an archive or backup made earlier still holds what it held then.
- **An agent's work is recorded under the agent's own identifier, not its sponsor's name.** In the audit, in an alert route's change history and in an incident's timeline, work an agent does is now filed under the agent (for example `agent:` followed by its identifier) rather than under a label that named the person it worked for. Nothing else about who may act, or what the company's policy decides, changed.
- **The owner's archive export and backup work once an agent has acted.** In 0.5.1, an archive taken after an agent had changed something could fail with **Invalid anonymized archive audit**. The archive now carries and accepts an agent's own identifier in the audit.
- **Older agent lines read "Agent legacy".** Before this release, the stored lines for an agent's earlier work carried the sponsor's name. Migration `0087` rewrites them in the audit, in alert route history and in incident timelines to a stand-in, so after upgrading those older lines in an incident timeline read **Agent legacy**. Every row, count and time stays; only the label changes, and the earlier name cannot be recovered from Uptime afterwards.

### Agents and alert drills

- **An agent can schedule alert drills inside limits you consent to.** In a destination's **Edit** dialog under **Settings › Alerts**, a company owner opens **Scheduled drills** and consents to a finite window, an interval and count, a confirmation wait with a bounded reminder limit, the internal route owner and a USD phone budget. The agent then schedules drills with `uptime.destinations.schedule_drills` and reads them with `uptime.destinations.drill_schedule`. Scheduled drills cover email, Slack and default JSON webhook destinations at zero phone charge; phone calls and custom webhook templates are not available for them.
- **Bounded and rechecked.** A scheduled run sends at most one current drill per due schedule, with no catch-up burst and no retry of a drill that was sent. Each occurrence rechecks the company's policy, the agent's authority, your consent, the credential and the window just before it sends. Rotating a destination's credential needs fresh consent before it can be drilled again.
- **Chasing the route owner and proposing a fix.** A drill's history keeps the provider's acknowledgment apart from the recipient's confirmation; a credential you declared expired produces an unsent failure. After the confirmation wait, the internal route owner is reminded in the Settings history, up to your limit, and the assigned member can read their own reminders at `GET /api/drill-reminders`. An unresolved gap shows a proposed replacement destination, the affected route revisions and a suggestion to escalate through Oncall. Those are suggestions only: nothing rotates a secret, sends a page, changes a route or contacts a replacement recipient. **Decline proposal** records the refusal and stops its reminders, and **Revoke consent** stops later scheduling and anything queued. Reminders send no external message. See [Schedule drills with an agent](docs/notifications.md).
- **Kept on this installation.** Consents, schedules, reminders and proposals are local to the installation and are erased with their destination or internal owner. Archives do not carry the authority to run a drill, and an earlier archive cannot restore an erased sponsor's attribution. Not every console action is available to agents yet.

### Upgrading from 0.5.1

Migrations `0086_alert_drill_schedules.sql` and `0087_agent_actor_refs.sql` are applied by a deploy. `0086` adds tables only. `0087` rewrites stored labels as described above and removes no rows.

- Nothing in your settings changes. No drill is scheduled until a company owner gives consent in a destination's **Scheduled drills**.

### Known issues

- A response body larger than 64 KiB fails the check as a target failure (`body-limit`), even when the status is correct. Point a monitor at a smaller page, such as a health endpoint, until a later release reads large pages.
- The limits listed under 0.4.0, 0.5.0 and 0.5.1 still apply: hosted heartbeat evaluation needs a private runner, hosted Worker checks cannot pin connections, a member who is not the owner and has enrolled a second factor still verifies each new sign-in with the command line, and many features are partial; see the Status table in [CONTRACT.md](CONTRACT.md).

## 0.5.1 — 2026-11-10

Patch release from `main`; previous version 0.5.0. It fixes sign-in for an owner who has enrolled a second factor: the console now asks for it instead of showing Access denied. It also adds alert-route teams, filters, business hours and a route drill to the console, export of a chosen set of monitors, tooltips on icon-only controls and more of the agent door, and it proves recurring maintenance across a clock change. Two additive migrations (`0084_agent_door_relay.sql`, `0085_incident_mention_dispatch.sql`); no new required settings. `@runeditrun/rer` is pinned to exactly 0.2.96. Monitors, history, incidents, destinations and private settings are kept on upgrade.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), taken on 0.4.0, before the console changes of 0.5.0 and 0.5.1.

### Back up first

Back up while you are still on 0.5.0. On a hosted installation, download the product archive from **Settings › Backup and files** and back up the database with `npx wrangler d1 export <database> --remote --output exports/<database>.sql`. On your own computer, stop dev and run `rer export --output exports/uptime.rer`. Keep `.rer/deploy` and your private settings. Downloading a backup asks for a second factor verified in the last five minutes.

### Sign-in

- **The owner is asked for the enrolled second factor at sign-in.** In 0.5.0, an owner who had enrolled a second factor ended on **Access denied** at the console, and on raw `second_factor_required` text at setup. Now, after the email link, the owner sees **Verify your second factor** at the address they opened: a console page, setup or an evidence page. Enter the authenticator app's current code or one recovery code, or use a passkey, and the console opens at that same address. A wrong code, or a code already used, is refused. **Sign out** leaves the step.
- **Opening the app from the Lobby, or an alert drill link, reaches the same step.** The sign-in and login pages send a signed-in owner who still owes the factor to it, and an alert drill link shows the step instead of raw text.
- Nothing else about access changed. Until the session is verified, every private page and API still refuses it, a sensitive action still needs a factor verified in the last five minutes, and a member who is not the owner still sees Access denied. A member who has enrolled a second factor still verifies each new sign-in with the commands in [Second factors](docs/mfa.md); the console does not offer them the step yet.

### Alerts and routing

- **Teams, filters and business hours on a monitor's alert route.** The route editor on the monitor page now sets the teams to tell, an environment, severity, check-location and origin filter, and the route's quiet hours: a daily window, or business hours, which tell people only inside an opening window on the weekdays you tick and hold every other time. Editing a route in the console keeps the teams already saved on it. **Settings › Alerts** manages teams and each person's own opt-in to alerts. A location filter names a monitor's configured check location.
- **Check and drill a route.** The route editor's check panel shows who would be told now. **Drill** then sends one clearly labelled drill with an acknowledgement link to each contact who would be told at this moment; excluded contacts, contacts held by quiet hours and fallback contacts are never messaged. It needs the same authority as a drill of a single destination.
- A two-team journey with production and staging routes is proven through the console, including real outages for each team. Alert routing is still partly built: expiry and renewal notices do not follow routes, geographic routing is not qualified and a managed geography does not exist yet.

### Maintenance

- **Recurring maintenance across a clock change.** A recurring window set in the America/New_York time zone for Sunday 01:30, across the November clock change, is now proven end to end: no alert while a failing monitor is inside it, no stray recovery, the observations kept, and the window ends or is cancelled on time. This proof changes no behavior of recurring windows.

### Incidents and follow-up

- **Mentions are recovered.** When a comment's mention is saved but the email to the mentioned member was not yet handed to the mail service, for example because the Worker restarted first, the next scheduled run sends it once, oldest first and in small batches. A mention that was already being sent is never sent again. Mentions work through the API and command line; the console does not offer them yet.
- **Owner follow-up in the console.** The signed-in console shows the same owner, response state, next due time and timeline as the incident API, before and after a restart, and the owner can reassign an incident there. Responders and editors still reassign through the API and command line. Follow-up and correlation remain partly built.

### Backup and files

- **Export selected monitors.** `GET /api/archive?monitor=ID&monitor=ID` exports the chosen monitors with their revisions, history, incident work, reports and notification history, as an owner or administrator with a second factor verified in the last five minutes. Up to 100 monitors are accepted. An export that would leave out a monitor another one depends on is refused, and Uptime never adds a monitor on its own to make it pass. Leaving out every `monitor` parameter exports the whole installation as before. The console has no control for this yet, and streamed or resumable transfers and time ranges are not built. See [Export selected monitors](docs/data.md).

### Checks

- **Certificate names are checked by default.** A monitor of an `https` address that is served a certificate for a different name fails its check, unless you chose to trust the certificate. This is now proven through scheduled signed checks; the behavior is unchanged. Network safety is still partly proven.

### Console

- **Tooltips on icon-only controls.** Each icon-only control, such as the monitor checkboxes, removing a filter or a category, the **?** disclosures and removing an Up or down rule, now shows a short tooltip with the same name that screen readers hear.

### Agents

- **Agent door at rer 0.2.96.** Run Edit Run Business agents can now also delete an internal incident comment, which counts as a destructive step for your company's policy, and renaming a destination without changing whether it is enabled is treated as a standard step. Migration `0084_agent_door_relay.sql` adds the agent decision relay; it stays off unless the installation has the existing owner claim. Not every console action is available to agents yet.

### Upgrading from 0.5.0

Migrations `0084_agent_door_relay.sql` and `0085_incident_mention_dispatch.sql` are applied. Both are additive, and existing rows are kept.

- **Second factor at sign-in, replacing the 0.5.0 note.** An owner who has enrolled a second factor no longer needs a command-line verification before the console opens: the console asks for the factor. Other members who enrolled one still verify each new sign-in with the commands in [Second factors](docs/mfa.md) before the console opens. Sensitive actions still need a factor verified in the last five minutes. Local `rer export` and `rer import` still need such a verified session too.

### Known issues

- A response body larger than 64 KiB fails the check as a target failure (`body-limit`), even when the status is correct. Point a monitor at a smaller page, such as a health endpoint, until a later release reads large pages.
- The limits listed under 0.4.0 and 0.5.0 still apply: hosted heartbeat evaluation needs a private runner, hosted Worker checks cannot pin connections, and many features are partial; see the Status table in [CONTRACT.md](CONTRACT.md).

## 0.5.0 — 2026-11-01

Minor release from `main`; previous version 0.4.3. It changes how you add and edit monitors, adds a Locations page and an Alerts page in Settings, hands confirmed incidents to Oncall, retries signed-webhook alerts and adds fallback contacts, imports more from other monitoring services and UptimeRobot's outage history, and adds members, second factors and scheduled reports. 26 additive migrations; no new required settings. `@runeditrun/rer` is pinned to exactly 0.2.94. Monitors, history, incidents, destinations and private settings are kept on upgrade.

Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png), taken on 0.4.0 before this release's console changes.

### Back up first

Back up while you are still on 0.4.3. On a hosted installation, download the product archive from **Runner / archive** in the console and back up the database with `npx wrangler d1 export <database> --remote --output exports/<database>.sql`. On your own computer, stop dev and run `rer export --output exports/uptime.rer`. Keep `.rer/deploy` and your private settings. After the upgrade the backup is in **Settings › Backup and files**, and it asks for a second factor (see Upgrading from 0.4.3).

### Add and edit monitors

- **New monitor starts from your website.** Enter your site's address and Uptime proposes checks to start. **Other ways to add** lets you fill in the form yourself, paste many URLs or a CSV, import a file, follow a service's status, or discover endpoints from your DNS, a published API spec or your deploys. Setup now asks only for your website, and even that is optional; with no monitors yet, the console opens on the form for your first.
- **One form for new and edited monitors.** It asks what to check, how often and from where. **Up or down** lists the rules a check must pass, added one at a time with **Add rule** (page contains, page must not contain, a pattern, a header, a JSON value, a response time) instead of the old JSON box, beside how many failed checks in a row open an incident and how many passes close it. Settings most monitors never change, such as the request method, timeouts, extra attempts, a private network, the monitor's own external check and certificate trust, wait under **Advanced**.
- **A clearer monitor page.** One status line names each failing location in plain words, with the 24-hour share and when a running maintenance ends. Edit the Up or down rules in place, see the newest checks at a glance, and quiet alerts for 15 minutes with one button.
- **A tidier list.** Filters fold behind one **Filter**, bulk actions appear once you select monitors, rows are more compact, and a monitor in maintenance shows when it ends.
- **Locations.** **Locations** lists where your checks run from. **Add location** gives one command to run on any machine with Node 22.13 or later and network access to your Uptime; it needs no Uptime checkout, and its join key works once. A new location is named after the place it connects from, and you can rename or remove it. Each monitor ticks up to three locations (two for a browser flow) under **Check from**, and a new location can join every monitor with room in one step.
- **The External check URL is in Settings › General.** A change there reaches every monitor's next check without saving each monitor; a monitor can still keep its own URL under **Advanced**.

### Alerts and destinations

- **Settings › Alerts.** Each destination is one row with **Send test** and **Edit**; Edit holds Enabled, the request preview, the latest test, secret rotation and Delete. A line above the list names anything that would stop an alert from going out, and **Settings** and **Alerts** show a count while a destination cannot send.
- **Who is told by default.** Choose all enabled destinations or only the ones you tick, each with its own delay and repeat. Before you apply, Uptime shows who would be told and which monitors choose their own route.
- **Retries for signed webhooks.** An incident alert to a signed webhook that fails or gets no clear answer is sent again with the same delivery ID: by default up to six attempts within ten minutes, honoring Retry-After. Other 4xx answers stop at once. Email and Slack are still sent once.
- **Fallback contacts.** A route can name up to three fallback contacts, in order. When a contact's incident alert fails, or is still uncertain after a deadline (two minutes by default), the first fallback gets it, then the next, each with a line naming the contact it follows.
- **Quiet hours.** A contact can hold its alerts during a daily window in its own time zone; they go out when the window ends.
- **Sent alerts** lists the newest five sends with each answer, and **All sent alerts** the rest. A fallback and the contact it followed each name the other.
- Root-cause categories are managed in **Settings › Alerts**. The installation's one time zone for alerts, reports, maintenance and job schedules is in **Settings › General**.

### Hand incidents to Oncall

- **Native Oncall handoff.** In **Settings › Alerts**, add a webhook destination with the request format **Oncall handoff**, Oncall's source, service, environment and severity, and a bearer token that is stored but never shown again. Uptime then sends confirmed failures, their reminders and matched recoveries to [Oncall](https://github.com/just-every/run-oncall) as Oncall's own events. A retry repeats the same event, so Oncall can tell it is a duplicate. Test sends and drills never go to Oncall. See [Hand an Uptime incident to Oncall](docs/oncall-handoff.md).
- **What was delivered, fact by fact.** **Sent alerts** shows **Acknowledged**, **Received** and **Responded** separately for each Oncall alert. Acknowledged needs Oncall's matching receipt. Received and Responded stay Unknown, because Oncall does not yet offer a way to read them, so Uptime never claims that a person saw or acted on an alert. In Oncall's current release paging stays off: it records responder coordination beside your existing pager. A recovery in Uptime does not resolve the incident in Oncall.

### Import

- **Backup and files.** The backup, monitor files and past imports are together in **Settings › Backup and files**, which replaces Definitions.
- **More from other services.** Saved Site24x7 monitor lists (Website, REST API, Port, Ping and DNS) and saved Better Stack monitor pages (status, keyword, ping and single-port TCP) now convert, with each difference shown before you apply. Saved Pingdom check details keep their tags as labels. A third-party status monitor in a saved UptimeRobot, Better Stack or Site24x7 file becomes a followed service. Imported monitors still arrive paused, and anything not converted is named with its reason.
- **UptimeRobot contacts and seats** can be previewed through the API; nothing is created and nobody is notified.
- **Monitors as code.** The command line also takes monitor definitions written in TypeScript, run on your own machine, and a CI key limited to one environment and chosen tags can preview and apply them. A supported subset of Playwright tests imports as browser flows without running your test code.

### History

- **UptimeRobot outage history.** Saved UptimeRobot logs (CSV) and incident pages import through the API and command line as separately labelled source history, matched to the monitors you moved. Reports and reads can show Uptime's own figures, UptimeRobot's or both blended, each with its own denominator, and an imported batch can be removed. Imported history never changes Uptime's own checks, incidents or alerts. The console does not show imported history yet, and history from Pingdom, Better Stack and Site24x7 cannot be imported yet.

### Reliability

- API transactions and browser flows can run setup and cleanup steps, up to three attempts each. A cleanup that cannot finish shows on the monitor page until you resolve it, and a step that could spend money or change live data needs an exact, expiring grant with a spend limit.
- Console sections switch in place, and a filtered monitor list keeps its filters in its address so you can bookmark it.
- Hosted HTTP checks identify themselves with an `Uptime/<version>` User-Agent and a link that explains them.
- `rer dev` no longer fails to start when the local Worker's automatically chosen port is taken at the last moment. In `rer dev` and `rer demo`, email is reported as sent without being sent, and the demo sends no alerts.
- TanStack Start is updated to 1.168.60 for a published security advisory (GHSA-qx66-fv34-fjm8).

### People and sign-in

- **Members.** In **Settings › People**, invite people as an admin, editor, responder or read-only member, optionally limited to services or teams. The console is not yet built for members with a narrower role than admin; they work through the API and command line for now.
- **Second factors.** Enroll an authenticator app or a passkey in **Settings › People**, and keep the ten recovery codes shown once. The owner can require a second factor for everyone. Read Upgrading from 0.4.3 before you enroll.
- **Keys.** Create monitoring read keys and CI keys with an expiry and a chosen set of monitors or tags, see when each was last used, and revoke it.
- **Agents.** Run Edit Run Business agents can work with Uptime through its MCP door, as a named person within that person's current role, with your company's policy deciding each call. Not every console action is available to agents yet.

### Reports, page speed and providers

- **Scheduled reports.** From **Settings › Alerts**, send a one-time, daily, weekly or monthly report for a monitor or its service to an email or Slack destination.
- **Page speed.** A page-speed monitor loads a page in a real browser on your runner and fails when it goes over the budgets you set, such as largest contentful paint. An optional real-user beacon, off until you turn it on, measures only visitors who consent, by page, device, country and US state. Parts of the real-user figures, such as error counts, percentiles and bot exclusion, are not yet fully proven.
- **Third-party providers.** Follow the published status of a provider, or chosen parts of it, from a catalog of 24, such as AWS, Stripe and Cloudflare; Auth0 and Fastly cannot be followed yet. A provider's issue arrives as a dependency notice through the monitor's alert route, never as an Uptime incident, and shows beside any incident it overlaps as the provider's own claim. Website discovery also proposes a monitor for a provider status page your site links to, with its components offered unticked; a provider monitor never changes your own monitors.
- **Discovery.** Discovery from your DNS, sitemap, OpenAPI document, Route 53 or Cloudflare zone, or GitHub, Vercel, Netlify or CodeDeploy deployments proposes monitors for you to review; nothing runs until you start it. These readers follow each provider's documented API but have not yet been tried against a live provider account.
- **Incidents.** Incidents on your own monitors that share a dependency, service or group and start close together can be acknowledged together; each keeps its own evidence and recovery. Responders and editors can take or reassign an incident, comment, mention a member and set its root cause through the API and command line.

### Install and docs

- Getting started is one line, `curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-uptime`, and the deploy guide adds having Run Edit Run set Uptime up on your own Cloudflare account, by request for now.

### Upgrading from 0.4.3

Migrations `0057_location_names.sql` through `0083_agent_work.sql` are applied (there is no `0076`). All are additive, and existing rows are kept.

- **Where things moved.** The menu is Monitors, Locations and Settings. Notifications moved to **Settings › Alerts**; the archive and Definitions to **Settings › Backup and files**; the External check URL and the alert time zone to **Settings › General**; metrics keys and Business imports to **Settings › Integrations**.
- **Runners keep working.** A runner's own network label is now ignored. Location names you typed are kept; the built-in `owner-network` location takes a generated name on upgrade and the name of its place on its runner's next contact. Monitors that copied the installation's External check URL now follow Settings; other URLs stay their own.
- **Sensitive actions need a second factor.** Downloading or restoring a backup, importing, adding or deleting a destination or rotating its secret, adding, renaming or removing a location, creating keys, changing members, erasing, and saving a browser flow, API transaction, mail check or a monitor that uses a private network or runner credentials now ask for a second factor verified within the last five minutes, so enroll one in **Settings › People** first. The console does not yet ask for that factor when you sign in: once you have one, verify each new sign-in with the commands in [Second factors](docs/mfa.md) before the console opens. Local `rer export` and `rer import` need such a verified session too.

### Not in this release

- No SMS, voice, phone push, Microsoft Teams, Discord, Telegram, Zapier or Make alerts; no PagerDuty or Splunk On-Call handoff; no status-page publishing through Lamp; no Terraform provider; no SSO or SCIM; no USD cost estimates; no migration from Checkly, OpenStatus or Hyperping.
- No managed check locations: every location is a runner you run.
- Many features are partial: see the Status table in [CONTRACT.md](CONTRACT.md).

### Known issues

- A response body larger than 64 KiB fails the check as a target failure (`body-limit`), even when the status is correct. Point a monitor at a smaller page, such as a health endpoint, until a later release reads large pages.
- The limits listed under 0.4.0 still apply: hosted heartbeat evaluation needs a private runner, and hosted Worker checks cannot pin connections.

## Source-history judgment carried from main — 28 October 2026

Main `01481aa78afb3ba2a2f63dcc03733266089093ae` reports the following source-history proof. This is a carried implementation report, not a new status promotion.

tests/definitions-import.mjs (proveSourceHistory and proveHistoryUpgrade in tests/source-history-support.mjs) proves bounded/name-specific refusals, populated upgrade, unchanged native state/quorum/incidents/notifications/follow-up, re-import and batch removal. tests/reporting.mjs and tests/read-api.mjs (assertHistoryReport; proveHistorySourceReads in tests/definitions-import.mjs) prove exact 73/125/3601-second source outages in a 90-day JSON/CSV/PDF/API report, separate source/Uptime denominators, labeled weighted blending, exact OpenAPI source selections through owner/scoped-key reads, named unavailable-source refusals, paginated source incidents and overlap cutover adjustment. tests/archive-roundtrip.mjs retains source labels/batch IDs/digests inactive; tests/erasure-audit.mjs (proveHistoryErasure) proves all source-table receipt counts.

## Contract cleanup fix — 28 October 2026

- Replace the nine reported Base restatements with Uptime deltas and map the inherited text to its Base duties; remove SURFACE-004's inherited attribution point. Retarget URL-capability receipts to HEARTBEAT-003 and mention mail to INCIDENT-002 in the retained safety rules.
- Move the carried adopted defaults to RL-13 through RL-16; RL-8 and RL-11 retain their existing decisions. Gap cells now describe delivered and missing outcomes.

### Carried qualification and receipt notes moved out of Gap cells

These are historical reports, not a new qualification of the fix candidate.

**DISCOVERY-001 — held-key report of 26 October 2026.** Held-key round (26 October 2026), SD receipt report only: domain discovery for run-uptime.com recorded apex and www A and AAAA answers using the runner's default system resolver without a controlled listener or resolver override, seven proposals from three GETs and one rejection; GitHub Actions discovery for the run-uptime repository owned by just-every and its owner-started rediscovery recorded 12 and 2 allowlisted GETs, all HTTP 200, zero proposals and no rejection, using the production owner's broader classic PAT rather than the specified fine-grained read-only credential; Cloudflare receipts recorded zone metadata at HTTP 200 and DNS records at HTTP 403 with the original token, followed by six GETs, including zone metadata and a three-record DNS response both at HTTP 200, ten proposals and one rejection with a separately supplied credential described as restricted to run-uptime.com with Zone Read and DNS Read. The receipts recorded three incorrect DNS expectations of 100:: for proxied Cloudflare names and zero adopted monitors or created provider objects. The existing tagged discovery journey asserts that proxied names do not propose hidden origin DNS expectations, including mixed proxy flags, while DNS-only records retain their published-answer proposal. These receipt-reported observations are not assertions of the tagged tests or proof here of live provider-account authorization, publicly delegated DNS resolution or a live GitHub rejection. Route 53, Vercel, Netlify and CodeDeploy remain at the authorized provider edge only, USD cost projection remains blocked on COST-001, continuous upkeep remains AGENT-001's, and DISCOVERY-001 remains partial.

**CODE-001 — carried local report, recorded 28 October 2026.** Local typecheck/build and the real definitions, read-API, access-matrix and operator-security journeys pass; the changed definition/security guides are personally inspected at 1440 and 390 with no overflow, serious/critical axe finding or hydration mismatch. Exact-head branch Verify remains required.

**ACCESS-003 — carried local report, recorded 28 October 2026.** Targeted operator-security, access-matrix, definitions-import, archive-roundtrip and command-journey pass locally; exact-head branch Verify remains required. Settings enrollment and fresh step-up now have owner/member TOTP, ten shown-once recovery codes, CDP WebAuthn enrollment, stale policy/key refusal with the same API reason, factor removal and require-all policy proof at 1440/390 (tests/security-controls-browser-support.mjs within tests/operator-security.mjs). The original acceptance clause remains unchanged. The failed exact-pin console verification remains open.

**ROUTING-001 — carried source note, recorded 28 October 2026.** The preserved R1 and R2 source has no recorded Verify and does not close the routing gaps; RL-11 holds the deployment ruling.


- Demote FLOW-003 and MAINT-001 where the carried evidence proves the monitor snapshot API and DST previews, but not the named incident-detail door or scheduled New York recurring-window failure. The acceptance points retain their full scope.
- Re-audit every asserted outcome of the 22 carried-done clauses for named doors, verbs and enumerated cases. Demote PING-001 because initial unchecked coverage does not assert coverage after stopping a running probe. Name the cited incident-detail and signed-webhook fallback assertions and correct the rebinding and sandbox-checkout assertion references.

## 28 October 2026 — contract cleanup to the RER contract standard

CONTRACT.md was rewritten to the RER contract standard from main `a492c68b79754ded94cf5a75e9564c29a50f3215` and moved onto main `dc096c027d5172b1c9ff64afea2c7f76faf4bcef` (native Oncall handoffs; BOUNDARY-001 stays partial with its new Evidence and Gap carried). Nothing was cut and no status was promoted: `docs/contract/COVERAGE.json` places every old sentence of CONTRACT.md, the hand-written ACCEPTANCE.md and docs/CLAIMS.md, `docs/contract/ID-MAP.json` maps every old id, and `docs/contract/DONE-AUDIT.md` checks every point of every clause that was done.

- One-capability parts were split out: HEARTBEAT-003 (receipt forms and scheduler snippets) and HEARTBEAT-004 (heartbeat settings from incumbents) from HEARTBEAT-002; INCIDENT-002 (mentions), INCIDENT-003 (root cause), INCIDENT-004 (publishing a comment to the status page) and INCIDENT-005 (comment and root-cause custody) from INCIDENT-001; READAPI-002 (uptime and response-time reads) and READAPI-003 (incident reads) from READAPI-001. References to those ids in the contract, docs, tests and seed.json were retargeted to the part that now owns the subject.
- ACCESS-002 (enterprise SAML/OIDC SSO and SCIM) moved to Later; no other tier moved.
- The carried-done audit kept 22 of the 45 done clauses done and demoted 23 to partial, each with a Gap naming the unasserted outcome: HTTP-001, EVIDENCE-001, STATE-001, AUTHORITY-001, HEARTBEAT-001, ARCHIVE-001, ERASURE-001, PRESENCE-001, NOTIFY-001, DELIVERY-001, PUBLIC-001, STARTUP-001, PUBLIC-002, API-002, TCP-001, DNS-001, TLS-001, DOMAIN-001, SCHEDULE-001, ROUTING-002, WEBHOOK-001, MANAGE-001 and METRICS-001. INCIDENT-004 is missing, because publishing to the status page (LAMP-001) does not exist.
- Real-world-only proof became Field proof register rows R-1 to R-11. Base duties are cited in a Shared duties table; ARCHIVE-001 and STARTUP-001 record their owner-authorized supersessions of BASE-DATA-001 and BASE-OPS-001.
- Rulings moved to RULINGS.md (RL-1 to RL-12 from the contract text; ct's RL-101 verbatim). The retained safety rules and implementation detail moved to `docs/contract/safety-rules.md`, and the hand-written ACCEPTANCE.md is kept as `docs/contract/acceptance-before-cleanup.md`. ACCEPTANCE.md and docs/CLAIMS.md are now generated.
- The Agent surface was written: the monitoring-operator specialist, its class computation, the tool table and SURFACE-001 to SURFACE-005 (missing; Uptime has no MCP door yet). Agent clauses that said a person approves an agent's step now name the class the step carries and leave the outcome to the company's policy.
- The homepage claims, which no old file mapped, were mapped from the live homepage (21 claims).
- Done-row Gap notes, the old Status section's round notes and the 23 October clarifications are kept below in the contract source as it stood before the cleanup.

## 0.4.3 — 2026-10-20

Patch release from `main`; previous version 0.4.2. One additive migration, `0056_import_door_archive.sql` (the import door's archives); keep every earlier migration file and history. No new required settings. Back up the console archive and database first, as for any upgrade; monitors, history, incidents, destinations and private settings are kept, and a native or Platform-managed archive made by 0.4.2 restores into 0.4.3.

- **Cutover status for Run Edit Run.** `POST /api/rer/cutover-status` answers a signed `cutover-status` grant and a `{since}` time with each alert destination's host and its deliveries sent and accepted since then, and the monitors and incidents created since. Counts, ids and hosts only; it writes nothing.
- **The Business import door is Base's, byte for byte.** Every recorded Base copy moves to rer 0.2.71 and `@runeditrun/rer` is pinned to exactly 0.2.71. The door's reversal-policy divergence is gone: Uptime's undo keeps and reports a monitor edited or enabled since through Base's `reversalPolicy` option at job creation. The door gains Base's `archive` and `restore-check` actions.
- **Run Edit Run's UptimeRobot exports import.** A Business upload is refused only when a request field Uptime withholds holds a live credential by the import door's own rule. An export from rer, which removes credentials and marks them (`[removed]`, `removed@`, `?api_key=removed`) but keeps user names, other headers and request bodies, now imports; Uptime withholds every request field from the monitors, plans and records it keeps, and a monitor whose URL carried credentials is refused alone with its reason.
- **Erasure reaches every archive naming the monitor.** Erasing a monitor now also withdraws the bytes of a Business archive outside the source it retires when that archive names the monitor, including one that is the only copy left; the archive's header stays and `restore-check` answers 410.
- **`?keyword=` and `?author=` URLs import.** The import kit now reads a query parameter as a credential only by its whole name parts, so a monitor URL such as `https://example.com/status?keyword=up` previews and imports like any other. A real credential parameter (`?api_key=`, `?access_token=`) still refuses its entry alone, with its reason.
- **The console refreshes in place.** The console still reads new results every few seconds, but each view now updates only what changed instead of rebuilding itself. Open sections stay open, typed form values stay, and the page no longer flashes its loading placeholders or jumps its scroll position.
- **Homepage and docs tidy-up.** The run site's hero drops its second free-and-open-source line (the alternative line keeps its place), and the docs menu no longer draws a marker over the current page's name.
- Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Known issues

- A response body larger than 64 KiB fails the check as a target failure (`body-limit`), even when the status is correct. Point a monitor at a smaller page, such as a health endpoint, until a later release reads large pages.
- The limits listed under 0.4.0 still apply: hosted heartbeat evaluation needs a private runner, and hosted Worker checks cannot pin connections.

## 0.4.2 — 2026-10-19

Patch release from `main`; previous version 0.4.1. No new migrations and no new required settings. Back up the console archive and database first, as for any upgrade; monitors, history, incidents, destinations and private settings are kept.

- **Business-provisioned installs.** When Run Edit Run installs Uptime for an approved Business plan (`RER_IMPORT_DOOR=on` with its owner-claim trust), the owner's first claim opens the Business import door. A later claim changes nothing, the owner can still switch it off and on in **Runner / archive → Business imports**, and a self-hosted `rer deploy` keeps it off.
- **Runner status for Run Edit Run.** `POST /api/rer/runner-status` answers a signed `runner-status` grant with the private runner's contact state (`fresh`, `stale` or `never`) and time, never the runner key. Without a valid grant it refuses.
- **Steadier pages on slow connections.** Moving between the monitor list and the monitor editor no longer drops the console theme while the editor loads, so navigation keeps full-size targets. The slow-response guide link on a monitor's page is a full-size target even before its panel styles arrive.
- **Upgrading a 0.4.0 installation keeps its keys without a manual step.** Uptime 0.4.0 deployed its own saved session and runner keys over the ones rer generated beside them. The one-time move of those settings into `.rer/deploy/<environment>.secrets.env` now keeps the keys the installation actually uses, so signed-in owners, the private runner and saved owner and mail settings carry on after the upgrade. The deploy names the keys it kept, never their values. A differing owner input, such as the owner email, still stops the move without overwriting anything.
- Every recorded Base copy moves to rer 0.2.66. `@runeditrun/rer` stays pinned to exactly 0.2.66.
- Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Known issues

- The Business import door keeps its recorded reversal-policy divergence from Base until Uptime adopts the rer release carrying Base #298 (rer 0.2.67).
- The rer 0.2.67 deploy fixes (a declared `MAIL_PROVIDER_API_KEY` and a provider budget scaled to pending migrations) are not in this release; it stays on rer 0.2.66.
- A response body larger than 64 KiB fails the check as a target failure (`body-limit`), even when the status is correct. Point a monitor at a smaller page, such as a health endpoint, until a later release reads large pages.
- The limits listed under 0.4.0 still apply: hosted heartbeat evaluation needs a private runner, and hosted Worker checks cannot pin connections.

## 0.4.1 — 2026-10-19

Patch release from `main`; previous version 0.4.0. Back up the console archive and database first. Six additive import-door migrations preserve existing monitors, history, incidents, destinations and private settings. No new required settings.

- Deployment automatically moves legacy `production-secrets.json` and `environments/<environment>/secrets.json` settings into `.rer/deploy/<environment>.secrets.env` on the next deploy. It preserves saved owner and mail inputs and every environment's keys, including production's, without manual conversion or rotation. A differing value already kept by rer stops the move with the key name and paths, never secret values. Old JSON files are removed only after verification and are never recreated; fresh installs use only the environment settings files.
- Include the shared import door for moving monitor definitions. Migrations `0050_business_import_door`, `0051_import_custody_replace`, `0052_import_door_apply_failure`, `0053_import_door_scopes`, `0054_business_import_undos` and `0055_business_import_writes` are additive; retain all prior migration files and history.
- Fix archive export and restore on Platform-managed installations by explicitly keeping the Platform migration ledger local. Restore preserves the receiving installation's own permanent migration history; unknown tables still refuse export.
- Generate API and mail test credentials at runtime so Platform's hosted source scan accepts the source without scanner exceptions. Authentication, cleanup and secret-redaction assertions remain enforced.
- Include the release installer journey's corrected label and the runner restart snapshot race fix.
- Keep the recovery journey's keyboard-focus assertion on the same history entry while new scheduled checks arrive. Wait for editor styles and fonts before checking accessibility during client navigation.
- Pin `@runeditrun/rer` to exactly 0.2.66.
- Product screenshot: [scheduled check and recovered incidents at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

## 0.4.0 — 2026-10-19

Minor release from `main`: many new check types, routing and reporting features, and thirteen additive migrations. `@runeditrun/rer` is pinned to exactly 0.2.65. Monitors, history, incidents, destinations and private settings are kept on upgrade.

### Back up first

Before upgrading a hosted installation, export the product archive from **Runner / archive** in the console and back up its database with `npx wrangler d1 export <database> --remote --output exports/<database>.sql`. Keep `.rer/deploy` and your private settings. For a local installation, stop dev and run `rer export --output exports/uptime.rer`.

### What you get

- **More check types.** TCP ports, DNS records (with an authoritative-server resolver), TLS certificates and domain registration expiry run in the hosted Worker or a private runner. UDP request/response, ICMP ping (IPv4 and IPv6), SMTP/POP3/IMAP mail checks and multi-step API transactions need a private runner.
- **Fuller HTTP checks.** Complete status, body, regular-expression, header, JSON and response-time assertions; monitor-bound request credentials kept on the runner; explicit TLS trust exceptions (pinned fingerprint, private CA, or acknowledged ignore) for legacy targets.
- **Slow-response alerts** separate from outages, with their own notices and report time.
- **Heartbeat jobs.** Start, success and failure receipts with exit codes and a masked output excerpt, run durations and late runs, cron-style schedules, and a separately issued scheduler URL. The console shows each key once with ready-to-run curl, wget, Bash, crontab, systemd, Kubernetes, GitHub Actions and Windows examples.
- **Alert routing.** Route confirmed incidents by monitor, service and group, with per-contact delays, outage reminders and recoveries sent to the same recipients as the trigger.
- **Custom webhooks.** Request templates, methods, form or query delivery, local header values and optional HMAC signing, with a request preview.
- **Incident work.** Owner-only notes and comments with visible edit history, root-cause categories and a timeline beside the monitoring evidence; incident notices in the owner's saved time zone.
- **Failure evidence.** Redacted HTTP failure snapshots, bounded connection diagnostics and optional redacted failure-page screenshots, with scoped evidence sharing.
- **Reports and reads.** Period reports with US time zones, SLA targets and PDF/CSV export; incident CSV; a versioned read API (`/api/v1`) for monitors, uptime, response times and incidents; scoped Prometheus metrics and a Grafana dashboard.
- **Catalog operations.** Search and filter by project, environment, service, group, tag and owner; bulk add, label, pause, resume, clone and plan maintenance; recurring maintenance windows.
- **Private locations.** Scoped buyer-network runner grants for private HTTP, TCP and browser checks.
- **Browser flows** (runner only): isolated Chromium, Firefox and WebKit journeys with desktop and phone profiles and redacted failure artifacts. See [Browser flows](docs/browser-flows.md) for what is supported.
- **Moving in.** Definitions previews read UptimeRobot v3 monitor lists and logs, Pingdom HTTP check details and Better Stack heartbeat pages. New monitors arrive paused.
- **Fixed before release** (found by the release gate on a hosted installation upgraded from 0.3.0): the console archive export refused with "Invalid auxiliary archive attempt" because `0049` copied the console's check-start lease into the delivery history; `0050` removes it. Restoring an archive into a fresh hosted installation refused with "Restore requires empty installation" because the receiving owner's own sign-in email counted as data; it no longer does.
- The catalogue line is now one plain sentence: "Monitor your sites and scheduled jobs, track outages and notify your team."
- Product screenshot: [a recovered incident on a scheduled local check at 1440 pixels](.github/assets/release/uptime-0.4.0-monitor-1440.png).

### Upgrading from 0.3.0

Migrations `0038_cron_runs`, `0039_incident_work`, `0040_alert_routes`, `0041_heartbeat_jobs`, `0042_webhook_templates`, `0043_notification_preferences`, `0044_contact_schedules`, `0045_slow_acknowledgements`, `0046_heartbeat_url`, `0047_failure_snapshots`, `0048_failure_page_policy`, `0049_auxiliary_attempts` and `0050_auxiliary_kick_lease` are applied. All are additive; existing rows are kept, except that `0050` removes the console's check-start lease, which `0049` had copied into the delivery history.

A hosted installation deployed with 0.3.0 may still have `.rer/deploy/production-secrets.json` and `.rer/deploy/environments/<environment>/secrets.json`. The Unreleased deployment update moves their saved owner, mail and environment settings into `.rer/deploy/<environment>.secrets.env` automatically, preserving existing keys. Keep these files and the deployment records when upgrading; follow the [current upgrade guidance](docs/deploy.md#update-an-existing-deployment). No manual secret-copy step or rotation is needed with that update.

### Not in this release

- No SMS, voice, phone push, Microsoft Teams, Discord, Telegram, Zapier or Make delivery; no on-call paging or Lamp status-page handoff; no Terraform provider; no page-speed or real-user monitoring; no third-party status catalog; no Site24x7 or Checkly-style migrations; no SSO, SCIM or multi-factor sign-in.
- Several target clauses are partial: see the Status table in [CONTRACT.md](CONTRACT.md).
- The homepage's "Pinned connections" applies to private-runner checks; hosted Worker checks validate every DNS answer and redirect but cannot pin the connection ([Security](docs/security.md)).
- The homepage's heartbeat line needs a private runner on a hosted installation: the Worker alone does not evaluate heartbeats.
- The homepage still says there are no ping or browser checks; this release adds both for private runners.

### Known issues

- Slack delivery is covered by local tests with a fake Slack edge; this release's gate did not post to a real Slack workspace.
- A hosted Worker cannot reach another Worker's `workers.dev` address on the same Cloudflare account: monitors and webhooks aimed at one return HTTP 404 there.
- Hosted scale beyond the documented [Limits](docs/limits.md) is not load-tested.

## 0.3.0 — 2026-10-16

Minor release: adds the Managed mail provider. No migrations since 0.2.0; existing data and private settings are preserved.

- Hosted public checks start during authenticated console activity while a new Cron schedule activates. Discovery and heartbeat screens explain their private runner requirement.
- JSON assertion failures show bounded diagnostics, with values redacted for sensitive paths and credentialed requests.
- Relay rate limits respect Retry-After; ambiguous sends remain uncertain and are never automatically resent.
- Local sign-in uses rer dev’s private owner handoff; captured-mail pages are removed.
- Product screenshot: [scheduled check and recovered incident at 1440 pixels](.github/assets/release/uptime-0.3.0-monitor-1440.png).

- Mark credential fixtures and examples explicitly synthetic so hosted source checks accept them.

- Managed hosting sends sign-in links and email notifications through the RER mail relay, with no provider account or API key to enter. Configure fills and hides `MAIL_PROVIDER`, `MAIL_FROM`, `MAIL_RELAY_URL` and private `MAIL_API_KEY`; Assisted and Free keep their existing SendGrid, Resend and Cloudflare Email Sending options.
- Pin `@runeditrun/rer` to exactly 0.2.24 and adopt its Base mail adapter: Managed mail sends from Workers, refuses relay redirects and supports relay-stamped automatic-mail headers.
- RER Open app links to `/signin?login_hint=<email>` prefill the email field through Base's shared sign-in page.

## 0.2.0 — 2026-10-15

`@runeditrun/rer` is pinned to exactly 0.2.20.

### Hosted installs need no runner for public checks or alerts

- Hosted public HTTP and keyword checks run in the Cloudflare Worker every minute, with the same immutable claims, retries, external check and evidence acceptance as a private runner. A private runner is optional; add one for private networks, heartbeats or runner-local credentials.
- The hosted Worker sends signed JSON webhook and Slack incoming-webhook alerts itself, as it already did email. It uses the payloads a private runner sends and the same custody: one attempt per event and destination, never resent after an uncertain result, and whichever of the Worker or a private runner claims a delivery first is the only one that sends it. Before, a hosted install without a runner queued these alerts forever.
- The runner contact indicator (Notifications and Runner / archive) reflects only an authenticated private runner's requests. The Worker's own checks no longer mark it Fresh. Notifications says when the installation sends queued notifications itself.
- Each scheduled run stays within the Workers Free plan's 50 outbound requests: at most 35 go to public checks and the rest to notifications and the watch. A check that does not fit waits, still due, for the next minute's run; a check that runs out partway through is Unknown with a "Not checked" reason, never a target failure. Retries and shared external checks reuse one DNS answer per run. See [Limits](docs/limits.md).
- A target whose hostname does not resolve (NXDOMAIN, or no A or AAAA records) is a failed check with that cause, so a lapsed domain or deleted DNS record opens an incident. This applies to hosted checks and private runners. A resolver error or a private-address answer stays a runner problem (Unknown).
- A monitor or external check on the app's own address is refused at save with a pointer to a private runner, and an existing one or a redirect back to the app records Unknown instead of a false failure: a Worker cannot fetch its own workers.dev address.
- Worker checks identify themselves as `uptime-worker/0.2.0` in their User-Agent.

### Owner access, onboarding and incidents

- `rer signin [--environment NAME]` prints a one-time owner sign-in link from the deploying checkout's Cloudflare credentials, with no email needed (additive migration `0037_owner_signin`).
- `/login` no longer offers the first-owner claim once an owner exists.
- The console issues a heartbeat monitor's one-time key with its ready-to-run curl command.
- Each monitor shows its incident history (start, end, duration and evidence), also at `GET /api/monitors/:id/incidents`.
- A signed-in member who is not the owner lands on an access-denied page instead of the console.
- First-run setup starts `example.com` in one step, shows an editable external-check field when a proposal is refused, and no longer mentions browser checks. The healthy digest waits until monitors exist.
- The monitor reason shows confirmation and recovery progress capped at their thresholds (`1/1`, not `8/1`).
- Browser flows are no longer part of the documented feature set ([Limits](docs/limits.md)).

### Deployment

- rer 0.2.20 checks before building that production sign-in can send email, using its shared names. Set `MAIL_PROVIDER` (also for SendGrid), `MAIL_FROM` and `MAIL_API_KEY` on every `rer deploy`, including updates; Uptime stores `MAIL_API_KEY` under the selected provider's own setting, so saved settings and Worker secrets are unchanged.
- rer 0.2.20 retires the separate `rer outbox` command; run `rer dev` again to print its `RER_OPEN` link. The `outbox` package script is removed.
- `pnpm run health -- --environment NAME` accepts the forwarded `--`, and `rer deploy --dry-run` prints the actual resource plan.
- A named environment deployed again after `rer deploy --environment NAME --remove --yes` gets fresh `SESSION_SECRET`, `SETUP_TOKEN` and `UPTIME_RUNNER_KEY` instead of the values left in its settings file, which for an environment deployed before per-environment secrets were production's.
- Each named deploy environment now also has its own `SESSION_SECRET` and `UPTIME_RUNNER_KEY` in `.rer/deploy/environments/<environment>/secrets.json`, so a session or runner key from one environment is refused by another; environments deployed earlier keep their values. First-run setup names the environment's settings file, and `node scripts/runner-start.mjs --environment NAME` starts that environment's runner.
- Each named deploy environment now has its own one-time setup token, kept in `.rer/deploy/environments/<environment>/secrets.json`; the deploy hook returns the token it deployed so rer can claim the owner, and environments deployed earlier keep their token.

### Upgrading from 0.1.3

Only migration `0037_owner_signin` is applied; monitors, definitions, history, incidents, destinations and private settings are kept. There are no new required Worker settings.

## 0.1.3

- Runner handoffs no longer reset incident confirmation or recovery while older undelivered checks await a skip decision; skipped checks still show missing coverage.
- Console controls added while an action is finishing stay disabled until its latest read completes, and an unexpected concurrent action asks the operator to wait rather than silently dropping the click.
- Browser flows remove their private profile folder even if the runner is killed while the browser is launching.
- The Verify job limit increases from 30 to 40 minutes because the complete suite can take 29.7 minutes.

- Browser flows also remove a credential the site echoes with its case changed and percent-encoded (an accented sign-in address in a lowercased path) or encoded twice (`%2540`); a check that a lagging vantage skipped no longer resets confirmation or recovery, so an incident both vantages see is confirmed while one of them lags steadily by more than an interval.
- Browser flows remove credential values before cutting a URL to 300 characters, so a value across the cut is no longer stored nearly whole, and match each character as typed or percent-encoded, so a sub-addressed sign-in echoed with only its '@' escaped is removed too; a vantage that falls behind skips the checks it missed rather than running two of its own checks back to back, and each skipped check keeps that vantage's part as missing evidence.
- Browser flows replace every named credential value in their trace, final URL and reason with `[credential]`, keep profiles in a runner-owned 0700 folder that a hard stop cannot leave behind, label a recovery after a type change as a changed definition, and hold the flow limit under concurrent saves; an email whose claim release fails returns to the queue when its claim expires and is sent once, and each vantage keeps a full interval between its own scheduled checks.

## Contract source before a492c68b79754ded94cf5a75e9564c29a50f3215

# Product contract

Target edition: 16 October 2026. Uptime is a complete website uptime and API monitoring product for a US small-business site or application operator replacing Pingdom (SolarWinds), UptimeRobot, Better Stack Uptime or Site24x7, with the monitoring-as-code and transaction depth buyers seek from Checkly, OpenStatus and Hyperping. Prices/budgets are USD, phone defaults are US numbers, and schedules/reports support US time zones and daylight saving.

The product discovers, operates and maintains trustworthy monitoring of the actual customer outcome: HTTP/API, every named protocol below, job heartbeats, multi-region and private checks, browser transactions, expiring assets, actionable alerts and reporting. Oncall owns full responder coordination and Lamp owns customer-facing status communication; their integrations are part of Uptime's monitoring job. No gap in implementation reduces this destination.

This is a target contract, not a release verdict. Every named clause states the buyer behavior and its acceptance journey. The final table distinguishes done, partial and missing at current code; a cited local test does not establish hosted placement, live migration, provider receipt or accessibility certification. Existing clause IDs and the owner-accepted 13 October archive policy and 16 October three-second readiness budget are preserved. This documentation round changes no homepage, interface or runtime behavior.

## Product target

| | |
| --- | --- |
| Category | Website uptime and API monitoring |
| Incumbents a buyer switches from | Pingdom (SolarWinds), UptimeRobot, Better Stack Uptime, Site24x7 (and the monitoring-as-code challengers Checkly, OpenStatus and Hyperping) |
| First buyer | A US small-business site or application operator |

## Existing guarantees and supported customer journeys

- **HTTP-001 — Signed HTTP monitoring.** Public hosted HTTP(S) and keyword checks run in the Cloudflare Worker; private checks use the separately scoped Node runner. They retain the exact immutable assertion bundle and bounded transport evidence, and require authenticated claims and signed results; the control plane must reject contradictory completion. Hosted Worker checks leave through Cloudflare's shared egress and have no dedicated source address; published allowlistable probe addresses and probe identification are PROBE-002's. See [Integrity and authority](#integrity-and-authority) and [Network and credentials](#network-and-credentials). **Acceptance evidence:** Create an HTTP(S) and keyword monitor through the owner API, run scheduled hosted and signed runner work against a controlled HTTPS service, fail its status/text, recover it and inspect the immutable assertions and transport evidence.

- **EVIDENCE-001 — Immutable scheduled evidence.** Definitions, scheduled slots and every retry attempt retain revision, policy, fixed selected probes, runner identity, timings, status, assertions and error category; retries never erase failures, and observation/state/outbox commit atomically. See [Evidence and state](#evidence-and-state) and [Integrity and authority](#integrity-and-authority). **Acceptance evidence:** Through signed claim/result routes submit failure, retry, late and duplicate attempts, restart, and read history; each attempt and its revision remains identifiable and observation/state/outbox either all commit or none do.

- **STATE-001 — Fixed coverage and incident hysteresis.** Missing or expired passing coverage is Unknown, partial failure stays visible, independent-vantage agreement and scheduled confirmation determine Failing, and complete fresh scheduled passing evidence plus recovery threshold is required for recovery; manual checks and maintenance never rewrite observations or scheduled policy. See [Evidence and state](#evidence-and-state). **Acceptance evidence:** Run two assigned network vantages through partial, missing, stale, failing and recovering slots; inspect Unknown/Degraded/Failing and thresholds. A manual pass, absent probe or maintenance expiry cannot fabricate recovery.

- **AUTHORITY-001 — Server-side scoped authority.** Every private document, read, mutation and export requires server-side operator or scoped runner authority, missing configuration fails closed, browser mutations enforce configured origin, and expired/foreign attempts cannot alter current evidence, and duplicate attempt identities cannot overwrite it; a signature identifies a key holder rather than proving truthful observation. See [Integrity and authority](#integrity-and-authority). **Acceptance evidence:** Open private documents and call native/framework APIs while signed out, revoked, cross-origin or using a foreign/expired runner signature; require refusal with no product writes, then succeed with the authorized session or scoped runner.

- **NETWORK-001 — Pinned bounded destination execution.** Every public DNS answer and redirect hop is validated fail closed; private-runner numeric sockets preserve Host and TLS identity, hosted checks use Cloudflare’s public Internet fetch transport, unsafe/mixed addresses and HTTPS downgrade are rejected, cross-origin redirects strip request authority, and synthetic grants and protected origin-bound local credential files retain their separate custody limits. The PROBE-002 identification header follows these credential rules and is stripped on cross-origin redirects. See [Network and credentials](#network-and-credentials). **Acceptance evidence:** Exercise real controlled HTTP/TLS endpoints with mixed DNS, rebinding, hostname mismatch, redirects, downgrade, forbidden addresses, credentials and execution bounds; inspect requests and prove rejected destinations receive no connection or authority.

- **HEARTBEAT-001 — Revision-scoped receipt evaluation.** Hashed owner-issued tokens and, in the header form, increasing sequences protect server-time receipts, ingress cannot advance health, and scheduled signed completion must match its exact installation-local claim snapshot; stale, future, paused, foreign-revision or imported receipts cannot establish Healthy. These rules bind every receipt form of the buyer-facing job heartbeat in HEARTBEAT-002. See [Network and credentials](#network-and-credentials). **Acceptance evidence:** Issue and rotate a heartbeat token through the owner door, send increasing receipts, miss one, and evaluate scheduled signed snapshots; replay, old tokens, imported or foreign-revision receipts cannot change current health.

- **ARCHIVE-001 — Inactive validated restore.** Bounded versioned archives require integrity and semantic validation before transactional restore into empty product data, preserve historical evidence, erasure receipts and the permanent anonymized action audit, create paused current revisions, interrupt leases and quarantine alerts; installation-local sessions, keys, grants, request credential values, heartbeat authority, contact, webhook and Slack URLs, and signing keys are excluded; destination definitions and retained notification histories are portable, and imported evidence cannot establish current health or replay events. The source erasure journal fences copies made before a later erasure when that journal accompanies the restore. A local CLI receiving checkout must run setup first to establish its owner and settings. The owner accepted this installation-authority and endpoint-credential archive policy on 2026-10-13; it is an intentional replacement, not BASE-DATA-001 equivalence. See [Portability and retention](#portability-and-retention) and [Integrity and authority](#integrity-and-authority). **Acceptance evidence:** Export a populated installation including TCP, DNS, TLS and domain monitors, establish a different receiving owner, import into empty product data, then export/read history and repeat the restore. Each protocol’s settings and immutable revisions/slots survive; definitions are paused, leases interrupted, delivery quarantined, secrets/authority absent, history retained and later erasure journals enforced; corrupt/nonempty imports write nothing.

- **IMPORT-001 — Reviewed definition files and inactive imports.** A versioned definition file (2 MiB, 500 monitors, UTF-8 JSON, editor fields only, no request secrets or installation authority) or saved UptimeRobot v3 monitor pages are previewed without writes as create, unchanged, change, refused or unsupported per entry with a plan digest, validated by the editor's own validation; apply refuses a digest that no longer matches and otherwise writes the whole plan in one transaction as new paused monitors or new revisions that keep enabled, maintenance and runner assignments; nothing in a file enables a monitor, issues a heartbeat token, schedules a notification or touches a destination. Each apply is a batch; undo pauses what it created and restores what it changed while their revisions are unchanged, reports the rest and never removes history. Batches travel in archives as restored history without authority. Through this definition-file door a log export is recognized and counted only. Storing it as labeled source history for reports is HISTORY-001's migration import, and no imported history ever becomes evidence. Unmeasured: no real UptimeRobot export and no hosted run. See [Definition files and imports](#definition-files-and-imports). **Acceptance evidence:** Preview, apply, export and undo definition JSON and saved UptimeRobot pages through the owner routes and CLI. Malformed/hostile/secret-bearing inputs and stale digests write nothing; creations stay paused, changes keep operational state, unsupported fields are named and history is never made current evidence.

- **RETENTION-001 — Explicit storage custody.** Product and observation metadata and legacy development sign-in records have no automatic age/count deletion; operator erasure removes captures for the associated operator, and local reset clears the installation. Expired sessions, authentication/public rate-limit state and short-lived login-attempt counters are cleaned up. Expired or confirmed alert-drill links lose their capability material while drill history stays; retired destination secrets are scrubbed only after owner rotation/deletion and in-flight sends finish; a proven-unsent integration-attempt reservation can be removed while its delivery history remains. Other expired operational records, including discovery jobs, change status and remain stored unless an owner erases the associated entity or resets the installation. Raw target response bodies and probe-request secrets are not retained in observations; the only target content kept is EVIDENCE-002's bounded, redacted, access-controlled failure snapshot, stored apart from observations under owner-set retention, carried in archives and erased with its monitor or on owner request. Webhook and Slack endpoint URLs and signing keys remain installation-local, available email addresses travel as destination definitions, and retention changes must never silently improve the fixed denominator or historical health. See [Portability and retention](#portability-and-retention). **Acceptance evidence:** Judge custody and every declared cleanup class at current supported bounds. Populate product, authentication, rate-limit, drill, credential and attempt records; run expiry, maintenance and restart through runtime doors and compare surviving identities. Only declared transient data/secret material disappears; no cleanup improves uptime or removes retained product history.

- **ERASURE-001 — Operator-directed entity erasure.** An owner can erase a monitor with its evidence and dependent notification/heartbeat records, a destination with its credential copies, or an operator while another active owner remains. Monitor erasure requires typing the current monitor name. Each completed erasure returns a receipt with entity kind, per-table counts and completion time, and returns it only after the transaction containing the erasure, audit entry and portability fence succeeds. Requests based on stale monitor or destination state cannot re-create erased rows. The last active owner cannot be erased: local installations use `rer reset --yes`, while hosted installations require replacement by redeployment. Uptime has no R2 upload feature, so product erasure has no uploaded attachments to remove. Already downloaded archives, messages already sent to external recipients and requests already in progress remain outside local erasure. See [Erasure and audit](#erasure-and-audit). **Acceptance evidence:** Erase each supported entity through the owner API, including stale concurrent requests and the original owner with a successor. Inspect the atomic per-table receipt, audit and journal; the last owner is protected and an old archive with the later journal cannot resurrect erased records.

- **AUDIT-001 — Durable anonymized audit.** Destructive actions, automated notification attempts and operator authentication-mail sends record actor or feature, time, action, subject kind and an opaque subject reference. Audit history is portable and survives erasure of the subject; erasing an operator anonymizes its prior actor references. The audit contains no monitor names, target URLs, email addresses or destination URLs. See [Erasure and audit](#erasure-and-audit) and [Portability and retention](#portability-and-retention). **Acceptance evidence:** Perform destructive actions, notification attempts and authentication-mail attempts through public doors, erase an actor and round-trip an archive; inspect durable opaque subjects and anonymized actors without planted names, addresses, URLs or secrets.

- **PRESENCE-001 — Contact separate from health.** Only accepted scoped claims and signed results refresh server-time contact, the 120-second freshness threshold never proves process liveness or target health, and restart, unavailable reads and archive omission preserve that distinction. See [Contact, interface and delivery](#contact-interface-and-delivery). **Acceptance evidence:** Read Never seen, make accepted idle claims/results, age contact, reject foreign requests and restart. Reads and health checks do not refresh contact; unavailable reads and restore cannot imply runner or target health.

- **INTERFACE-001 — Honest durable operator feedback.** Textual state/freshness/reasons, immutable history, labels, keyboard controls and responsive layout expose persisted evidence; failed reads show Unknown, action errors survive polling, busy reconciliation excludes controls and editing rejects assertion overrides. See [Contact, interface and delivery](#contact-interface-and-delivery). **Acceptance evidence:** Use the real owner console at 1440 and 390 with healthy, stale, failing and unavailable monitors; edit assertions, force read/action errors and polling, navigate by keyboard and inspect focus, text state, overflow, accessibility tree and axe results.

- **NOTIFY-001 — Authorized installation-wide destinations.** An owner may configure email, signed JSON webhook, or Slack incoming webhook destinations for all monitors in one installation; only scheduled incident transitions generate automatic notifications, and a test send cannot change monitor evidence or incident state. The hosted Worker submits email through the configured Base mail adapter and sends webhooks and Slack without a private runner; a private runner can also claim notification work. Webhook destinations also take WEBHOOK-001's configurable method, content type, custom headers and payload template. Destination credentials are installation-local and are not restored from archives. See [Contact, interface and delivery](#contact-interface-and-delivery) and [Network and credentials](#network-and-credentials). **Acceptance evidence:** Create/rotate/disable email, Slack and signed webhook destinations, cause scheduled failure/recovery and a test send through actual Worker/runner delivery doors; inspect one job per enabled destination, credentials, exact signing, escaping and unchanged health for tests.

- **DELIVERY-001 — Bounded notification acknowledgment.** Each event and destination without receiver-side deduplication (email, Slack incoming webhooks and the other channels DELIVERY-002 names), every test send and every drill gets one automatic send attempt. A RER relay 429 with Retry-After confirms non-acceptance and queues another submission after that delay. For those sends HTTP 500, connection loss, timeout, and unknown outcomes remain uncertain and are not automatically sent again; deduplicating destinations retry and every route can fall back to another contact under DELIVERY-002. Accepted means the configured provider or endpoint acknowledged the request; it does not mean a person received, read, or acted on it. See [Contact, interface and delivery](#contact-interface-and-delivery). **Acceptance evidence:** At authorized provider edges return accepted, proven-unaccepted relay 429, HTTP 500, timeout and connection loss; restart during claims. Only the proven-unaccepted case requeues automatically; uncertain started sends never replay and acceptance remains distinct from receipt.

- **PUBLIC-001 — Public landing and documentation.** At the app origin, `/` is the unauthenticated Lobby, `/docs` is public documentation, `/setup` is first-run setup, and the private operator console and editor are `/app` and `/app/monitor`; private documents require an owner session. The separate marketing site serves `https://run-uptime.com/` and `https://run-uptime.com/run`. The app Lobby at `/` and the marketing landing at the run-site `/` are distinct surfaces. **Acceptance evidence:** Open app-origin Lobby, docs and setup signed out, then sign in for /app and /app/monitor; separately read the marketing site and /run. Their routes remain distinct and private documents reject unsigned access.

- **BOUNDARY-001 — Monitoring ownership and honest delivery claims.** Uptime owns checks, evidence, routing, repeat reminders and monitoring reports. It feeds full paging and responder coordination to [Oncall](https://github.com/just-every/run-oncall), PagerDuty or Splunk On-Call, and public incidents, branded pages and subscriber updates to [Lamp](https://github.com/just-every/run-lamp) or Atlassian Statuspage. Teams, Discord, Telegram, SMS, voice and push are supported target channels under the clauses below. One network label is one vantage; provider acknowledgment never proves human receipt or response. Geographic placement, browser execution and accessibility require their own measured evidence. **Acceptance evidence:** Configure an alert and a sibling handoff, inspect acknowledged/received/responded as separate facts and simulate lost probes/providers; no duplicate network labels, acknowledgment or missing evidence becomes a delivery or availability guarantee.

- **DRILL-001 — Recipient-reported alert drills.** An owner can run an alert drill on one destination: the existing test event with drill wording, sent once through the same path with no automatic resend, plus a one-time confirmation link (random capability, stored only as a bound hash, single use, 24-hour expiry, one drill and one destination). Opening the link shows a page; only a same-origin POST confirms, and unknown, used, expired and foreign links answer 404 alike. The console keeps Submitted, Acknowledged (or Uncertain/Failed with its code) and Recipient confirmed as separate lines, and does not measure whether anyone acted. A confirmed drill is a report by the recipient that one message reached a person at one time. It is never evidence of monitoring, a delivery guarantee or a human response, and it changes no monitor evidence, state or incident. Proof belongs to the destination's current credential: a new address or URL or a rotated secret makes it Never proven, and drill history stays with the installation, so a restored destination is Never proven. See [Alert drills](#alert-drills). **Acceptance evidence:** Drill email, Slack and signed webhook through the actual delivery runtime: GET/HEAD never confirm, same-origin POST confirms once, expired/replayed/foreign links refuse, 500 stays uncertain, rotation resets proof and archives/logs contain no capability or endpoint secret.

- **STARTUP-001 — Required configuration diagnostics.** A shared configuration table validates required and conditional bindings for the Worker, scheduled entry point, local app, preview, setup, deployment and private runner before each begins work. Missing or malformed required values stop the entry point and name the variable without printing its value; a Worker configuration failure returns 503, including at `/health`. Hosted mode requires the selected Base mail provider and its sender configuration. See [Configuration diagnostics](#configuration-diagnostics). **Acceptance evidence:** Start each runtime entry point with required and conditional bindings missing/malformed; diagnostics name bindings without values and health returns 503. Restore settings and recover; exercise D1/ASSETS faults inside the owner-approved three-second readiness response budget.

- **PUBLIC-002 — Declared sessionless paths and rate limits.** Every sessionless route and emitted static path is declared in `seed.json` with its authentication rule and rate-limit class. D1 applies owner-tunable per-client limits in fixed 60-second windows and returns 429 with `Retry-After` after the class limit. A declaration does not bypass route-specific session, runner, heartbeat or development-key checks. Limit values are marked estimated and not load-tested. See [Public paths and rate limits](#public-paths-and-rate-limits) and [Integrity and authority](#integrity-and-authority). **Acceptance evidence:** Enumerate declared sessionless paths against emitted routes, exceed configured public limits, inspect Retry-After, and remove counter storage; each route retains its own authentication checks and admission fails closed.

- **FLOW-001 — Supported isolated browser transactions.** Login, signup and checkout are supported monitored customer paths with explicit intended outcomes, immutable revisions, safe synthetic accounts and scheduled consensus. A constrained editor and isolated Playwright execution share the same evidence and authority rules. Every required outcome must pass; missing browser/credentials is Unknown. Per-run process/profile isolation, sanitized environment, network filtering, hard time/byte limits and credential-origin binding apply to all scripts. Human approval is required for effects beyond an explicitly authorized synthetic transaction. A changed-definition recovery is labeled and never presented as proof of the original outcome. Support qualification covers independently placed real-browser vantages and the complete login, signup and sandbox checkout outcomes. Reusable scripts and fixtures are required under FLOW-002, failure artifacts under FLOW-003, browser/device coverage under FLOW-004, and setup/teardown and effects grants under API-004; secret-bearing grants require ACCESS-003 second-factor step-up, and reports spanning migrated history require HISTORY-001 source segments. FLOW-001 is done only when its own acceptance and each of these dependent clauses are done. **Acceptance evidence:** Configure supported login, signup and sandbox checkout journeys, run independent real-browser vantages, break required outcomes and recover through signed results. Wrong credentials, missing elements, server errors, slow pages, private redirects/subresources, extra origins and absent browsers have distinct retained outcomes; weakened definitions cannot silently clear the original incident.

## Target clauses

### Target extensions to existing journeys

- **NETWORK-002 — Explicit TLS trust exceptions for legacy targets.** For self-signed, private-CA or legacy targets, a monitor can pin a buyer-supplied CA certificate or a leaf-certificate SHA-256 fingerprint (the preferred option). It can instead set an explicit per-monitor "ignore certificate errors" option, which an owner enables after a warning. Either exception is labeled on the monitor and in its evidence, and each slot records the TLS error it bypassed. An exception never applies after a redirect to another origin, and request credentials (API-002) are never sent to an unverified certificate unless that monitor's owner has granted it separately. TLS-001 still reports the certificate truthfully, and NETWORK-001's full verification remains the default. UptimeRobot's "ignore SSL errors" setting and its Pingdom equivalent import onto this option and are named in the preview. **Acceptance evidence:** Against a controlled self-signed target, see the default check fail with a TLS error, then pass with a pinned fingerprint and with the ignore option. Rotate the certificate and see the pinned monitor fail. Follow a cross-origin redirect and see verification enforced. Inspect the labels and the bypassed-error evidence, and import an UptimeRobot monitor with "ignore SSL errors" set and see the option in the preview.

  *Status:* done.

- **ARCHIVE-002 — Whole-workspace archives at monitoring scale.** Whole-workspace export, OPS-001 backup and restore handle SCHEDULE-002's scale: 500 monitors on 30-second checks from 3 locations (about 4.3 million attempts a day) with at least 90 days of retained history. The archive streams in bounded chunks under a manifest with per-chunk digests rather than as one 2 MiB document. Restore keeps ARCHIVE-001's validation, inactive-restore and erasure-fencing semantics and resumes after interruption. Exports for a time range or a subset of monitors are available. Any remaining bound is shown in the console before export, and an export over that bound refuses with its counts; it never truncates. Storage capacity and archive size at this monitoring scale remain unmeasured; current view/archive bounds are not storage-capacity measurements. **Acceptance evidence:** Populate 500 monitors with 90 days of 30-second, three-location history, export it, interrupt and resume the export, and verify the manifest digests. Restore into an empty installation and compare every table's counts and ARCHIVE-001 transformations. A 120-monitor account exports in full, and a range or subset export matches its selection.

### Monitoring and operations

- **MONITOR-001 — Owned monitor catalog and lifecycle.** An operator organizes monitors by project, environment, service, tags, owner and dependencies; bulk create/edit/pause/resume/clone/search/filter preserve revision and incident history. Every monitor names its intended customer outcome, schedule, locations, assertions, maintenance and alert policy. Pausing never erases downtime. Bulk add takes a pasted list of URLs (one per line) or an uploaded CSV of up to 500 rows. The CSV has a `url` column and optional `name`, `type`, `keyword`, `interval`, `tags` and `group` columns. Settings shared across the batch (type, interval, locations, alert route, tags) fill whatever the rows leave out. A preview without writes marks each row as create, duplicate of an existing monitor, or refused with its reason (an invalid URL, a forbidden destination under NETWORK-001 or a quota). It also shows COST-001's projected traffic and cost. Apply creates the accepted rows in one transaction, as one IMPORT-001-style undoable batch. The monitors start paused unless the owner chooses "enable after create" in the reviewed preview. **Acceptance evidence:** Create production/staging monitors in the console/API, bulk change a selected tag, clone one, pause/resume another and compare revision, ownership and incident history before/after. Paste 50 URLs, including a duplicate, an invalid URL and a private address, with a shared 60-second interval, two locations and a route. The preview marks 47 creates, 1 duplicate and 2 refusals with reasons. Apply with "enable after create" and see 47 monitors checking on their first slot. Undo the batch, and a CSV upload with per-row names and tags produces the same plan.

  *Status:* partial.

- **API-001 — Complete HTTP and API assertions.** HTTP(S) methods, safe redirects, custom headers/body, expected status sets/ranges, keyword presence and absence, response headers, latency, nested JSONPath and regular-expression assertions evaluate the exact saved bundle with bounded redacted diagnostics. A transport 200 cannot pass a failed business assertion. **Acceptance evidence:** Save checks through the editor/API against a controlled endpoint; independently break absent/present keywords, status range, response headers, JSON arrays/nested paths, regex and latency, then inspect the distinct failures and unchanged saved criteria.

- **SLOW-001 — Slow-response alerts distinct from outages.** A monitor can set a slow threshold, separate from any API-001 latency assertion: a response time over N consecutive slots, or a percentile over a window, per location or across locations. Crossing it opens a Slow degradation event with its own route, contacts and notices under ROUTING-001/ROUTING-002, plus a slow-recovered notice. A Slow event is not an incident: it does not count as downtime in availability or SLA figures, and REPORT-001 reports it as slow time. A latency assertion stays a failure for buyers who want slowness to count as down. Pingdom `responsetime_threshold` and Site24x7 static greater-than response-time thresholds with consecutive poll-count rules map onto Slow during migration. Site24x7 AI, average/time-window and percentile strategies explicitly refuse conversion and require an owner-set local policy. Better Stack’s [public Uptime API monitor schema](https://betterstack.com/docs/uptime/api/create-a-new-monitor/) exposes `request_timeout`, a transport failure timeout, and no separate slow-threshold field. A Better Stack `request_timeout` maps only to the transport timeout, never to Slow; cutover asks the owner to set a slow threshold explicitly. Uptime retains the full consecutive/percentile, per-location/across-location Slow capability. **Acceptance evidence:** Set a 2,000 ms slow threshold over 3 slots on a controlled endpoint and slow it to 3,000 ms. A Slow notice reaches its route, no incident opens, uptime is unchanged and the report shows slow time. Recover and see the slow-recovered notice. A latency assertion on another monitor still fails that monitor as down.

- **API-002 — Authenticated monitoring and secret lifecycle.** Basic, HTTP Digest and bearer, OAuth 2.0 acquisition/refresh, JWT signing and mTLS client certificates use owner-authorized secret references, least scope, expiry/rotation and exact origins. Test accounts and credentials remain under installation/runner custody; auth errors remain distinguishable from application failures and secrets never enter evidence or exports. **Acceptance evidence:** Use each authentication mode against an authorized endpoint, expire/rotate/revoke it and redirect cross-origin; show expected failure/recovery, refusal of foreign references and no planted secret in storage, logs, browser artifacts or archives.

  *Status:* done.

- **API-003 — Multi-step API transactions.** A scheduled backend transaction shares scoped authentication, variables and extracted response values across ordered requests, asserts each business outcome and records per-step timing. Setup, failure and cleanup remain visible; a later success cannot erase an earlier failed requirement. **Acceptance evidence:** Create a login/create/read/delete API journey through the supported configuration door, fail a middle assertion and expire shared auth, then inspect step history and cleanup without leaking extracted secrets.

- **API-004 — Safe setup and teardown.** Browser and API journeys run bounded setup/teardown fixtures using synthetic accounts, Stripe test mode and buyer sandbox resources; cleanup runs after failure or cancellation and leaves durable actionable cleanup debt when it cannot complete. Live purchases, destructive writes or refunds require an exact time-limited grant and spend limit. As built: setup and cleanup steps make at most 3 attempts inside the wall time and a reserved cleanup share, and the count is retained per step; request steps are never replayed. A browser flow's optional setup and teardown fixtures use the API step vocabulary, engine, origin and network controls, and extracted values stay on the runner. A cancellation stops the journey, still runs cleanup and is recorded as cancelled (Unknown), never a pass; teardown never changes a browser verdict. A cleanup step that cannot complete (denied at the network edge, out of attempts, or missing a value the target reported creating) is a visible cleanup failure and leaves one retained cleanup debt naming the monitor, revision, slot, attempt, step, attempt count, last failure category and created time, with its open or resolved state and resolution note and time; it holds no extracted value, credential or response body, travels in archives and is removed by monitor erasure. Open debt is separate from monitor health: it never makes a failing target Healthy or a healthy one Failed. At 3 open debts for a monitor the next run refuses new setup and reads Unknown with the named reason; only the owner's explicit, idempotent and audited resolution closes debt, never a later passing run. A step is live when the owner marks its effect (`live-payment`, `refund`, `destructive-write`), it is a refund, anything it sends has a Stripe live-mode key shape, or its response says `livemode: true`; it is refused (runner category `grant`, nothing sent except for a live response) unless an active grant names the monitor and effect, with an expiry within 24 hours and an integer spend limit (a request spends its integer `amount`, at least 1), rechecked on every attempt. Grants are revisioned, audited and installation-local; the default is no grant. Stripe test mode and the buyer's sandbox resources need none. **Acceptance evidence:** Run a sandbox checkout with setup/teardown, cancel mid-flow and deny cleanup at the network edge; inspect bounded attempts, retained cleanup failure and explicit operator resolution without a live charge.

- **TCP-001 — TCP service checks.** TCP monitors test a chosen host/port, handshake latency and optional bounded banner from selected locations with the same confirmation, evidence and alert policy as HTTP. Refused connections, timeout and probe failure remain distinct. **Acceptance evidence:** Create a TCP monitor through the console/API; open, close and blackhole an authorized port from two locations, then read evidence and trigger/recovery events.

- **PING-001 — ICMP reachability and packet quality.** ICMP ping monitors retain bounded packet loss, round-trip latency and configured thresholds by location for IPv4/IPv6. ICMP blocked by policy is shown explicitly rather than inferred from HTTP success. **Acceptance evidence:** Configure a ping target, vary loss and latency, disable ICMP and stop a probe; inspect protocol-specific results and Unknown probe coverage.

- **DNS-001 — DNS records and change detection.** Checks query selected recursive and authoritative resolvers for A, AAAA, CNAME, MX, TXT, NS, SOA, SRV and CAA records, expected values, absence/change and response time. NXDOMAIN, SERVFAIL, propagation differences and monitor infrastructure faults are distinguishable; owner-approved expected changes suppress only their own condition. **Acceptance evidence:** Save DNS monitors via the owner door, change/remove an expected record and induce resolver disagreement/failure; inspect raw bounded record evidence, confirmed alerts, maintenance and recovery without treating a missing answer as success.

- **TLS-001 — SSL certificate and chain monitoring.** TLS checks verify hostname/SNI, certificate chain/trust, validity, expiry and renewal on HTTPS or configured TLS ports from each location. Staged configurable expiry warnings name the certificate and accountable owner, track renewal and resolve only after a newly observed valid chain. **Acceptance evidence:** Monitor a controlled TLS service; present an expiring certificate, broken chain, wrong name and then renewed certificate, advance the clock and inspect deduplicated warnings, location evidence and renewal resolution.

- **DOMAIN-001 — Domain registration expiry.** Domain monitors use RDAP and authorized registrar/WHOIS data, retain source/freshness, warn the owner before registration expiry and follow through until renewal is independently observed. Redacted, unavailable or conflicting registry data is Unknown; certificate renewal is not domain renewal. **Acceptance evidence:** Add a domain in the console, drive authorized registry-edge responses through approaching expiry, unavailable data, conflicting dates and renewal; inspect distinct warnings, source times and resolved follow-up.

- **UDP-001 — UDP request and response checks.** Bounded UDP checks validate configured payload/response and timing on an authorized host/port with anti-abuse traffic limits and location consensus. No response is not treated as proof of an open port. **Acceptance evidence:** Create a UDP monitor, return matching/mismatching payloads, drop packets and remove probe authority; inspect timeout versus assertion versus runner failures and bounded outbound traffic.

- **MAIL-001 — SMTP and mailbox protocol checks.** SMTP/STARTTLS, POP3/POP3S and IMAP/IMAPS checks verify connection, TLS, banner, authentication and optional synthetic send/receive transaction with a dedicated test mailbox. Message IDs, timing and cleanup are retained without mailbox content or passwords; a successful SMTP accept is distinct from mailbox receipt. **Acceptance evidence:** Configure each protocol via the owner door against authorized mail edges, break authentication/TLS and delay receipt; inspect per-step alerts, receiver confirmation and removal of synthetic messages.

- **HEARTBEAT-002 — Cron and job heartbeat monitoring.** A buyer monitors a scheduled job by choosing either an expected period (30 seconds to 31 days) or a five-field cron expression with an IANA time zone (US zones offered first, daylight-saving gaps and repeats handled explicitly), plus a grace period (0 seconds to 24 hours). A run is missed when no success ping arrives by its expected time plus grace: the scheduled evaluation due at that instant confirms Failing, never earlier, and a later success recovers it labeled as a late run. The job can report its own failure without waiting for the window: a `/fail` or `/fail/<exit code>` ping schedules an immediate evaluation, so the incident opens within SCHEDULE-002's alert bound with the exit code and a bounded redacted output excerpt (request body up to 10 KiB, owner masks and EVIDENCE-002 secret patterns applied); a later success recovers it. An optional `/start` ping measures run duration: a run exceeding the owner's maximum duration alerts as Running too long, a start with no finish is a missed run, and every completed run's duration appears in history and REPORT-001. Receipts accept GET, HEAD and POST so curl, wget, PowerShell and HTTP-only schedulers work, either through a URL-capability form (rotatable, hashed at rest, rate-limited and labeled replay-unprotected, matching incumbent heartbeat URLs) or the sequence-protected header form; both keep HEARTBEAT-001's revision, ingress and import rules, and no ping by itself establishes Healthy. The console and API generate copy-paste snippets for crontab, curl/wget, systemd timers, Kubernetes CronJob, GitHub Actions and Windows Task Scheduler that wrap a command so start, success and failure with exit code are all reported. Heartbeat migration uses documented source settings through the MIGRATE clauses, with newly issued Uptime URLs. [UptimeRobot](https://github.com/uptimerobot/ai/blob/main/skills/create-heartbeat-monitor/SKILL.md) `interval` and `gracePeriod` (seconds) map to Uptime period and grace; [Better Stack](https://betterstack.com/docs/uptime/api/create-a-hearbeat/) `period` and `grace` (seconds) map directly. Source alert contacts, delays/repeats and escalation settings are reviewed under the migration and routing clauses, never treated as grace. [Site24x7 heartbeats](https://www.site24x7.com/help/heartbeat/index.html) document no separate period/grace pair: their threshold profile sets late-ping Trouble and Down deadlines and an early-ping Trouble threshold. MIGRATE-004 requires the owner to choose an explicit local period and grace whose sum preserves the selected missed-ping deadline, and names any Trouble/early-ping behavior requiring a separate policy rather than silently converting it. [Pingdom’s documented check types](https://docs.pingdom.com/api/) contain no heartbeat, cron or push check: Pingdom has no heartbeat check; nothing to migrate. These source limits do not reduce Uptime’s cron, IANA/DST, receipt, period or grace capabilities. **Acceptance evidence:** Through the console and API configure `0 2 * * *` in America/New_York with 15-minute grace; skip one run and see the alert open at 02:15 local time and not before, including across a DST change. Send `/fail/3` with output containing a planted token and see an immediate incident naming exit code 3 with the token masked, then recover with a success. Send `/start`, then success after 40 minutes against a 30-minute maximum, and see Running too long plus the recorded duration. Receive GET, HEAD and POST pings; run each generated snippet unmodified against a real shell or scheduler edge; rotate the URL and prove the old URL, a replayed header sequence and an imported receipt cannot establish Healthy. For UptimeRobot, preview `interval: 3600` and `gracePeriod: 300`; for Better Stack, preview `period: 3600` and `grace: 300`. Each becomes a paused 60-minute period plus 5-minute grace, discards source URL authority, and after owner activation with a new URL fails only at the 65-minute deadline and recovers on a late success. Reconcile each source’s alert settings separately. For Site24x7, review a 10-minute Trouble and 30-minute Down threshold plus an early-ping threshold; an owner-selected 25-minute period and 5-minute grace preserves the Down deadline, and the preview names Trouble and early-ping differences for explicit policy review. No Pingdom heartbeat entry or invented field is requested.

  *Status:* partial.

- **SCHEDULE-001 — Explicit cadence, retries and confirmation.** Each revision records interval, timeout, retry budget, freshness, failure/recovery slot thresholds, fixed selected probes and assignments. Scheduled work cannot count retries as independent slots, invent missed checks or let manual runs alter cadence. Outages shorter than the sampling interval may be missed; SCHEDULE-002 sets the interval floor, on-time rate and alert latency. **Acceptance evidence:** Save a cadence through the API/CLI, run retries, delay claims, edit the interval and make a manual pass; inspect due times, fixed coverage and incident thresholds through history.

- **SCHEDULE-002 — Interval floor, on-time execution and alert latency.** Every protocol monitor (HTTP/API, keyword, TCP, ping, DNS, UDP, mail and heartbeat) can run every 30 seconds from each selected managed location, with 60 seconds as the default; TLS and domain expiry checks run at least hourly and browser transactions as often as every minute. A plan or budget that imposes a slower floor shows it before activation under COST-001. Cadence holds at scale: with 500 monitors at 30 seconds from three locations in one workspace, at least 99% of slots per location are claimed within 5 seconds of their due time and 99.9% within 15 seconds over any hour. Each location's on-time rate and lag distribution is visible in the console and METRICS-001, and a late or missed slot is recorded as such and counts as Unknown rather than being skipped silently. From the commit of the observation that confirms an incident to the first delivery attempt for every routed destination takes at most 10 seconds at p99, excluding and showing any ROUTING-002 delay. The editor shows each monitor's worst-case detection time for its saved settings (confirmation slots × interval + timeout + retry budget + the alert bound). Capacity or quota shortfall is visible and halts or labels work under COST-001; it never quietly stretches an interval. **Acceptance evidence:** Through the public API create 500 monitors at 30 seconds from three managed locations against controlled targets and run them for at least one hour; compute claim lag from stored slot records and compare it with the console and metrics figures. Fail a target and measure from the confirming observation's commit time to each destination's first attempt start. Remove one location's capacity and see late or missed slots reported and coverage turn Unknown; reach a quota and see named halted work rather than a longer interval; compare the editor's detection-time figure with the measured outage-to-alert time.

- **PROBE-001 — US and global independent locations.** Buyers select managed US East, Central and West plus Europe and Asia-Pacific locations, see operator/network/region identity and IPv4/IPv6 coverage, and configure duration/location consensus. A lone network blip never fires a confirmed outage; independent target observations or an independently passing canary corroborate it. Probe health and regional partial failure remain visible; no label pretends to be physical independence. **Acceptance evidence:** Run an authorized public target from real US and global locations, break only one probe network and then the target, stop a region and recover. Inspect independent network evidence, Degraded/Unknown coverage and confirmed trigger/recovery.

- **PROBE-002 — Published probe addresses and identification.** Every managed location sends checks from stable dedicated egress addresses. Uptime publishes each location's IPv4 and IPv6 list as plain-text and JSON files, as DNS A/AAAA records under a documented name per location plus one all-locations name, and through an unauthenticated machine-readable API that always returns the current list with a version and effective date; the console also shows the subset a buyer's own monitors use. Address additions and removals are announced at least 30 days ahead by email to owners, a changelog/RSS feed and a `pending` section of the API, and a new address carries checks only after that notice period; an emergency change is labeled as such with its reason. Every hosted request carries a documented User-Agent naming Uptime, its version, a probe documentation URL and an opaque monitor reference, plus an optional per-installation secret header buyers can match in Cloudflare, AWS WAF, Akamai or origin bot rules; the header follows NETWORK-001's credential rules and is stripped on cross-origin redirects. The current Cloudflare Worker vantage uses shared egress with no dedicated address: until it moves behind published egress the console labels it not allowlistable and offers a published location instead. Private runners (PRIVATE-001) report their own observed egress address. **Acceptance evidence:** From each managed location run a real check against an authorized target that logs source address, User-Agent and header; every observed source appears in that location's published file, DNS answer and API list, and no unpublished address appears. Allowlist only the published addresses at a controlled WAF and see every location pass. Stage an address change and verify the notice, pending entry and 30-day hold before the new address carries checks; redirect cross-origin and prove the secret header is not forwarded; inspect the Worker vantage's not-allowlistable label.

- **PRIVATE-001 — Buyer-network private locations.** Scoped buyer-owned runners monitor allowlisted intranet/VPC services with outbound-only control-plane access, revocable identity, capacity/upgrade/health visibility and secret locality. Explicit per-runner private hostname/CIDR/port grants are separate from public probes; metadata and management endpoints remain blocked. Datadog private-location users can deploy equivalent Uptime runners beside existing agents without forwarding Datadog credentials or misrepresenting its probes as ours. **Acceptance evidence:** Enroll a runner in an authorized private network, grant one service, execute HTTP/TCP/browser checks, then revoke it. Unauthorized neighbors, metadata, redirected private addresses and public-runner use of the grant refuse without connecting.

- **MAINT-001 — Planned and recurring maintenance.** One-time and recurring windows target monitors/groups with US time zones, daylight-saving handling, preview and audit. Buyers choose notification suppression or execution pause explicitly; reports show maintenance separately and retain denominator and underlying observations. Expiry re-evaluates actual evidence and cannot emit orphan recovery. **Acceptance evidence:** Schedule a New York recurring maintenance window across a DST transition and a one-time group window; fail a monitor during each, restart, end/cancel the window and inspect preserved results, suppression and reports.

- **REPORT-001 — Latency, uptime and SLA reporting.** Per-monitor/service/location charts show response-time percentiles, availability, outage duration, incident timelines and SLA/SLO attainment for buyer-chosen periods and US time zones. Export CSV/JSON/PDF and schedule email/Slack reports to authorized recipients; the same figures are available through READAPI-001's authenticated API, computed by the same code, for the same period, time zone and denominator. Incident lists and SLA reports can be filtered and grouped by INCIDENT-001 root-cause category, with incident count and downtime per category. Unknown, partial, paused and maintenance time and denominator policy are visible. Incumbent history imported under HISTORY-001 appears as a labeled source segment with its own denominator, next to Uptime's own slots and a blended cross-cutover figure naming both sources; it cannot improve current health. SLOW-001 slow time is reported apart from downtime. **Acceptance evidence:** Cause known failures, gaps, slow responses, maintenance and revisions; compare custom-period charts and downloaded reports to immutable slots, schedule a report, fail delivery and inspect its durable outcome. A report spanning a HISTORY-001 cutover shows the source and Uptime segments with their own denominators. A report filtered by an INCIDENT-001 root-cause category lists exactly the incidents with that category. Each downloaded report's figures equal READAPI-001's for the same period.

  *Status:* partial. Per-monitor console/CSV/JSON/API/PDF reports include separate Slow time, immutable coverage and denominators, location latency, root-cause filters and paged heartbeat run details. Scheduled recipient reports/durable delivery outcomes, service aggregation and labeled incumbent-history segments remain open.

- **EVIDENCE-002 — Failure snapshot and incident report.** Every failing attempt keeps an incident-report snapshot: the request actually sent (method, final URL, redirect chain and header names, with values redacted unless the owner marks them safe), response status, response headers and timing phases, and a bounded excerpt of the returned body (the first 16 KiB as text, shown only as escaped text or in a sandboxed no-script preview), so an operator sees the Cloudflare 52x page, maintenance page or stack trace the probe received. Before storage the excerpt passes owner masks plus built-in secret patterns (authorization values, cookies, API keys, card numbers, and email addresses unless allowed), and planted request secrets never appear. For HTTP and keyword checks the buyer can enable a screenshot of the failing page, taken by an isolated browser under FLOW-001's network rules. Incident detail combines these with a plain-language cause (for example, HTTP 503 from 2 of 3 locations whose body reads Service Unavailable), per-location results, DIAG-001 diagnostics and the activity log. Snapshots are stored apart from observations under owner-set retention (default 90 days), readable only by roles with evidence access, carried in archives, exported with their incident and erased with their monitor or on owner request with a receipt. They never alter a verdict, and alerts carry only a cause line and an authenticated link to them. **Acceptance evidence:** Fail an HTTP monitor against a controlled endpoint returning a 503 HTML page containing a planted API key, cookie and email address; as owner open incident detail and see the request, status, headers, page excerpt and screenshot with planted values masked. Open it as an unauthorized role and signed out and be refused; export the incident and round-trip an archive; erase the monitor and confirm the snapshot and its copies are gone with a receipt; inspect the alert for only the cause line and link.

- **DIAG-001 — Connection and network diagnostics.** A confirmed timeout, connection refusal or reset, DNS failure or TLS failure automatically collects bounded traceroute/MTR, DNS, TCP and TLS phase timings from authorized probe locations, retains hop loss/latency, compares healthy regions and attaches the result to the EVIDENCE-002 incident report. Redaction and traffic caps apply; blocked diagnostics are explicitly unavailable and never alter the monitor verdict. **Acceptance evidence:** Trigger a controlled route/connect timeout and a refused connection, open diagnostics from incident detail and compare two locations with one ICMP-blocked path; inspect bounded artifacts, visible unavailable reason and unchanged incident.

- **PERF-001 — Page speed and real-user performance.** Synthetic page-speed checks retain DNS/connect/TLS/TTFB, resource waterfall and Core Web Vitals budgets. An optional consent-aware browser beacon measures real-user availability/performance by route, device and region with sampling, privacy exclusions and bot filtering; RUM and synthetic denominators remain distinct. Buyers can find a slow mobile checkout despite a healthy health endpoint. **Acceptance evidence:** Configure a page-speed monitor and consented beacon on a controlled site, throttle mobile assets and produce a browser error; inspect waterfall, budget alert, privacy/sampling settings and separate RUM versus synthetic reports.

- **DEPENDENCY-001 — External dependency checks.** Read-only discovery proposes third-party status components or public status endpoints as separate monitors with source attribution and reviewed assertions. Statuspage-compatible sources retain the overall-status proposal and offer bounded component proposals keyed by component ID, unticked by default. Adopted monitors retain the provider name as `service`, a `dependency` tag and an `outcome` line identifying the status as the provider's own claim. That claim is contextual evidence, never proof that the buyer application is up or down. A failed provider component is an ordinary separate monitor with its own state and ordinary scheduled incident policy; it never changes any application monitor's state, revisions, evidence, routes or incident thresholds. DEPENDENCY-002 inherits these attribution and separation rules and may replace the ordinary incident default with dependency notices that open no Uptime incident; correlation belongs to FOLLOWUP-001. The owner reviews and changes the component before adoption by selecting another proposal, or after adoption by editing the monitor as an ordinary immutable revision. A component’s `group` retains its reviewed name; switching components updates the name, `group` and component-ID assertion together. A renamed or removed component, or a status source that stops answering, is missing/Unknown evidence, never Healthy. **Acceptance evidence:** Discover a linked provider status page through the real runner, review/adopt its overall and one component proposal through the owner monitor door, then switch the component through an ordinary revision. Fail the selected component with scheduled signed-runner evidence and inspect the separate provider monitor's failure and named source while the application monitor's state, revisions and evidence remain unchanged; remove the component and inspect Unknown/missing evidence.

- **DEPENDENCY-002 — Third-party service catalog.** An owner can add a named third-party provider directly from a searchable catalog, without running discovery. The catalog covers at least the providers US small businesses commonly depend on: AWS, Google Cloud, Microsoft Azure and Microsoft 365, Cloudflare, Stripe, PayPal, Square, Shopify, GitHub, Vercel, Netlify, Twilio, SendGrid, Mailgun, Slack, Zoom, Atlassian, OpenAI, Anthropic, Okta, Auth0, DigitalOcean and Fastly. Each entry names the provider's official status source (a Statuspage-compatible JSON API, RSS/Atom feed or status page) and its components and regions. The owner can follow the whole provider or chosen components, such as Stripe API or AWS us-east-1 EC2. A followed service becomes a dependency monitor inheriting DEPENDENCY-001's attribution, contextual-evidence and separation rules; this clause replaces its ordinary separate-monitor incident default with dependency notices that open no Uptime incident. The provider's stated status is attributed contextual evidence, is never proof that the buyer's application is up or down, and never changes an application monitor's state. Provider incidents and recoveries notify through the owner's chosen ROUTING-001 route as dependency notices, not as Uptime incidents. They appear beside correlated application incidents under FOLLOWUP-001, and AGENT-002 can cite them. A dependency the owner links to a monitor, service or group (MONITOR-001) shows as linked and qualifies for grouped acknowledgment. An unlinked provider incident that overlaps in time shows only as contextual coincidence and never groups acknowledgment. Following an entry first checks its status source live; a failing source is marked needs review. An owner can add a provider not in the catalog by giving its status page URL, which goes through DEPENDENCY-001's reviewed proposal. Catalog entries are versioned and reviewed when a provider moves its status source. A source that stops answering makes that dependency Unknown, never operational. UptimeRobot, Better Stack and Site24x7 third-party service monitors map onto catalog entries during migration. **Acceptance evidence:** Search the catalog for Stripe and add it with only the API component followed, then add AWS us-east-1. At an authorized status-source edge, report a Stripe API incident: a dependency notice reaches the chosen route, no Uptime incident opens, and the application monitor's state is unchanged. Fail the application at the same time and see the correlated dependency on its incident. Make the status source unreachable and see the dependency turn Unknown. Recover the provider and see the recovery notice. Import an UptimeRobot account that follows Stripe and AWS and see both mapped onto catalog entries. Overlap an unlinked provider incident and see it labelled coincident, outside the group. Import a Better Stack and a Site24x7 account with third-party monitors and see them mapped, or the clause cites the public API showing no such field and the import refuses conversion.

- **FLOW-002 — Reusable Playwright monitoring as code.** Buyers import and version real Playwright scripts, test suites and fixtures for login, signup and checkout alongside API checks, with dependency locks, selected secrets, setup/teardown and safe effects grants. Each run is isolated outside ordinary Worker requests; scripts cannot bypass destination or resource controls. Editor and code revisions expose the same required outcomes. **Acceptance evidence:** Import a real Playwright suite via CLI/GitHub Actions, preview and deploy it, then break a fixture, assertion and forbidden network call; scheduled runs preserve intended outcomes, isolation and reviewable revision history.

- **FLOW-003 — Useful and safe browser failure artifacts.** Failed steps retain redacted screenshots, Playwright traces, video replay, console errors, network/timing waterfalls and step durations tied to the immutable run. Owner-defined masks, no secret-bearing headers/bodies and bounded retention/export/access prevent synthetic credentials or personal data leaking into artifacts. Artifact-generation failure is visible and cannot hide the check failure. **Acceptance evidence:** Break sandbox checkout, inspect screenshot/video/trace/waterfall through authenticated incident detail, deny artifact storage and try an unauthorized download. Planted secrets/masked fields never appear; retained artifact failures and erasure are visible.

- **FLOW-004 — Cross-browser and mobile transactions.** A buyer selects Chromium, Firefox or WebKit and desktop/mobile viewport/device profiles per journey; reports and consensus preserve that browser/device dimension. Missing browser capacity stays Unknown. Native iOS/Android app testing is a separate device-testing integration; mobile web paths are Uptime checks. **Acceptance evidence:** Deploy the same checkout to all three browsers and a 390-pixel mobile profile, introduce a mobile-only failure and remove one browser; inspect per-profile failures and Unknown capacity without averaging them into success.

- **ROUTING-001 — Monitor, service and team alert routing.** Route confirmed alerts by monitor/group, environment, severity, region, incident origin, team and US business/quiet hours; select multiple contacts with explicit inheritance, preview and test. Destination secrets stay installation-local and routing changes are auditable. A paused or disabled contact cannot silently count as covered. Per-contact delay and repeat are ROUTING-002's; retry and fallback contacts are DELIVERY-002's. The route's quiet-hour policy applies to every contact on the route, fallback contacts included. **Acceptance evidence:** Configure two teams and production/staging routes through the UI/API; trigger each class inside/outside quiet hours, rotate a destination and inspect selected/excluded recipients and drill outcomes.

  *Status:* partial. Evidence: API/CLI team membership and self-consent (`src/domain/alert-teams.server.ts`, `scripts/routing.mjs`), effective-route filter admission (`src/domain/alert-route-filters.ts`, `src/domain/alert-route-delivery.server.ts`), live team gates at queue/claim/transport (`src/domain/alert-team-policy.ts`), shared route/contact quiet holds including fallback, sample recipient outcomes, and stale-plan fences. `tests/alert-routes.mjs` extends the existing public-door journey with `tests/alert-routing-teams-support.mjs` and `tests/alert-routing-filters-support.mjs`; targeted public-door runtime journeys pass; exact-candidate branch Verify remains required. Only live Base identities with current product assignments, explicit membership, self-consent for their verified email destination, current credential and matching monitor scopes qualify as team recipients; scope possession never infers recipients. Environment matches the monitor's configured label. Severity currently derives from class (`critical` outage, `warning` Slow, `info` dependency); origin is `monitor`, `slow` or `dependency`, never the console URL. Region values match exact configured non-pass probe IDs. Omitted filter dimensions allow all; empty arrays exclude all, and absent environment or probe evidence cannot match a nonempty selector. Gap: held UI, route-aware sending drills, configurable severity, richer provenance/geographic taxonomy, US business-hour calendar, portable route settings/history, expiry/renewal routing and live recipient acceptance. Daily IANA quiet holds are implemented; they do not claim a business-week calendar.

- **ROUTING-002 — Per-contact alert delay and repeat.** Each monitor, group or route sets, per contact, notify after X minutes down (0 minutes to 24 hours), repeat every Y minutes while down (off, or 1 minute to 24 hours, with an optional maximum count) and whether that contact receives recovery notices. A delayed contact is notified only if the same incident is still open when its delay elapses; a recovery inside the delay sends that contact nothing, including no recovery notice. Repeats are FOLLOWUP-001 reminder events with the incident's stable identity, stop on recovery or under the selected acknowledgment policy and never replay an uncertain send. Delays and repeats count from confirmation time, survive restart, appear in the route preview (for example, Slack now, SMS at +10 minutes, repeat every 30 minutes) and map from UptimeRobot's per-contact threshold and recurrence and Pingdom's notify-after and repeat settings. **Acceptance evidence:** Configure Slack at 0 minutes and SMS at +10 minutes with a 30-minute repeat; confirm an outage and see Slack at confirmation, SMS only at +10 minutes and a repeat at +40. In a second outage recover at +5 minutes and see no SMS and no SMS recovery notice; restart the Worker between confirmation and +10 minutes and see exactly one SMS; import an UptimeRobot monitor with threshold and recurrence and see the same schedule in the preview.

  *Status:* done. Confirmation-time contact policies provide delay, repeat/cap, recovery and acknowledgment controls, restart-safe distinct reminders and next-due incident reads. Saved UptimeRobot/Pingdom schedules preview with explicit local contact mapping; named channels follow their own clauses.

- **DELIVERY-002 — Deduplicated retry and fallback contacts.** Destinations that deduplicate on Uptime's stable key — PagerDuty Events API v2 `dedup_key`, Oncall and Lamp idempotency keys, Splunk On-Call incident keys and signed webhooks carrying a stable event ID — retry an uncertain or retryable send (HTTP 5xx, 429, connection loss or timeout) with bounded exponential backoff and jitter (by default up to 6 attempts over 10 minutes, honoring Retry-After; the installation owner can set both limits). Jitter is bounded to 20% and comes from an injectable source. A Retry-After longer than the remaining retry window ends the delivery as Failed with reason `retry window exhausted` and starts its fallback. Those retries continue reusing the same key so the receiver records one incident; a 4xx other than 429 stops immediately and is shown with its code. Destinations without receiver deduplication (email, Slack incoming webhooks, Teams, Discord, Telegram, Google Chat, Mattermost, SMS and voice) keep DELIVERY-001's single attempt. Each route can name a fallback contact chain: when a contact's send is Failed, or still Uncertain past an owner-set deadline (default 2 minutes), the next contact receives the alert with a line naming the failed or uncertain primary, and the console shows both outcomes. Test sends and drills keep one attempt and never start a fallback chain. A fallback contact's own saved delay holds its send from confirmation, through restart. A fallback contact is notified when the prior contact's send is Failed, or Uncertain past the owner-set deadline; it does not wait for the primary's ROUTING-002 notify-after delay. ROUTING-002 stop rules apply: if the incident has recovered or is acknowledged under the selected acknowledgment policy before the fallback fires, the fallback sends nothing, including no recovery notice, and restart resumes without a duplicate. ROUTING-002 repeats follow the contact that holds the alert; a fallback repeats only when the route sets repeat on that fallback contact. No unnamed contact is messaged. Clock-based quiet hours belong to ROUTING-001, whose quiet-hour policy applies to every contact on the route, fallbacks included. After the last contact the unresolved follow-up stays visible. A later acceptance of an Uncertain primary does not recall an already-sent fallback, and both outcomes remain visible. Every attempt is a durable audited record with delivery, destination, attempt number, retry/fallback phase, scheduled and started times, outcome category and code, Retry-After seconds and a key reference without the signing credential or body. Attempts travel in archives and are erased with their destination or monitor. Restart resumes stored retry and uncertainty-deadline times without an extra send; mid-claim restart preserves DELIVERY-001. The owner configures the chain and deadline through the route editor and MANAGE-001 API and reads both outcomes in the console. Completion is judged on email and signed-webhook escalation chains; the SMS fallback is inherited by PHONE-001 and PHONE-002, and the PagerDuty destination kind by ONCALL-001 (ct ruling, 20 October 2026). **Acceptance evidence:** At an authorized PagerDuty-compatible edge return 500 then 202 and see one retried delivery reusing the same dedup_key and one remote incident; return 400 and see the stop with its code; return 429 with Retry-After and see the wait honored; restart mid-backoff and see no duplicate attempt. Point a Slack destination at a dead webhook with email and signed-webhook fallbacks and see the fallback sent within the deadline with both outcomes visible; SMS fallback is inherited by PHONE-001/PHONE-002. Confirm an email destination is never automatically resent. **ct scope ruling, 25 October 2026:** Default Uptime delivery escalation is the configured DELIVERY-002 fallback contact chain. It does not assign incident ownership or establish human receipt, acknowledgment or response. FOLLOWUP-001 retains acceptance for the incident’s next-due kind/time and timeline; ONCALL-001 retains native connector and responder-policy behavior.

- **FOLLOWUP-001 — Ongoing outage follow-up and correlation.** Each confirmed incident has an owner, next-due follow-up, durable progress and stop/resolution state. The owner is a named workspace member (by default the monitor's or route's owner). Members with the ACCESS-001 responder role or above can take or reassign ownership, and each change is recorded. Next-due follow-up is the time and kind of the next scheduled reminder, escalation or handoff check, computed from the route's ROUTING-002 policy and shown on the incident and in READAPI-001. Durable progress is the incident's append-only timeline. Each entry has a time, an actor (a member, or a named feature such as scheduler, router or agent) and a kind: confirmation with its cause; each notification, reminder and handoff attempt with its outcome; acknowledgment, with who, when and through which channel; owner assignment and reassignment; INCIDENT-001 comments, edits and root-cause changes; maintenance or pause applied during the incident; and recovery or manual resolution. Entries survive restart, travel in archives and are never rewritten; corrections are added as new entries. Stop/resolution state is open, acknowledged or resolved, and records what stopped reminders (recovery, acknowledgment policy or a member's stop). Configurable repeated reminders are new auditable events with stable incident identity; they never replay an uncertain send under DELIVERY-001. Correlate simultaneous dependency failures for grouped acknowledgment while preserving every monitor result; acknowledgment stops reminders only under the selected policy, and recovery closes the right incident. **Acceptance evidence:** Trigger correlated outages, acknowledge one group, restart before a due reminder, lose a delivery response and recover one child; inspect one event per due reminder, retained uncertainty, unclosed children and final resolution without duplicate sends. Reassign the incident owner, restart the Worker and read the incident timeline through the console and READAPI-001: confirmation, every attempt with its outcome, the acknowledgment with actor and channel, both owner changes, the reminders and the recovery appear in order with actor and time, and the next-due time matches the route policy. **ct scope ruling, 25 October 2026:** ROUTING-002 supplies current contact notification and reminder scheduling, DELIVERY-002 supplies current fallback escalation scheduling, and ONCALL-001 will supply native handoff-check and responder-policy scheduling. FOLLOWUP-001 retains named ownership, next-due kind/time and every attempt/outcome in the incident timeline through the existing console, API/CLI and READAPI-001 doors, including restart and inactive archive behavior.

  *Status:* partial. Owner work and actor/time timelines ship alongside ROUTING-002’s durable contact reminders, acknowledgment policy and next-due incident reads. DEPENDENCY-002 now shows provider notices that overlap an incident and groups acknowledgment for providers the owner linked. Escalations/handoff checks, correlation and group acknowledgment between monitors' own incidents, responder roles and pause/maintenance timeline entries remain open; response resolution never changes monitor health.

- **INCIDENT-001 — Incident comments, mentions and root cause.** Every incident, open or resolved, has a comments section on its detail page and in the FOLLOWUP-001 timeline. Members with the ACCESS-001 responder role or above can add a comment of up to 5,000 characters. Each comment records its author and time, renders as escaped plain text with links, and can be edited by its author or an admin. Every edit keeps the earlier version in a visible edit history with editor and time. Deleting a comment requires its author or an admin and leaves a "comment deleted" timeline entry that names who deleted it and when; the text and its history are removed. A read-only member, a read-only API key or a signed-out request is refused server-side and writes nothing. Typing @ offers workspace members only. A mention notifies that member by email through the Base mail adapter, and by push once MOBILE-001 ships. The notice carries the incident, a bounded excerpt of the comment and an authenticated link. Each mention's delivery outcome is shown on the comment and follows DELIVERY-001's single-attempt rule. Each incident also has a root-cause field: a category from a buyer-editable list plus free text of up to 2,000 characters. The default categories are hosting provider, deployment or code change, DNS, TLS certificate, third-party dependency, network, configuration, capacity, planned work, monitor or check issue, and unknown. The field can be set or changed during or after the incident, and each change is a timeline entry with editor and time. Incidents can be filtered, grouped and reported by root-cause category in the console, in REPORT-001 and in READAPI-001. Each comment has an explicit "Publish to status page" action and is never published otherwise. The action previews the exact text and the update status (investigating, identified, monitoring or resolved) for the LAMP-001-mapped Lamp or Atlassian Statuspage incident. It then sends that text as an incident update under LAMP-001's signed idempotent handoff and the buyer's selected approval path. The publication outcome, and the public update once Lamp or Statuspage accepts it, is shown on the comment. Editing a published comment never changes the public update silently; it offers a "publish correction" action instead. Unpublished comments and root causes never leave Uptime, except for mention emails to the mentioned member and the owner's own exports. Comments, edit histories and root causes are included in incident exports, READAPI-001 incident detail and ARCHIVE-001/ARCHIVE-002 archives. They are erased with their monitor under ERASURE-001 and counted in its receipt. Erasing an operator keeps that member's comments, with the author shown as a former member, and removes mentions of them. Comment add, edit and delete actions and root-cause changes are audited under AUDIT-001 without their text. Comments and root causes never change a verdict, state, incident threshold, uptime or SLA figure. They are the team's account, kept apart from EVIDENCE-002's machine-derived cause. MIGRATE-001 imports UptimeRobot incident comments and root causes as HISTORY-001 labeled source history where the source API exposes them, and names them where it does not. **Acceptance evidence:** Confirm an outage through scheduled evidence. As a responder, comment "restarted php-fpm" on the open incident and @mention a colleague: the colleague receives the email with the excerpt and link, and the delivery outcome is shown on the comment. A read-only member is refused when trying to comment, edit or delete through the console and the direct API, and nothing is written. The owner edits the comment, and the edit history shows both versions with editor and time. Publish one comment to a mapped Lamp component: it appears there as an incident update with the chosen status, and a replayed publish creates no second update. A second, unpublished comment never reaches Lamp, Slack or any webhook receiver. After recovery, the owner sets the root cause "Hosting provider: disk full". A REPORT-001 report and a READAPI-001 incident list filtered by that category list the incident. An incident export and an archive round trip keep the comments, edit history and root cause. Erasing the monitor removes them, and the receipt counts them. Monitor state, incident thresholds, uptime and SLA figures are identical before and after every comment and root-cause change. Import an UptimeRobot incident with a comment and root cause: it appears as labeled source history, or the preview names the field the source does not expose.

  *Status:* partial.

- **NOTICE-001 — Actionable trigger and recovery notice content.** Every trigger notice, on every channel (email, Slack, webhook, chat, SMS, voice and push), carries the monitor name and URL, the down reason in plain words (for example "HTTP 503 from 2 of 3 locations", "keyword 'Checkout' missing" or "TLS certificate expired"), the failed locations, the start time in the owner's US time zone and the incident link. Every recovery notice carries the total downtime from confirmed start to confirmed recovery (human-readable and in seconds), the original down reason, the recovery time and the incident link. SMS keeps to one segment where it can and includes the link; voice reads the monitor name, reason and duration. The same values are WEBHOOK-001 variables. **Acceptance evidence:** Fail a monitor with HTTP 503 for a known duration and recover it. Inspect the email, Slack and webhook trigger and recovery notices, and the chat, SMS, voice and push notices once those channels exist, for the reason, failed locations and exact downtime. An incident spanning a Worker restart reports the correct total.

  *Status:* done.

- **CHAT-001 — Teams, Discord, Telegram and workplace chat.** Microsoft Teams is supported through Microsoft's current mechanisms, because Microsoft is retiring Office 365 connectors (incoming webhooks). The first is a Teams Workflows webhook URL (the "post to a channel when a webhook request is received" workflow), to which Uptime posts Adaptive Cards. The second is the Uptime Teams app, which posts to a chosen channel or chat through the Bot Framework after a Teams admin installs it. A legacy Office 365 connector URL is accepted only with a "retiring connector" label. The label is shown on the destination, in the MIGRATE-001 preview and in drill results, with steps to create a Workflows URL. A connector URL that starts refusing posts is shown as failed with Microsoft's response, never as delivered. Discord, Telegram (Bot API with the buyer's bot token and chat or group ID), Google Chat and Mattermost destinations carry monitor, location, failed assertion, severity, incident key and authenticated evidence link with tested trigger/recovery/drill formatting. Per-channel scopes, credential rotation, rate limits and delivery uncertainty follow the same custody rules as Slack. **Acceptance evidence:** Configure each named connector, including a Telegram bot posting to a group chat, a Teams Workflows URL and the Uptime Teams app in a channel, through the owner console, drill it, fail and recover a monitor, return a provider error and rotate credentials; inspect channel readback, correlation and distinct acknowledgment/receipt states. Import an UptimeRobot Teams contact with a legacy connector URL and see the retiring-connector label and replacement steps; make that URL refuse posts and see a failed outcome with the response.

- **PHONE-001 — US SMS and voice alerts.** SMS and voice calls sent from PHONE-002's Uptime-provided registered US sender (or, optionally, a buyer-connected Twilio account) to verified US E.164 numbers deliver incident context and secure acknowledgment with consent, quiet hours, opt-out, per-team USD budgets and visible provider/carrier outcomes. Repeats and call escalation follow the buyer policy and Oncall handoff; Uptime does not act as a carrier or guarantee receipt. Usage is metered and budgeted under COST-001. This clause inherits the SMS fallback acceptance from DELIVERY-002. **Acceptance evidence:** In a new workspace with no provider account, verify a real US mobile number and trigger SMS/voice and acknowledgment on that handset (PHONE-002). At the provider edge, simulate opt-out, spend cap, a failed carrier and an uncertain call result; inspect no unauthorized sends/charges and visible unresolved follow-up.

- **PHONE-002 — Uptime-provided compliant US sender.** SMS and voice alerts work on day one in a new workspace, with no buyer provider account and no buyer carrier registration. Uptime runs a managed telephony relay, operated with Twilio in the same way as the RER mail relay used for email. Its alert SMS go out from a US A2P 10DLC-registered brand and campaign or a verified toll-free number, and its calls use a voice caller ID with STIR/SHAKEN attestation. The console shows the sender number, its registration state and a contact card recipients can save. Each recipient number is verified by a one-time code before it receives any alert. Uptime records consent, verification time and the opt-in text shown. STOP, HELP and START are honored at the carrier and in Uptime: an opted-out number is shown as opted out and receives nothing until it opts back in. Every attempt records the carrier delivery receipt (delivered, undelivered with the carrier error code, or unknown) and the call result (answered, busy, no answer or failed). Uptime owns and monitors registration status, sender changes and provider throughput. A suspension or filtering spike is shown to every affected owner, and the incident goes to the route's other channels and its DELIVERY-002 fallback chain. Connecting the buyer's own Twilio account and registered messaging service remains optional. Those credentials stay under installation-local custody, outcome reporting is the same, and Uptime never sends from a buyer account the buyer has not connected. This clause inherits the SMS fallback acceptance from DELIVERY-002. **Acceptance evidence:** In a new workspace with no provider account, verify a real US mobile number on each of AT&T, Verizon and T-Mobile by one-time code. Confirm an outage: each handset receives the SMS and the voice call, with carrier delivery receipt and answered-call result recorded. Reply STOP and see further SMS stop and the opt-out shown; HELP returns the sender identification; START resumes. The console shows the registered sender and its state. Each send is metered at COST-001's shown USD price. Connect a buyer-owned Twilio account and see the alert sent from the buyer's number with the same outcomes.

- **MOBILE-001 — Mobile operator access and push.** Responsive operator flows and native iOS/Android clients support secure sign-in honoring ACCESS-003 second factors, monitor/incident evidence, pause/maintenance controls and push alerts via APNs/FCM; Pushover and Pushbullet are selectable provider destinations. Expired tokens, offline reads, revoked sessions and notification permissions have honest states; privileged actions retain server-side authorization and audit. **Acceptance evidence:** Install the iOS and Android apps from their public App Store and Google Play listings; on those devices and 390-pixel web, receive a test push and open its exact incident, acknowledge via the configured responder handoff, go offline, revoke a session and deny push permission; inspect stale data labels and failed delivery. Drill Pushover and Pushbullet separately.

- **ONCALL-001 — Responder handoff and automatic resolution.** Native [Oncall](https://github.com/just-every/run-oncall), PagerDuty Events API v2 and Splunk On-Call connectors hand confirmed failures to the buyer-selected service with stable deduplication key, severity, service/team mapping, regional/step evidence and authenticated attachments. Handoff acknowledgment and responder status remain separate. Recovery resolves the same remote incident; elapsed-time/team-availability/origin escalation invokes the configured responder policy rather than implementing rotations here. This clause inherits the PagerDuty destination-kind acceptance from DELIVERY-002. **Acceptance evidence:** Cause a confirmed failure and repeats through each named connector, interrupt the response, receive acknowledgment and recover; inspect one remote incident with evidence, correct policy and resolution, visible failed/uncertain handoffs and no imported-event replay. **ct scope ruling, 25 October 2026:** ONCALL-001 receives connector-native handoff-check and configured responder-escalation policy, including handoff attempts/outcomes and the existing PagerDuty destination-kind inheritance. Its scheduling and outcomes must feed FOLLOWUP-001’s incident timeline and next-due projection and READAPI-001’s incident reads. Handoff acknowledgment remains separate from responder status, and recovery resolves the same remote incident.

- **LAMP-001 — Status communication through Lamp.** Map monitors/services to [Lamp](https://github.com/just-every/run-lamp) or Atlassian Statuspage components and send signed idempotent confirmed incident/maintenance/recovery updates with evidence, source timestamps and confidence. The buyer chooses automatic publication or approval in Lamp; branded pages, subscriptions, subscriber updates and public narrative remain there. A stale probe never publishes a false recovery. An INCIDENT-001 comment reaches Lamp or Statuspage only through its explicit per-comment "Publish to status page" action. It is sent as an incident update with the member's chosen status and an idempotency key per comment version, on the same approval path, and its outcome is shown on the comment. **Acceptance evidence:** Map components, trigger a confirmed outage, replay an event, interrupt delivery and recover; inspect one Lamp/Statuspage incident, the selected approval/publication path and subscriber update there, with failed handoffs visible in Uptime. Publish an INCIDENT-001 comment and see one incident update in Lamp and in Statuspage, with the publication outcome on the comment. Replay the publish and see no duplicate; leave another comment unpublished and see nothing sent.

- **AUTOMATION-001 — Zapier, Make and custom automation.** Versioned signed webhook events, WEBHOOK-001 custom-template webhook requests and supported Zapier/Make triggers/actions expose confirmed failure, recovery, expiring asset and due follow-up, with least-scope tokens, event IDs, replay controls and bounded outcomes. Owners can test, pause and revoke automations; downstream work cannot rewrite evidence or silently create duplicate customer messages. **Acceptance evidence:** Connect a Zapier and Make workflow through the supported connector, run failure/recovery and an expiry warning, replay callbacks and revoke access; inspect one downstream action per event and durable failed/stopped execution.

- **WEBHOOK-001 — Custom webhook requests and payload templates.** A webhook destination sets its HTTP method (GET, POST, PUT or PATCH), its delivery mode (JSON body, form-encoded fields or query-string parameters) and up to 10 custom headers (4 KiB in total). Header values such as `Authorization` or `X-Api-Key` are installation-local secrets: they are encrypted at rest under NOTIFY-001's credential custody, masked after save and never logged, exported or placed in evidence. Its body or parameter template draws on a documented, versioned variable set. The variables cover monitor ID, name, URL, type and tags; alert type (down, up, test, expiry warning, slow) with UptimeRobot-compatible numeric codes and friendly names; alert details (the plain-language down reason); alert start time in UTC and the owner's US time zone; alert duration in seconds and human-readable form; incident key, stable event ID and console link; failed locations and each location's outcome; HTTP status code; response time; failed assertion; SSL certificate expiry date and days left; domain expiry date and days left; and heartbeat last-receipt time. UptimeRobot's notification variables (`*monitorID*`, `*monitorURL*`, `*monitorFriendlyName*`, `*alertType*`, `*alertTypeFriendlyName*`, `*alertDetails*`, `*alertDuration*`, `*alertDateTime*`, `*httpStatusCode*`, `*sslExpiryDate*`, `*sslExpiryDaysLeft*` and the rest of its published list) are accepted as aliases. A variable with no Uptime equivalent is named at save and in the MIGRATE-001 preview; it is never silently rendered empty. Every substituted value is escaped for where it lands. In JSON bodies that means JSON string escaping, with quotes, backslashes and control characters escaped and `<`, `>` and `&` written as Unicode escapes. Form and query values are percent-encoded. A header value containing CR or LF is refused. A JSON template that does not parse after substitution with sample values is refused at save. The console preview renders the exact request (method, URL, headers with secret values masked, and body) for sample trigger, recovery, expiry and slow events. A test send delivers it to the receiver and shows the status code and a bounded response excerpt without changing monitor state. Optional HMAC-SHA256 signing (timestamp and signature headers over the exact rendered bytes) applies on top of any template; NOTIFY-001's default signed JSON envelope remains one template choice. Requests follow NETWORK-001 destination rules, DELIVERY-001/DELIVERY-002 attempt semantics (the stable event ID is a variable and can be sent as an idempotency header) and ROUTING-001/ROUTING-002 route selection. Templates, method, mode and header names travel in archives; header values and signing keys do not. **Acceptance evidence:** Import an UptimeRobot webhook contact whose custom JSON POST value uses `*monitorFriendlyName*`, `*alertType*` and `*alertDetails*` and which sends an `X-Api-Key` header. Fail and recover a monitor: the controlled receiver gets the same field names, header and content type it got from UptimeRobot, with values substituted. A monitor named with quotes and `<script>` arrives correctly escaped, and the body parses as JSON. Query-string and form modes arrive as parameters, and GET mode sends no body. A header value containing CR/LF is refused at save. An unmappable variable is named in the migration preview and at save. The preview matches the received request byte for byte apart from masked secrets. The signed variant verifies with its HMAC. An archive export contains the template and header names but no header value.

  *Status:* done.

- **MANAGE-001 — Monitor and contact API.** Authenticated public product APIs create/read/update/pause monitors and manage alert destinations with the same validation, revisions, secret custody and authorization as the console. Bad input returns actionable errors without partial writes. Reading uptime, response-time and incident data, and the versioned, key-authenticated read API, are READAPI-001's. **Acceptance evidence:** Use the owner API to create/edit/pause a monitor and rotate a contact, read back its revision and attempt signed-out/cross-origin mutations; inspect atomic refusal and no exposed endpoint secrets.

- **READAPI-001 — Versioned read API for uptime, response times and incidents.** A documented, versioned REST API at `/api/v1` gives dashboards, customer portals, SLA scripts and third-party integrations the same monitoring figures as the console. It is described by an OpenAPI 3.1 document served at `/api/v1/openapi.json` and in the public `/docs`. Requests authenticate with bearer API keys created under ACCESS-001. A key belongs to one workspace and carries explicit scopes; `monitoring:read` is read-only. A key can be limited further to tags or monitors and given an expiry. It is shown once, stored hashed, revocable immediately, and its last use is recorded. Creating one requires ACCESS-003 step-up. The API offers these reads. Monitors: `GET /api/v1/monitors` and `GET /api/v1/monitors/{id}`, with current state, last check and coverage. Uptime: per-monitor `GET /api/v1/monitors/{id}/uptime` and bulk `GET /api/v1/uptime` for up to 500 monitors. Each takes a named period (24 hours, 7, 30 or 90 days, month, quarter or year to date, last month) or a custom `from`/`to`, and an IANA time zone that defaults to the owner's US zone and handles daylight saving. Each returns availability, observed, down, Unknown, paused and maintenance seconds, slow time (SLOW-001), incident count and the REPORT-001 denominator policy. An optional `source` parameter selects the HISTORY-001 source segment, Uptime's own segment and the labeled blended figure, never the blended figure alone. The accepted `source` query-value set in the retained API is empty: no value is accepted on per-monitor uptime/report, bulk uptime, response-time or incident reads. `Uptime` and `restored Uptime history` are response labels, not accepted query values; the definition-import API's `source` vocabulary does not apply here. The request schema refuses any supplied `source`, including unknown `not-a-source` and currently unavailable `UptimeRobot`, with HTTP 400 and the named reason `Unexpected query parameter`, followed by that route's allowed parameters. Source selection remains required before this clause is done: the OpenAPI document and public guide must list every accepted value exactly, including each supported HISTORY-001 source and the Uptime/blended selection. An unknown or currently unavailable value must be refused with a reason naming the unknown value or unavailable source, never silently ignored, replaced by Uptime-only data or returned as an empty successful result. Response times: `GET /api/v1/monitors/{id}/response-times`, by location or across locations. It returns min, mean, p50, p95, p99 and max per bucket at raw, 1-minute, 5-minute, 1-hour or 1-day resolution, over ranges up to 90 days. A request beyond 10,000 points per response is refused with a 400 naming the bound, and is never truncated. Incidents: `GET /api/v1/incidents` and `GET /api/v1/incidents/{id}`. They return start, end, duration in seconds, EVIDENCE-002's plain-language cause, failed locations, owner, acknowledgment, INCIDENT-001 root cause and comments, the FOLLOWUP-001 timeline and source (Uptime or imported). The list is filterable by monitor, tag, date range, state and root-cause category. Lists use cursor pagination with stable ordering and a documented maximum page size. Uptime and incident reads can also return CSV (`Accept: text/csv`). Every figure is computed by the same code as the console and REPORT-001, so the API, the console and a downloaded report agree exactly for the same monitor, period, time zone and source. Rate limits are documented per key and reported in `RateLimit` headers. Exceeding one returns 429 with `Retry-After`, and the request has no effect. A `monitoring:read` key refuses every mutating method with 403 and writes nothing. A key for one workspace gets 404 for another workspace's monitors and incidents, and a tag- or monitor-limited key sees only its selection. A breaking change ships only as a new version. The old version keeps working for at least 12 months and carries `Deprecation` and `Sunset` headers in the meantime. The docs map each UptimeRobot v2 `getMonitors` read (uptime ratios, response times, logs) and v3 stats and incident read to its equivalent, so a migrating buyer can repoint a dashboard or script. METRICS-001's Prometheus and Grafana integration reads the same figures. **Acceptance evidence:** Cause known outages, an Unknown gap, a maintenance window and slow responses on a monitor. With a `monitoring:read` key, call the API for 24-hour, 7-day, 30-day and custom-period uptime in America/Chicago, the bulk uptime read, the response-time series by location at two resolutions, and the incident list filtered by root cause, then page through it. Compare each result with the REPORT-001 console figure, the downloaded CSV and the immutable slots: they match exactly. Ask for the HISTORY-001 segment on a migrated monitor and see source, Uptime and labeled blended figures. Make one request per exact accepted `source` value in the OpenAPI schema, plus an unknown value and a currently unavailable source; accepted values select the documented figures, while each refused request names its reason and returns no substituted or empty success. Until source selection ships, the accepted-value set is empty: requests with `source=not-a-source` and `source=UptimeRobot` both return HTTP 400 with `Unexpected query parameter`; this refusal proves no HISTORY-001 segment support. A POST, PATCH or DELETE with the read-only key returns 403 and nothing changes. Exceeding the documented limit returns 429 with Retry-After. A key for one workspace cannot read another workspace's monitors, a tag-limited key sees only its tag, and a revoked key is refused at once. An over-bound response-time request is refused, not truncated. Repoint a script that read UptimeRobot `getMonitors` uptime ratios to the documented equivalent and get the same periods. **ct scope ruling, 25 October 2026:** Incident reads retain FOLLOWUP-001’s authoritative next-due kind/time and timeline. Current DELIVERY-002 fallback escalation and ROUTING-002 notification/reminder behavior remain acceptance obligations; ONCALL-001 handoff scheduling remains an open dependency, not an exemption.

  *Status:* partial.

- **CODE-001 — CLI, TypeScript and CI deployment.** Supported API/CLI and TypeScript definitions preview/diff, validate, test, apply and roll back monitors, alert routes and maintenance from reviewed source. GitHub Actions and other CI use scoped credentials and explicit environment selection; Checkly CLI/suite migration maps supported constructs and names unsupported ones. Apply uses reviewed revisions and never silently enables new traffic or imports secret values. **Acceptance evidence:** From a fresh checkout run CLI preview/test/apply/export/undo and a GitHub Actions change using least-scope credentials; reject drift after preview, migrate a Checkly suite and prove the deployed assertions match reviewed intent.

- **CODE-002 — Terraform provider.** A supported Terraform provider manages monitors, locations, contacts/routes and maintenance with import, plan, drift detection, sensitive secret references and safe apply/destroy. An operator sees the same revisions/audit as UI changes; destroy preserves erasure policy and never removes evidence without explicit destructive authority. **Acceptance evidence:** Terraform import an existing monitor, plan/apply a route and recurring window, change the monitor in the console and detect drift; inspect no secret in plan/state exports and refusal of unauthorized destruction.

- **METRICS-001 — Grafana and Prometheus integration.** Authenticated, documented Prometheus metrics and Grafana dashboards expose availability, latency, regional coverage, probe health, incident and delivery outcomes with stable monitor identifiers, bounded cardinality and freshness. Datadog metric/webhook export preserves source location identity without claiming access to Datadog-managed probes. Its figures equal READAPI-001's for the same monitor and window. **Acceptance evidence:** Configure Grafana/Prometheus and authorized Datadog export against real API/scrape doors, fail a monitor and probe, revoke credentials and inspect matching source denominators, stale states and no cross-workspace metrics.

- **MIGRATE-001 — Complete UptimeRobot migration.** Import UptimeRobot v3 REST API pages and saved exports with paginated live extraction under read-only credentials. Preview each monitor, protocol, auth reference, interval, region, tags/groups, contact and maintenance mapping, unsupported field and expected quota/cost difference. Repoint heartbeats with new tokens, reauthorize contacts and run a side-by-side cutover. Incident and down/up logs (CSV export from the overall and per-monitor log tables, and v3 API incidents) and response-time samples, where the source exposes them, are imported as HISTORY-001 source history. That history appears in reports and never becomes current evidence. Each webhook contact's custom POST value, custom headers and send mode (query string, POST parameters or Send as JSON) become a WEBHOOK-001 template with the same field names, header names and content type. Header values the API does not return are re-entered as local secrets, and the preview names every variable that cannot be mapped. SSL-certificate and domain-expiry reminder settings on an HTTP monitor become TLS-001 and DOMAIN-001 monitors with the same reminder days. HTTP Digest credentials map to API-002, and "ignore SSL errors" maps to NETWORK-002's labeled exception. Every alert contact type the account holds (email, SMS, voice, mobile app push, Slack, Telegram, Discord, Microsoft Teams, Google Chat, Mattermost, Pushover, Pushbullet, webhook, Zapier, PagerDuty and Splunk On-Call) maps to its named Uptime destination, with per-monitor notify-after and repeat settings carried into ROUTING-002, and is reauthorized rather than silently dropped. Status pages — custom domain, password protection, branding, announcements, subscribers and monitor-to-component mapping — are handed to Lamp through its approved import door after buyer confirmation, and Uptime's migrated monitors feed those components under LAMP-001. A record the source API does not expose, such as a subscriber list, is named with export guidance. The custom-domain cutover keeps the old page serving until Lamp serves the domain with valid TLS, and imported subscribers receive no import or duplicate notice. Incident comments and root-cause details, which UptimeRobot Team plans add, are imported with their incidents as HISTORY-001 source history, where the source API exposes them; where it does not, the preview names them with export guidance. Login seats become ACCESS-001 invitations with their source role mapped (admin to admin, read-only to read-only), sent only after buyer confirmation. Notify-only seats become alert destinations, which need no Uptime account, and the read-back lists them as notify-only, never as dropped members. A Microsoft Teams contact using a legacy Office 365 connector incoming-webhook URL is flagged under CHAT-001 as a retiring connector, with steps to replace it with a Teams Workflows URL. The read-back also names each UptimeRobot API read the account's keys used and its READAPI-001 equivalent, so dashboards and scripts can be repointed before cutover. A read-back report lists every monitor, contact, notify-only seat, member, status page, subscriber count, maintenance window and integration as migrated, handed off or unsupported with its reason. **Acceptance evidence:** Use an authorized UptimeRobot export/API account, preview paginated extraction, reconcile counts and every unsupported field, apply paused definitions, authorize secrets, compare both products and cut over without duplicate alerts; retain rollback. An account with two status pages (one password-protected, with subscribers) and Telegram and SMS contacts previews both pages and every contact; after approval Lamp holds both pages with mapped components, the custom domain switches with valid TLS, the read-back accounts for every record and no subscriber receives a duplicate or import notice. A webhook contact with a custom JSON POST value and an `X-Api-Key` header passes WEBHOOK-001's receiver journey. An HTTP monitor with SSL and domain reminders gains matching TLS-001 and DOMAIN-001 monitors. A 60-day log CSV passes HISTORY-001's report journey. An incident with a comment and root cause imports as labeled source history, or the preview names the unexposed field. An account with two login seats and three notify-only seats reads back two pending invitations with mapped roles and three notify-only destinations, with no member reported dropped. A legacy Teams connector URL is flagged with replacement steps.

  *Status:* partial.

- **MIGRATE-002 — Pingdom migration.** Read-only Pingdom API/export import maps uptime, transaction/page-speed checks, locations, teams/contacts, tags, schedules and maintenance with per-field differences and script conversion proposals. Buyer reviews test accounts, imports its historical outages and summary/performance data as HISTORY-001 source history and chooses side-by-side cutover without replaying notifications. Contact notification settings (email, SMS, notify after N failures and repeat) carry into ROUTING-002, and webhook, Slack and responder integrations map to their named destinations. Public status pages and public reports, with their custom domains, branding and check-to-component mapping, are handed to Lamp through its approved import door after buyer confirmation, with the same TLS-verified domain cutover and no subscriber notice. A read-back report lists every check, contact, integration and public page as migrated, handed off or unsupported with its reason. **Acceptance evidence:** Import an authorized representative Pingdom account/export, reconcile every check and team, inspect refused/converted transactions, test matched failures in both systems and switch routes with rollback. An account with a public status page on a custom domain previews it with its checks; after approval Lamp serves it with mapped components and valid TLS, and the read-back accounts for every check, contact, integration and page.

  *Status:* partial.

- **MIGRATE-003 — Better Stack Uptime migration.** Import Better Stack Uptime monitors, heartbeats, regions, groups, maintenance and notification mappings from read-only API/export. Preserve sourced incident history as HISTORY-001 source history; map bundled responder ownership to Oncall and customer status components/subscribers to Lamp using their approved import doors and buyer confirmation. No bundled data is silently discarded or absorbed into Uptime. **Acceptance evidence:** Preview an authorized Better Stack workspace with monitors, incidents, paging and status data, reconcile counts and destinations, execute approved sibling imports and run a side-by-side outage/recovery cutover without duplicate communication.

- **MIGRATE-004 — Site24x7 website monitoring migration.** Import Site24x7 website/API, DNS, TLS/domain, network/mail and browser transaction definitions, location/threshold groups, contacts and scheduled reports through API/export with explicit per-field parity and conversion steps. Preserve sourced history as HISTORY-001 source history and name infrastructure/APM records for export to [RunEditRun Porthole](https://github.com/just-every/run-porthole) or the buyer's other observability system; no unsupported record disappears. **Acceptance evidence:** Import a representative authorized Site24x7 export/account, reconcile every monitoring record and report, test converted API/browser flows, compare regional failures and approve cutover with rollback and retained unmapped exports.

- **MIGRATE-005 — Challenger and advanced synthetic migration.** Checkly, OpenStatus, Hyperping and Datadog Synthetics imports accept documented API/export and code bundles, preserve source IDs, intended outcomes, regions, alerting, maintenance and sourced history (as HISTORY-001 source history), and explicitly enumerate conversion/refusal for every entry. Playwright fixtures and private-location credentials require reviewed reauthorization; source-provider agent identity never becomes Uptime authority. **Acceptance evidence:** Preview an authorized representative bundle from each named product, reconcile counts/unsupported constructs, deploy paused converted checks, compare original outcomes from matching locations and cut over with reversible alert routing.

- **HISTORY-001 — Sourced incumbent uptime history.** Migration (MIGRATE-001 to MIGRATE-005) and the owner console import an incumbent's history. For UptimeRobot that means down/up incident logs from the log CSV export (overall and per-monitor) and v3 API incidents, plus response-time samples where the source API exposes them. For Pingdom it means outages and summary/performance data, and for Better Stack, Site24x7 and the challengers it means incidents and availability reports. Where the source exposes them, imported incidents keep their comments and root cause. They are attributed to the source author as text, never as a workspace member, and shown as source history beside INCIDENT-001's own fields. The migration preview maps each row by source monitor ID to its migrated Uptime monitor. It shows per-monitor row counts, date range, outage count and total downtime as the source states them, and counts and names rows for monitors that were not migrated or cannot be mapped. Imported history is stored as source history in its own tables, apart from slots and observations, with source name, export or extraction time, source row identity and file digest. Re-importing the same rows is idempotent. It never creates slots, observations, incidents, notifications or follow-up, and never feeds STATE-001, quorum, recovery or current health. REPORT-001 shows it in charts, incident lists and custom-period SLA reports as a visibly labeled segment (for example "source: UptimeRobot") with its own denominator. Source outage durations come exactly from the source timestamps, to the second, and Uptime's own slots appear beside them. A period spanning the cutover shows each segment's figure and a blended figure labeled with both sources, weighted by each segment's covered time; the blended figure never appears alone. Each migrated monitor has a cutover instant: by default its first scheduled Uptime slot, adjustable by the owner within the side-by-side overlap. Source history after that instant stays visible but outside the blended figure, so running both products never double counts. Source history travels in ARCHIVE-001/ARCHIVE-002 archives as sourced history. It is erased with its monitor under ERASURE-001, with per-table receipt counts, and the owner can remove one import batch. **Acceptance evidence:** Import an authorized UptimeRobot account and its log CSV covering 60 days with three known outages, apply the migration and produce a 90-day SLA report spanning the cutover. The three outages appear labeled UptimeRobot, with durations matching the source to the second, beside Uptime's own slots; each segment shows its own denominator and the blended figure names both. Current state, incident quorum, notifications and follow-up are unchanged by the import. Re-importing the same CSV adds no rows, and an unmapped monitor's rows are named in the preview. An archive round trip keeps the labeled history, and erasing the monitor removes it with receipt counts.

- **ACCESS-001 — Teams, roles and accountable ownership.** Workspaces provide owner/admin, editor, responder and read-only roles with service/team scope, invitations, removal and least-scope API/CI credentials, including READAPI-001's read-only `monitoring:read` API keys. Responders and above can comment on incidents and set root causes (INCIDENT-001); read-only members and keys cannot. Changes to checks, secrets, routes, maintenance and exports enforce server-side permissions and durable actor audit. Every background action has an owner, due condition, visible progress/failure and stop/resolution. **Acceptance evidence:** Invite each role through the app, perform and refuse representative actions through direct routes/API as well as UI, revoke a member/token mid-job and inspect preserved authorized results and blocked later operations.

23 October 2026 ROUTING-001 implementation clarification: the earlier team/filter gap in the implementation narrative describes the preceding version. The Status row now names the bounded API/CLI implementation and its remaining gaps. Team authority is owner/admin-managed explicit membership plus each recipient's own verified-email consent, narrowed by live Base identity and ACCESS-001 monitor scopes. All future route and fallback delivery doors inherit the same recipient and route-quiet checks; business calendars and richer region/severity policies remain unimplemented. The clause and its receiving duties are unchanged.

23 October 2026 ACCESS-001 role-permission extension: the earlier private-read wording was "The console and private product APIs are owner-only; runner and heartbeat APIs use separate scoped credentials."; it is now "Private product documents, reads, mutations and exports require the live edition permission derived from Base identity and narrowed scopes." This supersedes the unlanded admin-summary exception. Base remains the authentication authority and role ceiling. The permission table and explicit owner-only limits are in docs/access.md; evidence grants, runner/heartbeat credentials and the metrics key remain separate. READAPI-001, CODE-001, INCIDENT-001, ROUTING-001 and future private doors inherit ACCESS-001 permission and scope checks; their unmet role/token/UI duties remain named in their Status gaps. No receiving duty is removed.

- **ACCESS-002 — Enterprise identity lifecycle.** Optional SAML/OIDC SSO and SCIM with Okta, Microsoft Entra ID and Google Workspace enforce workspace membership, role mapping, session expiry/revocation and recovery-owner access. Native standalone sign-in, with ACCESS-003 second factors, remains usable without a linked provider; a configured but broken integration never silently authenticates a user. **Acceptance evidence:** Connect each named provider at an authorized identity edge, sign in, change groups, deprovision and revoke existing sessions, then recover as the owner; inspect callback origin/state checks and blocked foreign tenants.

- **ACCESS-003 — Multi-factor sign-in and step-up.** Every member can enroll TOTP (RFC 6238 authenticator apps) and WebAuthn passkeys or security keys as a second factor on top of native email-link sign-in, with ten single-use recovery codes stored hashed and shown once. An owner policy can require MFA for all members: once it is enforced, an email-link session without a verified second factor reaches only factor enrollment, every private document and API refuses it server-side, and existing factorless sessions are revoked. Destructive or secret-bearing actions — erasure, archive export and import, destination credential creation and rotation, private-runner and synthetic grants, API/CI token creation, role changes and MFA policy changes — require a second-factor check within the previous 5 minutes. Enrollment, removal, recovery-code use and policy changes are rate-limited, audited without secrets and notified to the member by email; an owner can reset another member's factors, and the last owner recovers through recovery codes or local installation authority. With SSO under ACCESS-002 the owner can accept the identity provider's MFA assertion instead. API tokens, runner keys and heartbeat capabilities remain separate scoped credentials. Authentication stays in Base operator-auth; the requirement policy is product configuration. **Acceptance evidence:** Enroll TOTP and a passkey through the console at an authorized authenticator edge, sign in by email link and complete each factor. Enforce MFA and prove an email-link-only session is refused at private documents and APIs and existing factorless sessions are revoked; attempt an erasure and a destination rotation without fresh step-up and be refused, then succeed after it; use and then reuse a recovery code; inspect audit entries and member notices for absent secrets.

23 October 2026 ACCESS-003 factor-custody clarification (RELEASE-ROUND DEBT): the security guide previously said "Rotating `SESSION_SECRET` signs everyone out and makes stored notification credentials unreadable."; it now says "`SESSION_SECRET` protects sessions, notification credentials and second-factor state." The replacement paragraph also names unreadable factors and invalid recovery-code hashes after rotation, and the gap in sealing-key-loss recovery. No automatic factor bypass is permitted. READAPI-001, CODE-001 and future sensitive credential doors inherit the live five-minute second-factor check. The original MFA clause and receiving duties remain unchanged.

- **COST-001 — US buyer budgets and capacity transparency.** A US site operator sees USD pricing and projected monitor-run, browser-minute, probe, retained-artifact and SMS/voice usage before activation, plus quotas, interval/detection tradeoffs, retention and upgrade paths. Budgets prevent unauthorized traffic/spend and report insufficient coverage as Unknown rather than silently slowing checks below SCHEDULE-002's saved cadence or dropping notifications. For SMS and voice, each plan states its included monthly SMS segments and voice calls and the USD price per additional SMS segment and per voice call minute. Prices are published on the pricing page and shown in the console before a phone destination is enabled. Every PHONE-002 send is metered at that price, and the console shows month-to-date usage, remaining included usage and USD spend. The owner sets a monthly phone budget. Every owner is notified by email and push at 80%, again when the remaining budget covers fewer than 10 further messages (owner-adjustable), and when the budget is reached. No SMS or voice alert is withheld for budget before that notice has been sent. A withheld send is recorded as withheld for budget, and the incident still goes to the route's free channels and fallback chain; it is never silently dropped. Raising the budget releases future sends, without replaying withheld ones. **Acceptance evidence:** Preview a mixed-region/browser/phone configuration, inspect itemized USD estimate, reach a quota and change plan/budget; verify explicit halted work, due follow-up and unchanged historical denominator. Set a phone budget, send SMS and voice alerts and compare each metered charge with the shown USD price. Drive spend past 80% and to the budget: owner notices arrive before the first withheld send, the withheld record is visible, and the same incident reaches email and Slack.

- **OPS-001 — Recovery of monitoring itself.** Runner-local unreachable/recovery notices, Worker stale-contact email, optional independent external heartbeat and weekly healthy digest expose control-plane coverage separately from target health. Every auxiliary execution requires durable attempt/outcome, lease-expiry reconciliation and restart-safe progress; backups restore inactive and require a reviewed restart of checks and routes. **Acceptance evidence:** Judge restore at ARCHIVE-001 bounds. Stop/restart Worker and runner independently, miss an external heartbeat and interrupt auth-mail/watch jobs; inspect retained attempts, stale/Unknown coverage, nonduplicated notices and archive recovery with no alert replay.

- **DISCOVERY-001 — Reviewed automatic endpoint discovery.** Read-only discovery combines DNS/authorized Route 53 or Cloudflare zones, robots/sitemaps, OpenAPI specifications and GitHub Actions, Vercel, Netlify and AWS CodeDeploy deployment events to propose HTTP/API/protocol/browser monitors. It shows source, intended outcome, duplicates, expected traffic/cost, locations and credential needs. Expected cost is COST-001's projected monitor-run, probe and browser-minute usage priced in USD; until COST-001 publishes prices it shows as Unknown. Rediscovery is owner-started and diffs against the previous run and current definitions; continuous upkeep is AGENT-001's. Buyers review targets, grants, budgets and activation; discovery never sends mutating customer requests or silently enables traffic. **Acceptance evidence:** Authorize a domain/spec/deploy source through the owner door, discover a new route and removed endpoint, review proposals and reject one; inspect provenance/deduplication and prove only explicitly adopted monitors run.

## Push further with agents

- **AGENT-001 — Continuously maintain meaningful coverage.** An agent compares authorized DNS/sitemaps/OpenAPI, deploy diffs, current definitions and consented route analytics, identifies unmonitored high-value customer paths, stale checks and changed contracts, and drafts a minimal monitor/revision plan with intent, assertions, coverage and cost. Owner approves every target/grant and semantic change; optionally delegated low-risk actions are bounded, reversible and audited. Rejection stays respected, retirement never deletes history and lack of coverage stays visible. **Acceptance evidence:** Deploy a new checkout route, remove an old route and change an API schema; inspect evidence-backed create/change/retire proposals, reject one and approve another. Show no unapproved traffic, secret use or weaker assertion and retained history after retirement.

- **AGENT-002 — Distinguish outage, network and broken check.** The diagnostic agent reads immutable multi-region attempts, DNS/TLS/route evidence, canaries, browser artifacts, recent deploys and dependency incidents; it offers competing hypotheses, citations, counterevidence and confidence, then proposes bounded independent verification. Missing evidence remains Unknown. It cannot discard a bad region, weaken assertions, suppress a real outage or change Healthy/Failing from its narrative. Human approves extra traffic outside prior grants and every remediation. **Acceptance evidence:** Cause a target outage, a single probe-network break and a selector drift with healthy API evidence; inspect different hypotheses, contradictory/missing evidence and independent test proposals. Refuse extra authority and confirm no changed verdict or suppressed incident.

- **AGENT-003 — Repair browser drift without weakening intent.** An agent compares the last passing and failing DOM/trace/screenshots, revision intent and exact required outcomes, drafts a selector/fixture repair and runs old and candidate versions against healthy and intentionally broken paths. It cannot remove assertions, expand destinations/credentials, shorten the path or dismiss failures to get green. A human reviews the semantic diff and evidence before a new immutable revision is activated; rejection and rollback are retained. **Acceptance evidence:** Rename a checkout button while preserving purchase confirmation, request a repair and inject a missing-order-confirmation defect; inspect candidate passing healthy/failing broken paths, unchanged required outcomes, no automatic activation and recorded approval/rollback.

- **AGENT-004 — Keep alert routes accountable.** With buyer consent an agent schedules channel drills inside approved windows and USD phone budgets, checks credential expiry, separates provider acknowledgment from recipient confirmation and chases the internal route owner through an authorized reminder policy. It proposes corrected routes and Oncall escalation for unresolved gaps; it never messages new recipients, rotates secrets or calls a number without its grant. **Acceptance evidence:** Consent to scheduled drills, expire a destination and miss confirmation; inspect one bounded drill, due owner reminder, failed-channel evidence and proposed route change. Decline the change and prove no new recipient or extra phone charge.

- **AGENT-005 — Coordinate evidence handoff and verified recovery.** The agent packages confirmed failures and uncertainty for Oncall and Lamp with source-linked regional/API/browser evidence and suggested impact wording. Under an exact human-granted repair workflow it follows a repair/deployment in the owner development/CI system, then reruns the original API assertions and safe customer transaction from independent probes and compares before/after. It cannot edit production itself without that grant, claim recovery from a health endpoint alone or weaken the original outcome. Scheduled state alone resolves the incident; downstream handoff failures stay owned and visible. **Acceptance evidence:** Confirm failed checkout, approve a repair-workflow handoff and deploy a fix that only repairs /health; inspect unchanged open incident, evidence in Oncall/Lamp and failed original checkout. Deploy the real fix, independently rerun original outcomes and inspect correctly correlated recovery and human publication control.

## Honest boundaries

- Uptime sells monitoring, diagnosis, follow-up and evidence. Full paging rotations, responder schedules and incident command are provided through Oncall, PagerDuty or Splunk On-Call; SMS/voice go out from Uptime's registered US sender through its Twilio-operated telephony relay (PHONE-002), with a buyer-owned Twilio account optional, and push uses the named platforms. Uptime retains transport and handoff outcomes. It does not guarantee carrier delivery or human action.
- Branded public status pages, subscriber management and public incident narrative live in Lamp or Atlassian Statuspage. Uptime feeds their component/incident APIs and lets the buyer control publication there. It does not rebuild Lamp.
- Website/API synthetic monitoring, page speed and scoped RUM are included. Full infrastructure/APM/log warehousing belongs with [RunEditRun Porthole](https://github.com/just-every/run-porthole), Datadog, Grafana/Prometheus or the buyer's other observability service, linked/exported under METRICS-001. Site24x7 migrations preserve and name records outside this category.
- Browser/API transactions use dedicated synthetic accounts, approved fixtures and sandbox payment modes. Live purchases, production repair, destructive writes and private-network access require exact grants; isolated runners, provider applications and native mobile distribution are engineering obligations, not cuts in scope. Uptime mobile clients operate monitoring; native-app device testing connects to a separate device-testing provider.
- The US is the first market, with USD budgets and US support/phone defaults; global checks are still required. No health-data agreement, regulated compliance certification, fixed storage capacity or hosted SLA is claimed without its own buyer agreement and measured evidence. Raw monitoring evidence and honest Unknown coverage remain accessible without an AI verdict.

## Retained safety rules and current implementation detail

These rules retain the existing security, evidence, erasure and Base replacement policies. Limits described as current implementation are evidence of distance to the target clauses above, not exclusions from that target. New private grants, script execution and browser artifacts require their named acceptance journeys before support is claimed.

## Declared external data flows and baseline replacements

`seed.json → externals` declares the source-level outbound data categories. Public HTTP(S) monitors and status-only canaries resolve each public target, validate every redirect hop, and send the configured method, path/query, allowed headers and request body to the target. A request credential is sent only to its exact owner-authorized monitor origin; cross-origin redirects strip it, custom headers and body. Ordinary checks read bounded response status, headers and body for assertions without retaining raw bodies in observations; EVIDENCE-002 stores a separately retained, redacted failure excerpt with bounded request/response and timing facts. Its opt-in isolated browser renders that received excerpt as an encrypted PNG without another target request; scripts, styling, media and network are blocked. Snapshot access, retention, archive portability and erasure follow EVIDENCE-002. A canary is a status-only `GET` with no credential, custom headers or body and reads zero response-body bytes. DNS queries reveal only the hostnames being resolved plus source network address and lookup timing to the resolver configured for the runner.

TCP and TLS monitors connect to the owner's public host and port at its validated address: TCP sends nothing and may read up to 512 bytes of banner (256 printable characters kept); TLS sends a ClientHello naming the host and keeps certificate subject, issuer, names, validity and fingerprint. DNS monitors send the monitored name and type to the selected public resolvers (Cloudflare, Google) over HTTPS and, when chosen, one non-recursive query over TCP to the zone's authoritative server; bounded normalized records are kept. Domain monitors send the domain name to IANA's RDAP bootstrap, its registry and the registrar record the registry links, over HTTPS; the expiry date, source and update time, status values and redaction or conflict are kept. These flows are declared in `seed.json` as `public-protocol-targets`, `dns-over-https-resolvers` and `rdap-registries`.

Discovery is read-only and runs on the owner's runner; a hosted demo, which has no runner, runs the same crawl and limits in the Worker over public GET/HEAD requests without credentials. It may follow any validated public redirect from the initial URL; subsequent crawls are bounded to the final/input registrable domains and linked status hosts, subject to robots and request/time/body limits. It may request robots files, permitted pages, JSON/spec documents, conventional API hosts and status hosts. Bounded response content is parsed in runner memory. Only validated definitions, hostnames, URLs, short notes and request/timing summaries return to the Worker; raw HTML, response headers and page bodies do not. The Worker stores only the bounded derived result. No supplied HTML is rendered as console HTML.

An owner-authorized discovery source (DISCOVERY-001) is read only when the owner runs it, and only by the owner's runner. A domain source sends DNS queries for the domain's usual host names to the runner's resolver, then GET or HEAD requests to the hosts that resolve to public addresses. A robots/sitemap or OpenAPI source reads those public files and requests the routes they list. All of these requests follow the discovery fetcher's robots, budget and public-address rules. A provider source sends the provider only its account identifiers (a zone ID, repository, project, site, or application and deployment group) and documented read-only list requests. Each request carries a runner-local read-only credential that the Worker never receives, stores, exports or logs:

- Cloudflare: zone details and DNS records.
- Route 53: GetHostedZone and ListResourceRecordSets, signed with Signature Version 4.
- GitHub: deployments, their statuses and workflow runs.
- Vercel: deployments and project domains.
- Netlify: the site and its deploys.
- CodeDeploy: ListDeployments and BatchGetDeployments, signed with Signature Version 4.

The runner refuses any other method, path or operation before it is sent. Only derived candidates with their provenance (source, identifier and time seen), short notes and validated proposed definitions return to the Worker. These flows are declared in `seed.json` as `discovery-cloudflare-dns`, `discovery-route53`, `discovery-github-deployments`, `discovery-vercel-deployments`, `discovery-netlify-deploys` and `discovery-codedeploy`. The DNS and site requests extend `site-discovery`. DEPENDENCY-002's live check of a catalog status source is `service-catalog-status-sources`: one read-only GET per address the catalog itself names.

Browser flows send ordinary browser requests to owner-declared top-level origins and any public subresource or WebSocket host reached by a page; redirects and subresources pass the same destination-filtering proxy, which blocks private, loopback, link-local and metadata addresses. The destinations receive request paths, browser headers, source address and timing, and cookies that a destination itself sets. A named runner-local credential can be filled into a form only while the page is at its exact configured origin, so that destination may receive that value as part of its form request. The isolated runner browser processes page content locally; only the sanitized step trace returns through the control plane, not screenshots or page bodies.

The private runner sends signed enrollment, capabilities, claims, contact timing, signed attempt evidence and derived discovery results to the owner-configured control-plane origin. It receives assigned monitor/flow definitions and discovery jobs from that control plane. A notification claim can return the selected endpoint URL, signing credential and event content to the runner, which sends the one authorized webhook or Slack request and returns its bounded delivery outcome. The hosted Worker submits queued email through the selected Base mail adapter and sends webhooks and Slack itself. Owner-console requests prompt due checks and sends; Cron continues background work after activation. A private runner may also claim delivery work, but never receives mail-provider credentials. The selected mail provider receives its API-key authorization (and Cloudflare account identity when selected), sender and recipient addresses, message subject and text/HTML body, sign-in links, incident/test/watch content and drill confirmation links. SendGrid receives the delivery ID in custom arguments, and Resend receives it as the idempotency header. Provider acknowledgment does not establish recipient acceptance. Optional runner-local watch endpoints receive only unreachable/recovery state and timestamps. An optional owner-configured heartbeat URL receives an empty HTTPS request whose capability path, source address and timing are visible to that service. The shared local lifecycle also makes a readiness `GET` to the selected application origin (normally local loopback, possibly an owner-selected remote origin); the CLI follows HTTP redirects, sends no configured authorization header or body, and reads the health status/JSON value.

The optional `IDENTITY_PROVIDER` setup declaration is not a working sign-in feature. The completed local probe passes the real public contract check, omitted-provider setup, native email-link sign-in and `/setup` handoff, native session revocation, and repeat setup with exact settings, owner and dependency-row preservation. With a selected provider, the real CLI reads dependency metadata from a local issuer edge, then setup fails at the unmounted application dependency-approval route (404) before creating an owner; no provider link request is made. A separate native bootstrap succeeds, but dependency discovery/linking and OIDC start/callback routes remain 404 with no durable link or identity records. That 404 is not linked-provider revocation proof. The current Worker does not exchange authorization codes, user tokens or JWKS. The default is a separate scoped provider-lifecycle adoption round; this proof establishes no linked-provider readiness. Likewise, the private management editor is an explicit owner-configured integration: when the exact management origin and installation identity are supplied, an authenticated owner page creates its iframe while hidden and sends installation, parent-origin and surface context, followed by the page path after handshake. Visible page text and element descriptors are sent only after the owner opens the editor and enables context sharing. Uptime provides no public embeddable widget.

For **BASE-INPUT-002**, Uptime replaces arbitrary-HTML sanitization with no owner-supplied HTML field and derived-only parsing of fetched public target content. For **BASE-INPUT-003**, Uptime has no R2 binding or product attachment-upload route; bounded definitions and archives are structured data, not attachments. For **BASE-PUBLIC-002**, Uptime has no public embeddable surface; only the separately configured private management editor origin is used. For **BASE-DATA-005**, the replacement is a standalone native product with no operational dependency on the marketplace or author, plus an optional owner-configured private management editor. That opted-in editor may contact the author when the configured management origin belongs to the author; an absolute author-zero-egress claim therefore does not apply to that configuration. The native product must remain usable without it. No telemetry, license check or kill switch is authorized by this exception. These are explicit scope replacements, not untested baseline passes. A measured emitted-runtime probe with optional integrations absent denied outside Worker/browser traffic and the exercised runner HTTP(S) transport and passed native sign-in, actual local-edge monitoring failure/recovery, history and export, with zero outside browser requests at 1440/390. Hostile text in monitors, destinations and structured definition imports stayed literal without planted requests or script execution; unknown uploads were refused without durable effects. This proves the tested native flows operate independently. The source inventory and scoped trace do not establish complete optional-provider or hosted/deployment egress.

## Stored evidence and independent failure agreement (C3)

A slot outcome and scheduled confirmation/recovery streaks are pure projections of stored attempts, recalculated on each arrival in chronological slot order. A derived checkpoint folds only expired acceptance windows and keeps exact, unclamped counters; complete slots still accepting late attempts remain mutable. Reads re-evaluate current freshness without advancing the checkpoint counters. Failing requires terminal target failures from two distinct runner network labels, or one failing vantage with its passing canary in the same slot. A failed canary counts its network absent; its failure remains Degraded. Missing/expired evidence is Unknown; recovery requires complete fresh passing coverage. Same-label runners count once. New enabled production monitor settings refuse configurations incapable of reaching Failing: a public monitor on one network label with no external check URL of its own takes the installation's External check URL (an owner-only setting on Runner / archive, seeded with `https://example.org/`) into its saved revision, so it is refused only when the setting is absent. An external check on the monitored site itself (the same hostname, ignoring case and a leading `www.`) is refused whether it is the default or the owner's own, because it would fail whenever the monitor does and a failure could never be confirmed. Revisions are immutable, so changing the setting applies to monitors saved afterwards and never rewrites a saved one. The setting is installation-local and does not travel in archives; the URL a revision carries does. Assignment-free historical revisions keep their saved terminal-probe failure quorum until the owner saves a new revision; the overview and count-only owner notices flag the need for a second independent network or an external check URL. `tests/resilience/attempts.mjs` proves these flows through signed Worker routes and real probes at local network edges.

## Per-runner assigned attempts (C4)

Each runner has an independently revocable key and a declared network label. A revision assigns each probe to a runner. The immutable attempt identity is slot/probe/attempt number; only that assigned, unrevoked runner can submit it inside the acceptance window. The first accepted copy wins. Results have no slot-wide lease owner and may contain any assigned subset. Stored evidence, recalculated state and incident events commit atomically under a generation guard. Migration preserves the existing runner as the first row. C5's pinned resolution remains unchanged. `tests/resilience/attempts.mjs` covers migration, signatures, assignments, duplicates, expiry, order and revocation through public routes.


## Evidence and state

Every scheduled slot and attempt retains its monitor revision, policy, selected probes, runner version, start/completion, status, assertion results and error category. Retries are attempts inside a slot and never erase an earlier failure or increment scheduled confirmation/recovery streaks. Raw target response bodies and probe-request secrets are not retained in observations (EVIDENCE-002's redacted failure snapshot is stored apart from them); notification destination credentials remain installation-local and are omitted from portable archives.

The 24-hour and 7-day history coverage includes complete scheduled results across revisions, evaluated with each immutable revision’s settings and bounded by its next revision. Maintenance and paused periods are shown separately from observed and Unknown time; historical results cannot establish current-revision health. Last check retains the latest completed scheduled observation across revisions. REPORT-001’s per-monitor custom/24h/7d/30d/90d reports share immutable coverage, per-location latency, incidents/root causes, Unknown/paused/maintenance denominators and SLA figures across the console, CSV, JSON, owner-session API and authenticated paginated PDF. SLOW-001 event spans are clipped to the chosen period and overlapping spans merged into separate Slow time; they never enter downtime or SLA. Paged heartbeat run details retain revision, sequence, zone-aware times, outcome, duration, exit, late-run flag and redacted output. Scheduled recipient reports with durable delivery outcomes, service aggregation and labeled incumbent-history segments remain open.

Target evidence, coverage, and notification delivery are independent. Healthy requires fresh, complete selected-probe coverage and the configured recovery threshold. Incomplete passing coverage is Unknown. A fresh failure without independent-vantage agreement is Degraded; meeting the C3 agreement and confirmation threshold is Failing even when coverage is incomplete. Expired evidence becomes Unknown without silently resolving an open incident. Recovery requires complete fresh passing scheduled slots. Runner errors and absent observations remain distinct from target failure. Scheduled incident transitions and their destination jobs are committed with the corresponding observation and state change; a test send is separate from that history.

One-time and weekly maintenance windows use IANA time zones, explicit DST gap/first-repeat handling, previewed monitor selections and revision-guarded group apply/cancel with audit. Suppression preserves execution, observations and target state; an execution-pause window stops new checks while retaining in-flight evidence. Timeline and reports show maintenance separately with revision-bounded denominators. After a window expires or is canceled, actual completed evidence determines state and a real completed slot may open a still-confirmed failure. Recovery requires a previously open trigger, preventing orphan recoveries. Pending means stored locally. Manual checks do not change scheduled cadence, confirmation or recovery.

## Configuration diagnostics

The shared configuration table describes each binding, the runtime that consumes it, when it is required, and its validation rule. The Worker checks it before serving any path and before scheduled maintenance runs. Setup validates its generated or saved settings before starting its temporary runtime; the local app, preview, deployment and private runner validate their own configuration before serving or starting operational work. Invalid or missing values produce plain diagnostics naming the binding but never its value. The Worker's `/health` response is 503 until required configuration is valid. Hosted setup requires the selected Base mail provider credentials and sender address so email is not silently unavailable.

The applicable `/health` dependencies are D1 (including public admission, schema readiness and credential-custody storage) and the emitted `/app.js` through `ASSETS`; this product has no R2 or queue binding. One owner-authorized 3 s global response deadline (BASE-OPS-001 replacement, 2026-10-16) bounds configuration, public admission and those checks and returns 503 on unavailable dependencies. D1 has no cancellation API, so deadline expiry bounds the response rather than canceling the underlying operation. The historical 900 ms implementation’s retained local emitted-Worker health log records 15 total cases: healthy 200 and 14 dependency faults, all 503 within 906 ms, each followed by healthy recovery. Twenty sequential healthy samples have p95 6 ms and maximum 7 ms. These measurements establish neither hosted latency nor load capacity, runner operation, target health or provider acceptance. Existing public throttling still returns 429.

## Public paths and rate limits

`seed.json → deploy.publicPaths` declares sessionless documents, authentication routes, assets, health, credentialed runner and heartbeat APIs, owner-editor configuration, redirects and local-only development endpoints. The server still performs each route's normal authentication check after the rate-limit admission. `seed.json → limits.publicRequestsPerMinutePerIp` sets an owner-tunable maximum for each path class in a 60-second D1 window. Hosted requests use a keyed hash of the Cloudflare client-IP header; missing or malformed values share an unknown-client bucket. Local requests share a loopback bucket regardless of forwarded headers. Excess requests receive 429 and `Retry-After`; unavailable counter storage returns 503. Only expired public-rate counters are removed automatically; those counters are short-lived operational state and not product records. Limits are marked estimated and not load-tested, and do not establish capacity.

## Integrity and authority

Each Node runner signs purpose-separated enrollment and results with its own scoped key. Identity, declared network label, revocation and credentials stay installation-local. Legacy key-only clients resolve to the migrated first runner; they have no authority over other runners' probes. See C4 above.

Slot identity is monitor/revision/due time; attempt identity includes slot/probe/attempt. Manual requests have distinct identities. The acceptance window is bounded; expired, foreign or contradictory attempts are rejected and the first accepted copy wins. Edited or paused inflight work remains historical evidence and cannot change current state or events. Missed cadence is counted without fabricated catchup results. A scheduled check is due no sooner than one interval after the monitor's previous scheduled check was claimed and after its first attempt reported starting; after an edit, the shorter of the old and new intervals applies, so a late check moves later due times back rather than running checks closer together; equal runner and Worker clocks make the reported-start floor exact. Backward clock movement waits for due time; future evidence cannot establish health.

Observation, state and outbox writes share one durable transaction. Migration history is permanent. Completion verifies the immutable definition, fixed probe denominator, exact assertion bundle, outcome, clock bounds and transport limits. Live latency validation uses the larger retained elapsed measure. Historical archive compatibility does not relax live validation.

Every private document, mutation, observation read and export requires server-side operator or scoped runner authority. Missing configuration fails closed. Browser mutations bind the configured origin and reject cross-site requests. Loopback is not authentication. Shared Base operator-auth owns operator credentials and sessions; product policy must not silently grant additional roles. Signed reporting identifies the holder of the runner key; it does not prove an uncompromised runner.

## Network and credentials

Private-runner public HTTP(S) checks validate every A/AAAA answer and redirect hop, reject unsafe or mixed address sets, pin numeric sockets and retain original Host and SNI. Certificate verification is the default; NETWORK-002’s owner-saved fingerprint, private CA or acknowledged ignore exception applies only to the initial HTTPS origin, records bounded certificate/error facts and never authorizes credentials. Cross-origin redirects restore default verification. These exceptions require a private runner; the hosted Worker refuses them. Proxy environments are bypassed. HTTPS downgrade is rejected; an origin change strips credentials, custom headers, request body and mutating method. DNS, redirects, body and retries have bounded execution. Responses are limited to 64 KiB; compressed responses are rejected. An external check asserts status 200 only, so it stops at the response headers and neither reads nor keeps the body, however large the page; every other guarantee here applies to it unchanged. Independent network isolation remains an operating requirement. Hosted HTTP(S) and keyword monitors without runner-local credentials default to the Cloudflare Worker. Owner-console requests prompt due work; its one-minute Cron schedule continues background work, but initial Cloudflare activation can take up to about two hours. The Worker validates all public DNS answers and every redirect and uses Cloudflare’s public Internet fetch transport with certificate verification, no private-network binding, no cached probe response and the same time, body and assertion bounds. Numeric socket pinning is the private runner’s transport guarantee. The Worker is one network vantage; it uses the same configured canary and scheduled evidence rules and cannot supply independent regional agreement. TCP, DNS, TLS and domain checks also run in the Worker or an assigned private runner. Worker TCP cannot reach Cloudflare addresses, Worker TLS cannot inspect a TLS 1.3-only service, and a registry without RDAP has no WHOIS fallback; these cases remain Unknown as the protocol Status rows describe. Browser flows and checks using runner-local credentials require an assigned private runner.

Synthetic checks retain a separate live process/custody grant, exact path/port identity, expiry, GET/HEAD-only and no-redirect boundary. Grant authority is rechecked on every attempt.

Request headers/body, Basic, Digest and bearer authentication, OAuth 2.0 client-credentials or refresh-token acquisition, JWT signing and mTLS client certificates/keys use protected runner-local regular files with exact monitor-ID and origin binding, expiry and rotation checks. OAuth token requests use their configured HTTPS token endpoint; refresh state stays local. Credential failures remain distinct runner errors, and neither token material nor client private keys enter evidence or exports. Credential authority comes from the authenticated task envelope while its assigned probe and acceptance window are valid; another monitor on the same runner cannot use the same reference to obtain the credential. Setup runs numbered local-file migration 0001: valid unbound files used by exactly one existing monitor bind automatically, counting paused monitors; shared and unused files remain unbound with explicit owner instructions. Scheduled checks record bounded non-secret binding diagnostics and never bind files. Missing or invalid references yield runner errors without falling back to unauthenticated requests. Raw secrets and raw response bodies never enter observations, alerts or archives; only EVIDENCE-002's redacted excerpt may be stored, separately, and travel in archives. Portable historical references are not receiving-installation execution authority.

Heartbeat tokens are owner-issued, hashed at rest, scoped to an immutable revision and rotated on issuance. Server receipt time and strictly increasing sequences prevent replay in the current header form; HEARTBEAT-002's URL-capability form is labeled replay-unprotected. Ingress alone cannot change state. A scheduled slot freezes an installation-local receipt snapshot; signed completion must match it. Missing, stale, future, paused, revision-mismatched or imported receipts cannot establish Healthy.

## Flows

FLOW-004’s Chromium, Firefox and WebKit desktop/mobile execution and FLOW-003’s opt-in redacted failure artifacts are implemented. FLOW-001’s broader login/signup/checkout support qualification and FLOW-002’s reusable scripts retain their separate Status-table gaps. The following describes the constrained implementation and its retained safety obligations.

A flow is validated by the same function in the Worker, the definitions engine and the runner. Steps are `goto`, `click`, `fill` (a `credentialRef`, never a value), `waitFor` and `expect`; a target is exactly one of a plain CSS selector, text, label, or a role with its name. Required outcomes have an id and an expectation, and every one must be observed after the last step. Unknown step kinds and fields, scripts, other selector engines, secrets, intervals under 5 minutes, more than 20 steps or 8 outcomes, and more than 5 flows in an installation are refused with the entry named. Bounds per run: 60 seconds of wall time, 8 top-level pages, 5 MiB of response bytes, an 8 KiB trace; exceeding one fails the run and names it.

The runner serves a flow only through `runners/src/flow/`: its own process, a fresh 0700 profile deleted afterwards, an environment holding no inherited credential, proxy setting or Node hook, and the named credentials passed over a pipe. Chromium, Firefox and WebKit use the same authenticated filtering proxy inside the runner for pages, redirects, subresources and WebSockets. Engine-specific launch settings force proxy routing; page entry points for WebRTC and WebTransport are disabled before scripts run, service workers and downloads are blocked, and certificate verification remains enabled. The proxy resolves each destination itself and connects to the checked address. Public checks refuse private, loopback, link-local and metadata addresses; PRIVATE-001 grants authorize only their exact private targets, and the local fixture requires a synthetic grant. Each monitor fixes one browser and a desktop (1280 × 800) or mobile (390 × 844, touch, device scale 3) context. Firefox applies the mobile viewport/touch context without Playwright’s unsupported `isMobile` option. Signed evidence must match that immutable profile; independent network vantages evaluate the same profile, and reports and inactive archives retain it. A page may load top-level pages only on the origins the flow names and may not open a second window.

A flow runs a probe like any monitor, so incidents need the same vantage agreement. Failures keep distinct reasons (expected text or element missing, no element for a click, an error status, the wall limit, a forbidden address, a second origin, a missing outcome); a runner-side problem (no browser, a missing credential) is a runner error and the flow is Unknown. An observation's `flow.digest` must equal the digest of the flow in its slot's revision. Recovery compares the exact requirement set against the revision current when the open incident began: browser/device profile, required outcome ids with their expectations, and explicit `expect` steps. Removing or changing any original requirement, changing the browser/device profile, or switching monitor type makes a later pass a changed-definition recovery, labeled in state, recovery event and console with the revisions and removed requirements. Equal outcome counts cannot hide a changed expectation or profile; a pass in a new profile never proves the original profile recovered. Credentials are runner-local files bound to an exact origin and appear in no table, archive, export, log, trace or audit record. The flow tables are the existing monitor, revision, slot and observation tables; no table was added.

## Definition files and imports

One import pipeline, Base's import door, serves the owner's Definitions view and local command (`/api/operator/import/*`, origin-bound, owner session, the source named per request) and Business grants (`/api/rer/import/*`), with one server-side source allow-list; the read-only definitions export and recognition (`/api/definitions/recognise`) write nothing, and a plan's preview reads the door's retained plan. Importers only split a source into entries and map each to a file entry or an unsupported/refused reason; planning, apply and undo are source-independent. Definition batches applied before the door keep their read and undo routes. The UptimeRobot adapter maps HTTP(S), keyword presence/absence and heartbeat monitors, preserving exact expected status codes, classes and ranges (defaulting to 2xx/3xx), supported methods, a timeout bounded to 50 ms–10 seconds and intervals from 5 seconds to one day. Its saved heartbeat `interval`/`gracePeriod` mapping and the saved Better Stack heartbeat-page `period`/`grace` mapping create paused definitions with newly issued local URL authority; these bounded import paths do not establish live source-account cutover. Site24x7’s heartbeat threshold conversion remains part of the missing MIGRATE-004 implementation. Heartbeats require a new owner-issued token and list the old URL for repointing. Keyword case differences, timeout changes and unsupported monitor types are named. Request authentication, headers and bodies become a local credential reference without source secrets. An initial-origin ignore-SSL setting is preserved as an explicit private-runner exception. Source regions, assigned contacts, status pages, maintenance, tags/groups and expiry reminders are listed rather than silently discarded. Imported monitors use local-a and need a second network or a canary before enabling.

Saved Pingdom HTTP check-detail responses also map cadence, URL, literal criteria, local credential references and explicit certificate verification through reviewed paused apply. Separately, the saved UptimeRobot webhook-create-payload door preserves supported JSON/form/query templates, variable aliases and header names, discards source secrets and names unavailable variables; opaque integration detail and unsupported delivery modes refuse explicitly. ROUTING-002 separately previews saved UptimeRobot per-contact threshold/recurrence and Pingdom delay/repeat/recovery settings against an explicit local destination map, through the same reviewed route apply door. These bounded saved-file paths do not establish live extraction, all-contact/history migration, sibling handoff or authorized source-account cutover under MIGRATE-001/MIGRATE-002.

A recognized log export reports its row count and provenance; no row becomes a slot, observation, state or incident, so imported history cannot satisfy quorum, recovery or availability figures. Storing that history as labeled source history for reports, without it ever becoming evidence, is HISTORY-001’s target. Migration 0026 adds `definition_batches` and `definition_batch_entries`; monitor erasure removes a monitor’s batch entries and operator erasure anonymizes batch actors. `tests/definitions-import.mjs`, `tests/tls-trust-journey.mjs` and `tests/webhook-custom.mjs` exercise these saved-file owner doors with synthetic source inputs; `tests/archive-roundtrip.mjs` exercises inactive archive behavior. No real source-account migration or hosted import is established.

## Alert drills

A drill exists to check, one destination at a time, that an alert reaches somebody who can act. **Run alert drill** queues the test event with drill wording (`eventType` `uptime.notification.drill`, `kind` `test`, `incidentKey` null) for that destination's current credential. Disabled destinations can be drilled, as they can be tested. The one automatic attempt and the uncertain-never-resent rule are DELIVERY-001's. The message names who started the drill and when, and carries a link to `/alert-drill` holding a random 256-bit capability. Email has it as a text line and an HTML link, Slack as a message line, and the signed JSON webhook as an extra top-level `drill` object (`startedBy`, `startedAt`, `expiresAt`, `confirmUrl`) on drill events only. Incident events retain their immutable context; configurable webhook requests and payloads use WEBHOOK-001’s exact-byte signing. The default JSON envelope and Lamp-compatible signing remain available.

D1 stores the capability's SHA-256, bound to the drill, the destination and its credential. A copy sealed under the installation key lives only until the single send is over, and the runner reads it only while it holds that delivery's claim. The stored event, the stored webhook/Slack envelope, the archive and the console reads never contain the link. Opening the link (GET or HEAD) shows a page naming only the destination kind and the drill time. Only a same-origin form POST confirms, compared in constant time and accepted once within 24 hours. Unknown, used, expired and foreign links answer the ordinary 404 page, and the path is declared in `seed.json` under its own rate-limit class. The recipient needs no sign-in.

The console shows, per destination, "Last proven" (the latest confirmed drill for the current credential), "Not proven in 30 days" or "Never proven" in words, beside the latest drill's three lines:

- **Submitted** is when Uptime started the one send. Before then it says the drill is queued, or why nothing was sent.
- **Acknowledged** is when the provider or endpoint answered and with what code, or Uncertain or Failed with the code. Acknowledgment is not inbox receipt.
- **Recipient confirmed** shows the time someone used the link, reported by the recipient. Until then it is pending, and after 24 hours it reads "not confirmed within 24 hours" with nothing sent again.

Whether anyone acted is not measured. The first-run page lists any destinations already present with the same proof words. Drill history (`alert_drills`) is installation-local: archives carry the drill's delivery history like any test send, but never the drill rows, so restored destinations start Never proven. Erasing a destination erases its drills; erasing an operator removes the operator reference from the drills they started. Unmeasured: no hosted drill to a real inbox or channel has been run (see ACCEPTANCE.md).

## Portability and retention

Versioned archives include definitions, immutable observations, state, product outbox events, notification history for source records that remain, erasure receipts, the permanent anonymized action audit, source identity and erasure journal, and an integrity digest. Legacy development sign-in records are installation-local, not archive data, and remain until their associated operator is erased or local reset; no captured-mail viewer or new sign-in capture is exposed. Restore validates bounded UTF8 bytes, schema, version, semantics and hash before transaction and requires empty product data. Existing receiving-owner, runner-registration and idle-contact records do not make product data nonempty and remain unchanged by restore. Imported monitors gain new paused current revisions; leases are interrupted and alerts quarantined. Derived attempt checkpoints, request credential values, heartbeat authority, sessions, keys, grants, contact, webhook and Slack URLs, and signing keys are installation-local and are not imported; destination definitions and retained notification histories are portable. A local CLI receiving checkout must first run `rer setup --owner-email EMAIL --non-interactive` to establish its owner and settings; setup leaves product data empty for import. No imported event or receipt automatically replays. A digest checks changed bytes, not trustworthy provenance. To restore a pre-erasure archive after an erasure, export the later source journal from Runner / Archive and provide it to restore; local CLI import accepts its absolute path in `UPTIME_LATER_JOURNAL`. By itself, an old offline archive cannot reveal later erasure when restored into a fresh installation that has never received that journal. This is a limit of Base's offline transfer model.

Observation metadata, monitor definitions, destination and delivery history, audit history, and legacy development sign-in records have no automatic age/count deletion. The maintenance sweep deletes expired operator sessions, old owner/auth rate-limit windows, expired public rate-limit rows and old login-attempt counters. Short-lived authorization rows can also expire logically without being deleted; expired discovery jobs are marked expired and retained. Drill expiry/confirmation clears only the one-time capability ciphertext/hash while retaining the drill row. Owner rotation/deletion retires endpoint credentials by scrubbing their secret material after active sends finish while keeping the credential/history row. The notification bridge removes an `integration_attempts` row only when it proves that the exact attempt never reached the send boundary; its delivery reservation and job remain. A setup migration removes stale, unclaimed dependency-approval state. Explicit owner erasure and local reset are separate destructive actions. Current migrations create 94 application tables. The RETENTION-001 runtime journey (`tests/retention-cleanup-proof.mjs`) inventories every migrated table and compares surviving identities across owner/runner cleanup, Cron and Worker restart. It covers expired native sessions and authentication/public counters, retained legacy records and expired authority, failure-snapshot content expiry, discovery status expiry, interrupted probe leases, drill capability scrubbing, in-flight credential rotation/retirement and proven-unsent attempt release; retained history and exact availability remain unchanged. View limits (100 history slots and 200 outbox entries), monitor limits and archive limits are not deletion rules. Deletion must never silently improve the configured denominator or historical health.

### Erasure and audit

Monitor erasure removes its revisions, slots, observations, derived attempt checkpoints, heartbeat claims and authority, incident events, related notification jobs and deliveries, and archive-history copies. Destination erasure removes the destination, all credential versions, dependent notification jobs, delivery attempts and outcomes, replay entries and matching archive-history copies. Operator erasure removes that operator's sessions, tokens, invitations, legacy development sign-in credentials and messages. For the original owner, the bootstrap claim keeps its singleton and claim time but replaces the operator reference with an unrelated anonymous UUID. Its receipt counts that row as anonymized, and the source journal fences its original primary key. The replacement commits in the same guarded batch as account deletion; setup remains claimed and receiving-installation authority remains local. The audit remains separate from the erased entity: its subject reference is opaque, and actor references for an erased operator become anonymized. Erasure writes a durable receipt with per-table counts and completion time in the same D1 batch as its audit record, deletion and Base portability erasure-fence statements.

The audit includes destructive actions and automated notification attempts, including test sends, plus operator authentication-mail provider attempts and legacy development capture history. The mail sender records the feature audit before attempting the provider request. Actor and subject fields are identifiers or feature names, never user-supplied names, emails, URLs or secrets. The audit travels in product archives. A later erasure journal makes restore refuse old audit actor references for an erased operator. Older offline archive bytes and external messages already sent cannot be changed by a later local erasure; a request already in progress may still reach its provider. Uptime does not use R2 or accept uploads, so there are no uploaded attachments to remove.

## Contact, interface and delivery

Authenticated runner contact records control-plane receipt time for accepted scoped claims, including idle claims, and accepted signed results. Owner reads, health checks and rejected requests do not refresh it. Fresh means within 120 seconds; future or unverifiable time is stale. Contact does not prove process liveness or target success. Restart retains it, archives omit it, and failed overview reads label contact unavailable with any prior timestamp clearly historical.

The interface exposes textual state, freshness, reasons, immutable revisions and manual provenance, with labels, keyboard controls and responsive layout. Failed reads show Unknown and last successful refresh. Action errors persist across polling; busy controls stay excluded through reconciliation. Editing must preserve configured checks; duplicated reserved typed assertion keys are rejected rather than silently overriding criteria. Route forms, reviewed previews and saved summaries show each contact’s delay, repeat interval and cap, recovery preference and stop-on-acknowledgment policy. The saved UptimeRobot/Pingdom schedule preview requires an explicit source-contact-to-local-destination map and makes no writes until reviewed apply. Incident reads expose the next due contact follow-up. No fabricated uptime figure or color-only state is acceptable.

Email, signed webhook and Slack destinations are installation-local definitions. Confirmed incident triggers select recipients from the first non-inherited policy in monitor → service → group → installation order, using the monitor’s current service and group labels in the event transaction. Installation defaults to all enabled destinations or an explicit selection; narrower scopes inherit or select their own list, and an empty selection explicitly means no recipients. Previews show selected and excluded recipients, disabled or missing destinations, unavailable credentials or mail configuration, and affected monitors including narrower overrides. Apply requires the reviewed digest and current revisions, refuses stale inputs and records durable route-change history and audit. ROUTING-002 snapshots each selected contact’s policy at confirmation: a 0–24-hour delay, repeats off or every 1 minute–24 hours with an optional cap, recovery preference and whether acknowledgment stops repeats. Delayed triggers require the same open incident; recovery inside the delay suppresses both that trigger and its recovery notice. Repeats are distinct durable reminder events with the original incident identity, stop on recovery or the selected acknowledgment policy, and survive restart without a burst of missed reminders. Acknowledgment preserves a still-open incident’s delayed initial notice while stopping repeats when selected. Recovery keeps the original trigger’s destination and credential, honors its recovery preference and waits for that trigger to be accepted; rejected or uncertain triggers cannot authorize recovery, and newly selected contacts receive no recovery for an incident they missed. Disabled, erased or rotated contacts do not silently count as covered. Saved UptimeRobot threshold and recurrence settings and Pingdom result-count delay/repeat/recovery settings preview onto explicitly mapped local contacts; Pingdom counts are multiplied by its check resolution in minutes. Historically, teams, environment/severity/region/origin and business-hour and quiet-hour rules, portable route settings and history and expiry and renewal routing were ROUTING-001 gaps. Current accepted rows record the implemented team, environment/severity/origin filters and contact quiet holds; business hours, basic geographic routing and UI acceptance, portable route settings and history and expiry and renewal remain open. Unlanded routing branch evidence is not accepted-main provenance. Expiry and renewal notices still use installation-wide destinations. Route settings and detailed route history stay local; archives retain opaque audit entries. The hosted Worker submits email through the configured Base mail adapter and sends webhooks and Slack without a private runner; a private runner can also claim notification work. The one-time test action queues a distinct test event and does not change monitor state. Only scheduled incident transitions create outage trigger and recovery notifications; maintenance suppresses these events, and manual checks do not create them. ROUTING-002 creates correlated reminders from the saved contact schedule; SLOW-001 independently creates Slow, slow-reminder and slow-recovered events without changing availability or opening outage incidents. Portable archives include destination kind, name, enabled setting and available email address, but exclude webhook and Slack URLs, signing keys and other credentials; delivery envelopes travel without the request body they sent, which restore rebuilds from the archived event. Restored destinations are disabled until the receiving owner reauthorizes and enables them.

In the current implementation signed-webhook incident deliveries retry with a stable key and stored backoff times; email, Slack, unsigned webhooks, tests and drills keep one automatic send attempt; ROUTING-002 reminders are new correlated events, not retries of an earlier uncertain send. A selected route can name up to three ordered fallback contacts and an uncertain deadline, snapshotted with each confirmed trigger or DEPENDENCY-002 dependency notice; only incident triggers and dependency notices escalate, and reminders, slow notices, tests and drills never do. Email and fallback attempts are recorded like webhook attempts, without bodies or credentials. A RER relay 429 with Retry-After queues an unaccepted message until that delay expires. For destinations without receiver deduplication, HTTP 500, timeouts, connection loss, and unclassified responses remain uncertain without automatic resend. A successful provider or endpoint response means only that the request was acknowledged. It is not proof of inbox delivery, a person reading it, or an operational response. Authentication mail remains separate from incident email. A single runner is one network vantage; logical probe names do not establish geographic independence. WEBHOOK-001 now supplies configurable methods, content types, encrypted custom headers and JSON/form/query templates with UptimeRobot aliases, exact-byte signing, previews and bounded redacted receiver outcomes. NOTICE-001’s email, Slack and webhook notices retain the original failure, failed locations, incident link, captured owner IANA zone/UTC offset and exact confirmed downtime across restart and inactive restore. New incidents capture the selected zone; existing incidents keep theirs. CHAT-001, PHONE-001, PHONE-002, MOBILE-001’s native clients/push, ONCALL-001, LAMP-001 and INCIDENT-001’s mention email remain beyond the implemented channels. Full responder rotations and public communication remain owned by the named sibling products. The cited local three-engine execution evidence does not establish production network placement, recipient acceptance or full accessibility conformance; those require separate validation.

Judgement clarification (23 October 2026): the preceding implementation narrative describes the earlier channel boundary. INCIDENT-001 now has bounded explicit-member mention email through Base, with fresh ACCESS-001 scopes and single-attempt custody proven in `tests/incident-work.mjs`; held console workflows remain a Gap. Its Status row gives the current partial verdict and the original acceptance clause remains unchanged.

Notification endpoints and webhook signing keys are authenticated encrypted
at rest under installation-local Worker-secret custody. Rotation cancels
queued work using the old credential. Once no send is in progress, retirement
scrubs endpoint, signing key and ciphertext and sets `retired_at`; the credential
row identity and committed delivery history remain. A genuinely sending obsolete
version retains its material only until its outcome. Destination erasure removes
all credential versions and dependent local delivery history. Slack uses its
capability URL alone and has no Uptime signing key.
The key-bearing upgrade encrypts retained credentials, cancels obsolete queued
work and scrubs unused or terminal versions. A genuinely sending obsolete
version remains available only until its outcome. Individual undecryptable
credentials fail closed without disabling monitoring or sign-in; the owner can
re-enter or delete them. Email addresses are readable by the authenticated
owner; URL credentials and signing keys never appear in destination lists.
Destination comparison hashes use purpose-derived HMAC custody. An ahead
runner leaves queued work available to a correctly timed runner. Only an owned,
fresh and durably unstarted claim can return to the queue; its reservation
identity is retained separately from network attempts. Started, expired and
uncertain attempts are never automatically replayed.

Durable route-visible outcomes have been measured for exhausted HTTP, keyword
and heartbeat retries, abandoned leases, discovery outcomes, notification
failures/uncertainty and drill expiry. The flow retention run canceled before
browser launch; it does not establish browser-execution acceptance. OPS-001 now retains Worker watch, external-heartbeat and authentication-mail attempts and outcomes in `auxiliary_attempts`, with expired leases reconciled after restart. The private runner keeps outage/recovery progress and attempt history in its protected local SQLite journal across SIGKILL, including interruption at unreachable and recovery send boundaries. A submitted attempt with no confirmed outcome becomes Uncertain and never replays; unsubmitted expired work remains distinct. Auxiliary history restores inactive at ARCHIVE-001 bounds without dispatch authority. These durable paths replace the former BASE-OPS-004 latest-only/in-memory gap; independent hosted placement and human recipient acceptance remain separate requirements.

### Complete product archive

TCP, DNS, TLS and domain settings survive archive export/restore/re-export with their exact immutable historical revisions and slot definitions. Current definitions restore paused with Unknown state and interrupted slots; repeated restore preserves the sanitized originals. Non-secret HTTP/browser credential references and monitor IDs survive archive restore; credential files and local runner authority never travel. A definitions import creates fresh IDs and receives no authority over existing files.

The complete product archive includes notification destination kind, name, enabled setting and available email address, incident/outbox events, notification jobs, delivery envelopes, attempts, resolutions and received replay history for records still in the source. Email addresses are definitions decrypted only through the installation secret-bound custody implementation; unavailable active email definitions cause explicit export refusal. Legacy soft-deleted destination rows that remain in a source database may appear with their remaining definition fields. Current destination erasure removes the row and its dependent notification history before later exports; its receipt and audit remain. Webhook and Slack URLs, signing keys, credential versions, claims, sessions, runner/heartbeat authority, synthetic grants and request credential values are excluded. Schema 2 has an explicit versioned product-table extension; prior six-table schema 2 and legacy schema 1 remain accepted.

Restore preserves sanitized original state and notification history in a flat content-addressed archive-history ledger while live definitions are paused/disabled, queued or running slots interrupted, outbox quarantined and jobs prevented from dispatch. No imported event is replayed. Exports refuse named 10,000-row per-table, 100-monitor and 2 MiB bounds rather than truncate; ARCHIVE-002 sets the target scale. Local `rer export --output FILE` and `rer import --input FILE --yes` use the same archive implementation as the console with private regular archive files and installation settings. Before local import, setup must establish the receiving owner and private settings; product and history tables must remain empty. Empty-product validation covers product/history tables, including orphan histories, while preserving owner identity, migration history and exact private settings. The explicit schema inventory classifies authentication identities, authorization audits, development sign-in mail and dispatch reservations as installation-local authority. Unknown tables or foreign integration namespaces cause named export refusal rather than omission. The replacement proof is `tests/archive-roundtrip.mjs`, which checks complete portable records and byte-preserved originals against each explicit inactive-restore transformation. The BASE-DATA-001 installation-authority and endpoint-credential exclusion is the owner-accepted policy dated 2026-10-13; available email addresses remain portable destination definitions. This is the recorded replacement for this edition, not full BASE-DATA-001 equivalence.


## Command contract

Uptime uses Base's portable rer CLI with Node 22.20.0 and pnpm 10.12.4. Setup establishes the first owner, uses configured email-link sign-in and local dev identity, preserves prior owner/data/settings and stops its temporary app. Dev provides real Vite assets/HMR. The canonical local state is `.wrangler/state`; unexpected state placement requires explicit recovery. Reset is confirmed and contained; builds exclude and restore private settings. CLI archives use Base integrity and named payloads around the complete Uptime archive, including the audit and source erasure journal, and atomic inactive restore. The console archive format and historical restore policy remain supported. Remote CLI transfer is unavailable. Deployment and hosted acceptance remain separate.

Signed Assisted admission uses `/auth/owner-claim`, trusted installation bindings
and hidden setup credentials, followed by the same native owner session. A
second valid signature cannot replace a claimed owner. Native bootstrap remains supported.
`/api/editor/config` is an owner-only private no-store route; the editor receives
no setup, session or provider secrets. See `scripts/delivery/README.md`.

## Independent monitoring watches

See [resilient monitoring](docs/resilient-monitoring.md) for runner-local unreachable/recovery notices, Worker stale-contact email, optional external heartbeat pings and weekly all-healthy digest. Tests exercise stopped local Workers and heartbeat silence without live providers. These watches do not claim standby execution or human recipient acceptance.


### Target extension data custody

New connectors send only owner-approved incident/evidence fields to the named provider and selected recipients; zone/spec/deploy integrations read only scoped inventories and event metadata. RUM sends sampled, consented route/timing/device data without bodies or credentials. AI receives only authorized, redacted evidence and source context with declared provider/retention before activation. Browser artifacts use encrypted authenticated storage with mask/retention/erasure controls; generated artifacts do not create a user attachment-upload product. Private runners use explicit private grants without relaxing public-target filtering. Before any such extension ships, its actual egress, storage, permissions and portable data must be declared in seed.json, included in archive/erasure coverage and proven through its public acceptance door. The Status table identifies which custody and integration obligations remain unmet; this target policy does not claim that those extensions currently send data.

## Audit history and round notes

The original target audit used `157686b52ecc652d64250a30ec224f1a47355a6c`. Subsequent implementation rounds are reflected in the Status table and mirrored in ACCEPTANCE.md; the original audit is historical, not the current implementation verdict. `done` means the stated bounded behavior has cited code/tests; `partial` identifies a shipped subset or unmet acceptance, and `missing` means the target capability has no implementation. Source citations do not assert that every cited suite was re-run in this documentation round. Buyer review round 1 added HEARTBEAT-002, PROBE-002, SCHEDULE-002, EVIDENCE-002, ROUTING-002, DELIVERY-002 and ACCESS-003 and sharpened HTTP-001, NETWORK-001, HEARTBEAT-001, RETENTION-001, DELIVERY-001, BOUNDARY-001, SCHEDULE-001, DIAG-001, ROUTING-001, CHAT-001, MIGRATE-001, MIGRATE-002, ACCESS-002, MOBILE-001 and COST-001 without changing any existing status. Buyer review round 2 added WEBHOOK-001, PHONE-002, HISTORY-001, NOTICE-001, SLOW-001, NETWORK-002 and ARCHIVE-002 and sharpened NOTIFY-001, AUTOMATION-001, PHONE-001, COST-001, IMPORT-001, REPORT-001, MIGRATE-001 to MIGRATE-005, API-002, MOBILE-001, OPS-001 and the honest boundaries, again without changing any existing status. Buyer review round 3 added INCIDENT-001, READAPI-001 and DEPENDENCY-002 and sharpened FOLLOWUP-001, LAMP-001, REPORT-001, MANAGE-001, ACCESS-001, METRICS-001, HISTORY-001, MIGRATE-001, CHAT-001 and MONITOR-001, again without changing any existing status.

Protocol round (17 October 2026): TCP-001, DNS-001, TLS-001 and DOMAIN-001 moved from missing to done. Each is proven through the owner API and a real signed runner against local network-edge fixtures (`tests/protocol-monitors.mjs`), and on a hosted Cloudflare deployment against public targets from the Worker and a private runner together. The Worker's measured socket limits are documented in `docs/monitors.md` (Where each check runs).

## Status

Judged from the code and tests at commit `56497f8d6716dbe16437095f61a923266fd9b347` (24 October 2026).

That opening pin is a historical baseline, not the current candidate verdict. Accepted status rows include later rounds through main `6037a8ccc9b5711b40ceea26588fba359d189072`; historical CI below does not establish a later candidate’s gates.

READAPI-001 evidence and remaining scope, OPS-001 durable recovery, INTERFACE-001 local owner-console acceptance, FLOW-003 safe failure artifacts, API-003 ordered transactions and MAIL-001 mail checks include their implementation rounds after that baseline.

Release 0.4.0 gate (19 October 2026), on this code with rer 0.2.65: the owner journey ran locally at 1440 and 390 pixels (first-run setup, HTTP and keyword monitors, confirmed incident and recovery, maintenance suppression, a manual check, a heartbeat key, receipts, replay refusal, miss and recovery, and a signed JSON webhook received by a public receiver) and on a disposable hosted installation (email sign-in through a real inbox, Worker checks, incident and recovery email, upgrade from a 0.3.0 install with every migration since applied and its data kept, archive backup, removal, redeploy, restore and email sign-in after). Screens are in `docs/evidence/contracts/release-0.4.0/`; the release notes are in `CHANGELOG.md`. The gate found and this release fixes two hosted archive defects: export after the 0.3.0 upgrade (`migrations/0050_auxiliary_kick_lease.sql`) and restore after the receiving owner's email sign-in (`src/domain/archive.server.ts`). Slack delivery was not sent to a real workspace. Published rows that the gate exercised cite that folder. At that historical gate DEPENDENCY-001 moved from done to partial: its status-page discovery stage was untested, and the cited test supplied the status proposal itself. The dependency implementation round below closes that gap.

Dependency round (20 October 2026): DEPENDENCY-001 is done. The real discovery stage proposes the provider's overall status and bounded, initially unselected components with retained source metadata. Owner adoption, component revision, scheduled provider failure separated from unchanged application evidence and removed-component Unknown are proven by `tests/discovery-jobs.mjs`, case "DEPENDENCY-001 a linked provider status page is discovered, its component adopted and changed, and its evidence stays separate from the application monitor". DEPENDENCY-002's catalog and no-incident notices and FOLLOWUP-001's correlation remain open. No migration is required for this change.

Setup and teardown round (20 October 2026): API-004 is done. Bounded setup/teardown fixtures for API transactions and browser flows, cleanup after failure and cancellation, retained cleanup debt with the 3-debt setup limit, owner resolution in the console and exact live-effect grants are proven by `tests/api-transaction-journey.mjs`, cases "API-004 sandbox setup/teardown, cancellation, denied cleanup, retained debt and explicit operator resolution without a live charge" and "API-004 browser sandbox checkout runs setup and teardown around the real browser, through cancellation, denied cleanup and the debt limit", and by `tests/api-transaction-browser.mjs` at 1440 and 390. Migration `0058_cleanup_debt_and_effect_grants.sql` adds the debt and grant tables. FLOW-001 no longer waits on API-004.

Delivery round (22 October 2026): DELIVERY-002 is done, judged on email and signed-webhook escalation chains; the SMS fallback is inherited by PHONE-001 and PHONE-002 and the PagerDuty destination kind by ONCALL-001 (ct ruling, 20 October 2026). Signed webhooks retry with one stable event ID, bounded jitter and Retry-After; a route's ordered fallback contacts receive a failed trigger at once and an uncertain one after the owner's deadline, with both outcomes, the late primary acceptance and the ended chain shown in the console. Email and fallback attempts are durable records; archives carry them without signing credentials or webhook request bodies, and erasure removes fallback alerts that name the erased contact. The proof is `tests/notify-delivery.mjs`, case "DELIVERY-002 deduplicated retry honors Retry-After and stops on 4xx, and fallback contacts fire once with both outcomes visible across restart", with the console at 1440 and 390 in `tests/notify-secret-browser.mjs`. Contact quiet hours retain their exact local-time hold across restart, and a prepared send rechecks the rule at handoff without consuming an unsent attempt. Migrations `0059_notification_retry.sql`, `0060_notification_fallback.sql` and `0061_contact_quiet.sql` add retry policy, attempt records, chains and durable contact quiet holds; archive extension 10 adds the attempt table, and pre-migration archives still restore.

Service catalog round (22 October 2026): DEPENDENCY-002 is partial. The catalog (now version 2) lists every named provider with its official status source and the components and regions it can follow. Microsoft 365, Microsoft Azure, Square, Atlassian, Slack and Okta are followed as a whole; Okta's official feed (`https://feeds.feedburner.com/OktaStatusRSS`) names no service or cell in a field, and it states an issue while any listed incident's title is not marked resolved. [Microsoft's Azure status documentation](https://learn.microsoft.com/en-us/azure/service-health/azure-status-overview) documents the public RSS feed and directs customers to Service Health and Resource Health for more specific health; tenant-only per-resource access was not confirmed. Gap: Auth0 and Fastly cannot be followed from the catalog. Auth0 publishes its regional status feeds only by tenant domain (`status.auth0.com/rss?domain={tenant}`; a build-host GET with a tenant that does not exist answered 400 “check your domain parameter”), so following Auth0 US-1 would send the owner's tenant domain to status.auth0.com, which the catalog's declared egress (no owner data) does not allow until ct rules on it. Fastly's official feed (`https://www.fastlystatus.com/rss`, 85,172 bytes, confirmed by a build-host GET on 22 October 2026) is a history of free-text postings with no status, component or region field, so no stated status can be read from it without guessing at its wording. Following runs a live check of the source first; a failing source is marked needs review and nothing is followed. Followed services raise dependency notices, never incidents, to every contact their route selects under quiet hours and fallback. Application incidents show overlapping notices as linked (grouped acknowledgment) or coincident. Imports map UptimeRobot, Better Stack and Site24x7 third-party service monitors onto catalog entries. A Better Stack status page's `ThirdPartyService` row is refused because [Better Stack's public API](https://betterstack.com/docs/uptime/api/get-a-single-status-page-resource/) names no vendor for it. Site24x7 StatusIQ components map by their [published service ids](https://www.site24x7.com/help/statusiq/api/). Migration `0064_service_catalog.sql` adds the catalog tables, and archive extension 11 adds followed services and notice acknowledgements. No real provider or incumbent account was used; status sources are proven at an authorized network edge and incumbent exports are synthetic files in their documented shapes.

Status-source reader round (22 October 2026): DEPENDENCY-002 stays partial with the Gap reduced to Auth0 and Fastly. One catalog status-source reader (`src/domain/service-catalog/reader/`) serves the follow-time live check and every scheduled check of a followed service, on the owner's runner or a hosted demo's Worker: one read-only GET to the address the catalog names, through the runner's pinned public sockets (or the Worker's public fetch) with no redirect followed, streamed into an incremental JSON or RSS/Atom parser that keeps only the followed parts' derived facts (provider, component or product, region, environment or location, stated status, source address, time). Its read bound is 1 MiB (1,048,576 bytes, `STATUS_SOURCE_READ_LIMIT`); the earlier 48 KiB live-check path is removed, and a followed service's scheduled check no longer asserts JSON or a pattern over the document. A document over the bound, a redirect, a moved catalog address, another shape or a missing part makes the dependency Unknown with the catalog-review marker, never operational, and the reader stops at the bound. A followed definition names its catalog part (`catalog`: entry, scope, component key and the provider id the live check read), which archives and monitor files (version 7) carry. Newly followable by part from official sources: Cloudflare, Twilio, SendGrid (on Twilio's page), Zoom and DigitalOcean components from Statuspage `components.json` (found by published name, and group where names repeat, such as DigitalOcean Droplets NYC3); PayPal components in production or sandbox from `https://www.paypal-status.com/api/v1/components`; Google Cloud products by location from `https://status.cloud.google.com/incidents.json`, the product's id read from `products.json`. The proof follows Cloudflare Workers, Google Compute Engine in us-central1, PayPal REST APIs in production and Okta through the console's follow control against synthetic documents of 83 to 178 KB in each provider's published format, drives a stated incident and recovery on each through scheduled signed-runner checks (one dependency notice and one recovery notice each on the route, no Uptime incident, the application monitor unchanged), and turns a 32 MiB document and a changed shape Unknown with the review marker; the edge's oversize stream is closed after about the 1 MiB bound, and in the local proof run the runner process's peak RSS delta across that scheduled check was 0.6 MiB (`process.memoryUsage.rss()` sampled every 5 ms, against the RSS just before the check; the journey prints it as `CATALOG_READER_MEMORY`). Catalog version 2 marks services followed under version 1 for review. No migration is required; no real provider or account was used.

Discovery sources round (22 October 2026): DISCOVERY-001 stays partial. Owners authorize domain, robots/sitemap, OpenAPI, Route 53, Cloudflare, GitHub Actions, Vercel, Netlify and CodeDeploy sources through the owner door and run them when they choose. The runner reads each read-only: provider accounts through allowlisted documented reads with a runner-local credential that never reaches the Worker. Proposals carry provenance, intended outcome, duplicates, traffic, Unknown USD cost (COST-001), locations and credential needs. Rediscovery compares a run with the previous run and current monitors; nothing runs until the owner adopts it through the monitor door. Migration `0065_discovery_sources.sql` adds sources, run snapshots and decisions; archive extension 12 carries them and restores sources inactive. The six provider adapters are proven only against fakes of their documented API shapes, live provider accounts are Not proved, and the USD projection waits on COST-001.

Page-speed round (22 October 2026; evidence corrected 26 October): PERF-001 stays partial (ct ruling, 26 October 2026). A page-speed monitor kind loads one page in the runner's isolated browser (FLOW-001's process, folder and filtering proxy) as a mobile (slow 4G, 4× CPU) or desktop device and retains DNS and connect (timed by the proxy), TLS and TTFB, FCP, LCP, CLS and TBT (the lab proxy for INP, stated in the check and the console), the resource waterfall and the page's browser errors. Each budget is its own check that the Worker recomputes from the kept figures, and a breach confirms and alerts through the ordinary incident path and alert route. The optional real-user beacon is a public write door declared in seed.json (`/rum/v1/s/` and `/rum/v1/collect`, class `rum`, admitted by the public request limiter). It is off until the owner registers an origin and enables it, samples 10% of consenting visitors by default, honours consent, Do Not Track and Global Privacy Control, filters bots on the browser and at the door, keeps only anonymous hourly aggregates by route, device and country (no cookie, query string, fragment, identifier or IP address) and stays out of archives. It is added by the additive migration `0066_rum_beacon.sql`, with populated-upgrade proof. Monitor files move to version 8 for the page-speed type. The DNS and TLS proof in `tests/pagespeed-timing-support.mjs`, `tests/pagespeed-network-fixture.mjs` and `tests/pagespeed-network-trust.mjs` resolves a hostname over controlled wire DNS, generates its certificate and key at runtime, trusts only that certificate in the test browser, retains non-zero DNS and TLS through signed scheduled results and reports, proves delayed DNS answers and TLS handshakes move their respective retained timings, and keeps TLS absent on plain HTTP. The previously missing CLS, connect and first-byte, second-country and actual HTTP 500 beacon assertions run unconditionally in `tests/flow-journey.mjs`. Historical main `f5e5f5d69efce952bc7efa4180e0d10b49c45446` has successful `runner-flows` qualification in Verify 40375383895 and successful Run site 40376989173. Finished-job metadata and unconditional calls establish that historical proof; the Actions log download returned Forbidden. Primary c28 candidate `398083e80f0c6f2f96f93d93dd93c7bdcdb68d0c` also passed Verify 40393104738; neither receipt establishes c29 landing or Run site.

| Clauses | Done | Partial | Missing | Total |
| --- | ---: | ---: | ---: | ---: |
| Published | 18 | 3 | 0 | 21 |
| Target and push further | 27 | 29 | 11 | 67 |
| All | 45 | 32 | 11 | 88 |

| Clause | Title | Kind | Status | Evidence | Gap |
| --- | --- | --- | --- | --- | --- |
| `HTTP-001` | Signed HTTP monitoring | published | done | `src/domain/worker-http.server.ts`; `runners/src/probes.mjs`; `tests/public-probes.mjs`; `tests/probe-native-evidence.mjs`; `docs/evidence/contracts/release-0.4.0/` |  |
| `EVIDENCE-001` | Immutable scheduled evidence | published | done | `src/domain/evidence.server.ts`; `src/domain/history.server.ts`; `tests/probe-native-evidence.mjs`; `docs/evidence/contracts/release-0.4.0/` |  |
| `STATE-001` | Fixed coverage and incident hysteresis | published | done | `src/domain/policy.mjs`; `tests/resilience/attempts.mjs`; `tests/availability.mjs`; `docs/evidence/contracts/release-0.4.0/` |  |
| `AUTHORITY-001` | Server-side scoped authority | published | done | `src/domain/control.server.ts`; `tests/operator-security.mjs`; `tests/access-matrix.mjs`; `tests/signed-runner.mjs`; `docs/evidence/contracts/release-0.4.0/` |  |
| `NETWORK-001` | Pinned bounded destination execution | published | done | `runners/src/public-http.mjs`; `src/domain/worker-http.server.ts`; `tests/public-probes.mjs`; `tests/monitor-credentials.mjs` |  |
| `NETWORK-002` | Explicit TLS trust exceptions for legacy targets | target | done | `src/domain/tls-trust.mjs`; `runners/src/tls-connection.mjs`; `src/editor/monitor/tls-fields.mjs`; `tests/tls-auth.mjs`; `tests/tls-trust-journey.mjs`; `docs/evidence/contracts/trust-auth/` |  |
| `HEARTBEAT-001` | Revision-scoped receipt evaluation | published | done | `src/domain/heartbeat.server.ts`; `runners/src/probes.mjs`; `tests/signed-runner.mjs`; `docs/evidence/contracts/release-0.4.0/` |  |
| `ARCHIVE-001` | Inactive validated restore | published | done | `src/domain/archive.server.ts`; `src/domain/archive-monitor-validation.ts`; `tests/archive-roundtrip.mjs`; `tests/command-journey.mjs`; `docs/evidence/contracts/archives/`; `docs/evidence/contracts/release-0.4.0/` | TCP, DNS, TLS and domain settings now round-trip through immutable revisions and slots, paused current definitions and repeated restore. Console export/restore/re-export and nonempty refusal are proven at 1440/390. Named archive scale bounds remain ARCHIVE-002. |
| `ARCHIVE-002` | Whole-workspace archives at monitoring scale | target | partial | `src/domain/archive.server.ts`; `tests/archive-roundtrip.mjs` | Validated inactive archives ship and refuse exports beyond 10,000 rows per table, 100 monitors or 2 MiB; streamed, resumable, range/subset archives at SCHEDULE-002 scale do not exist. |
| `IMPORT-001` | Reviewed definition files and inactive imports | published | partial | `src/domain/definitions/importers/uptimerobot.ts`; `src/domain/business-import/mapping.server.ts`; `tests/definitions-import.mjs` | Synthetic saved-page/JSON tests only; real export and hosted import remain unmeasured. |
| `RETENTION-001` | Explicit storage custody | published | done | `src/domain/maintenance.server.ts`; `tests/erasure-audit.mjs`; `tests/retention-cleanup-proof.mjs`; `tests/alert-drill.mjs` | Runtime owner/runner/Cron cleanup and Worker restart compare every populated table’s surviving identities, exact retained history and availability. Expired auth/rate-limit rows, snapshot content, drill capability material, retired credentials and proven-unsent attempt reservations follow declared custody. View/archive bounds remain distinct from storage capacity (ARCHIVE-002). |
| `ERASURE-001` | Operator-directed entity erasure | published | done | `src/domain/erasure.server.ts`; `tests/erasure-audit.mjs`; `tests/erasure-races.mjs` |  |
| `AUDIT-001` | Durable anonymized audit | published | done | `src/domain/audit.server.ts`; `tests/erasure-audit.mjs`; `tests/archive-roundtrip.mjs` |  |
| `PRESENCE-001` | Contact separate from health | published | done | `src/domain/runner-contact.server.ts`; `tests/runner-contact.mjs` |  |
| `INTERFACE-001` | Honest durable operator feedback | published | done | `src/routes/_console.tsx`; `public/monitor-page.js`; `public/dom-patch.js`; `tests/operator-browser.mjs`; `tests/console-polling-browser.mjs`; `tests/recovery-browser.mjs`; `tests/notify-secret-browser.mjs`; `docs/evidence/contracts/release-0.4.0/`  `tests/hosted-auth-browser.mjs` (native complete-owner sign-in forwarding, MFA-owed refusal and typed setup name in setup, Settings and member/incident-assignment data at 1440/390);|  |
| `NOTIFY-001` | Authorized installation-wide destinations | published | done | `src/domain/notification-destinations.server.ts`; `src/domain/notification-protocols.ts`; `tests/notify-delivery.mjs`; `tests/hosted-alerts.mjs`; `docs/evidence/contracts/release-0.4.0/` | The 0.4.0 gate received real hosted email and a runner-sent signed JSON webhook; Slack is proven only against the test edge. |
| `DELIVERY-001` | Bounded notification acknowledgment | published | done | `src/domain/notification-claims.server.ts`; `tests/notify-delivery.mjs`; `tests/notify-custody-runtime.mjs`; `docs/evidence/contracts/release-0.4.0/` |  |
| `PUBLIC-001` | Public landing and documentation | published | done | `src/server.ts`; `src/routes/docs.index.tsx`; `tests/readme-journey.mjs`; `tests/public-paths.mjs`; `docs/evidence/contracts/release-0.4.0/` |  |
| `BOUNDARY-001` | Monitoring ownership and honest delivery claims | published | partial | `src/domain/notification-protocols.ts`; `tests/notify-delivery.mjs` | Current honest delivery semantics exist; named sibling/channel handoffs are missing. |
| `DRILL-001` | Recipient-reported alert drills | published | done | `src/domain/alert-drills.server.ts`; `tests/alert-drill.mjs` |  |
| `STARTUP-001` | Required configuration diagnostics | published | done | `src/domain/startup-config.mjs`; `tests/startup-config.mjs` |  |
| `PUBLIC-002` | Declared sessionless paths and rate limits | published | done | `src/domain/public-rate-limits.server.ts`; `tests/public-paths.mjs` |  |
| `FLOW-001` | Supported isolated browser transactions | published | partial | `src/domain/flow.mjs`; `runners/src/flow/run-flow.mjs`; `src/domain/flow-changes.server.ts`; `tests/flow-journey.mjs`; `tests/flow-qualification.mjs`; `tests/flow-qualification-browser.mjs`; `docs/browser-flows.md` | Login, synthetic signup and sandbox order submission now run through the real Worker and two isolated signed runner processes, with retained missing-control, HTTP-error, missing-outcome, navigation-timeout, private-redirect, metadata and extra-origin failures, unchanged-definition scheduled recovery and unavailable-browser Unknown. Navigation timeouts no longer claim a clicked control was missing; numeric forbidden destinations are refused before browser dispatch as well as at the proxy. Local 1440/390 evidence and guide journeys are proven; independently placed browser-vantage and hosted customer-path qualification remain open. |
| `MONITOR-001` | Owned monitor catalog and lifecycle | target | partial | `src/domain/catalog/`; `src/domain/alert-routes.server.ts`; `public/assets/alert-route.js`; `tests/catalog.mjs`; `tests/alert-routes.mjs`; `docs/evidence/contracts/routing/`; `src/domain/catalog/routes.server.ts`; `migrations/0072_named_alert_routes.sql`; `scripts/routing.mjs`; `tests/catalog-routes-support.mjs` (called by the existing `tests/alert-routes.mjs` registration) | Catalog metadata, retained URL search/filter/selection and reviewed undoable lifecycle/URL/CSV batches ship. Existing monitor/service/group/installation recipient selection and matched recovery remain supported. Immutable named copies of reviewed explicit monitor routes now have owner-only fresh-MFA API/CLI selection preview (counts, per-monitor before/after, refusals and no-confirmed-recipient warning), atomic assignment and undo. The existing routing registration proves zero-write preview; admin/email-only and stale/race refusal; an actual confirmed incident reaching the route's separately confirmed fake-mail recipient while an unassigned monitor sends nothing; undo restoring inheritance/overrides after checks run without touching definitions, evidence or consent; later-route conflict refusal; local-only archive authority; monitor erasure and anonymized batch ownership. Issuer erasure removes session-bound MFA rows before invitation-derived Base sessions and preserves the surviving owner's factor and fresh sign-in. The existing catalog registration proves undo retains a clone's real signed HTTP observation, its scheduled slot and every history record. The list journey in `tests/console-routing-browser.mjs` proves planned, recurring, quick and inactive maintenance at 1440 and 390 with zero axe violations, no overflow or console errors. Gaps: held console batch-route control; naming is limited to reviewed explicit monitor policies and saved names have no edit/remove door; route defaults during URL/CSV bulk creation; removal of a never-probed clone; USD pricing; the 500-monitor target; hosted capacity/timing acceptance. Current installation cap: 100 monitors. History-bearing clones remain paused and retained by undo. |
| `API-001` | Complete HTTP and API assertions | target | done | `src/domain/http-assertions.mjs`; `src/domain/http-assertions/`; `src/domain/evidence.server.ts`; `tests/public-probes.mjs`; `tests/probe-native-evidence.mjs`; `docs/evidence/contracts/http-assertions/` | Exact status codes, sets/ranges, required/forbidden text, response headers, nested/array JSONPath, bounded RE2 regex and latency share immutable Worker/runner validation. Unsupported script/regex constructs refuse on save. Owner console save/edit, independent assertion failures, scheduled failure/recovery and 1440/390 axe/reflow are proven locally; this is not hosted placement evidence. |
| `SLOW-001` | Slow-response alerts distinct from outages | target | done | `src/domain/slow-evaluation.mjs`; `src/domain/slow-notices.server.ts`; `src/domain/slow-import.ts`; `src/domain/reports/slow.server.ts`; `public/slow-policy.js`; `tests/slow-responses.mjs`; `tests/slow-import.mjs`; `docs/evidence/contracts/slow-responses/` |  |
| `API-002` | Authenticated monitoring and secret lifecycle | target | done | `runners/src/auth/`; `runners/src/credentials.mjs`; `src/domain/credential-binding.mjs`; `tests/monitor-credentials.mjs`; `tests/tls-auth.mjs`; `tests/api-auth-journey.mjs`; `docs/evidence/contracts/trust-auth/` |  |
| `API-003` | Multi-step API transactions | target | done | `src/domain/api-transaction.mjs`; `runners/src/api-transaction.mjs`; `tests/api-transaction-journey.mjs`; `tests/api-transaction-browser.mjs` |  |
| `API-004` | Safe setup and teardown | target | done | `runners/src/api-steps.mjs`; `runners/src/flow/run-flow.mjs`; `src/domain/api-effects.mjs`; `src/domain/cleanup-debt.mjs`; `src/domain/cleanup-debt.server.ts`; `src/domain/effect-grants.server.ts`; `src/domain/cleanup-debt-archive.ts`; `migrations/0058_cleanup_debt_and_effect_grants.sql`; `public/cleanup-debt.js`; `tests/api-transaction-journey.mjs`; `tests/api-transaction-browser.mjs`; `docs/evidence/contracts/cleanup-debt/` |  |
| `TCP-001` | TCP service checks | target | done | `src/domain/protocol/settings.mjs`; `src/domain/protocol/evaluate.mjs`; `runners/src/protocol-probes.mjs`; `src/domain/worker-protocols.server.ts`; `tests/protocol-monitors.mjs` | Pinned connect, connect time and optional bounded banner from the Worker and private runners; refused, timeout and could-not-run stay distinct. A Worker cannot reach Cloudflare addresses and reports them Unknown. |
| `PING-001` | ICMP reachability and packet quality | target | done | `runners/src/icmp-probe.mjs`; `src/domain/protocol/`; `tests/ping-monitors.mjs`; `tests/ping-browser.mjs`; `docs/evidence/contracts/ping/` | Bounded public IPv4/IPv6 ICMP samples on assigned Linux/macOS runners retain sent/received counts, loss and min/mean/max RTT per location, with owner thresholds and exact signed-fact validation. DNS pinning, unsafe/mixed-answer refusal, native output/deadline bounds, cancellation, permission/tool Unknown, no-reply ambiguity, scheduled failure/recovery and inactive portability are proven through Worker/runner doors. Desktop/phone configuration, refusal, Healthy/Failing/Unknown evidence and edit/reload pass with axe/reflow. Workers cannot send ICMP. No hosted placement claim is made. |
| `DNS-001` | DNS records and change detection | target | done | `src/domain/protocol/dns.mjs`; `src/domain/protocol/dns-wire.mjs`; `src/domain/protocol/evaluate.mjs`; `tests/protocol-monitors.mjs` | Cloudflare and Google over HTTPS plus the zone's authoritative server over TCP; nine record types, expected/absent values, owner-approved changes; NXDOMAIN, SERVFAIL, disagreement and resolver faults stay distinct. |
| `TLS-001` | SSL certificate and chain monitoring | target | done | `src/domain/protocol/x509.mjs`; `src/domain/protocol/tls12-certificates.mjs`; `src/domain/expiry-notices.server.ts`; `tests/protocol-monitors.mjs` | Trust, host name and validity per location; staged warnings naming the certificate and accountable owner, one per certificate and stage, resolved only by a newly observed valid certificate. Stage progression is shown with certificates at different expiry distances, not a moved clock. A TLS 1.3-only server is Unknown at the Worker. |
| `DOMAIN-001` | Domain registration expiry | target | done | `src/domain/protocol/rdap.mjs`; `src/domain/expiry-notices.server.ts`; `tests/protocol-monitors.mjs` | RDAP from IANA's bootstrap, the registry and the linked registrar record, with each source and update time; staged warnings followed until renewal is observed; redacted, missing, unreadable or conflicting data is Unknown. Registrar data comes from registrar RDAP: a TLD without RDAP reports Unknown (there is no WHOIS client). |
| `UDP-001` | UDP request and response checks | target | done | `runners/src/udp-probe.mjs`; `src/domain/protocol/settings.mjs`; `src/domain/protocol/facts.mjs`; `tests/udp-monitors.mjs`; `tests/udp-browser.mjs`; `docs/evidence/contracts/udp/` | Public DNS and numeric pinning, exact/contained byte matching and latency, one 256-byte request and bounded 1,024-byte response per attempt, a 30-second interval floor and per-runner endpoint packet caps. Signed scheduled mismatch, timeout, recovery, rejected private destinations, revoked authority, inactive archive round trip and desktop/phone configuration/evidence are proven. UDP requires a private Node runner; a Worker assignment refuses. Silence never establishes an open port. |
| `MAIL-001` | SMTP and mailbox protocol checks | target | done | `runners/src/mail/`; `src/domain/mail-probe/`; `tests/mail-journey.mjs`; `tests/mail-browser.mjs` |  |
| `HEARTBEAT-002` | Cron and job heartbeat monitoring | target | partial | `src/domain/heartbeat-cron.mjs`; `src/domain/heartbeat.server.ts`; `src/domain/heartbeat-snippets.mjs`; `tests/heartbeat-schedules.mjs`; `tests/heartbeat-schedules-browser.mjs`; `tests/signed-runner.mjs`; `docs/evidence/contracts/job-schedules/` | Cron/IANA schedules with explicit DST skip/first-repeat rules, deadline previews, GET/HEAD/POST receipts, hashed rotatable replay-unprotected URL capabilities, protected header sequences, masked exit/duration history and nine generated scheduler examples now ship. Worker and signed-runner failure/recovery, executed curl/wget/Bash wrappers, parsed GitHub Actions workflow steps and Kubernetes command/args, parsed systemd service/timer units with executed ExecStart, all six formats preserving start/completion receipts, measured duration and success/failure exit codes, saved UptimeRobot/Better Stack period/grace previews and desktop/phone save/error/reload/focus/axe/reflow are proven. YAML uses a real parser and systemd calendars use systemd-analyze; no cluster, user manager or hosted Actions run is claimed. Remaining: hosted SCHEDULE-002 timing; native PowerShell/Windows and actual systemd user-manager/Kubernetes cluster/GitHub scheduler execution; arbitrary cron conversion for the labeled daily scheduler examples; complete documented UptimeRobot interval/gracePeriod and Better Stack period/grace migration acceptance with alert-setting reconciliation; Site24x7 threshold review and explicit owner-selected local period/grace conversion; live source-account cutover. Pingdom has no heartbeat check; nothing to migrate. |
| `SCHEDULE-001` | Explicit cadence, retries and confirmation | target | done | `src/domain/policy.mjs`; `src/domain/schedule.ts`; `tests/signed-runner.mjs`; `tests/resilience/attempts.mjs` |  |
| `SCHEDULE-002` | Interval floor, on-time execution and alert latency | target | partial | `src/domain/policy.mjs`; `src/domain/schedule.ts`; `tests/signed-runner.mjs` | Intervals from 5 seconds (60-second default, 5-minute browser floor) are accepted and due times are enforced; hosted Cron runs each minute, and on-time rate at scale, alert latency and the detection-time display are unmeasured or absent. |
| `PROBE-001` | US and global independent locations | target | partial | `src/domain/runner-registration.server.ts`; `src/domain/policy.mjs`; `tests/resilience/attempts.mjs` | Multiple signed runners, labels and agreement exist; managed geographic placement and independent hosted coverage are not provided or proven. |
| `PROBE-002` | Published probe addresses and identification | target | partial | `src/domain/worker-http.server.ts`; `runners/src/public-http.mjs`; `tests/public-probes.mjs` | Hosted and runner requests send a release-identifying User-Agent; dedicated egress, published address files/DNS/API, change notice and the WAF header do not exist. |
| `PRIVATE-001` | Buyer-network private locations | target | done | `src/domain/private-target.mjs`; `runners/src/private-network.mjs`; `src/domain/runner-registration.server.ts`; `tests/private-network.mjs`; `tests/private-network-browser.mjs`; `docs/evidence/contracts/private-locations/` | Runner- and monitor-bound protected local grants require exact hosts, private CIDRs, ports and expiry before every pinned HTTP/TCP/browser connection. Public probes cannot borrow them; metadata, management, mixed DNS, neighbors and unauthorized redirects refuse. Enrollment, revocation, version/capacity/contact visibility, console scope/review, real signed checks and inactive restore without inherited grant authority are proven at controlled network edges and desktop/phone widths. Grants and credentials remain local. |
| `MAINT-001` | Planned and recurring maintenance | target | done | `src/domain/planned-maintenance/`; `src/domain/planned-maintenance.server.ts`; `public/planned-maintenance.js`; `tests/maintenance-windows.mjs`; `tests/archive-roundtrip.mjs`; `docs/evidence/contracts/maintenance/` | One-time and weekly windows (up to 10 per monitor; weekly rules up to 366 days) use IANA zones, explicit DST gap/first-repeat policy, previewed fixed monitor selections and revision-guarded group apply/cancel with audit. Suppress/pause, in-flight evidence retention, restart/cancel/expiry without orphan recovery, timeline spans, inactive archives and merged revision-bounded maintenance report denominators are proved through the Worker, real signed runner and desktop/phone console. |
| `REPORT-001` | Latency, uptime and SLA reporting | target | partial | `src/domain/reports/`; `scripts/reports.mjs`; `tests/reporting.mjs` (proveScheduledReports in `tests/report-schedules-support.mjs`); `tests/reporting-browser.mjs` (scheduled report outcome at 1440/390); `docs/scheduled-reports.md`; `public/assets/report-schedule-controls.js`; `tests/report-schedule-controls-browser-support.mjs`; `migrations/0075_recurring_reports.sql`; `src/domain/reports/recurring.server.ts`; `tests/report-recurrences-support.mjs` (proveRecurringReports); `tests/report-schedule-controls-browser-support.mjs` (proveRecurringReportConsole) | Per-monitor custom/24h/7d/30d/90d snapshots share immutable coverage, location latency, root causes, Unknown/paused/maintenance denominators, SLA and separate Slow time across console/CSV/JSON/API/PDF. Heartbeat runs retain paged zone-aware receipt records; snapshots and paging focus survive polling. One-time per-monitor schedules freeze the same period-engine figures for an existing enabled email or Slack destination, retain initiating owner and due time, and use existing single-attempt delivery custody. API/CLI proof covers future-send refusal, restart before due, durable email uncertainty/Slack failure, matching period/zone/denominator figures and no duplicate on resume. The Notifications console shows scheduled delivery outcomes and one-time creation/cancellation controls at 1440/390. Queued cancellation is atomic, idempotent and retained with the report_cancelled reason across restart through API/CLI; a delivery that has started cannot be recalled. Daily/weekly/monthly schedules now retain an IANA zone, immutable anchor and owner admission; due occurrence snapshot, unique delivery and next occurrence commit together. The public calendar preview and CLI prove DST gaps/repeats and month-end clamping; missed occurrences skip to the next anchored time without a catch-up burst. Per-monitor and named service-member figures use the same period engine and summed observed denominators; READAPI-001 JSON/CSV and frozen console downloads agree. tests/report-recurrences-support.mjs (proveRecurringReports within tests/reporting.mjs and tests/reporting-browser.mjs) proves real due/restart, single-attempt email/Slack outcomes, owner/destination revocation, cancellation, scoped service reads, inactive snapshot restore without recurrence authority, corrupt service-denominator refusal before restore writes, and aggregate-member erasure. tests/report-schedule-controls-browser-support.mjs (proveRecurringReportConsole) proves creation for each cadence, previews, service selection, frozen outcome/download and stop reasons at 1440/390 with axe/reflow. Gap: HISTORY-001 source segments and service charts in the held monitor report view. Recurrence authority stays installation-local; frozen scheduled report history restores inactive. No combined service percentile is claimed; each member retains its own latency figures. The held public/monitor-report.js is unchanged. No live provider receipt is claimed. |
| `EVIDENCE-002` | Failure snapshot and incident report | target | done | `src/domain/failure-snapshot.mjs`; `src/domain/failure-snapshot-text.mjs`; `src/domain/failure-page-custody.server.ts`; `runners/src/failure-page-screenshot.mjs`; `src/domain/failure-evidence-access.server.ts`; `tests/failure-page-journey.mjs`; `tests/failure-page-browser.mjs`; `tests/failure-snapshots.mjs`; `tests/failure-snapshots-hosted.mjs` | HTTP/keyword response and transport failures retain separately stored redacted request/response excerpts, measured phases and bounded DIAG-001 attachments. Opt-in isolated 1000 × 700 PNGs render the received excerpt without another target request; scripts, styling, media and network are blocked. Owner safe-header/email controls never release known credentials, including encoded/split values. Policy-version checks fence in-flight pixels after stricter redaction. Authenticated-encrypted PNG custody, native member invitations, scoped evidence viewers with immediate revocation, complete bounded incident reports beyond panel pagination, independent-key inactive restore, retention and erasure are proven through signed Worker/runner doors and personally inspected 1440/390 journeys with axe/reflow. Hosted browser/socket limitations and artifact failure are explicit; original verdicts and alert content stay unchanged. |
| `DIAG-001` | Connection and network diagnostics | target | partial | `runners/src/network-diagnostics.mjs`; `src/domain/network-diagnostics.mjs`; `public/network-diagnostics.js`; `tests/connection-diagnostics.mjs`; `tests/connection-diagnostics-browser.mjs` | HTTP/keyword failures retain measured final-exchange DNS/TCP/TLS/header phases and bounded five-hop, one-packet-per-hop numeric traceroute with explicit blocked/missing/timeout states. Signed intake, incident detail, healthy peer evidence, inactive archives, erasure and desktop/phone reflow/axe are proven at controlled network edges. Non-HTTP diagnostic attachment and real independent-location route/TLS/DNS qualification remain open; hosted socket phases and route tracing are explicitly unavailable. |
| `PERF-001` | Page speed and real-user performance | target | partial | `tests/flow-journey.mjs` with `tests/pagespeed-support.mjs` provePageSpeed: mobile CLS above the 0.1 budget with retained failing budget:cls, desktop within budget, measured phone-profile RUM CLS, US and Canadian checkout rows each retaining one view, an actual consenting phone-profile HTTP 500 page measured unavailable by the shipped beacon, and the existing waterfall, LCP, TBT and error budgets, incident and email, healthy health endpoint, consent, sampling, exclusions, privacy, bot filtering and separate denominators; console CLS budget and real-user rows at 1440 and 390 with axe and reflow. `tests/pagespeed-timing-support.mjs` with `tests/pagespeed-network-fixture.mjs` and `tests/pagespeed-network-trust.mjs`: controlled wire DNS and generated-certificate TLS, each delayed phase moving its retained timing, independently delayed connect and first byte with cross-phase separation, signed scheduled history and report retention, TLS absent on HTTP. `tests/pagespeed-support.mjs` proveRumUpgrade: populated additive 0066 upgrade and preserved old sums across 0077; Candidate rider evidence: `tests/pagespeed-support.mjs` provePageSpeed asserts RUM error counts against actual shipped browser beacons, measured LCP, CLS and INP percentile values, weighted multi-value ranks and missing-metric denominators, bot exclusion, edge-provided US subdivision grouping and invokes proveRumErasure for owner erasure of the registration and all aggregate tables with a second site preserved, then provePopulatedRumRestore for populated owner-API archive and restore: registration and sampling remain local, restored collection is off and every RUM audit arrives. The receiving owner door also refuses unknown audit actions and mismatched subjects. proveRumUpgrade asserts additive `migrations/0077_rum_percentile_erasure.sql` preserves old sums and invents no old percentiles. `docs/monitors.md` discloses non-browser Origin spoofing, local settings and restored collection off.; `tests/public-paths.mjs`: beacon admission and rate limit. | Gap: PERF-001 stays partial until ct independently accepts every 22 October rider at a landed SHA with exact-SHA gates. |
| `DEPENDENCY-001` | External dependency checks | target | done | `runners/src/discovery/stages/status-page.mjs`; `runners/src/discovery/stages/status-components.mjs`; `src/domain/dependency-status.mjs`; `src/domain/evidence.server.ts`; `tests/discovery-jobs.mjs` — "DEPENDENCY-001 a linked provider status page is discovered, its component adopted and changed, and its evidence stays separate from the application monitor" |  |
| `DEPENDENCY-002` | Third-party service catalog | target | partial | `src/domain/service-catalog/` (one streaming status-source reader in `src/domain/service-catalog/reader/`, part facts in `src/domain/service-catalog/parts.mjs`, scheduled reads in `src/domain/service-catalog/followed.mjs`, 1 MiB bound); `src/domain/service-catalog.server.ts`; `src/domain/dependency-notices.ts`; `src/domain/incident-work/dependencies.server.ts`; `src/domain/definitions/importers/third-party.ts`; `migrations/0064_service_catalog.sql`; `tests/discovery-jobs.mjs` — "DEPENDENCY-002 catalog providers are followed after a live source check, notify every contact and fallback on their route without opening an incident, show linked and coincident notices on application incidents, go Unknown when a source fails, and a provider outside the catalog goes through the reviewed proposal" (search, live check and follow, needs review, every-contact and fallback notices under quiet hours, no incident, unchanged application, linked and coincident overlap with grouped acknowledgment, Unknown on unreachable, moved and reshaped sources, one recovery notice, a provider added by address, 1440/390 axe and reflow), with `tests/service-catalog-sources.mjs` in the same journey (Cloudflare Workers, Google Compute Engine in us-central1, PayPal REST APIs in production and Okta followed through the console control with the location and environment choice from synthetic full-size documents over 64 KiB; a stated incident and recovery on each sends one dependency and one recovery notice on the route with no Uptime incident and the application monitor unchanged; a 32 MiB document and a changed shape turn Unknown with the review marker; the runner's peak RSS delta and the edge's unsent bytes on the oversize read; 1440/390 axe and reflow of the location choice and the Unknown review); `tests/notify-delivery.mjs` — "DEPENDENCY-002 fallbacks honor the saved delay across restart, cancel on primary acceptance or recovery, and retain zero-delay and quiet-hour behavior"; `tests/service-catalog-portability.mjs` (archive, inactive restore, erasure, populated upgrade); `tests/definitions-import.mjs` (UptimeRobot, Better Stack and Site24x7 mappings) | Gap: Auth0 and Fastly cannot be followed from the catalog. Auth0 publishes its regional status feeds only by tenant domain (`status.auth0.com/rss?domain={tenant}`; a build-host GET with a tenant that does not exist answered 400 “check your domain parameter”), so following Auth0 US-1 would send the owner's tenant domain to status.auth0.com, which the catalog's declared egress (no owner data) does not allow until ct rules on it. Fastly's official feed (`https://www.fastlystatus.com/rss`, 85,172 bytes, confirmed by a build-host GET on 22 October 2026) is a history of free-text postings with no status, component or region field, so no stated status can be read from it without guessing at its wording. |
| `FLOW-002` | Reusable Playwright monitoring as code | target | partial | `scripts/definitions.mjs`; `scripts/definitions-http.mjs`; `scripts/playwright-import/`; `src/domain/flow-source.mjs`; `tests/flow-journey.mjs` with `tests/playwright-import-support.mjs`, `tests/playwright-workflow-support.mjs` and `tests/playwright-custody-support.mjs` (runner-flows) | The supported real Playwright subset imports JSON fixtures and an npm v3 dependency lock without executing buyer code; unsupported constructs refuse by file and line. The checked-in workflow shell runs CLI import, Worker preview and apply with the fixture owner session, names immutable flow digests and reapplies the same source without changing revisions. Imported login/signup/checkout and a separate API check use ordinary deployment and scheduled runners. Broken setup, assertion and forbidden metadata calls retain distinct manual and scheduled outcomes and revision digests; ambiguous locators fail, and selected secrets stay runner-local. Definition export and inactive archive restore retain exact source/fixture/lock bytes and flow digests; erasure removes them and dependent custody. Default ADOPTED: the ct-approved translate-and-refuse step. Gap: arbitrary Playwright execution requires an OS-level runner sandbox; console import-source and revision views are held UI. Hosted GitHub execution and least-scope CI credentials are not claimed (CODE-001). |
| `FLOW-003` | Useful and safe browser failure artifacts | target | done | `runners/src/flow/artifacts.mjs`; `src/domain/flow-artifacts.mjs`; `src/domain/failure-page-custody.server.ts`; `public/assets/failure-snapshot-view.js`; `tests/flow-journey.mjs`; `tests/flow-artifact-journey.mjs` |  |
| `FLOW-004` | Cross-browser and mobile transactions | target | done | `src/domain/flow-profile.mjs`; `runners/src/flow/`; `src/domain/reports/flow-profiles.server.ts`; `tests/flow-profiles.mjs`; `tests/flow-profiles-browser.mjs`; `docs/evidence/contracts/browser-profiles/` | Each monitor selects Chromium, Firefox or WebKit and desktop/mobile (390 × 844 touch) context. Immutable signed evidence, independent consensus, revision-bounded console/JSON/CSV/PDF reports and inactive archives preserve that profile. The real three-engine checkout, mobile-only failure, denied metadata subresources, forged profile refusal and missing-engine Unknown are proven with desktop/phone configuration and evidence. Native devices remain a separate integration. |
| `ROUTING-001` | Monitor, service and team alert routing | target | partial | `src/domain/alert-routes.server.ts`; `src/domain/alert-route-delivery.server.ts`; `public/assets/alert-route.js`; `tests/alert-routes.mjs`; `docs/evidence/contracts/routing/`; `src/domain/contact-quiet.ts`; `src/domain/contact-scheduler.server.ts`; `migrations/0061_contact_quiet.sql`; `public/assets/contact-quiet.js`; `tests/notify-quiet-fixture.mjs` (email/webhook quiet holds, DST, overnight and transport-boundary restart); `tests/notify-secret-browser.mjs` (quiet hold and editor/preview/save/reopen at 1440/390); `src/domain/alert-teams.server.ts`; `src/domain/alert-team-policy.ts`; `src/domain/alert-route-filters.ts`; `scripts/routing.mjs`; `migrations/0069_alert_teams_filters.sql`; `tests/alert-routing-teams-support.mjs`; `tests/alert-routing-filters-support.mjs` (extended existing route journey; local routing/access/security checks passed, exact-head branch Verify remains required) | Monitor → service → group → installation inheritance, explicit empty selection, credential/disabled/missing exclusions, recipient and affected-monitor previews, stale-plan guards, labeled tests, durable audit and original accepted-trigger recipient/credential recovery now ship. ROUTING-002 now supplies per-contact delay/repeat/cap, recovery preference and acknowledgment-stop policies, plus reviewed saved UptimeRobot/Pingdom schedule previews. DELIVERY-002 supplies transport retry and fallback chains. Contact quiet holds (optional daily IANA-zone windows, overnight and DST boundaries, persisted hold rechecked at handoff, restart) are built toward this clause's quiet hours and apply to fallback contacts. Explicit team membership and a live scope-eligible member's opt-in to their verified email destination now govern API/CLI selection. Paused, disabled, stale-role and rotated-credential recipients do not count. Environment filters use monitor metadata; region selectors are exact configured non-pass probe IDs; severity is derived critical/warning/info for outage/Slow/dependency; origin is monitor/slow/dependency, never the console URL. Omitted dimensions allow all, empty lists match none and missing values cannot satisfy nonempty filters. Route quiet combines with contact quiet and is snapshotted onto fallback contacts. Gap: The original two-team production and staging journey is not fully qualified through both UI and API. Console controls for teams, route filters, route quiet and weekly business selection remain required, and a console edit must preserve all saved extended fields. Basic geographic-region routing remains unqualified; exact non-pass probe-ID matching alone is not geographic qualification. At this pin route-aware sending drills and weekly business-hour selection are unshipped, expiry and renewal notices still bypass effective routes, and the two-team all-class inside-and-outside-quiet qualification is incomplete. Present-time quiet holds and fallback restart are proven, but real-alert DST dispatch remains unqualified. The preserved R1 and R2 source has no recorded Verify and does not close these gaps. Per-contact delay and repeat remain ROUTING-002 duties; transport retry and fallback-chain behavior remain DELIVERY-002 duties. Richer optional provenance, geographic hierarchy, portable detailed route history and configurable severity are separate work candidates, without removing the original routing duties. |
| `ROUTING-002` | Per-contact alert delay and repeat | target | done | `src/domain/contact-scheduler.server.ts`; `src/domain/contact-schedule-import.ts`; `public/assets/alert-route.js`; `tests/contact-schedules.mjs`; `tests/contact-schedules-browser.mjs`; `docs/evidence/contracts/contact-schedules/` | Confirmation-time contact snapshots provide 0–24h delays, 1-minute–24h repeats with optional caps, recovery preference, acknowledgment stop, next-due incident reads and distinct durable reminder events. Early recovery suppresses delayed trigger and recovery; restart, uncertainty without replay, saved UptimeRobot threshold/recurrence and Pingdom result-count conversion are proven through Worker/runner routes and desktop/phone console. Named channels follow their own clauses; provider acknowledgment is not recipient receipt. |
| `DELIVERY-002` | Deduplicated retry and fallback contacts | target | done | `src/domain/notification-retry.ts`; `src/domain/notification-fallback.server.ts`; `src/domain/notification-rpc.server.ts`; `src/domain/notification-mail.server.ts`; `src/domain/archive-notification-validation.ts`; `migrations/0059_notification_retry.sql`; `migrations/0060_notification_fallback.sql`; `public/delivery-chain.js`; `public/assets/alert-route-fallback.js`; `tests/notify-delivery.mjs` (DELIVERY-002 deduplicated retry honors Retry-After and stops on 4xx, and fallback contacts fire once with both outcomes visible across restart); `tests/notify-retry-fixture.mjs`; `tests/notify-fallback-fixture.mjs`; `tests/hosted-rer-mail.mjs` (proven-unaccepted relay attempts remain portable); `tests/notify-secret-browser.mjs` (chain outcomes and route chain editor at 1440/390) | Default Uptime delivery escalation is the configured DELIVERY-002 fallback contact chain. It does not assign incident ownership or establish human receipt, acknowledgment or response. FOLLOWUP-001 retains acceptance for the incident’s next-due kind/time and timeline; ONCALL-001 retains native connector and responder-policy behavior. |
| `FOLLOWUP-001` | Ongoing outage follow-up and correlation | target | partial | `src/domain/incident-work/`; `tests/incident-work.mjs` (proveOwnIncidentCorrelation in `tests/incident-correlation-support.mjs`); `tests/contact-schedules-browser.mjs` (proveOwnIncidentCorrelationConsole in `tests/incident-correlation-browser-support.mjs`); `tests/contact-schedules.mjs` (contact schedules survive restart, stop on recovery/ack, and never replay uncertain attempts); `public/incident-work.js`; `tests/incident-combined-support.mjs` (proveCombinedIncident); `tests/incident-members-support.mjs` (proveIncidentMembers); `tests/incident-correlation-browser-support.mjs` (proveCombinedIncidentConsole, proveOwnIncidentCorrelationConsole) | Owner assignment, acknowledgment, stop/manual response resolution and actor/time timeline retain machine confirmation/recovery and delivery outcomes across restart and inactive restore. Own monitor incidents sharing an owner-configured dependency, service or group within the larger confirmation window now group acknowledgment, with scoped member selection; every monitor observation and child recovery remains separate. The incident journey proves shared-service, shared-dependency and shared-group grouping, unrelated/late isolation, grouped actor acknowledgment and one-child recovery through API and console at 1440/390. ROUTING-002 supplies notification/reminder next-due kind and exact time through incident reads and the existing console. tests/incident-combined-support.mjs (proveCombinedIncident, within tests/incident-work.mjs and tests/contact-schedules-browser.mjs) proves the combined dependency/group acknowledgment, restart before fallback deadline and due reminder, retained lost-response uncertainty with one send, one event per due reminder, one-child recovery, final resolution and inactive escalation restore. tests/incident-correlation-browser-support.mjs (proveCombinedIncidentConsole) proves escalation/reminder kinds and exact READAPI-001 times, escalation outcomes and the open sibling at 1440/390. Gap: ONCALL-001 handoff-check scheduling and handoff attempts/outcomes remain missing dependencies of FOLLOWUP-001, not exclusions from its acceptance. Every current notification, reminder, fallback escalation, ownership and timeline door remains required. Full narrowed-responder sign-in/MFA entry, shell/navigation and follow-up use remain unproved. Exact rendered next-due time parity and passing console requalification at 1440 and 390 remain required. Verify 40211563379 failed at the member-removal and post-restart signed-in console doors; reported local passes do not close those gaps. Maintenance and pause applications now append revision, actor, time and outcome in the same transaction as the revision; tests/incident-work.mjs proves retained kinds through restart and inactive restore. tests/incident-members-support.mjs proves live scoped responder take/reassignment through API/CLI, ordered actors/times through READAPI-001 after restart, and zero-write read-only/member-scope/monitoring:read refusal. tests/incident-correlation-browser-support.mjs proves existing-console live responder assignment and maintenance/pause kinds at 1440/390 with axe/reflow. Full sign-in/navigation for narrowed responders is not proven by that already-open-console journey. Response resolution never changes monitor health. ROUTING-002 supplies current contact notification and reminder scheduling, DELIVERY-002 supplies current fallback escalation scheduling, and ONCALL-001 will supply native handoff-check and responder-policy scheduling. FOLLOWUP-001 retains named ownership, next-due kind/time and every attempt/outcome in the incident timeline through the existing console, API/CLI and READAPI-001 doors, including restart and inactive archive behavior. |
| `INCIDENT-001` | Incident comments, mentions and root cause | target | partial | `src/domain/incident-work/`; `public/incident-work.js`; `tests/incident-work.mjs`; `docs/evidence/contracts/incidents/`; `src/domain/incident-work/mention-delivery.server.ts`; `src/domain/incident-work/mention-members.server.ts`; `migrations/0070_incident_mentions.sql`; `scripts/incidents.mjs`; `tests/incident-members-support.mjs`; `tests/worker-intake.mjs` | The bounded API/CLI slice adds live scoped responder/editor/admin/owner comments and root causes, author/admin edits and deletion, ID/display-name-only eligible member suggestions, Base email mentions with durable single-attempt outcomes, safe archive history and operator/monitor erasure. Existing incident JSON, edit history, categories and report filters remain. Evidence: `scripts/incidents.mjs`, `tests/incident-members-support.mjs` extends the existing incident journey; local incident, access-matrix and operator-security journeys pass; exact-head branch Verify remains required. Gap: held `public/incident-work.js` console role/mention/outcome workflows, MOBILE-001 push, LAMP-001 publication and sourced incumbent incident imports. Assignment now accepts live scoped responders or higher; group acknowledgment, other follow-up actions and category administration remain owner-only; nonowner incident snapshots are conservatively withheld. Interrupted unreserved mentions have no background recovery. No receiving duty is removed. |
| `NOTICE-001` | Actionable trigger and recovery notice content | target | done | `src/domain/notification-context.ts`; `src/domain/notification-preferences.server.ts`; `public/notification-preferences.js`; `tests/notify-delivery.mjs`; `tests/notification-preferences-browser.mjs`; `tests/webhook-custom.mjs` | Email, Slack and signed JSON preserve original failure, failed locations, authenticated incident link, owner IANA zone with UTC offsets, confirmed boundaries and exact downtime across restart and inactive restore. New incidents capture the selected zone; open and historical incidents keep theirs. Custom webhook variables expose the same immutable facts. Desktop/phone save/error/reload, focus, reflow and axe pass locally. Other channels follow their own implementation clauses; provider acknowledgment is not human receipt. |
| `CHAT-001` | Teams, Discord, Telegram and workplace chat | target | missing |  | No implementation; acceptance journey above is required. |
| `PHONE-001` | US SMS and voice alerts | target | missing |  | No implementation; acceptance journey above is required. |
| `PHONE-002` | Uptime-provided compliant US sender | target | missing |  | No implementation; no telephony relay or registered sender exists. Acceptance journey above is required. |
| `MOBILE-001` | Mobile operator access and push | target | partial | `src/routes/_console.tsx`; `tests/operator-browser.mjs` | Responsive web exists; native clients, APNs/FCM, Pushover and Pushbullet do not. |
| `ONCALL-001` | Responder handoff and automatic resolution | target | missing |  | No implementation; acceptance journey above is required. Missing: every named connector’s confirmed-failure/repeat, interrupted or uncertain handoff, deduplication, acknowledgment, responder-policy and same-incident recovery journey, including handoff-check kind/time and attempt/outcome projection into FOLLOWUP-001 and READAPI-001. Existing Uptime delivery and incident acceptance is not deferred by this missing implementation. ONCALL-001 receives connector-native handoff-check and configured responder-escalation policy, including handoff attempts/outcomes and the existing PagerDuty destination-kind inheritance. Its scheduling and outcomes must feed FOLLOWUP-001’s incident timeline and next-due projection and READAPI-001’s incident reads. Handoff acknowledgment remains separate from responder status, and recovery resolves the same remote incident. |
| `LAMP-001` | Status communication through Lamp | target | missing |  | No implementation; acceptance journey above is required. |
| `AUTOMATION-001` | Zapier, Make and custom automation | target | missing |  | No implementation; acceptance journey above is required. |
| `WEBHOOK-001` | Custom webhook requests and payload templates | target | done | `src/domain/webhook-template.mjs`; `src/domain/notification-webhook.ts`; `src/domain/webhook-contact-import.mjs`; `runners/src/notification-transport.mjs`; `public/webhook-editor.js`; `public/notifications.js`; `tests/webhook-custom.mjs`; `tests/webhook-browser.mjs`; `tests/hosted-alerts.mjs`; `docs/webhooks.md` | Imported custom JSON, form and query requests, variable aliases and named unavailable values, exact-byte signing, encrypted masked headers, receiver status/redacted excerpts and inactive portable templates are proven through Worker and real runner routes. The emitted console import, specific header refusal inside its modal, heading focus at the top of each preview, return focus, JSON/query/form test delivery, reflow and zero axe violations are personally inspected at 1440/390. No live provider or human receipt is claimed. |
| `MANAGE-001` | Monitor and contact API | target | done | `src/domain/control.server.ts`; `src/domain/notification-destinations.server.ts`; `tests/definitions-import.mjs`; `tests/notify-delivery.mjs` |  |
| `READAPI-001` | Versioned read API for uptime, response times and incidents | target | partial | `src/domain/credentials/`; `migrations/0071_edition_credentials.sql`; `scripts/api-keys.mjs`; `tests/read-keys-support.mjs`; `src/server.ts`; `src/domain/incident-list.server.ts`; `src/domain/incident-work/`; `src/domain/reports/`; `src/domain/read-api-openapi.ts`; `src/domain/read-api/`; `tests/incident-work.mjs`; `tests/reporting.mjs`; `tests/read-api.mjs`; `tests/read-api-browser.mjs`; `docs/read-api.md`; `docs/evidence/contracts/read-api/`; `tests/security-controls-browser-support.mjs` (proveSecurityControls); `src/domain/reports/service.server.ts`; `tests/report-recurrences-support.mjs` (proveRecurringReports) | Owner-session monitor list/detail now expose current state, last check and fixed coverage with stable ID cursors and tag filters. Bulk uptime shares exact console/report availability, SLA, incident and Slow figures with explicit seconds and CSV; incident CSV preserves filters and cursor pages. Month/quarter/year-to-date and last-month periods honor IANA/DST boundaries and the owner-selected default zone; response-time ranges over 90 days refuse. Public OpenAPI, Worker authorization/input/CSV/denominator checks and personally inspected 1440/390 report/download/guide journeys are proven. The bounded API/CLI key slice adds Base-generated hash-only monitoring:read tokens, immutable installation/workspace resources, intersecting monitor/tag restrictions, explicit expiry/revocation/last use, per-key limits and owner-only fresh ACCESS-003 issuance. Every existing v1 monitoring GET/HEAD, including metrics and CSV/PDF reports, uses resource fences before pagination/aggregation; bearer writes cannot fall back to session authority. The existing tests/read-api.mjs journey extends through tests/read-keys-support.mjs; it and the incident, access-matrix and operator-security journeys pass locally. The changed read-API/security guides were personally inspected at 1440 and 390; exact-head branch Verify remains required. Default ADOPTED: owner-only issuance and intersecting combined selectors. Owner Settings key creation/list/revocation and shown-once custody now have 1440/390 proof in tests/security-controls-browser-support.mjs within tests/operator-security.mjs, including stale-proof step-up, selected monitors/tags/expiry, usage, immediate real-read 401 and nonowner refusal. Gap: delegated issuance, HISTORY-001 source segments (accepted source values remain empty), 500-monitor hosted capacity and ONCALL-001 handoff next-due policy. FOLLOWUP-001 now exposes the durable DELIVERY-002 escalation deadline and ROUTING-002 reminder time in READAPI-001 and the existing incident console at 1440/390 (tests/incident-combined-support.mjs and tests/incident-correlation-browser-support.mjs). CODE-001 CI uses the same credential store with separate environment/tag authority. Incident reads retain FOLLOWUP-001’s authoritative next-due kind/time and timeline. Current DELIVERY-002 fallback escalation and ROUTING-002 notification/reminder behavior remain acceptance obligations; ONCALL-001 handoff scheduling remains an open dependency, not an exemption. |
| `CODE-001` | CLI, TypeScript and CI deployment | target | partial | `scripts/definitions.mjs`; `scripts/definitions-http.mjs`; `scripts/definitions-typescript.mjs`; `src/domain/definitions/types.ts`; `src/domain/ci/`; `src/domain/credentials/`; `tests/definitions-import.mjs`; `tests/definitions-ci-support.mjs`; `tests/definitions-typescript-support.mjs`; `tests/security-controls-browser-support.mjs` (proveSecurityControls); `tests/definitions-ci-support.mjs` (proveDefinitionCI, revoked-job API/CLI/restart) | JSON and trusted local TypeScript monitor definitions use the same native schema, preview digest and bounded apply. TypeScript executes only on the buyer machine; the Worker receives evaluated JSON. Shared shown-once hashed credentials narrow preview/apply to one explicit environment and selected tags; current and proposed definitions must remain in scope, and each resumed operation repeats live issuer, expiry and revocation fences. CI cannot read secrets, export, change roles or undo applied work; preview-only keys cannot apply. A checked-in fixture workflow exercises actual CLI preview, definition-validation test and apply against the controlled Worker; owner export and undo round-trip evaluated definitions and changed live revisions refuse reviewed apply. Local typecheck/build and the real definitions, read-API, access-matrix and operator-security journeys pass; the changed definition/security guides are personally inspected at 1440 and 390 with no overflow, serious/critical axe finding or hydration mismatch. Exact-head branch Verify remains required. Default ADOPTED: owner-only fresh-MFA credential creation and local typed evaluation; clause text unchanged. Owner monitoring/CI key controls are now mounted from public/assets/access-member-controls.js through public/assets/security-controls.js; tests/security-controls-browser-support.mjs within tests/operator-security.mjs proves CI environment/tag issuance and token-job stop reads at 1440/390, and tests/definitions-ci-support.mjs proves API/CLI checkpoint/owner/stop parity across restart. Gap: runtime probe execution from CLI test, TypeScript route/maintenance deployment, mail-check/private/synthetic and cross-monitor dependency grants, Checkly suite migration (MIGRATE-005) and live GitHub execution. |
| `CODE-002` | Terraform provider | target | missing |  | No implementation; acceptance journey above is required. |
| `METRICS-001` | Grafana and Prometheus integration | target | done | `src/domain/metrics/`; `scripts/metrics-export.mjs`; `docs/grafana/uptime-dashboard.json`; `tests/metrics.mjs`; `tests/metrics-browser.mjs`; `docs/evidence/contracts/metrics/` | Shown-once hashed, expiring and immediately revocable metrics:read keys authorize only bounded metrics snapshots. Prometheus text, JSON, the supplied Grafana dashboard and explicit Datadog/signed-webhook CLI exports share exact report availability, denominators, location latency, incidents, current probe freshness/state and delivery-cohort outcomes. Worker/provider-edge tests prove scope, isolation, bounds and failure uncertainty. Real Prometheus scraping/querying, Grafana import and key revocation pass; the panel, custody dialog and dashboard are inspected at 1440/390. No Datadog account receipt, managed probe placement or hosted capacity is claimed. |
| `MIGRATE-001` | Complete UptimeRobot migration | target | partial | `src/domain/definitions/importers/uptimerobot.ts`; `src/domain/webhook-contact-import.mjs`; `tests/definitions-import.mjs`; `tests/tls-trust-journey.mjs`; `tests/webhook-custom.mjs` (saved contact/seat reconciliation: every kind, per-kind counts, Teams replacement, seat refusals and no writes/sends); `docs/migrating-uptimerobot-contacts.md`; `docs/evidence/contracts/trust-auth/`; `docs/evidence/contracts/webhooks/` | Reviewed saved monitor pages and documented webhook create payloads retain their existing mappings and secret withholding. Owner-only read-only API previews now reconcile saved contact lists and login/notify-only seat rows, propose email/webhook kinds for local review, refuse other kinds with named handoffs, and flag legacy Teams connectors with replacement steps. Source status never becomes consent; no contact, confirmation, invitation or send is created. Contact/seat console file routing and apply remain absent. Incident comments and root cause are absent from these lists; the current source API exposes them separately, but labelled source-history import remains a HISTORY-001/INCIDENT-001 gap. Live extraction, complete contacts/history, sibling handoffs and authorized account cutover remain absent. |
| `MIGRATE-002` | Pingdom migration | target | partial | `src/domain/definitions/importers/pingdom.ts`; `tests/definitions-import.mjs` (MIGRATE-002 saved check details: tags, named probe filters, TMS reconciliation, paused apply, unchanged re-import and undo); `tests/tls-trust-journey.mjs`; `tests/slow-import.mjs`; `docs/migrating-pingdom.md`; `docs/evidence/contracts/trust-auth/` | Saved HTTP check details retain cadence, literal criteria, local credential references and explicit certificate behavior, now with tag labels. Every requested probe filter is refused by name when no installed geographic choice matches; saved script/recording TMS and other unsupported types name the owning clause and reconcile counts. Page-speed export shape was not established in the published API 3.1 schema and is not invented. Account extraction, transaction/page-speed conversion, geographic placement, complete teams/contacts and schedule extraction, source history, Lamp handoff and representative cutover remain absent. ROUTING-002 retains its separate contact delay/repeat/recovery preview. |
| `MIGRATE-003` | Better Stack Uptime migration | target | partial | `src/domain/definitions/importers/betterstack-heartbeats.ts`; `tests/heartbeat-schedules.mjs`; `tests/heartbeat-schedules-browser.mjs`; `src/domain/definitions/importers/betterstack-monitors.ts`; `tests/definitions-import.mjs` (MIGRATE-003 saved monitor pages: supported types, group/region labels, reconciled counts, paused apply, unchanged re-import, undo and withheld credentials); `docs/migrating-betterstack.md` | Saved heartbeat pages retain the existing period/grace mapping and need a new local URL. Saved monitor-only pages now convert HTTP/status, expected status, keyword/absence, ping and single-port TCP settings; group identifiers and regions become labels, with every unavailable geographic location named. Provider status addresses retain DEPENDENCY-002 catalog mapping; mixed heartbeat/status-page resources still use the existing reader and should be saved separately. Live extraction, geographic placement, source time-based confirmation/recovery, contacts, maintenance, history, Oncall/Lamp handoffs and side-by-side cutover remain absent. |
| `MIGRATE-004` | Site24x7 website monitoring migration | target | partial | `src/domain/definitions/importers/site24x7.ts`; `tests/definitions-import.mjs` (MIGRATE-004 saved monitor settings: five converted types, reconciled refusals, paused apply, unchanged re-import and undo); `docs/migrating-site24x7.md` | Saved documented monitor lists now convert complete Website, REST API, plain Port, Ping and expressible DNS settings to paused definitions with per-field differences and reconciled counts. Unsupported browser, expiry, heartbeat and resolver settings name their owning clauses. Existing DEPENDENCY-002 catalog mappings remain unchanged. Accounts/live extraction, regional placement, threshold and notification groups/profiles, reports, history and representative cutover remain absent; DNS transport and local timeout/confirmation/ping-policy differences require review. |
| `MIGRATE-005` | Challenger and advanced synthetic migration | target | missing |  | No implementation; acceptance journey above is required. |
| `HISTORY-001` | Sourced incumbent uptime history | target | partial | `src/domain/definitions/history.ts`; `src/domain/definitions/index.server.ts`; `tests/definitions-import.mjs` | An UptimeRobot log CSV is recognized and its rows counted with provenance in preview only; storage, monitor mapping, report segments, archive and erasure do not exist. |
| `ACCESS-001` | Teams, roles and accountable ownership | target | partial | `src/domain/access.server.ts`; `src/domain/access-members.server.ts`; `src/domain/access-database.server.ts`; `migrations/0067_edition_access.sql`; `scripts/access.mjs`; existing `tests/access-matrix.mjs` with access support modules, `tests/operator-security.mjs`, `tests/read-api.mjs`, `tests/definitions-import.mjs`, `tests/archive-roundtrip.mjs`; `tests/discovery-jobs.mjs` (exact actor receipts and zero-write missing/refused discovery requests); `tests/erasure-audit.mjs` (portable audit snapshot and later export receipt); `tests/worker-intake.mjs` (byte-boundary refusal with exact export receipts); `tests/access-matrix.mjs` / `tests/access-discovery-job-support.mjs` (member discovery cancellation/revocation); `tests/definitions-import.mjs` / `tests/definitions-ci-support.mjs` (CI revocation after first authorized 20-record batch); `tests/security-controls-browser-support.mjs` (proveSecurityControls, live owner/member Settings and revoked CI job); `tests/definitions-ci-support.mjs` (proveDefinitionCI); `tests/report-recurrences-support.mjs` (proveRecurringReports) | Edition roles bind to live Base IDs and ceilings: owner/admin plus explicit editor/responder/read-only member narrowings. Service/team (existing group label) scopes intersect and never expand authority; no scopes means the role's workspace. Public API/CLI invitations, role/scope assignment and removal use Base's lifecycle; unchanged assignments are no-ops. One request policy gates ordinary documents/APIs/imports; later mutation batches repeat session/version/role/scope authority and commit opaque actor audit. Scoped workspace overview/list/runners/destinations/discovery/routes/export/archive/import doors refuse rather than leak unfiltered data. Populated upgrade, archive exclusion/inactive authority, erasure, allowed/refused role actions and stale/forged claims are proven through the existing public-door registrations. Bounded INCIDENT-001 responder collaboration, READAPI-001 monitoring credentials and CODE-001 environment/tag-scoped CI credentials now use the shared permission model. Settings invitations for admin/editor/responder/read-only, service/team scopes, no-op saves, removal and readable self-assignment refusal use Base's live lifecycle at 1440/390 (`public/assets/access-member-controls.js`; `tests/access-member-controls-browser-support.mjs` within the existing access matrix). Owner key management, live member issuance refusal, and the initiating-owner/authorized-batch/refused-next-operation/revoked-stop console now have 1440/390 proof (tests/security-controls-browser-support.mjs within tests/operator-security.mjs). tests/definitions-ci-support.mjs proves the same durable job projection through API/CLI and restart, while the native engine checkpoint remains retained. Gap: broader UI refusal coverage, initial narrowed-role console navigation and delegated key issuance; owner-only operator imports, erasure, metrics-key/identity/private-management and optional RUM administration remain conservative limits. Explicit site-discovery jobs record their initiating owner and stop with visible failure/cancellation metadata at live member authority boundaries; completed authorized outcomes survive revocation. CI-definition proof preserves an attributed authorized 20-record batch and refuses the next batch after token revocation. Background gaps: setup/catalog/source discovery jobs still lack the explicit site-job initiating-authority metadata; cleanup debt lacks assignee/due metadata; recurring report cancellation and initiating-member revocation now have API/CLI and 1440/390 console proof (tests/report-recurrences-support.mjs, tests/report-schedule-controls-browser-support.mjs); retry/fallback chains lack responsible owners and individual resolution; auth-mail and monitoring watches lack console outcomes and stop/resolution; synchronous exports record authorization but lack durable completion/download receipts and general jobs lack reloadable progress. Base authentication is unchanged; MFA is ACCESS-003 scope. Already-open-document member actions do not establish narrowed-role sign-in, initial MFA challenge, console shell entry or navigation. Those journeys remain required at 1440 and 390. The failed exact-pin console verification remains open. |
| `ACCESS-002` | Enterprise identity lifecycle | target | missing |  | No implementation; acceptance journey above is required. |
| `ACCESS-003` | Multi-factor sign-in and step-up | target | partial | `src/domain/mfa/`; `src/domain/access.server.ts`; `migrations/0068_mfa.sql`; `scripts/mfa.mjs`; `scripts/local/transfer.mjs`; existing `tests/operator-security.mjs` with `tests/mfa-policy-support.mjs` and `tests/mfa-webauthn-support.mjs`; shared real-auth fixtures; `tests/command-journey.mjs`; `public/assets/security-controls.js`; `tests/security-controls-browser-support.mjs` (proveSecurityControls, within `tests/operator-security.mjs`) | Default ADOPTED: API/CLI first slice. TOTP and WebAuthn second factors bind live Base session IDs/versions; ten hashed single-use recovery codes, sealed edition-local factor/challenge custody, require-all policy, session revocation, fresh five-minute sensitive-action guards, member reset, opaque audit and separate member notices are implemented without Base changes. Local archive commands require the same live cookie and recheck authority at each progress boundary. Targeted operator-security, access-matrix, definitions-import, archive-roundtrip and command-journey pass locally; exact-head branch Verify remains required. Settings enrollment and fresh step-up now have owner/member TOTP, ten shown-once recovery codes, CDP WebAuthn enrollment, stale policy/key refusal with the same API reason, factor removal and require-all policy proof at 1440/390 (tests/security-controls-browser-support.mjs within tests/operator-security.mjs). Member proof uses live native sessions in an already-open Settings document. Gap: initial console sign-in challenge and narrowed-role shell entry need held app.js/console-document work; provider MFA assertions depend on ACCESS-002 SSO, and recovery from total loss of all owner factors/codes or the sealing key needs local installation authority. API/CI key creation remains bounded by the credential features that actually ship. The original acceptance clause remains unchanged. Already-open-document member actions do not establish narrowed-role sign-in, initial MFA challenge, console shell entry or navigation. Those journeys remain required at 1440 and 390. The failed exact-pin console verification remains open. |
| `COST-001` | US buyer budgets and capacity transparency | target | missing |  | No implementation; acceptance journey above is required. |
| `OPS-001` | Recovery of monitoring itself | target | done | `src/domain/auxiliary-execution.server.ts`; `src/domain/monitoring-watch.server.ts`; `src/domain/operator-mail.server.ts`; `runners/src/watch-store.mjs`; `tests/resilience/watches.mjs`; `tests/archive-roundtrip.mjs` | Durable Worker/auth-mail attempts and private-runner SQLite outage/recovery progress reconcile expired leases across independent process restarts. Submitted uncertainty never replays; retained outcomes distinguish control-plane contact from stale/Unknown target evidence. Auxiliary history restores inactive without alert replay at ARCHIVE-001 bounds; capacity remains ARCHIVE-002. |
| `DISCOVERY-001` | Reviewed automatic endpoint discovery | target | partial | `src/domain/discovery-sources.server.ts`; `src/domain/discovery-sources.mjs`; `src/domain/discovery-proposals.ts`; `runners/src/discovery/sources/`; `src/editor/monitor/sources.mjs`; `migrations/0065_discovery_sources.sql`; `tests/discovery-jobs.mjs` — "DISCOVERY-001 owner-authorized DNS, sitemap, OpenAPI and six provider sources propose reviewed monitors with provenance, duplicates, traffic and Unknown cost; rediscovery shows new routes and removed endpoints; only adopted monitors run and provider credentials stay on the runner"; `tests/discovery-sources-portability.mjs`; `tests/access-matrix.mjs` (members refused) | USD cost projection (blocked on COST-001) remains absent. Gap: Route 53, Cloudflare, GitHub Actions, Vercel, Netlify and CodeDeploy are proven at an authorized provider edge only; live provider-account authorization is Not proved. Continuous upkeep: see AGENT-001. The domain source's lookups use the real DNS wire protocol against a controlled DNS listener the runner's own resolver is pointed at; resolution of a publicly delegated zone through the runner's system resolver is not proved. Held-key round (26 October 2026), SD receipt report only: domain discovery for run-uptime.com recorded apex and www A and AAAA answers using the runner's default system resolver without a controlled listener or resolver override, seven proposals from three GETs and one rejection; GitHub Actions discovery for the run-uptime repository owned by just-every and its owner-started rediscovery recorded 12 and 2 allowlisted GETs, all HTTP 200, zero proposals and no rejection, using the production owner's broader classic PAT rather than the specified fine-grained read-only credential; Cloudflare receipts recorded zone metadata at HTTP 200 and DNS records at HTTP 403 with the original token, followed by six GETs, including zone metadata and a three-record DNS response both at HTTP 200, ten proposals and one rejection with a separately supplied credential described as restricted to run-uptime.com with Zone Read and DNS Read. The receipts recorded three incorrect DNS expectations of 100:: for proxied Cloudflare names and zero adopted monitors or created provider objects. The existing tagged discovery journey asserts that proxied names do not propose hidden origin DNS expectations, including mixed proxy flags, while DNS-only records retain their published-answer proposal. These receipt-reported observations are not assertions of the tagged tests or proof here of live provider-account authorization, publicly delegated DNS resolution or a live GitHub rejection. Route 53, Vercel, Netlify and CodeDeploy remain at the authorized provider edge only, USD cost projection remains blocked on COST-001, continuous upkeep remains AGENT-001's, and DISCOVERY-001 remains partial. |
| `AGENT-001` | Continuously maintain meaningful coverage | push-further | partial | `src/domain/discovery.server.ts`; `tests/discovery-jobs.mjs` | Reviewed one-shot discovery exists; continuous agent planning, analytics/deploy comparison and maintenance are absent. |
| `AGENT-002` | Distinguish outage, network and broken check | push-further | partial | `src/domain/policy.mjs`; `src/domain/evidence.server.ts`; `tests/resilience/attempts.mjs` | Canary/network evidence exists; AI explanation and competing release/dependency investigation do not. |
| `AGENT-003` | Repair browser drift without weakening intent | push-further | missing |  | No implementation; acceptance journey above is required. |
| `AGENT-004` | Keep alert routes accountable | push-further | partial | `src/domain/alert-drills.server.ts`; `tests/alert-drill.mjs` | Owner-started consented one-shot drills ship; agent schedules, credential diagnosis and chasing do not. |
| `AGENT-005` | Coordinate evidence handoff and verified recovery | push-further | partial | `src/domain/flow-changes.server.ts`; `src/domain/policy.mjs`; `tests/flow-journey.mjs` | Original-assertion recovery/changed-definition labeling exists; agent repair coordination, supported browser verification and sibling handoff do not. |

26 October 2026 ct ruling: PERF-001 stays partial. The four assertion gaps of the 23 October downgrade (CLS budget, independently delayed connect and first-byte timings, a second country with separate denominators, an actual failed-load beacon visit) now have loaded assertions in `tests/pagespeed-support.mjs` and `tests/pagespeed-timing-support.mjs`, but the 22 October riders named in its Gap remain incomplete. Accepted clause totals remain 88 total; 45 done, 32 partial, 11 missing.

26 October 2026 ct ROUTING-001 rulings (UI configuration: reject with alternative; scope: approve with riders; deployment: approve with riders; DST proof: gap retained). Status remains partial, the original clause and acceptance sentences are unchanged and none of these rulings accepts completion.

API and CLI configuration is an interim implementation of this clause. It does not discharge the original UI configuration acceptance. The console must preserve saved team selection, filters, route quiet hours and business-hour policy when editing other fields. Configuration and inspection controls for these fields remain required in the uip-gated UI round, with the two-team production and staging journey proven at 1440 and 390.

Richer forensic provenance, a richer geographic hierarchy, portable detailed route history and configurable severity are separate work candidates rather than additional acceptance points for this clause. This does not remove its existing duties to select by truthful geographic region and incident origin, retain auditable route changes and apply the saved severity selection. Exact probe-ID filtering is not itself qualification of geographic-region routing. Existing archive, audit and destination-secret custody obligations remain unchanged.

The preserved R1 and R2 source at dcac817f0de0622e866398142982efd247329ef4 is unlanded and has no recorded Verify qualification. Resume it only in a coordinated round that releases the protected deployment specification and expiry-routing writer together, publishes the additive 0076 deployment entry and proves effective-route expiry and renewal delivery. This policy ruling authorizes no protected-file edit or release and changes no completion status.

Saved-route samples at supplied DST instants qualify selection calculations only. Present-time confirmation and fallback restart qualify their observed runtime paths only. Their combination does not qualify real-alert dispatch across a daylight-saving transition. ROUTING-001 retains that qualification gap until an accepted public-runtime proof or an exact-SHA real-clock receipt demonstrates primary and fallback behavior through the transition, restart and the first permitted send without duplication.

*Status:* done.

*Status:* partial.

*Status:* done.

*Status:* partial.

*Status:* partial. Per-monitor console/CSV/JSON/API/PDF reports include separate Slow time, immutable coverage and denominators, location latency, root-cause filters and paged heartbeat run details. Scheduled recipient reports/durable delivery outcomes, service aggregation and labeled incumbent-history segments remain open.

*Status:* partial. Evidence: API/CLI team membership and self-consent (`src/domain/alert-teams.server.ts`, `scripts/routing.mjs`), effective-route filter admission (`src/domain/alert-route-filters.ts`, `src/domain/alert-route-delivery.server.ts`), live team gates at queue/claim/transport (`src/domain/alert-team-policy.ts`), shared route/contact quiet holds including fallback, sample recipient outcomes, and stale-plan fences. `tests/alert-routes.mjs` extends the existing public-door journey with `tests/alert-routing-teams-support.mjs` and `tests/alert-routing-filters-support.mjs`; targeted public-door runtime journeys pass; exact-candidate branch Verify remains required. Only live Base identities with current product assignments, explicit membership, self-consent for their verified email destination, current credential and matching monitor scopes qualify as team recipients; scope possession never infers recipients. Environment matches the monitor's configured label. Severity currently derives from class (`critical` outage, `warning` Slow, `info` dependency); origin is `monitor`, `slow` or `dependency`, never the console URL. Region values match exact configured non-pass probe IDs. Omitted filter dimensions allow all; empty arrays exclude all, and absent environment or probe evidence cannot match a nonempty selector. Gap: held UI, route-aware sending drills, configurable severity, richer provenance/geographic taxonomy, US business-hour calendar, portable route settings/history, expiry/renewal routing and live recipient acceptance. Daily IANA quiet holds are implemented; they do not claim a business-week calendar.

*Status:* done. Confirmation-time contact policies provide delay, repeat/cap, recovery and acknowledgment controls, restart-safe distinct reminders and next-due incident reads. Saved UptimeRobot/Pingdom schedules preview with explicit local contact mapping; named channels follow their own clauses.

*Status:* partial. Owner work and actor/time timelines ship alongside ROUTING-002’s durable contact reminders, acknowledgment policy and next-due incident reads. DEPENDENCY-002 now shows provider notices that overlap an incident and groups acknowledgment for providers the owner linked. Escalations/handoff checks, correlation and group acknowledgment between monitors' own incidents, responder roles and pause/maintenance timeline entries remain open; response resolution never changes monitor health.

*Status:* partial.

*Status:* done.

*Status:* done.

*Status:* partial.

*Status:* partial.

*Status:* partial.

### docs/CLAIMS.md

# Implementation claims

These claims track the daily-use clauses built through the 19 October 2026 rounds.
The complete target and current implementation status remain in CONTRACT.md.

| Clause | Status | Proven behavior | Evidence |
| --- | --- | --- | --- |
| ROUTING-002 | done | Per-contact delays, bounded or unlimited recurring reminders, recovery and acknowledgement preferences, durable restart-safe schedules and reviewed saved-source conversion. Channels and human receipt follow their separate contracts. | `tests/contact-schedules.mjs`; `tests/contact-schedules-browser.mjs`; `docs/evidence/contracts/contact-schedules/` |
| SLOW-001 | done | Real scheduled consecutive/percentile response windows open separate Slow notices with their own contact schedules and acknowledgement; recovery and report time preserve availability. Pingdom thresholds and supported static Site24x7 rules map without guessing. Better Stack request timeouts never become Slow thresholds; an owner sets a local Slow policy. Unsupported Site24x7 strategies explicitly refuse, as the target requires. | `tests/slow-responses.mjs`; `tests/slow-import.mjs`; `docs/evidence/contracts/slow-responses/` |
| UDP-001 | done | Pinned public UDP request/response checks with bounded bytes and traffic, immutable server-validated assertions, honest timeout/runner failures, scheduled recovery and inactive portability. Requires a private Node runner. | `tests/udp-monitors.mjs`; `tests/udp-browser.mjs`; `docs/evidence/contracts/udp/` |
| PRIVATE-001 | done | Protected runner-local grants bind one monitor and runner to exact hosts, private CIDRs, ports and expiry; HTTP, TCP and isolated browsers enforce them per connection. Metadata, management, public-scope borrowing, neighbors and invalid files refuse; restored references cannot inherit authority. Version/capacity/contact and desktop/phone journeys are proven. | `tests/private-network.mjs`; `tests/private-network-browser.mjs`; `docs/evidence/contracts/private-locations/` |
| ARCHIVE-001 | done | TCP, DNS, TLS and domain definitions retain exact protocol settings in revisions and slots, restore paused with interrupted leases, and export again without loss. Repeated restore, semantic refusal and the desktop/phone console journey are proven. Existing scale limits remain ARCHIVE-002. | `src/domain/archive-monitor-validation.ts`; `tests/archive-roundtrip.mjs`; `docs/evidence/contracts/archives/` |
| REPORT-001 | partial | Per-monitor PDF exports include the same coverage/SLA, latency, incidents/root causes, Slow episodes and heartbeat runs as period reads, with bounded pagination and explicit refusal. The console pages immutable job receipts with masked/escaped output and retains snapshot/paging focus. Scheduled delivery, service aggregation and sourced-history segments remain open. | `tests/reporting.mjs`; `tests/reporting-browser.mjs`; `docs/evidence/contracts/reports/` |
| HEARTBEAT-002 | partial | Cron/IANA schedules with explicit DST skip/first-repeat rules, deadline previews, GET/HEAD/POST receipts, hashed rotatable replay-unprotected URL capabilities, protected header sequences, masked exit/duration history and nine generated scheduler examples now ship. Worker and signed-runner failure/recovery, curl/Bash wrappers, saved UptimeRobot/Better Stack period/grace previews and desktop/phone save/error/reload/focus/axe/reflow are proven. Remaining: hosted SCHEDULE-002 timing; wget, native PowerShell/Windows and systemd/Kubernetes/GitHub scheduler execution; arbitrary cron conversion for the labelled daily scheduler examples; Pingdom heartbeat source mapping and live source-account cutover. | `src/domain/heartbeat-cron.mjs`; `src/domain/heartbeat.server.ts`; `src/domain/heartbeat-snippets.mjs`; `tests/heartbeat-schedules.mjs`; `tests/heartbeat-schedules-browser.mjs`; `tests/signed-runner.mjs`; `docs/evidence/contracts/job-schedules/` |
| MIGRATE-003 | partial | Saved Better Stack heartbeat pages preview and apply documented period/grace as paused definitions requiring a new local URL. Live extraction, non-heartbeat monitors, regions/groups, contacts/maintenance/history, Oncall/Lamp handoff and side-by-side cutover remain absent. DEPENDENCY-002 also reads saved Better Stack monitor and status page resource pages, only to map monitors of a provider's status address onto the service catalog and refuse third-party status page rows; it converts no other Better Stack monitor. | `src/domain/definitions/importers/betterstack-heartbeats.ts`; `tests/heartbeat-schedules.mjs` |
| FLOW-004 | done | Chromium, Firefox and WebKit execute the same checkout through the filtering proxy. Per-monitor desktop/mobile profiles preserve independent consensus, signed immutable evidence, revision-bounded console/JSON/CSV/PDF reports and inactive archive history. A real mobile-only failure stays Failing; missing selected engine stays Unknown. Profile save/reload, capacity, import and evidence journeys pass at 1440/390. Native devices remain separate. | `src/domain/flow-profile.mjs`; `runners/src/flow/`; `tests/flow-profiles.mjs`; `tests/flow-profiles-browser.mjs`; `docs/evidence/contracts/browser-profiles/` |
| PING-001 | done | Bounded public IPv4/IPv6 ICMP samples on assigned Linux/macOS runners retain sent/received counts, loss and min/mean/max RTT per location, with owner thresholds and exact signed-fact validation. DNS pinning, unsafe/mixed-answer refusal, native output/deadline bounds, cancellation, permission/tool Unknown, no-reply ambiguity, scheduled failure/recovery and inactive portability are proven through Worker/runner doors. Desktop/phone configuration, refusal, Healthy/Failing/Unknown evidence and edit/reload pass with axe/reflow. Workers cannot send ICMP. No hosted placement claim is made. | `tests/ping-monitors.mjs`; `tests/ping-browser.mjs`; `docs/evidence/contracts/ping/` |
| METRICS-001 | done | Shown-once hashed, expiring and immediately revocable metrics:read keys authorize only bounded metrics snapshots. Prometheus text, JSON, the supplied Grafana dashboard and explicit Datadog/signed-webhook CLI exports share exact report availability, denominators, location latency, incidents, current probe freshness/state and delivery-cohort outcomes. Worker/provider-edge tests prove scope, isolation, bounds and failure uncertainty. Real Prometheus scraping/querying, Grafana import and key revocation pass; the panel, custody dialog and dashboard are inspected at 1440/390. No Datadog account receipt, managed probe placement or hosted capacity is claimed. | `tests/metrics.mjs`; `tests/metrics-browser.mjs`; `docs/evidence/contracts/metrics/` |
| EVIDENCE-002 | done | HTTP/keyword response and transport failures retain separately stored redacted request/response excerpts, measured phases and bounded DIAG-001 attachments. Opt-in isolated 1000 × 700 PNGs render the received excerpt without another target request; scripts, styling, media and network are blocked. Owner safe-header/email controls never release known credentials, including encoded/split values. Policy-version checks fence in-flight pixels after stricter redaction. Authenticated-encrypted PNG custody, native member invitations, scoped evidence viewers with immediate revocation, complete bounded incident reports beyond panel pagination, independent-key inactive restore, retention and erasure are proven through signed Worker/runner doors and personally inspected 1440/390 journeys with axe/reflow. Hosted browser/socket limitations and artifact failure are explicit; original verdicts and alert content stay unchanged. | `src/domain/failure-snapshot.mjs`; `src/domain/failure-snapshot-text.mjs`; `src/domain/failure-page-custody.server.ts`; `runners/src/failure-page-screenshot.mjs`; `src/domain/failure-evidence-access.server.ts`; `tests/failure-page-journey.mjs`; `tests/failure-page-browser.mjs`; `tests/failure-snapshots.mjs`; `tests/failure-snapshots-hosted.mjs` |
| DIAG-001 | partial | HTTP/keyword connection phases and bounded numeric route hops attach to signed failure snapshots and incident detail. Blocked/missing/unsupported diagnostics stay unavailable; archive/erasure and 1440/390 journeys pass. Non-HTTP attachment and real independent-location route/TLS/DNS qualification remain open. | `tests/connection-diagnostics.mjs`; `tests/connection-diagnostics-browser.mjs` |

| FLOW-001 | partial | Login, synthetic signup and sandbox order submission are qualified through the real Worker and two isolated signed runner processes. Numeric destination preflight preserves blocked metadata evidence across all three engines. The retained failure matrix distinguishes navigation timeout from a missing control; original-definition scheduled recovery and unavailable-browser Unknown are inspected at 1440/390. Independent network placement and hosted customer-path qualification remain open. | `tests/flow-qualification.mjs`; `tests/flow-qualification-browser.mjs`; `tests/flow-journey.mjs`; `docs/browser-flows.md` |

| READAPI-001 | partial | Owner-session monitor/current-coverage cursors, tag and bulk uptime reads, filtered paged incident CSV and zoned calendar periods share exact report figures and denominators. Public OpenAPI, owner default zone, 90-day response-time refusal and 1440/390 report/download/guide journeys pass. Scoped keys, per-key limits, MFA step-up, sourced-history segments, hosted 500-monitor capacity and escalation/handoff next-due policy remain open. | `src/domain/read-api/`; `tests/read-api.mjs`; `tests/read-api-browser.mjs`; `docs/read-api.md`; `docs/evidence/contracts/read-api/` |

| RETENTION-001 | done | Owner/runner/Cron doors and Worker restart retain all populated nontransient row identities and exact product history/uptime. Only expired auth/rate-limit rows, bounded failure content, drill capabilities, owner-retired secret material and proven-unsent reservations disappear; discovery and interrupted attempts remain visible. Capacity remains ARCHIVE-002. | `tests/erasure-audit.mjs`; `tests/retention-cleanup-proof.mjs`; `tests/alert-drill.mjs` |

| OPS-001 | done | Worker stale-contact notices, external heartbeats, healthy digests and auth mail retain durable attempts/outcomes and reconcile expired leases. Private-runner unreachable/recovery progress survives process termination with no uncertain-send replay. Stale contact yields Unknown coverage while original evidence survives; auxiliary archive history restores inactive at ARCHIVE-001 bounds. Scale remains ARCHIVE-002. | `tests/resilience/watches.mjs`; `tests/archive-roundtrip.mjs`; `tests/erasure-audit.mjs` |

| INTERFACE-001 | done | Real owner-console journeys cover healthy, naturally stale, failing and unavailable evidence, assertion edits and override refusal, durable read/action feedback under polling, busy controls, keyboard navigation/focus, computed accessibility trees, axe and responsive reflow at 1440/390. Polling patches each view in place: open disclosures, focus, scroll position and mounted panels survive while new data still shows. Native secret dialogs return focus without exposing secret values in captured trees. Local acceptance only; no hosted placement or accessibility certification claim. | `tests/operator-browser.mjs`; `tests/console-polling-browser.mjs`; `tests/recovery-browser.mjs`; `tests/notify-secret-browser.mjs`; `public/monitor-page.js`; `public/dom-patch.js` |

| FLOW-003 | done | Failed sandbox checkout retains masked screenshots, a WebM replay of redacted step frames, sanitized native Playwright action/timing trace ZIPs, console errors, request waterfalls and immutable step durations. Owner masks, encrypted bounded retention, independent-key portable restore, authenticated 1440/390 playback/download with axe/reflow, unauthorized refusal, real capture-storage denial without losing the check failure, stricter-policy fences and monitor erasure are proven. Replay omits inter-frame activity; native traces omit DOM, payloads and source resources. | `tests/flow-journey.mjs`; `tests/flow-artifact-journey.mjs`; `tests/flow-artifact-browser.mjs`; `docs/browser-flows.md` |

| API-003 | done | Ordered same-origin API transactions share monitor-bound local authentication and in-memory extracted variables. Every requirement and cleanup retains its own outcome and timing; a later success cannot erase failure. Runtime values and response content never enter evidence or archives. Owner create/edit and history pass at 1440/390 with axe/reflow. | `tests/api-transaction-journey.mjs`; `tests/api-transaction-browser.mjs` |

| MAIL-001 | done | Pinned SMTP/STARTTLS, POP3/POP3S and IMAP/IMAPS checks retain TLS/authentication outcomes and timing. Dedicated send/receive checks distinguish SMTP acceptance, exact Message-ID receipt and confirmed synthetic-only removal. Scheduled alert/recovery, wrong TLS identity, absent receipt and refused cleanup are proven; passwords and mailbox content never enter evidence. Desktop/phone owner create/edit and history pass axe/reflow. Late unobserved mail retains visible unconfirmed cleanup. | `tests/mail-journey.mjs`; `tests/mail-browser.mjs` |
