A monitor describes what to check, how often, and what counts as success. Uptime runs the check on schedule, keeps the result as evidence, and only raises an incident when a failure is confirmed. This page explains the monitor kinds and how a series of checks becomes a state you can trust.

With the bundled practice target running on this computer, paste its health address into **New monitor › Website URL** and choose **Check**, then **Set up the practice monitor**. The form keeps the address: give it a name and choose **Save monitor**. Keep **Reachable from** at **The public internet**, as in the README practice walk; this target has its own local allowance and needs no private-network grant. Other private addresses still use the private-network setup. — sd, 17 November 2026.

## Supported monitor kinds

The editor offers {{monitorKindCount}} kinds: {{monitorKinds}}. Keyword and JSON assertions use the Website or API (HTTP) form.

### HTTP(S)

An HTTP(S) monitor requests a URL and tests the response against rules you set. You can assert on:

- an expected status code, set or range,
- required or forbidden body text and a safe regular expression,
- a response header,
- a value in a JSON response, and
- latency.

A monitor that sets no status rule expects 200. **Status** under **Up when** accepts `200`, `200, 201`, `2xx`, or `200-299`. In definition files, `status` is a number or an array such as `[200, 201, "3xx"]`. A response must satisfy every configured assertion, even when its status is accepted.

Under **Add rule**, use **Page must not contain** for error text such as `temporarily unavailable`. **Pattern** supports bounded RE2 expressions and optional `i`, `m` and `s` flags. Backreferences and lookaround are refused. Saved definitions use `bodyExcludes` and `bodyRegex: {"pattern":"ready", "flags":"i"}`. Body and header values are never retained as raw response content.

### JSON values and latency

In the HTTP form, open **Add rule**, choose **JSON value**, enter `$.status.indicator` in **JSON value at** and `none` in **equals**. Add **Responds within** and enter `1.5` in **Responds within (seconds)** to require a response within 1,500 ms.

The equivalent definition-file assertions are:

```json
{"json":{"path":"$.status.indicator","equals":"none"},"latencyMs":1500}
```

This requires the response's `status.indicator` value to equal `"none"` and its response time to be at most 1,500 ms. Both `$.status.indicator` and `status.indicator` are accepted. `json` is a single object with `path` and `equals`, not an array; either the JSON check or `latencyMs` may be omitted. JSONPath also selects nested arrays, wildcard children and filtered selections. Every selected value must equal the scalar; no selection fails. Unsupported path features are refused on save. Keep status, page text and header checks in their separate rules.

### Keyword

A keyword monitor is an HTTP(S) check that requires specific text to be present or absent in the response body. Use it when a page can return 200 while the content is wrong.

### Probe identification

Hosted HTTP(S) and keyword target requests identify themselves in `User-Agent` as `Uptime/<release> (+<installation origin>/docs/monitors#probe-identification; monitor=<opaque reference>)`. The release is the installed Uptime version. The documentation address opens this public page on the installation that made the request; it needs no sign-in.

The opaque reference identifies one monitor without sending its name, owner identity, session or installation secret. It stays the same across retries, scheduled checks, definition edits and Worker restarts; different monitors have different references. Redirect requests retain this public identification, including a redirect to another origin. It grants no access and can be imitated by another client, so a User-Agent alone is not authentication or an address allowlist.

The current Worker uses Cloudflare's shared egress and has no dedicated allowlistable source address. This identification does not provide managed geographic locations, published address lists or a secret verification header. Private runners, canaries, discovery, followed-provider sources and other request classes keep their existing identification.

### TCP port

A TCP monitor opens a connection to a host and port, for example a database, a mail server or an SSH service. It records the connection time and, if you choose, the first line the service sends (its banner, at most 256 characters), which can be required to contain some text. A refused connection, a connection that times out and a check that could not run (the runner's own DNS failed, or this vantage cannot reach the address) are separate outcomes; only the first two count against the target.

### DNS record

A DNS monitor asks public resolvers (Cloudflare and Google, over HTTPS), and if you choose the zone's own authoritative name server (asked directly over TCP), for an A, AAAA, CNAME, MX, TXT, NS, SOA, SRV or CAA record. Without expected values it needs at least one record; with them, the answer must match exactly or include them, or it may require that the record does not exist. A missing name (NXDOMAIN), a resolver failure (SERVFAIL), resolvers that disagree, and a resolver that could not be reached at all are reported separately; the last is a fault in the monitoring path and stays Unknown. Before a planned change, add the new values as an **approved change**: they pass as well, while a missing name or a failing resolver still fails. SOA compares the primary name server and the responsible mailbox, not the serial.

### TLS certificate

A TLS monitor connects to a host (port 443 unless you set another) and checks that the certificate chain is trusted, covers the host name and is within its validity dates. It warns before expiry at stages you choose (30, 14 and 7 days by default), once per certificate and stage, naming the certificate and its accountable owner. Warnings go to the contacts and teams that the monitor's [alert route](/docs/notifications#route-an-incident-to-the-right-contacts) selects. A warning stays open until a renewed certificate, valid beyond every stage, is observed; then one renewal notice closes it. Expiry checks run at least hourly.

A TLS monitor also goes Down when the server refuses the connection, not only for a bad certificate, and it stays Down until its next check, up to an hour later. If the site has planned maintenance, give its TLS monitor the same silence, and choose who its outages reach as for any other monitor.

### Domain registration expiry

A domain monitor reads the registration's expiry date from the registry's RDAP service (found through IANA's bootstrap) and from the registrar's RDAP record the registry links. It keeps each source and when that source last updated. It warns before expiry (60, 30, 14 and 7 days by default) and follows each warning until a renewed expiry date is observed. A redacted or missing date, registry data that could not be read, or a registry and registrar that disagree by more than a day are Unknown, never healthy. Certificate renewal is not domain renewal.

### Where each check runs

The Cloudflare Worker runs HTTP(S), keyword, TCP, TLS, DNS and domain checks at an interval of at least one minute. A Worker cannot open sockets to Cloudflare's own addresses, so a TCP or TLS check of a site hosted on Cloudflare, or an authoritative DNS query to a Cloudflare name server, is Unknown there and says so; a private runner can check it. The Worker reads a certificate from a TLS 1.2 handshake, so a server that accepts only TLS 1.3 is also Unknown at the Worker. Private runners run the other monitor kinds when their required tools and permissions are available. The Worker also judges heartbeat monitors from the check-ins it has received, with no outbound request, so a hosted installation needs no private runner for them; a heartbeat goes to the Worker unless a private runner has reported in. [ICMP ping](#icmp-ping) requires a private runner; Cloudflare Workers cannot run it.

### Incoming heartbeat

A heartbeat monitor waits for your own job to call Uptime. It suits cron jobs, backups and workers that should check in on a schedule.

1. Open **Monitors › New monitor › Fill in the form yourself**. Under **What to check**, choose **Scheduled job (heartbeat)**. Enter a **Monitor name**, **Expected interval (seconds)** (30 seconds to 31 days) and **Grace period (seconds)** (zero to 24 hours), then choose **Save monitor**.
2. Something must judge the check-ins: on a hosted installation the Cloudflare Worker does it with no private runner; locally, dev starts a [private runner](/docs/runner) that does it. New form-created monitors start enabled. If you instead create one through [definition files](/docs/definitions), it arrives paused: open it and choose **Resume**. Imported definitions select installation-local runners; runner authority and heartbeat keys never come from the file.
3. The new monitor's **Connect your job** panel shows a one-time **Check-in URL** and **Copy command**. Save the URL privately and add the command after your job succeeds. Anyone holding this replay-unprotected URL can send repeated check-ins. After leaving the page, choose **Create or replace check-in URL…** to issue another; the previous URL and key stop working immediately. See [Job heartbeat instructions](/docs/heartbeat-jobs) for schedules, run history and scheduler wrappers.

### Sequence-protected header alternative

For a job that persists increasing sequence numbers, choose **Issue heartbeat key** on the monitor's page. Review **Issue a new heartbeat key?** and choose **Issue key**. The **Heartbeat key** dialog shows the endpoint and a curl command with the new key once. Save it in your job's secret settings before closing. Issuing another key creates a new revision, retires the old URL and token, and resets its receipt and sequence.

Send exactly `{}` as JSON to the receipt path on your Uptime origin, with `Authorization: Bearer <token>` and an `X-Heartbeat-Sequence` header. Start at 1 and persist a strictly increasing positive integer across job restarts; do not restart at 1 on each run.

Use the endpoint from the dialog for `HEARTBEAT_RECEIPT_URL` and its key for `HEARTBEAT_TOKEN`, both in your job's private settings. Keep the key out of URLs, definition files, screenshots and logs; the command shown in the dialog is also private. Only an owner can issue a key. With those job settings loaded, and `HEARTBEAT_SEQUENCE` set to the next persisted number (starting at 1):

```sh
curl --fail --silent --show-error -X POST "$HEARTBEAT_RECEIPT_URL" \
  -H "Authorization: Bearer $HEARTBEAT_TOKEN" \
  -H "X-Heartbeat-Sequence: $HEARTBEAT_SEQUENCE" \
  -H "Content-Type: application/json" \
  -d '{}'
```

A successful header-authenticated call returns `received: true` and the server's receipt time. It records receipt only. The assigned runner must claim and complete a scheduled check using the receipt snapshot taken at claim time. A call received after that claim is considered on a later check. Wait for a completed scheduled result, with fresh receipt evidence for every selected probe and the recovery threshold met, before expecting Healthy. Fresh runner contact and HTTP 200 from receipt ingestion alone do not establish heartbeat health.

Each monitor accepts up to 60 calls per one-minute window. A window starts with the first call after the previous window has ended and lasts 60 seconds; further calls in a full window get HTTP 429. Replayed sequences and paused or foreign-revision tokens are refused. Edits, maintenance, pause and resume keep the address, the key and the sequence, whether a person, an agent or a definitions file makes the change, so your job needs no update. While the monitor is paused its calls are refused and not counted. Resuming starts a new period: the time paused is not a missed check-in, and the monitor stays Unknown until the next call or the next deadline. Four things end an address on purpose: issuing a new key, saving the **Job schedule and runs** panel, changing the monitor to another type and erasing it. After the first two, update your job. Restored archives have no heartbeat authority; resume, issue a new key and repoint the job.

## Page speed and real users

A page-speed monitor (`type: "pagespeed"`) loads one page in a real, isolated browser on your runner, the same way a browser flow runs: its own process and private folder, every request through the runner's filtering proxy, and a time limit. Choose the device and its budgets:

```json
{"name": "Checkout speed (mobile)", "type": "pagespeed", "url": "https://shop.example.com/checkout",
 "probes": ["local-a", "local-b"], "pagespeed": {"device": "mobile", "budgets": {"lcpMs": 2500, "tbtMs": 200, "browserErrors": 0}}}
```

- **Device and network.** `mobile` emulates a 390 × 844 touch screen with a 4× CPU slowdown and, by default, a slow 4G network (150 ms round trip, 1.6 Mbit/s); `desktop` is a 1350 × 940 screen without throttling. Set `throttle` to `none` or `slow-4g` to choose.
- **What each check keeps.** DNS and connect time (timed by the runner's proxy, which makes every connection), TLS handshake and time to first byte, first and largest contentful paint, cumulative layout shift, total blocking time, the page load time, transferred bytes, the resource waterfall (up to 40 requests, each without its query string or fragment) and up to five browser errors with their total count. Interaction to Next Paint needs a person's input, so a synthetic load reports total blocking time as its lab proxy; the real-user beacon reports INP.
- **Budgets.** Each budget is its own check (`budget:lcpMs`, `budget:tbtMs` and so on, beside the page's HTTP status). A check over any budget fails, and failures confirm and alert through the monitor's ordinary incident rules and alert route. The Worker recomputes every budget decision from the kept figures. A page-speed check runs at most every 5 minutes, makes no retries and needs a runner with a browser.

The **real-user beacon** is optional and off by default. On the page-speed monitor's page, register the site's origin; it stays off until you enable it. Then add the snippet it shows to your pages. The beacon:

- measures nothing until your site records the visitor's consent (`data-consent="granted"` on the tag, or `uptimeRum.consent()` from your consent banner), and never measures a browser that sends Do Not Track or Global Privacy Control, or an automated browser or crawler;
- samples the share of consenting visitors you choose (10% by default) and skips the path prefixes you exclude;
- sends one small report per sampled view: the path (query string and fragment removed, identifier-like segments shown as `:id`), mobile or desktop, whether the page loaded, LCP, CLS, INP, time to first byte and a count of script errors. It uses no cookie or storage and sends no credentials.

Uptime checks the Origin header against the registered origin of an enabled site, accepts at most 1 KiB and applies the public request limit (120 a minute per client). **Non-browser clients can spoof Origin.** This check restricts ordinary browser collection; it does not authenticate a visitor or prevent fabricated measurements. No per-site key is required; an optional key is future work.

Anonymous hourly figures keep route, device and edge country, plus a US state or subdivision code when the edge supplies one. Missing subdivision stays unknown; Uptime does not infer it from a visitor's address or device. Bots and excluded paths have separate dropped counts and never enter report denominators. The real-user report counts sampled page views; the synthetic report counts page-speed checks. The two never add together. A mobile browser profile demonstrates browser behavior, not physical phone hardware.

The owner API `GET /api/rum/sites/:id/report?hours=24` returns country rows with error counts and LCP, CLS and INP `percentiles: {p50, p75, p95, of}` beside their existing averages. These are nearest-rank percentiles of measured browser values, weighted by anonymous value frequencies. `of` counts only non-missing measurements of that metric. An absent measurement is not zero; older aggregates collected before the percentile upgrade retain averages but have no invented percentile samples. The `subdivisions` array separates each route, device, country and subdivision (null when unavailable) with views, errors, availability and LCP, CLS and INP percentile objects. Non-US subdivision codes are not retained.

An agent of the workspace owner can read the same figures with `uptime.visits.read`. With no `site` it returns each site's totals. With a site ID or origin it adds the hourly counts and the rows by route, device and country, busiest first and up to 200. `hours` can be 1 to 168. The counts are sampled page views, so read them with the site's `samplePercent`.

The beacon measures page-load timings, layout shift and script errors, with each page's path, mobile or desktop, the country and, for US visitors, the state. It uses no cookies, and Uptime keeps no IP addresses, query strings or ID-like parts of paths. Nothing is sent without the visitor's consent, or when their browser sends Do Not Track or Global Privacy Control. You can erase all of a site's data on the page-speed monitor's page.

Registration, enabled state, sampling, exclusions and all beacon aggregates stay installation-local and are omitted from archives. Opaque RUM audit history travels with archives. Restore into an independently established installation starts with collection off: the old snippet is inactive until the receiving owner registers and explicitly enables that origin again. An owner can erase a registration with `DELETE /api/rum/sites/:id`, admitted by the same owner session and same-origin rules as its settings changes. One transaction removes the registration, hourly aggregates, dropped-beacon counts and anonymous vital frequency counts, and records an opaque erasure audit. Other sites retain their data. Disabling a beacon stops collection while retaining its existing aggregates; disabling and archive omission are not erasure.

## Schedules and thresholds

Each monitor has a schedule and a few knobs that decide when a bad check becomes an incident.

- **Check every (minutes)** sets how often the check is due. A slot is one due check. A check never starts sooner than one interval after the monitor's previous scheduled check started, at each of its vantages and by the Worker's own clock, so a late check moves later due times back by its delay instead of letting two checks run closer together. The Worker's clock is the one that counts: a runner whose own clock is off by seconds reports its times in the Worker's clock and still has its results accepted. Because each due time slides to the previous start plus one interval, real cadence is a little slower than the interval you set: the delay between a check becoming due and starting (the runner polls every second) adds to every check, measured at about 0.4 s at a 60 second interval and about 0.26 s at the 5 second minimum, which runs about 5.3 seconds apart. Slots missed while no runner was working are counted rather than caught up. A vantage whose runner falls behind (a busy or stalled machine) does not catch up either: it skips the checks it missed and takes only the newest, so its own checks stay at least one interval apart, and each check it skipped shows its part as missing evidence (coverage incomplete), never as a pass or a failure. A skipped check neither confirms nor breaks confirmation or recovery: the monitor's state passes through it, so an incident both vantages see is confirmed, and recovers, however steadily one of them lags. A vantage that takes no newer check at all (its runner is down) leaves its part as missing evidence that does break them.
- **Edits** save a new revision of the monitor, and so does enabling a paused monitor. After an edit that changes the interval, the first check is due the shorter of the old and new intervals after the previous check started (so an edit never delays a check by a whole new longer interval, and never makes two checks run closer than either cadence), or straight away if that is already past. A runner restart, a pause or a URL edit never makes two scheduled checks start closer than one interval. Use **Run now** when you want an immediate result; a manual check is excluded from this floor, does not move the schedule and never confirms or recovers an incident.
- **Extra attempts after a failure** (under **Advanced**) sets extra attempts inside a slot. A retry never erases an earlier failure and never counts as another slot.
- **Failed checks in a row** sets how many consecutive scheduled slots must fail before the monitor is Failing.
- **Back up after passing checks** sets how many consecutive fresh, passing scheduled slots are needed before it recovers.
- **Failure agreement** requires two independent network labels, or one failing vantage whose external check (canary) passed in the same slot. A monitor on one network uses the External check URL in Settings (default `https://example.org/`): a change there reaches every such monitor's next check, without saving the monitor. A monitor can have its own URL instead, under **Advanced** in its form. Checks on the same network count once. `failureQuorum` does not change this for a check with locations; `uptime.monitors.create` and `uptime.monitors.update` answer with a warning when it asks for something else.
- **Unknown after (minutes)** (under **Advanced**) sets how long a result stays usable before it counts as expired. When a monitor is created without it, it is three intervals (two for TCP, UDP, ping, DNS, TLS and domain checks) and at least 3 minutes.

Because of confirmation and recovery, one blip does not wake you, and one lucky pass does not close an incident.

## Maintenance and manual checks

**Maintenance** keeps your own work from raising alarms. Checks and evidence keep being recorded, but a failure that begins while it is on opens no incident and tells nobody. If it is still confirmed after maintenance ends, a real completed check can open it.

An incident that was already open when maintenance began is not part of the work, so it goes on as usual. When checks pass again it closes, during the maintenance too, and everyone who accepted its alarm, or may have got it by email, hears that it is over. Until then, contacts with a delay and reminders follow as you set them. To quiet those, acknowledge the incident or stop its follow-up. See [Plan maintenance](#plan-maintenance) for windows that also pause the checks.

A **manual check** runs a check now. It is recorded with its own identity, but it does not move the schedule, and it never confirms or recovers an incident.

## What each state means

- **Healthy** means fresh checks passed for every selected probe, and any recovery threshold has been met.
- **Degraded** means a target failed without independent network agreement, its canary failed, or agreement has not yet met the scheduled confirmation threshold.
- **Failing** means two independent runner networks agree on terminal failure, or one terminal failure has a passing external canary in the same slot, and the confirmation threshold has been met.
- **Recovering** means passing checks are arriving after a confirmed failure, but the recovery threshold is not yet met.
- **Maintenance** means a maintenance window is on.
- **Unknown** means there is not enough fresh evidence to say.

Unknown covers a result that never arrived, an incomplete set of passing results, and a result that has expired. Unknown never means healthy, and it does not quietly close an open incident. A runner error or a missing result is kept distinct from a target that answered badly.

In **Monitors**, **Up or down** and **Recent checks → All checks**, ages refer to the time of the overview. An 11:58 check reads **2m ago** in a noon overview, even if your computer’s clock is slow. Times and dates use your device’s time zone. A check dated after the overview has no age yet. If a refresh fails, the ages still describe the previous overview.

In the 24-hour and 7-day figures, each complete scheduled result (every selected probe answered, no runner error) counts from when it finishes for up to one interval, or until the next scheduled check finishes if that comes sooner, and never past its freshness or, for a passing heartbeat, the receipt's maximum age. A runner error, failed canary or incomplete result adds no time. The figures include retained scheduled results across revisions, using the settings of each result's own revision. Maintenance and paused time are listed separately; changing those settings does not erase earlier observed time. Time before the monitor existed and time without usable evidence are Unknown. Current health still uses the current revision. Manual checks and retries do not add time.

## Evidence you can read later

Every slot and attempt keeps the monitor revision, the policy in force, the probes chosen, runner version, start and finish times, each assertion result and an error category. Evidence is immutable: editing a monitor creates a new revision, and old checks stay tied to the revision that ran them.

A hostname that does not resolve, because the name does not exist (NXDOMAIN) or has no A or AAAA records, is a failed check with that cause, so a lapsed domain or a deleted DNS record opens an incident like any other outage. A resolver that errors or answers with a private address is a runner problem instead, and the check is Unknown.

Target response bodies and request secrets are not stored. Observation metadata is never deleted automatically, so storage grows with time and is yours to look after.

### Why did checks fail without an incident?

Open **Incidents** on the monitor. If the list is empty, follow **A scheduled check failed** when shown, or expand a failed row under **Recent checks → All checks**. Read the rule saved with that check. **Up or down** shows the current rule, which may have changed.

Suppose the rule required three failed scheduled checks in a row. A failure, a pass and two more failures leave the list empty. The pass broke the sequence. Retries belong to one check, and only failures that meet [failure agreement](#schedules-and-thresholds) count. A combined alarm uses its saved periods instead. Maintenance can suppress new incidents.

For the next shift, report the observed results and times separately from any confirmation or recovery in **Incident evidence**. A manual pass cannot recover an incident. Time without evidence stays **Unknown**, even if the next check passes. An empty list cannot establish continuous uptime.

**Unavailable** means the incident read failed. Use **Retry** before reporting what the list contains. If you have access to **Notes and follow-up**, check alert attempts and outcomes there. An incident alone cannot tell you who received an alert. Even acceptance by a provider cannot tell you whether a person saw it.

## How requests stay safe

For public HTTP(S) targets, a private runner checks every DNS answer and every redirect hop, rejects unsafe or mixed addresses, and then pins the connection to the address it validated. The original host name and its certificate are still verified. Hosted checks run in the Cloudflare Worker: it validates every DNS answer and redirect hop the same way through Cloudflare DNS over HTTPS, but Workers cannot pin a connection, so the request itself relies on Cloudflare's outbound network, which does not reach private addresses. Downgrading from HTTPS is rejected, and a redirect to another origin drops credentials, custom headers, the body and any mutating method. Responses are limited to 64 KiB, and compressed responses are rejected.

## What this evidence is

A check tells you what one runner saw at one moment. It is sampled evidence, not a promise about every visitor, and a past success does not guarantee the target is up now. See [What Uptime does not do](/docs/limits).

When a failure is confirmed, [notifications](/docs/notifications) tell you.


## Period reports and v1 reads

### Compare the same week on two monitors

1. Open the first monitor and expand **Reports**. **Last 7 days** ends when you generate the report and always covers 168 hours. For a completed week, select **Custom range** and **Choose dates**.
2. On the report page, set **Time zone** and enter both dates. For Monday through Sunday in Chicago, try `America/Chicago`, **From** `2026-03-02` and **To** `2026-03-09`. A date means local midnight. The start counts and the end is excluded, so the next Monday belongs to the next report. This week lasts 167 hours because the clocks move forward.
3. Choose a response-time resolution and **Generate report**. The location choice filters response times only. Check the monitor, range, zone, generation time, response-time location and resolution, incident category and SLA target above the download buttons. Use **Back to monitor** and repeat on the second monitor with the same dates, zone and resolution.
4. For a closer look, open **Change period or filters** and edit both ends. Use `2026-03-08T09:17` through `2026-03-08T10:45` for an 88-minute interval. Until a new report succeeds, the download buttons identify the previous report. If generation fails, check the dates and filters beside the buttons before saving a file. Correct the fields and generate again. For a point-limit error try **1 hour** or **1 day**.

Using your browser’s Back button to return to the report or reloading the page runs the last successful selection again. Custom dates stay fixed. A rolling period such as **Last 7 days** ends at the new generation time. Save the JSON snapshot to keep the original figures.

A local time can repeat or be skipped. In Chicago, `2026-11-01T01:30-05:00` selects the first 1:30 a.m. and `2026-11-01T01:30-06:00` selects the second. For a skipped time, choose an existing time or specify the intended instant with an offset. Check the resulting local times before sharing.

### Read the chart and save the evidence

The chart and table show one page at a time. With **1 hour** in the 88-minute example, samples go into 09:17–10:00 and 10:00–10:45. The first group still belongs to the 14:00 UTC bucket. Each bar spans the part of that bucket inside the request. Its dot gives the p95 for the samples there. The diamond marks the slowest passing check at the time it finished. A brief spike can stand above a low p95 even with zero confirmed Slow time. A bucket can contain gaps. Empty buckets have no point. The report's sample count and percentiles cover all pages. Check the vertical scale before comparing charts for different monitors.

Under **Response times**, compare **Slowest pass** with **Maximum**. The maximum includes failed attempts that finished last at their location, including timeouts. **Show in table** takes you to the slowest pass across all pages. Choose **View raw samples** on any bucket to read just its included interval again with the same location and zone. A late result can change what you see.

**Raw samples** shows each final attempt's completion time, duration, result, check ID, revision and location. Dots mark passes and squares mark failures or unavailable results. **Timed out** requires a recorded timeout. The same duration can also be a pass. **Unknown** response time means there were no eligible samples. These checks tell you what a probe observed. They cannot tell you whether a particular visitor waited or how many visitors were affected.

The location filter follows the probe ID across monitor edits. It shows today's assignment while the report uses the assignment saved with each check. Two locations can finish at the same instant. To compare them, generate the same custom range for each probe. To return to a location no longer in use, start with **All locations** for the older dates, then select its ID under **Change period or filters**. Reloading the resulting link keeps that selection.

With **1 day**, buckets start at UTC midnight. A Chicago report for March 8, 2026 starts at 06:00 UTC and ends at 05:00 UTC the next day. The two parts are 18 and 5 hours. On November 1, 2026 the parts are 19 and 6 hours. Use **Entire period** for elapsed time and **Observed denominator** for the time with evidence.

Uptime is Healthy time divided by observed scheduled time (Healthy plus not passing). An optional SLA target uses the same denominator. Unknown, maintenance and paused time stay separate. JSON and CSV give the not-passing and Unknown percentages as shares of the entire period. Confirmed incident duration can differ from the not-passing total. Slow time is separate. Manual runs and retries never add denominator time.

Under **Availability and coverage**, compare **Unknown time** with **Longest Unknown interval**. If the two match, all the missing time falls in one stretch. A shorter interval means there were separate gaps. Both passing and failing observations interrupt a gap, as do pauses and maintenance. Missing checks and incomplete measurements can leave time Unknown, including time before monitoring began. The times use the report zone and stop at the report boundaries. A gap alone cannot tell you whether the target was down.

For example, generate a custom report from 09:00 to 09:02 UTC for a monitor whose only scheduled coverage is a passing minute from 09:01 to 09:02. Uptime reads 100% and the full minute from 09:00 to 09:01 is Unknown. Shift both bounds forward 30 seconds and generate again. Uptime and total Unknown stay the same, but the longest interval is now 30 seconds, from 09:00:30 to 09:01. The earlier gap wins a tie. **None** means no Unknown time. **Unknown** in place of the interval means its boundaries are unavailable.

Use **Download JSON snapshot** for an exact copy of the displayed report. **Download CSV for this range** and **Download PDF for this range** read the same bounds and filters again. Late evidence can change the figures. Compare generation times, monitor revisions and sample counts.

Match reports by **Monitor ID**, shown under the title. A monitor can be renamed and another can take its old title, but the ID never changes. JSON keeps the title and revision on screen. CSV and PDF use the current ones, and the page says so if the monitor was edited after you generated the report. Every file name gives the period, the monitor ID and the revision in that file.

The period excludes its end. **Recovered at period end** means the incident ended exactly there, so no check inside the period had passed yet. **Recovered in period** means it ended before. The overlap duration is right in both cases.

Save the tables with the chart so the next reader can check individual values and gaps. See [how to match each exported row to its interval](/docs/read-api#response-time-rows-in-period-reports).

### Read a monitor report through the API

The authenticated owner-session API returns the same figures:

- `GET /api/v1/monitors/ID/uptime`
- `GET /api/v1/monitors/ID/report`
- `GET /api/v1/monitors/ID/response-times`
- `GET /api/v1/openapi.json` (OpenAPI 3.1)

For example, `/api/v1/monitors/ID/report?period=30d&timeZone=America%2FChicago&sla=99.9&bucket=1h&location=all`. A custom period takes `period=custom&from=2026-10-01T00:00:00-05:00&to=2026-10-15T00:00:00-05:00`; percent-encode query values in a client. `format=csv` or `Accept: text/csv` downloads report CSV. `format=pdf` or `Accept: application/pdf` downloads a paginated PDF of the same period, with coverage, SLA, Slow time, latency rows, incidents/root causes and heartbeat runs. The console offers the same PDF download. PDF exports use a bundled Noto Sans font; unsupported characters and reports exceeding 200 pages refuse explicitly rather than omit text or rows. Choose a shorter period or coarser response-time resolution for a smaller PDF. Latency supports `raw`, `1m`, `5m`, `1h` and `1d`, with min, mean, p50, p95, p99 and max. Percentiles use nearest rank. A response over 10,000 points refuses with HTTP 400 instead of truncating; select a coarser resolution. Incidents include every confirmed outage overlapping the period, rather than the monitor page's latest-100 list.

These reads accept an authorized operator session or a `monitoring:read` key scoped to selected monitors or tags. The [read API guide](/docs/read-api) covers bulk reads, per-key limits and incident pagination. UptimeRobot's uptime ratios map to `/uptime`, response times to `/response-times`, and log-style incident information to the `incidents` section of `/report`. Heartbeat reports also show a paged run table: server receipt/start times in the selected zone, immutable revision/sequence, outcome, duration, exit code, late-run flag and redacted output. The generated table stays fixed across console refreshes. For a service with multiple monitors, [service reports](/docs/read-api#service-reports) sum observed monitor-time and retain separate member response times. See [scheduled reports](/docs/scheduled-reports) for future delivery.

## Organize and operate the catalog

For overlapping `uptime.monitors.json` files, use **New monitor › Import a file**. If an apply has already started, open **Settings › Backup and files › Past imports** to see saved and pending rows. To fix one paused group without including a previous selection, filter by **Group** and use **Select only these … paused monitors** before **Edit labels**. See [Hand off a paused catalog](/docs/definitions#hand-off-a-paused-catalog).

Monitors can carry a project, environment, service, group, tags, accountable owner label, intended customer outcome and dependency monitor IDs. Ownership is a label, not a permission. Search and filters stay in the URL; selection and text edits survive the console refresh. Edit labels, pause, resume and clone operate on an explicit selection. Preview names the revisions and changes; apply refuses a changed catalog instead of overwriting it. Every apply is an undoable Definitions batch. Pause and undo retain observations, revisions and incidents. A clone starts its own history, paused unless enabled in preview, and does not copy maintenance schedules or heartbeat authority.

**New monitor › Paste many URLs or a CSV** accepts URLs one per line, or pasted and uploaded UTF-8 CSV with a `url` header and optional `name`, `type`, `keyword`, `interval` (seconds), `tags` and `group`. The format is detected automatically; columns may be in any order. For example, `url,name,interval` followed by `https://example.net/,Blog,60` creates a named monitor checked every minute. `name,url,interval` works the same way. Shared type, cadence, locations and labels fill omitted row settings. Each batch accepts up to 500 input rows regardless of the number already saved. Duplicates and unsafe destinations show their reasons. Select accepted rows, preview that exact selection again, then apply it in one transaction. New monitors start paused unless the reviewed enable option is checked. Preview shows projected scheduled traffic and the monitor count after the change. USD pricing is unavailable; it is never reported as zero. Per-monitor alert routes remain unsupported and any requested route is disclosed as unsupported; current installation-wide destinations still apply.

## Following a third-party provider

On **New monitor**, **Follow a service's status** searches the service catalog without running discovery. It lists AWS, Google Cloud, Microsoft Azure, Microsoft 365, Cloudflare, Stripe, PayPal, Square, Shopify, GitHub, Vercel, Netlify, Twilio, SendGrid, Mailgun, Slack, Zoom, Atlassian, OpenAI, Anthropic, Okta, Auth0, DigitalOcean and Fastly. Each entry names the provider's official status source (a Statuspage-compatible JSON API, the provider's own JSON status document, an RSS/Atom feed, or a status page only) and the components and regions you can follow. Search by provider, component or region, such as `stripe` or `aws us-east-1`, then follow the whole provider or chosen components, such as Stripe API, AWS us-east-1 EC2, Cloudflare Workers, DigitalOcean Droplets in NYC3, PayPal REST APIs in production or Google Compute Engine in us-central1. A provider whose parts sit in several regions, environments or locations offers a **Show** choice that lists one of them at a time. AWS is followed one service and region at a time because its all-services feed mixes every service and region. Google Cloud states an issue for a product in a location while an open incident in its `incidents.json` lists that product and currently affects that location; the product is found by the title its `products.json` publishes. PayPal states each component's production and sandbox status separately. Okta's feed names no service or cell in a field, so Okta is followed as a whole: it states an issue while any listed incident is not resolved. Auth0 publishes its status feeds by your tenant's domain, which the catalog does not send, and Fastly's feed is free-text postings with no status field, so neither can be followed from the catalog yet: choose **Add its status page by address** and review what the website check proposes, as for any provider the catalog lacks.

Following first asks your runner to read the provider's status source once. Uptime follows only when the source answers with the shape the catalog expects. A source that does not answer, has moved, no longer parses or is too large is marked **Needs review**, and nothing is followed. The follow-time check and every scheduled check use one catalog reader on your runner (or, in a hosted demo, the Worker): one read-only GET to the address the catalog names, through the same address pinning and egress controls as every runner request, with no redirect followed. It reads the document as it arrives and keeps only what the provider states about the parts you follow, so a large status document costs no more memory than a small one. It reads at most 1 MiB (1,048,576 bytes) of a document; a longer one is never read past that bound and counts as too large. A followed service is an ordinary monitor with the provider as its service, a `dependency` tag and an outcome that names the status as the provider's own claim. Its definition names its catalog part (`catalog`: the entry, the whole provider or a component, and the provider's own id for a component or product, which the live check reads), and each scheduled result records only what the provider stated, about which part and region, from which address and when. It also records its catalog entry, catalog version and the time its source last passed a live check.

What a provider states is attributed context. It is never proof that your application is up or down, and it never changes another monitor's state, revisions, evidence, routes or thresholds. When the provider's stated issue is confirmed on the monitor's scheduled thresholds, Uptime sends one **dependency notice** through that monitor's alert route. Every contact the route selects receives it under its quiet hours, and the route's fallback contacts take over a failed or uncertain send as they do for an incident. Dependency notices do not repeat. A fallback keeps its saved delay from confirmation and its quiet hours; it sends nothing if the provider recovers or its primary is accepted before the fallback starts. When the provider states it is operational again, one recovery notice follows. No Uptime incident opens. A status source that stops answering, redirects, moves, grows past the reader's bound, no longer parses or no longer lists the followed part makes the followed service Unknown, never operational, and its monitor page shows that the catalog entry needs review. Recovery alone keeps the review marker. **Check the source and review** reads the source again and saves the catalog's current source and claim as a new revision.

An application incident shows every provider notice whose window overlaps it, anywhere in the installation, as the provider's own claim and never as proof of cause. Link a provider to a monitor, service or group from the followed service's monitor page, or tick it under **Depends on** in the monitor editor. A linked provider's notices are grouped with the incident: acknowledging the incident also acknowledges those notices and the other open incidents linked to the same notice. An unlinked provider notice that overlaps in time is labelled **Coincident in time, contextual**. It stays outside the group and is never acknowledged with it. A dependency notice can also be acknowledged on its own.

The catalog is data in this release: version 2, reviewed on 22 October 2026. Version 2 moved Google Cloud from its Atom feed to `incidents.json` and added the PayPal, Okta, Cloudflare, Twilio, SendGrid, Zoom, DigitalOcean and Google Cloud parts, so a service followed under version 1 shows **Needs review** until you review it. A followed service keeps the version it was followed under, and a release that raises the version or moves a source marks it **Needs review**. There is no scheduled catalog download.

Archives carry followed services, links (in the linked monitors' definitions), dependency notices and their acknowledgements, with no credential. A restore is paused and inactive and sends nothing. Erasing a followed service's monitor removes its catalog record, notices, deliveries and acknowledgements. Imports from UptimeRobot, Better Stack and Site24x7 map third-party service monitors onto catalog entries; see [Third-party service monitors](/docs/definitions#third-party-service-monitors).

The owner API is `GET /api/service-catalog?q=`, `POST /api/service-catalog/checks` (`{"entry":"stripe","scope":"components","components":["api"]}`), `POST /api/service-follows` (`{"check":"<check id>"}`), `POST /api/followed-services/{id}/review`, `POST /api/followed-services/{id}/links` (`{"kind":"monitor","target":"<monitor id>","linked":true}`) and `POST /api/dependency-notices/{id}/acknowledge`. Each requires an owner session.

## Discovering endpoints from your DNS, spec and deploys

On **New monitor**, **Discover from DNS, a spec or deploys** lets you authorize sources for discovery. A source is a domain (DNS lookups of its usual host names), a site's robots.txt and sitemap, a published OpenAPI document, an Amazon Route 53 or Cloudflare zone, or the deployments of a GitHub repository (GitHub Actions), a Vercel project, a Netlify site or an AWS CodeDeploy deployment group. Uptime keeps only the source's kind, identifiers, a name, who authorized it and when. A provider account's read-only credential stays in a file on your runner, named in the source by its reference; see [Discovery source credentials](/docs/runner#discovery-source-credentials). An address that is private, loopback or link-local is refused with the same plain message as the website check.

Nothing is read until you choose **Run discovery**. Your runner then reads the source read-only and proposes HTTP, API, certificate, DNS-record and browser monitors. A domain, sitemap or specification is read with DNS lookups and GET requests under robots.txt and the discovery budget. A provider account is read only through its documented read requests:

- Cloudflare: zone details and List DNS Records.
- Route 53: GetHostedZone and ListResourceRecordSets.
- GitHub: deployments, their statuses and workflow runs.
- Vercel: deployments and project domains.
- Netlify: the site and its deploys.
- CodeDeploy: ListDeployments and BatchGetDeployments.

The runner refuses any other method or path before it sends it, and nothing is ever written to a provider or to your site. Deployment sources read only events since the previous run, and read again the sites earlier runs found.

Each proposal shows where it was found and when, its intended outcome, the checks it makes, and duplicates: your monitors that already check it and other sources that propose it. It also shows its expected traffic per day and month and from how many locations, the locations it would start on, and the credentials it needs, such as an API route that answers 401 without a key. Expected cost is COST-001's projected monitor-run, probe and browser-minute usage priced in USD. COST-001 has not published prices yet, so cost shows as Unknown with the projected runs and probes; a browser proposal's browser-minutes are Unknown too. Uptime never shows a cost of zero or an invented amount.

Reject a proposal, or tick proposals and choose **Start** to add them through the same monitor door as any new monitor. Only what you start runs; a run, a proposal or a rejection never creates or enables a monitor. A second run is compared with the previous run and with your monitors. New routes are marked **New**, and an endpoint that disappeared from its source is listed as removed, with the monitors that still check it, for you to review. Rediscovery never pauses, archives or deletes anything, and it never runs on a schedule. Keeping coverage up to date continuously is AGENT-001's job.

Revoking a source removes its authorization with its runs and decisions; monitors you started stay. Archives carry sources (identifiers and credential references only), run snapshots and decisions. A restore makes every source inactive until you authorize it again. Erasing a monitor removes the decisions that name it, and erasing an operator removes them from sources and decisions.

The owner API is `GET` and `POST /api/discovery-sources`, `GET` and `DELETE /api/discovery-sources/{id}`, `POST /api/discovery-sources/{id}/runs`, `POST /api/discovery-sources/{id}/authorize` (for a restored source) and `POST /api/discovery-sources/{id}/decisions` (`{"key":"…","decision":"rejected"}`, or `"adopted"` with the `monitorId` you created). Each requires an owner session. No live provider account has been used to prove these adapters; they are proven against each provider's documented API shape.

## Plan maintenance

Plan maintenance from a monitor or a selected catalog group. The preview freezes explicit monitor IDs and revisions; later group membership changes never widen that selection. A monitor can hold up to ten one-time or weekly windows. Choose an IANA zone, a calendar, and either **continue checks; suppress new alerts** or **pause execution and notifications**. A weekly rule lasts at most 366 days and has an explicit first and last date. Preview lists actual UTC and local occurrences before apply. Weekly clocks that move forward skip a nonexistent start; repeated clocks use the first occurrence. One-time starts also use the first repeated time and refuse a nonexistent start. Durations are elapsed minutes, so a local end time can cross the clock change.

In **Maintenance preview**, use **Starts** to count visits. A skipped date adds no visit or time. **Total elapsed** adds each listed UTC interval once, even when several monitors share the window. If the clock changes during a visit, use that interval to check its length.

For a handover, use your browser’s **Print** command while the preview is open. The printout includes the full list of selected monitors and every date in the preview, including rows outside the visible area. It shows the proposal only.

Suppression retains the real check results and underlying target state. It holds back failures that begin during the window. An incident from before it closes when checks pass, its recovery goes at once to those who accepted its alarm or may have got it by email, and its delayed contacts and reminders go on while checks still see the failure. If you save a window that began before the incident, because the work had already started, the incident may be the work's own: its delayed contacts and reminders then wait for the end of the window, and a recovery is still told.

Execution pause stops new claims while preserving results already in flight. With no checks there is no proof either way, so an open incident stays open and says nothing until the first checks after the window. **Change end** gives a one-time window that is planned or running a later end, or an earlier one that is still ahead, on every monitor it covers and without a gap in which people are paged. Its start, monitors and mode stay as they are, and the window lists who moved its end, when, and from what to what. If somebody else moved the end first, nothing changes and you see the present end. A window that is over stays over: plan a new one. Cancellation creates a new immutable revision; past windows, observations and audit remain available. Expiry and cancellation evaluate actual evidence and cannot send recovery for a trigger that maintenance suppressed. The timeline and period reports show maintenance separately from paused and Unknown time. Overlapping windows are merged, bounded by each revision, and excluded once from the availability denominator; they never create Healthy evidence. Definition-file imports preserve current maintenance rather than applying schedules from a file. Inactive archives retain the historical schedule definitions without enabling restored monitors.

## Incident notes and follow-up

Open a monitor’s **Incidents** section and choose **Notes and follow-up** on an open or recovered incident. Owner sessions can write private comments (5,000 characters), edit them with visible earlier versions, or delete their text and history while retaining a deletion entry. Links render as escaped text with ordinary HTTP(S) links. Drafts remain intact while the monitor refreshes.

Assign an active owner, acknowledge the response, record a stop or resolve the response. These actions never establish monitor recovery: scheduled evidence continues to decide health. The timeline combines confirmation/recovery, human actions and durable notification attempts/outcomes. Per-contact delays and reminders are configured in **Edit alert route**. Next due shows the earliest pending contact delay or reminder from the incident’s confirmation-time policy. Acknowledgement stops repeats only for contacts whose policy selects it; stop and manual resolution end reminders. Grouped acknowledgement covers only a followed provider's linked notices and the incidents linked to the same notice (see [Following a third-party provider](#following-a-third-party-provider)). Team responder/read-only roles, mentions/email, other grouped acknowledgement and status-page publication remain unimplemented. Product access continues to require an owner session.

Choose a root-cause category and a private account of up to 2,000 characters, during or after the outage. **Root-cause categories** in **Settings › Alerts** adds or removes future choices; old incident accounts retain their recorded category label. The machine’s failure cause remains separate. Period reports filter incident rows by category and group their overlap duration. Availability and SLA retain their complete scheduled denominator. CSV and JSON exports use the same report data.

**Download incident JSON** includes the comments, edit history, root cause and activity timeline. Product archives retain this account and restore monitoring inactive. Monitor erasure removes incident work, comment text/history and timeline with per-table receipt counts. Operator erasure retains comments attributed to a former member. No comment is sent to a destination or public page.

Incident reads are available at `GET /api/v1/incidents` and `GET /api/v1/incidents/{id}`. The ID is the stable trigger event ID supplied by the list or the monitor’s incident read. The list supports `monitor`, `tag`, `from`, `to`, `state` (response state: open, acknowledged, resolved) and `rootCause` category ID. Dates are ISO 8601 or epoch milliseconds. `limit` is 1–100 (default 50); pass `nextCursor` back as `cursor` for the next stable confirmation-ordered page. Detail carries the private account, delivery activity, source, and the next scheduled contact delay or reminder (null when none is due). Use an authorized operator session or a [scoped monitoring read key](/docs/read-api#scoped-read-keys). The OpenAPI document is `/api/v1/openapi.json`.

## ICMP ping

Choose **ICMP ping** to check public IPv4 or IPv6 reachability from assigned private Node runners. Enter a host, address family, 1–5 echo requests, maximum packet loss (0–100%) and maximum round-trip time (1–10,000 ms). At least one reply is required even with a 100% loss allowance. The maximum RTT threshold applies to the slowest reply, not an average that could hide a slow packet. Each location retains its numeric address, sent/received counts, loss, and minimum/mean/maximum RTT in immutable scheduled evidence.

Checks run every 30 seconds or slower. The 8–10 second execution limit includes resolution and the bounded native sample; a cancelled or incomplete sample cannot pass. Native ping runs without a shell at its fixed system path on Linux/macOS, with numeric output and no inherited credentials. Install the operating system's ping package and grant its normal ICMP permission on the runner host. A missing executable, missing privilege, unsupported platform or malformed output is **Unknown**, with the reason retained. Cloudflare Workers cannot perform ICMP and cannot be assigned these checks.

No echo replies means a target failure with **ICMP unreachable or filtered** wording: it cannot distinguish a dead host from an ICMP firewall. HTTP success is never substituted for ping. All DNS answers must be safe public addresses before selecting and pinning the requested family; private or mixed answers are refused. Independent-vantage confirmation, retries, maintenance, pause and recovery retain the same rules as other monitor types. Stopping a probe leaves missing/expired coverage Unknown. Public ping is separate from private-network grants.


## Failure snapshots

Open an HTTP or keyword monitor’s **Failure snapshots** section to inspect a failed response. **Load failure snapshots** refreshes a fixed selection of 20 records; **Older snapshots** pages through the rest. The incident’s **Incident evidence** section can load the snapshots from its confirming run and subsequent failures. Notes and follow-up and the incident JSON retain their own activity and per-location evidence alongside these diagnostics.

Each snapshot names the immutable revision, attempt, location and capture time, the final request method and redacted URL, redirect chain, request header names, bounded response headers, elapsed time and the first 16 KiB of response text. Text is escaped; HTML and scripts never run. Query values are masked. Request values stay masked unless the owner names a safe header. Content-type, content-length, server and retry-after response values can remain; other response values stay masked unless named safe. Authorization, cookie, token, API-key and password headers cannot be marked safe. Known request secrets always win over safe-value exceptions, including numeric HTML entities and values split across markup. Built-in masks cover authorization, cookie and common credential patterns, email addresses unless explicitly allowed, and Luhn-valid card numbers. Known local request credentials and the owner’s literal masks are removed before capture. Unknown secrets with no recognizable pattern require a literal mask. An unavailable capture is explicitly labelled and never changes the check result.

**Retention and redaction** sets 1–365 days (90 by default) and up to 20 literal masks of 128 characters each. Adding masks also scrubs retained snapshots in the same guarded transaction. Shortening retention shortens existing expiry; increasing it does not resurrect or extend already captured records. Expired snapshots are unavailable to reads and new archives immediately, and Cron removes their stored text. Settings and mask literals stay local; archives carry only the already redacted snapshots and original expiry.

**Download selection as JSON** exports the displayed selection. Full archives retain snapshots as inactive history. **Erase retained snapshots** returns a receipt and fences old copies when the later erasure journal accompanies restore. Erasing the monitor also erases its snapshots and settings, with receipt counts. Previously downloaded files remain outside local custody. Owners manage settings, erasure and complete exports. **Team evidence access** grants an existing active member read-only access to this monitor at the displayed evidence link. It grants no monitor controls, secret access, comments, other monitors or workspace exports. Revoking the grant or the native session blocks later reads immediately. The panel sends native member invitations. After the member accepts, refresh the list, grant evidence access and share the read-only link. Runner authority and metrics keys cannot read snapshots. Snapshot text never enters alerts or observation rows and never changes monitoring state or availability.

### Redacted page screenshots and safe values

Enable **Capture a redacted failure page screenshot** in **Retention and redaction**. An assigned private Node runner with the pinned browser renders the already received excerpt after inert parsing and redaction, without another request to the target. Scripts, styles, forms, media and all browser network requests are blocked. The 1000 × 700 PNG is bounded to 64 KiB and the complete snapshot to 120 KiB; text remains bounded to the first 16 KiB. A missing browser, cancelled capture or safety/size limit is shown as unavailable without hiding the failed check. A hosted Worker cannot launch that browser: assign a private runner for screenshots; its socket/route limitations remain explicit.

Safe request/response header names and **Allow email addresses** apply to future captures. Known request secrets and literal masks are still removed. Previously masked values cannot be recovered. Changing masks or safe-value policy also discards existing screenshots because stored pixels cannot be masked again. Retention changes preserve existing captures only until their original expiry, or a shorter selected expiry.

PNG data is authenticated-encrypted under the installation secret, bound to the attempt, monitor and capture time. A custody error leaves text and the check result visible, labels the screenshot unavailable and refuses an archive that would lose it. Restore re-encrypts under the receiving installation’s own secret; evidence grants and capture settings never travel.

The incident’s **Download complete incident report** includes its cause, activity, per-location results and every retained snapshot, rather than only the displayed 20. It refuses explicitly above 10,000 snapshots or 2 MiB; use paged selections for larger data. Original verdicts, incident thresholds, availability and alert bodies stay unchanged. A runner predating snapshot support can still submit its original immutable evidence; absence is displayed, never interpreted as success.

### Connection diagnostics

HTTP and keyword failures show the final exchange’s measured DNS lookup, TCP connection, TLS handshake and time to response headers beside the original check duration. A missing measurement says **Unavailable**. Cloudflare’s fetch transport exposes DNS and header timing, but no direct TCP/TLS timing or route tool. Diagnostics never decide health or clear an incident.

On a private Node runner, a timeout, refused/reset connection, DNS or TLS failure also attempts a numeric traceroute to the address already validated for that request. It sends at most one probe per hop and five hops, with a three-second hard deadline and 16 KiB tool-output bound. There is no extra DNS lookup, request credential or body. The report retains numeric hop addresses, round-trip time and one-sample loss, not native output. A nonreply is ambiguous. A missing/blocked tool, a deadline or an unsupported platform/family is labelled unavailable; private-network targets are not traced. Install the host’s traceroute package and its ordinary permission to enable that measurement.

The incident report keeps each location’s original outcome beside its diagnostic snapshot. Downloads, retention, archives and erasure use the snapshot’s existing custody. Non-HTTP attachment and real independent-location route/TLS/DNS qualification remain open under DIAG-001.

## Operate monitors through MCP

Once the company has paired Uptime and authorized the agent, use Business `app.access` with `uptime:read` and `uptime:operate` for this installation. Use the returned MCP resource and call `tools/list`. Stay within the sponsor's current role and scope. Use a fresh `idempotency_key` per change and repeat it only with identical arguments to recover a lost response.

1. Call `uptime.monitors.list` and check existing coverage. For a new public HTTP monitor, call `uptime.monitors.create` with a `definition` containing `name`, `url` and `enabled: false`. Omitting `enabled` starts checks. Use the company's approved targets, locations and external check. A single network needs an independent external check before starting.
2. Read `uptime.monitors.read` and pass its `revision` as `version` with the `id` to `uptime.monitors.update`. Put only changed top-level fields in `definition`. A supplied nested object replaces that object. If Uptime does not know a field or cannot accept a value, it saves nothing and gives the `reason`. The read view omits request details. For a scheduling change alone, use `uptime.monitors.pause` or `uptime.monitors.resume` with the ID and version.
3. Follow the company's decision. A review allows the change and records it for review. An approval holds it for the named person. Leave held work pending. On a revision conflict, reread before preparing another edit. Check the saved revision and current state after the change.
4. To watch for slow responses, set `slow` to an object such as `{"thresholdMs":2000,"mode":"consecutive","slots":2}`. Keep the threshold below the monitor's timeout. Read it back in `definition.slow`. While responses are slow, `uptime.monitors.list` and `uptime.monitors.read` keep the monitor's usual state and show `since` and `explanation` in `current.slow`. Otherwise `current.slow` is null. Oncall and Lamp destinations do not take [Slow notices](/docs/slow-responses). A certificate or domain registration that is about to expire is still healthy: while its warning is open, `current.expiry` gives `since`, `expiresOn` and `explanation`. It returns to null once a renewed one is observed.
5. To ask what is broken now, call `uptime.incidents.list` with no arguments. See [Ask what is broken](#ask-what-is-broken).
6. For a reported outage call `uptime.monitors.history` with `id`, inclusive `from` and exclusive `to` in UTC epoch milliseconds. Request up to 24 hours at a time. Repeat with `nextOffset` as `offset` until null. Shorten dense windows. Cite scheduled slot IDs and completion times. A late 200 cannot fill an earlier Unknown gap.
7. Use `uptime.incidents.list` with `monitorId` and those bounds. Pass an incident's `id` to `uptime.incidents.read`. Acknowledge with `uptime.incidents.acknowledge` and the incident's version. Check for scheduled passing evidence and the matching recovery before reporting resolution. A manual success or acknowledgment cannot close an outage.
8. Before planned work, call `uptime.maintenance.preview` with `monitorIds` and one `window`, such as `{"id":"db-upgrade","name":"Database upgrade","timeZone":"UTC","mode":"suppress","startsAt":"2027-02-03T13:00:00Z","endsAt":"2027-02-03T14:00:00Z"}`. Use `suppress` to keep checking without opening new incidents, or `pause` to stop checks too. An incident that is already open goes on under `suppress` and can recover; under `pause` nothing can show that it recovered. For a weekly window replace both times with `"weekly":{"weekdays":[0],"localTime":"02:00","durationMinutes":60,"fromDate":"2027-02-07","untilDate":"2027-03-28"}`, where 0 is Sunday. A refused window gives the `reason`. Send the same `window` and the returned `digest` to `uptime.maintenance.update`, then confirm with `uptime.maintenance.read`. If the work takes longer, call `uptime.maintenance.move_end` with `monitorIds` and `windowId`, the `endsAt` you read as `currentEndsAt`, and the new `endsAt`. The window stays quiet throughout. `uptime.maintenance.read` gives each window's `monitorIds`, which must all be named, and its `endMoves`: who moved the end, when, and from what to what. `revision_conflict` means the window changed since you read it: read it again and decide from its present end. Any agent that may plan maintenance can set a later end. An earlier end, which must still be ahead, works for windows this agent planned. A window that is over is refused: plan a new one. For one longer occurrence of a weekly window, plan a one-time window that starts before the occurrence ends. To cancel a window or end it now, call `uptime.maintenance.cancel` with `monitorIds` and `windowId`. It takes only windows this agent planned; another agent's or a person's is refused with the `reason`. To move a window's start, cancel it and apply a new one. A target that is still failing when the window ends or is cancelled opens an incident after the usual confirmation.
9. To change who is alerted, read `uptime.routes.read`, then preview and update the `route`: `{"scope":"monitor","mode":"selected","destinationIds":["…"],"expectedRevision":0}`. Destination IDs are in `recipients`; the revision is that scope's in `policies`. `unheard` in these answers says in which hours of the week an outage would tell nobody, and is null when somebody always hears. Pass it on to the owner; it never refuses a save. `uptime.monitors.list` and `uptime.monitors.read` give it for every check whose route already exists, unless this connection may not read alert routes. If a route is refused, nothing is saved and `reason` says what to correct.
10. To report on a period call `uptime.reports.read` with `period` (`24h`, `7d`, `30d` or `90d`, ending now; `mtd`, `qtd`, `ytd` or `last-month` by the calendar), or with `from` and `to` in UTC epoch milliseconds for an exact range such as a working week. It gives availability, downtime, maintenance, slow time and each incident with its cause. Response times come as one point per hour up to a day and one per day beyond it; `latency.statistics` still counts every sample. Time before a check existed is Unknown and is not in the availability figure.
11. Before the company leaves another monitoring service, call `uptime.dry_runs.run` with the period and that service's outages. It says what Uptime would have done about each one and tells no one. See [before you switch](/docs/migrating-pingdom#see-what-uptime-would-have-done-before-you-switch).

For retained attempts across all dates, omit both time bounds on `uptime.monitors.history`. Pages include manual checks, newest first, up to 200 rows. Pass the returned `nextCursor` as `cursor` with the same ID until null. Use the same paging convention separately for monitors, redacted definitions, revisions and incidents, up to 100 entries per page. A cursor carries no authority. Respect Stop, access changes and expiry on every request.

### Database space in the monitor list

For a workspace-wide owner agent, `uptime.monitors.list` can include `storageWarning`. Read its `title`, `evidence`, `effect` and `action`. The plan is unknown. `freeLimitDate` and `paidLimitDate` are UTC dates for limits at risk. A null date gives no prediction. `from` and `asOf` are UTC milliseconds for the measured interval, with `startBytes`, `databaseBytes`, `samples` and net `bytesPerDay`. A stale warning describes an earlier reading. A missing warning cannot establish spare space. If writes fail, checks, results and alerts can be lost and the agent listing itself may fail. See [storage growth and recovery](/docs/data).

### When an agent asks for approval

Open the request on **Agents** or follow its link from **Today**. For example, **Start watching a page or service** shows the address, how often to check it and how long to wait for an answer when the agent supplied those settings. **Checks every 5 minutes** means `intervalMs: 300000`. Other settings can appear under their original names. Check the target and every value before approving. The owner’s answer can start work immediately.

Resolve waiting requests before switching versions. If the wording changed, an old request can end on Today and Uptime can refuse its approval because the saved summary differs. Check the result and the monitor first. Only ask again with a new key if you know the action did not run and still want it.

On MCP `2026-07-28`, the first request still returns `input_required` and offers a link to clients that support URL elicitation. While it waits, repeat the same call with its own `requestState` and you get `approval_required` with the link and the same handle in `_meta["com.runeditrun/approval"]`. Give the owner the link. A client’s acceptance cannot approve the request. Wait for the person and retain the same key. Business on `2025-11-25` still gets `approval_required` from the first call.

### What the answer to a new monitor says

The answer to `uptime.monitors.create` adds what the saved check itself does not show:

- `watchedFrom` names the locations and the host of the external check. `chosen` is `built_in_default` when nobody chose that page. The owner can choose one in **Settings › General**, or the monitor can have its own `canaryUrl`. Each entry in `locations` names in `externalCheck` the page that location asks, or null. `uptime.monitors.read` gives the same to an agent that may change the monitor, and `uptime.monitors.update` answers with it. To change the page, send only `{"canaryUrl":"https://status.example.net/ok"}`; to give up the monitor's own page, send `{"canaryUrl":null}`, and a monitor on one network then uses the page in Settings. A location that was given a page of its own, different from the others, keeps it: name it in `assignments` to change it.
- `alerts.reaches` lists the destinations that would get an outage alert now, and `alerts.notReady` the others with the reason. A caller who may not read alert routes gets `known: false`.
- `warnings` says when nobody would hear about an outage, when only Lamp would, and when Lamp still needs a component for the monitor. Each one names the next step.

### Ask what is broken

Call `uptime.incidents.list` with no arguments. The answer covers every monitor the grant can see:

- `schedule` says whether Uptime itself is running. `state` is `running`, `failing` (`failing` names each part and since when) or `stopped`. `lastRunAt` and `lastCompleteRunAt` give the last run and the last one in which everything worked. While checks do not run, a result older than its own interval reads Unknown. `gaps` lists the last times no scheduled run came, up to five of the past seven days, each with `from`, `to` and `cause`: `update` when an update of Uptime explains it, else `unknown`. That time counts as Unknown, never as up. While runs stand still after an update, `resumesBy` is the time from which the update no longer explains it.
- `items` lists each open incident with its `id`, monitor `name`, `startedAt`, `status` and `version`. `current` gives the monitor's state now, the `reason` for it and any open Slow event. Every incident tool takes this `id`. The incident's `key` and `recoveryId` work there too, and `uptime.evidence.read` takes any of them.
- `notices` summarizes recorded deliveries for each open incident. `reached` is `yes` if at least one contact is marked accepted, `maybe` if delivery is uncertain, `no` if no acceptance is recorded, or `none` if there is no trigger job on record. Human receipt remains unknown. Report `no` or `maybe` first. `waiting` lists pending notices with `tells` (`down` or `recovered`), `channel`, `since`, `tries`, `reason`, `mayHaveArrived` and `nextTryAt`. Only the unscoped owner's agent gets the contact label in `destination`. For closed incidents and individual deliveries, [review the incident without sending anything](/docs/notifications#review-an-incident-without-sending-anything).
- `lamp` lists the notice Lamp opened for the incident as `incidentId`. `oncall` lists the `receiptId` Oncall gave the alert and the alert's `key`. An empty list means Uptime holds no such answer. Only the agent of an owner who covers the whole workspace gets these two fields.
- `lampRefused` gives the status and time of a refusal when Uptime can match the recorded endpoint to the configured Lamp intake. After an address change, the rejection can remain in the delivery history without this field. HTTP 400 alone cannot identify a missing mapping. Check the mapping in Lamp before changing it.
- `recovered` lists the incidents that passing checks ended in the last 24 hours, the latest first, apart from what is open. Each has its monitor `name`, `startedAt`, `endedAt` and `durationSeconds`, its length. An incident that a pause closed is not among them. `moreRecovered` is true when there are more than `limit`, which is 50 unless you give one; read the period with `from` for the rest.
- `reason` on each incident says what confirmed it, such as `local-a: HTTP 503.`, and stays after recovery.
- `withoutIncident` lists other running monitors that are Failing, Degraded, Recovering, Unknown or Slow, with the reason. `moreWithoutIncident` is true when there are more than 50. Paused monitors and planned maintenance are left out.
- `expiring` lists running certificate and domain monitors with an open expiry warning. Such a monitor reads Healthy until the day it fails. Each has `expiresOn`, the `explanation` and `delivery`: `contacts` the warning was meant for, how many `accepted` it, and how many are still `waiting`. With `contacts` at 0, or nothing accepted or waiting, nobody was told. `moreExpiring` is true when there are more than 50. The same is in `current.expiry` in `uptime.monitors.list`, and the owner sees the date and whether the warning was sent in the list of monitors.

Pausing a monitor closes its open incident with `closedReason: "monitor_paused"`. It never counts as recovered. Nobody is told at the pause and repeat reminders stop. The alert of the outage itself still arrives: one already queued is sent, and a fallback contact is still tried while nobody has accepted it. Only an email that the mail provider did not take before the pause is not offered again; the fallback contact is told at the deadline. Once you resume the monitor and it passes, those who were told of the outage or may have been told by email, a connected Lamp or Oncall among them, get the recovery. If it still fails, a new incident opens. Removing a monitor removes its incidents and tells nobody, so close a Lamp or Oncall notice there yourself. A pause made before version 0.5.95 left its incident open: the scheduled run of the next full hour (UTC) after the update closes it in the same way, dated at the pause.

`uptime.monitors.read` also gives `check` to an agent that may change the monitor: the `address` checked now and its `assertions`. Read it before you replace either. `check.redacted` names what is hidden, such as query values; never send `[redacted]` back.

Add `monitorId` for one monitor. Add `from`, `to` or both for the incidents that overlap a period, including restored history. `to` cannot be later than Uptime's clock. Leave it out to read up to now.

`uptime.monitors.list` and `uptime.monitors.read` give the same `current.reason`. For each location, `current.coverage.locations` has `externalCheck`: whether its external check passed, failed, is stale or is missing, with the HTTP status or connection error. `uptime.monitors.history` shows the external check of each attempt. A scoped monitoring key gets the state without these reasons.

To record why an incident happened, call `uptime.incidents.root_cause` with its `id`, `rootCause.version` from `uptime.incidents.read`, a `category_id` from `rootCauseCategories` or null, and `text`. It replaces the saved root cause and changes neither the incident's state nor its availability figures.

### Rename a running monitor through MCP

Read the current revision, then call `uptime.monitors.update` with the monitor ID, that revision in both `version` and `expected_revision`, a fresh idempotency key and only the new name in `definition`. For example, use `{"name":"Checkout availability"}`. Keep the company’s usual review or approval process. The change is `live` and existing credential and private grant protections still apply. With Business consent, an authorized sponsor can delegate this edit without personal step-up.

The new revision records who changed the label. Scheduled and pending checks continue under the same operational revision, assignments and dispatch authority. History can therefore show an earlier revision for a check that finished after the rename. Heartbeat URLs and tokens keep working. To undo, read the latest version and submit the previous name alone with a new key.

Any other field, even one copied unchanged from the read view, makes this a definition edit. Use the normal approval and proof process for those edits. Never copy redacted settings back into a request.

### Browser flows through MCP

Use `uptime.monitors.create` with `type: "flow"` and `enabled: false` in the [definition](/docs/browser-flows). An agent sponsored by an authorized owner or admin can use the company’s standing authority to save and revise an ordinary, credential-free public flow while paused. Ordinary paused saves are `standard`. They consume no active slot, run no check and give no permission to start later. Company policy can still require review or approval, or block the save.

To rewrite a running flow under standing authority, first call `uptime.monitors.pause` with its ID and current version. A pause alone is a `live` change and can use the same standing authority. For a running flow the same applies to an update containing only `{"enabled":false}`. The response confirms the scheduling change and reports `inFlight` as `unknown`. A check already handed to a runner may still finish. Treat its outcome as unknown until evidence arrives. Read the new revision before editing.

Enabling a flow (including omitting `enabled` on creation), resuming one, changing monitor type to a flow or rewriting a running flow needs a fresh native step-up proof for that agent, tool and exact arguments (`proof_reference`). Apart from the running name-only edit above, this also applies to sensitive flows, including private or synthetic targets, local hostnames in any step or external check, credential fills, setup or teardown fixtures, imported source and slow-notice settings. Uptime checks the saved revision as well as the proposed one, even if you remove a credential. Company approval and personal step-up are separate. To pause and rewrite a running flow in one update, you need both live authority and fresh personal proof. The console's verification requirements are unchanged. For a saved monitor the refusal's `handoff` opens its page, where the person can make the change themselves instead.

Keep the approved definition. To restore earlier steps, use `uptime.monitors.update` with the current version, the complete earlier `flow` object and `enabled: false`. Check the new revision before requesting a separate resume. Agent reads redact the steps. Installation archive restore and file apply stay with their authorized native operators.

`uptime.monitors.list` and `uptime.monitors.read` return `flowUsage` for each visible flow. `active` shows whether it occupies one of the installation’s five enabled slots (`activeLimit`). `recordedAttempts` and `recordedDurationMs` cover reported flow attempts on the operational revision for checks due in the last 24 hours. A running rename keeps those totals. List pages can omit monitors outside your grant. An `active_flow_limit` refusal leaves the revision unchanged. Keep it paused until capacity is available. `uptime.checks.run` also requires an enabled flow and a reporting location. For any paused monitor it answers `monitor_paused` with the `reason`.

## Disposable checks for an incident drill

Use the paired installation's Business manager. Call Business `app.access` with `{"seed":"uptime","installation_id":"<paired installation>","scopes":["uptime:read","uptime:operate"]}`. Send the returned bearer to the returned `resource` with MCP `tools/call`. Business verifies the connected computer and its standing setup authority. Uptime requires an active workspace-wide native owner as sponsor for creator-managed checks and applies the signed company policy to each action. Generate an `idempotency_key` for each mutation and reuse it with identical arguments if its response is lost.

**Renewal and disconnect.** Cleanup requires the same issuer, installation, origin, native owner, agent, client and consent. A renewed bearer may have a new JTI. A new consent needs its own grant: it can read the earlier monitor but cannot remove it. Renewal-dependent drills require an issuer and broker qualified together with the installed Uptime version. Earlier issuers issued a different consent on each exchange. Disconnect or Business-wide Revoke stops new exchanges in its scope. An issued bearer follows signed expiry unless a signed revocation reaches Uptime. Check the issuer's actual expiry. Uptime advertises its maximum in `bearer_max_lifetime_seconds` at `/.well-known/oauth-protected-resource`. It accepts at most one day. Bearers longer than 15 minutes must also have been issued more than 30 seconds after the current policy was adopted. A newer policy ends their use. Native agent Revoke at Uptime also stops use of the grant and receipt.

1. Call `uptime.monitors.create` with `lifecycle: "creator_managed"` and a `definition` containing `name` and `url`. This creates a paused public HTTP monitor and returns its `id` and `revision`. `enabled` may be `false` or left out. For a drill, also supply the assigned probe, HTTP success assertion and failure/recovery thresholds. The creation decision has classes `access` and `destructive` because it grants the creator the ability to remove this check's history. Ordinary creation, naming, tagging, editing and archive restore cannot confer that grant.
2. Make this route edit with the same consent that created the monitor. You can then still remove the monitor, also when the edit was reviewed or approved. After an edit under another consent, or by a person, only a workspace owner can remove it. `uptime.monitors.dispose` then answers `owner_removal_required` with the `reason`. While the monitor is paused, call `uptime.routes.read` with its `id` and take the revision of the **monitor** policy in `policies`. Call `uptime.routes.preview` with the same `id` and the following `route` object, substituting that revision for `0`.

   ```json
   {"scope":"monitor","mode":"selected","destinationIds":[],"teamIds":[],"fallback":{"destinationIds":[],"deadlineSeconds":120},"expectedRevision":0}
   ```

   Check that `affected` contains only the disposable ID, with no selected recipients. Call `uptime.routes.update` with the identical `id` and `route` plus the preview's `digest`. Read the route again. Require effective scope `monitor`, mode `selected`, empty destination, team and fallback lists, and `readyCount: 0`. An inherited route can gain recipients later. Leave the check paused if the update is held, refused or stale. The update uses the existing live, external and access policy. This isolates incident notifications for this check. Coordinate changes to its route for the duration of the drill.
3. A scheduled drill needs a controllable target and an available assigned check location. For one-location failure confirmation, the independent external check must pass in the same slot. The local proof used an enrolled, polling runner, a loopback TLS fixture behind the test network edge and separate target and canary hostnames. Enrolling a new runner through Uptime's native owner interface requires a fresh second factor. A previously enrolled polling runner can be reused. The signed company policy must also admit its scheduled dispatch. The manager needs separate control of the drill target to produce the failed and recovered responses. A manual run cannot advance the incident thresholds.
4. Call `uptime.monitors.resume` with the `id` and current monitor `version` (its revision). Make the synthetic target return a failing response. Wait for scheduled checks to meet `confirmSlots`. Read `uptime.monitors.history {id}` for the failed observation and `uptime.monitors.read {id}` for `Failing`. Get the incident ID from `uptime.reports.read {id, period: "24h"}` in `incidents[].id`. Call `uptime.incidents.read` with that incident ID and verify `machineState: "open"` and a `confirmation` timeline entry.
5. While the same monitor is still enabled, restore the target's passing response. Wait for the required `recoverSlots` consecutive scheduled passes. In the local drill, one scheduled HTTP 503 opened the incident and a later scheduled HTTP 200 recovered it. The history showed both slots, the monitor read `Healthy`, and the same incident read `machineState: "recovered"` with an `endedAt` timestamp and a `recovery` entry after `confirmation`. Record that evidence before cleanup.
6. Call `uptime.monitors.pause` with the ID and current monitor version. Pass the returned revision as `version` to `uptime.monitors.dispose` with the same ID and consent. If the answer is `owner_removal_required`, the monitor is still there: give its name and the `reason` to a workspace owner. On success it returns `{id, removed: true, receiptId, receipt: {id, entityKind, counts, completedAt}}`. Replay the identical cleanup arguments and key to retrieve the same receipt under current authorization. Verify that a subsequent `uptime.monitors.read` returns `not_found` and the ID is absent from `uptime.monitors.list`.

Do not record a root cause on the drill's incident. Uptime then refuses disposal, because the incident holds someone's account.

Pausing or removing a failing monitor does not generate recovery; a pause closes the open incident as `monitor_paused`. In a second isolated drill, disposal while running returned `pause_required`. After pausing, the monitor read `Paused`. Disposal then removed the monitor and incident. The erasure receipt counted only the trigger. The recovered drill's receipt counted both the trigger and recovery. Both routes produced zero delivery jobs.

The receipt records the erasure ID, per-table counts and completion time committed with the audit. Retry the original call with the same idempotency key and arguments. Uptime checks current policy and creator authority to recover the result, including after a Worker restart. The door retains completed outcomes for 30 days. The local witness and native erasure receipt can outlive that window. A witness confers no new call or restoration authority.

Another consent's or person's edit, route edit or manual check puts erasure in owner custody. So does any incoming dependency, delivery, report or import attachment. An associated completed export remains the owner’s authorized download until it is withdrawn. A partial or unreadable transfer also requires owner review. A workspace owner can use the native erasure interface with the current monitor name and fresh second factor. The agent erasure action additionally checks its session-bound native proof and any required named approval. Owner erasure of an attached source may retire its whole import namespace and withdraw local transfer handles.

Keep a D1 restore point before upgrading. On same-D1 v0.5.55 put-back, keep the additional tables. Surviving grants and completed witnesses stay dormant. Roll-forward restores eligibility under current policy. Code rollback cannot reverse completed erasure. v0.5.55 treats the added local tables as unknown even when empty and cannot export or restore a product archive on that database. Deleting the tables discards ownership evidence, which a product archive omits.

### Policy and independent verification

Ordinary `uptime.monitors.create` keeps its native risk classification. For example, a paused ordinary check was allowed while a destructive-class block refused creator-managed creation and owned disposal. A named approval rule held both operations without altering inventory. An existing monitor has no creator-cleanup grant. If a second consent or native operator edits an owned monitor, its revision history is shared and disposal is refused. Another monitor depending on it, a foreign route edit, or retained human incident work also requires ordinary erasure. For wider removal use `uptime.privacy.erase {id, confirmation, idempotency_key}`, with the current monitor name as confirmation. A signed-in owner obtains the matching fresh proof at `/agents/native-proof`. The MCP call supplies it as `_meta["com.runeditrun/native-proof"]`. With a destructive approval rule the request then appears in Uptime's named approval queue. The named sponsor approved an owned cleanup through the native queue; replay returned its one receipt. Rejecting the wider request preserved the ordinary monitor. The manager cannot approve it using its Business bearer.

The cross-application test exercised Business pairing, owner verification, signed policy delivery and both approval and refusal through the manager’s MCP connection. An enrolled synthetic runner supplied the scheduled failure and recovery observations.

The seed-side revocation and the still-failing pause/removal control run under Uptime's normal Node version with `node tests/agent-disposable-monitors.mjs`.
