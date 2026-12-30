Use the versioned `/api/v1` reads to inspect the same immutable monitoring figures shown in the console. A live Base session uses the edition role and monitor scope. A `monitoring:read` key gives a separate script read access within its saved monitor or tag selection. Owner/admin and explicitly assigned editor, responder and read-only members may use permitted reads; service/team scopes restrict individual monitor reads and refuse unfiltered workspace lists. Incident reads use the same monitor permission. Keep session cookies and keys in a server-side environment variable.

The OpenAPI description at `/api/v1/openapi.json` is public and contains no installation data. Private reads send `Cache-Control: no-store`. Signed-out or revoked sessions, expired or revoked keys and keys whose issuing operator no longer holds the saved authority cannot read monitoring records.

## Scoped read keys

The Base owner creates a key with `POST /api/credentials`, after verifying a second factor within the previous five minutes. Supply a name, exactly `monitoring:read`, an explicit future `expiresAt` in epoch milliseconds and a resource selection. Creation returns the random token once. `GET /api/credentials` lists safe metadata and last allowed use; `DELETE /api/credentials/{id}` revokes it immediately. These management doors use the owner's native session, rather than a read key.

A selection with monitor IDs only admits those IDs. Tags only admit monitors with any listed current tag. When both lists are nonempty, a monitor must match an ID **and** a tag. Two empty selection lists grant no monitor access. An explicit workspace selection uses `{"mode":"workspace","monitorIds":[],"tags":[]}`. Every selection also stays within the issuer's live service/team authority. Reads outside it return the same 404 as a missing resource, including an explicit bulk selection; lists and totals contain only authorized monitors.

In **Settings › People › Security and keys**, choose **Create a monitoring or CI key** and select **Monitoring read**, the monitors or tags to allow, and a future expiry. Uptime asks for a fresh second factor when needed.

To check a tag-scoped key, compare a tagged monitor with an untagged one. Give the untagged monitor a target on a different site from the **External check URL** in **Settings › General**. If the external check is `https://example.com/`, use `https://www.iana.org/` for the untagged target. The key's monitor list should contain only the tagged monitor.

For the CLI, use [Second factors](/docs/mfa) to get a native session in `UPTIME_ACCESS_COOKIE` and verify it. Set `UPTIME_ORIGIN` to the app address without a path, such as the address printed as `RER_READY` locally. From the installed checkout, run this example in a private directory to create `key-specification.json` with a one-day expiry. Replace `journey` with a tag on the monitors you want to read.

```sh
(
  umask 077
  expires_at=$((($(date +%s) + 86400) * 1000))
  cat > key-specification.json <<EOF
{
  "name": "Journey read",
  "scopes": ["monitoring:read"],
  "expiresAt": $expires_at,
  "resources": {
    "mode": "selection",
    "monitorIds": [],
    "tags": ["journey"]
  }
}
EOF
)
```

Create the key with the file as input. To manage keys later, list them and use the returned credential ID for revocation.

```sh
rer run --script scripts/api-keys.mjs --origin "$UPTIME_ORIGIN" create < key-specification.json
rer run --script scripts/api-keys.mjs --origin "$UPTIME_ORIGIN" list
rer run --script scripts/api-keys.mjs --origin "$UPTIME_ORIGIN" revoke --id CREDENTIAL_ID
```

Select **Copy key** in the console, or take the token from CLI creation output.
In Bash or Zsh, set `UPTIME_ORIGIN` to your app address, then run this line,
paste the key at the hidden input and press Enter:

```sh
read -rs UPTIME_READ_TOKEN
```

Read the selected monitors and clear the key from the terminal variable:

```sh
printf 'Authorization: Bearer %s\n' "$UPTIME_READ_TOKEN" |
  curl --fail --silent --show-error --header @- "$UPTIME_ORIGIN/api/v1/monitors"
unset UPTIME_READ_TOKEN
```

Keep any key used by a service in private server configuration. The same header
works on versioned monitoring GET/HEAD requests, including scoped reports and metrics. Each allowed request rechecks expiry, revocation and the issuer's live Base and edition authority. `RateLimit`, `RateLimit-Policy` and 429 `Retry-After` describe the key's separate request budget. Key metadata records the last allowed use. Bearer mutations and other private product doors are refused before token-use or product writes. Existing `metrics:read` keys retain their separate metrics-only scope. Settings provides owner key creation, safe metadata and revocation, with fresh second-factor step-up. Delegated issuance remains unavailable.

## Monitors and current coverage

`GET /api/v1/monitors?limit=50&tag=production` returns `items`, `nextCursor`, `limit` and `generatedAt`. Each item includes its ID, name, kind, revision, enabled setting and tags, plus current textual state, last scheduled check time and fixed selected-location coverage. Missing or stale evidence stays Unknown. Monitor summaries contain no request credentials or target URL.

The maximum page size is 100. Monitors are ordered by ID; pass the returned `nextCursor` as `cursor` for the next page. `GET /api/v1/monitors/{id}` reads one summary and returns 404 when it does not exist. Reads do not create observations or advance scheduled confirmation.

## Uptime across monitors

`GET /api/v1/uptime?period=7d&timeZone=America/Chicago` reads availability for the installation. Add `monitor=id1,id2` to select up to 500 distinct monitor IDs, or `tag=production` to select a current tag. A missing requested monitor refuses the whole selection with 404; it never returns a silently shortened success.

The response includes each monitor's exact report availability, SLA target/result when requested, incident count and downtime, Slow time and denominator policy. Its `seconds` fields include observed, up, down, Unknown, paused, maintenance and Slow time. Uptime means Healthy time divided by observed scheduled time. Unknown, paused and maintenance time are visible outside that denominator. Slow time is separate from outage time.

Use `Accept: text/csv` or `format=csv` for the same bulk figures as CSV. Monitor names beginning with spreadsheet formula characters are escaped in CSV. JSON retains the original values.

## Calendar periods and time zones

Uptime and per-monitor reports accept `24h`, `7d`, `30d`, `90d`, `mtd` (month to date), `qtd` (quarter to date), `ytd` (year to date) and `last-month`, or a custom `from` and `to`. The default is the owner-selected notification time zone. Set an IANA `timeZone`, such as `America/Chicago` or `America/New_York`. The console's **Period report** offers the same periods.

Calendar periods begin at the first instant of the selected local calendar date. A daylight-saving change affects the elapsed seconds: a local fall-back day can contain 25 hours. To-date periods end at the generated snapshot's clock; last month ends at the start of the current local month. Custom ranges are inclusive at `from` and exclusive at `to`. An ambiguous or nonexistent custom wall time requires an explicit UTC offset.

`GET /api/v1/monitors/{id}/uptime` and `/report` share the console's calculations and CSV/JSON/PDF exports. Request a larger response-time `bucket`, such as `1d`, when generating a long calendar report. More than 10,000 response-time points is an explicit error, never truncation. `/response-times` supports raw, `1m`, `5m`, `1h` and `1d` resolutions, optional location selection and ranges of at most 90 days. Missing samples are never zero-filled.

### Longest Unknown interval

The per-monitor `/report` and `/uptime` JSON and **Download JSON snapshot** add an optional top-level `longestUnknown` alongside the existing `availability.unknownMs` total. For full-period native availability, it gives the longest continuous gap in scheduled coverage after excluding pauses and maintenance. The earliest gap wins a tie. The interval is clipped to the request, with inclusive `from` and exclusive `to` in Unix epoch milliseconds and `durationMs` equal to `to - from`. For example, two 30-second gaps can give `unknownMs: 60000` and `"longestUnknown": {"from": 1773046830000, "to": 1773046860000, "durationMs": 30000}`.

A measured period with no gap returns `null`. Treat an absent field as unavailable. Older snapshots lack it. A report omits it if the gaps cannot be reconciled with the total or if `sourceSelection` identifies a segment with its own coverage. Imported history alongside a native report never fills native gaps. The schema stays at version 1. Readers can ignore the new field, but strict readers that reject additional properties must allow it. CSV and PDF retain their existing totals.

### Response-time rows in period reports

Use the same monitor, period, zone, location and resolution when comparing [a monitor report](/docs/monitors#period-reports-and-v1-reads) with a download. JSON and CSV timestamps are Unix epoch milliseconds. A completion at the report start counts. One exactly at the end belongs to the next period.

Each location contributes its final target response from a complete, valid scheduled check. A required external check can finish later, even after the period ends. It validates the slot without adding a sample or moving the start of coverage. Coverage starts when the last selected target finishes, even if you filter response times to one location.

For the same check details as the console, add `checks=1` to a per-monitor `/response-times`, `/report` or `/uptime` request. This option applies to native scheduled evidence. A `/response-times` request for imported UptimeRobot samples cannot include it. Omitting it keeps the existing format.

- The latency object and each grouped point include `results`. The counts `passed`, `failed` and `unknown` add up to the sample count. `timeouts` is the subset of failures with a recorded timeout. A missing sample contributes to none of these counts. Percentiles and maximum still use all eligible samples.
- `results.slowestPass` gives `durationMs`, completion time `at`, `slotId`, `revision`, probe ID `location` and the recorded `locationLabel` when available. The earliest completion wins a tie, then probe ID and slot ID. With no recorded pass, this field is `null`.
- At `bucket=raw`, match each point's `location` with its `check.slotId` and `check.revision`. The check also gives the zero-based `attempt` (the console counts from one), `outcome` (`pass` or `target_failure`), HTTP `status` and `timeoutRecorded`. Unavailable details are `null`. A failed peer or an earlier retry can affect scheduled coverage even when this attempt passed.
- CSV keeps the numeric rows. Match `latency_check` rows by completion and probe for raw data, or `latency_results` and `latency_slowest_pass` by UTC bucket for grouped data. The latter names the passing probe and gives its actual `completedAt` in milliseconds. `assignedLocation` is the label saved with that check.

For unchanged evidence, add sample counts and observed milliseconds across adjacent periods. A late result can change an earlier report when you run it again. A bucket can straddle the split, so its row can appear in both reports. Recompute percentiles from the combined samples and uptime from the total healthy and observed milliseconds.

| View | How to read a response-time row |
| --- | --- |
| JSON | For `1m`, `5m`, `1h` and `1d`, `latency.series[].at` identifies the fixed UTC bucket. The included interval starts at the later of `at` and `period.from`. It ends just before the row's `to`, which is already limited to `period.to`. |
| Monitor report CSV | Each `latency_series` metric keeps that bucket's `at`. Match it to `value` in the `latency_window` row for the same monitor and location. The window's `at` and `ended_at` are the included start and exclusive end. For older files use the later of `from` and `at` through `ended_at` exclusive. |
| Chart, table and PDF | The local interval shows the portion in the report. The UTC bucket label lets you match it to exports. Even a single sample can produce a row spanning hours. |
| Raw samples | Each row describes one completion. JSON `at` and `to` coincide, as do CSV `at` and `ended_at`. There is no bucket window. Two locations can complete at the same time. |

For example, a 09:17–10:45 UTC request at `1h` can have rows keyed by 09:00 and 10:00 UTC. They cover 43 and 45 minutes. A different request with the same bucket keys can include different samples. Sum the `count` values in `latency_series` to check the period's sample count. The period percentiles use all eligible samples across the full range. Missing intervals contribute no samples.

The console's JSON download retains the displayed snapshot. CSV and PDF are generated again for its range. Compare `generatedAt` and `monitor.revision` in JSON with the `generatedAt` and `monitorRevision` policy rows in CSV and the header in PDF. `monitor.id` in JSON is `monitor_id` in CSV. It stays the same when a monitor is renamed. The suggested CSV and PDF file name is `uptime-report-FROM-TO-ID-rREVISION-BUCKET`, with the bounds in epoch milliseconds. An incident with `endedAt` equal to `period.to` has `ongoingAtEnd: false`: it ended at the excluded end of the period. The CSV `incident_summary` rows give the native incident count and overlap, including zero.

For Uptime checks, `uptimePercent` and the SLA use `observedMs`. Both `notPassingPercent` and `unknownPercent` use `windowMs`. With one minute failing in ten observed minutes over an hour, uptime is 90% and the not-passing share of the hour is 1.67%. Compare the millisecond totals for exact reconciliation. The SLA result uses the underlying durations before percentage rounding.

## Incidents as JSON or CSV

`GET /api/v1/incidents` supports monitor, current tag, `from`, `to`, response `state` (`open`, `acknowledged`, `resolved`, `historical`) and `rootCause` category filters. Pages use stable confirmation order and a maximum `limit` of 100. Follow `nextCursor` in JSON or the `Link: <...>; rel="next"` and `X-Next-Cursor` headers. `Accept: text/csv` or `format=csv` exports exactly that page with the same filters and cursor; continue paging to get the entire selection.

An incident restored without a recovery or closing pause has source `restored Uptime history` and state `historical`. Detail shows `machineState` and `status` as `historical` and preserves the response in `sourceState`. The incident has no `endedAt` or recovery. `historyThrough` is the last saved source evaluation of that open incident, in epoch milliseconds. CSV uses `history_through` and `source_state`.

Lists, period reports and metrics count the recorded portion only. A window starting at `historyThrough` excludes the preceding interval. If no matching evaluation survives, `historyThrough` equals confirmation time. A window containing that confirmation counts one historical incident and zero duration. The availability denominator is unchanged.

Each row includes confirmation/recovery times, duration in seconds, the original machine cause, failed locations, owner, root cause and source. `/api/v1/incidents/{id}` adds private comments, edit history, activity and next-due contact follow-up. Comments and root causes never change monitoring evidence or availability.

## Moving a monitoring script

UptimeRobot uptime-ratio reads map to `/api/v1/monitors/{id}/uptime` for one monitor or `/api/v1/uptime` for a selection; response-time reads map to `/response-times`; incident/log reads map to `/api/v1/incidents` and its detail route. First map source monitor IDs to their new Uptime IDs and choose matching periods and time zones. Saved UptimeRobot history appears in the report and bulk uptime `sourceHistory` object described below. Use a scoped read key in the trusted service that supplies a dashboard, with the smallest monitor or tag selection it needs.

For an existing v2 `getMonitors` consumer requesting `custom_uptime_ratios=1-7-30`, run the native Node example from the checkout root:

```sh
rer run --script docs/examples/uptime-ratios.mjs --map monitor-map.json
```

Set `UPTIME_ORIGIN` to your installation's HTTPS origin and `UPTIME_READ_TOKEN` to an owner-issued `monitoring:read` key. The owner must complete fresh MFA before issuing it; limit the key to the local monitors in the map and give it an expiry. Keep the token in private server configuration. Do not put it in the mapping file, browser code or a query string. Local loopback HTTP is supported for development.

The map explicitly relates the old numeric source IDs to IDs obtained from the local monitor list. For example:

```json
{"4101":"local-monitor-id-1","4102":"local-monitor-id-2"}
```

Replace both local IDs with real IDs from your installation. The command uses the map to select exactly those monitors; names and list positions are never identity. It sends only the native bearer key, with no session cookie, source key or source request. It requests `24h`, `7d` and `30d`, each with `timeZone=America/Chicago` and `source=Uptime`. These preserve the requested 1-, 7- and 30-day elapsed horizons, rather than month-to-date or local-midnight periods. Each returned snapshot retains its actual inclusive `from`, exclusive `to`, time zone and generation time. For a report comparison use those exact bounds with `period=custom` on `/api/v1/monitors/{id}/report`, adding `bucket=1d` for long ranges.

Each mapped row retains native `availability` and `denominatorPolicy`. The ratio is Healthy time divided by observed scheduled time, rounded down to two decimals. Unknown, paused and maintenance milliseconds are excluded and shown separately; no observations means `uptimePercent: null`, never 100 or zero-filled success. Matching horizons do not promise matching incumbent percentages: source definitions, available history and denominator policies can differ. Provider fixture ratios are never native monitoring evidence. Imported history stays separately labeled; this example explicitly selects native Uptime figures.

The command emits one JSON result only after all three reads succeed. Revocation takes effect on the next run: a refused read prints its HTTP status to stderr, exits nonzero and emits no snapshot. There is no cached-success or session fallback. Consumers should treat this failure as unavailable data and retain any older snapshot only with its original timestamp. Actual source-account extraction, hosted qualification and delegated key issuance remain separate work.

### Role and scope limits

Live Base owners/admins and assigned member roles use the same central permission function. Base deactivation, revocation or role/version changes take effect on the next request. Service scopes match monitor services; team scopes match existing group labels. An unassigned, stale or unknown member role is denied. Scoped members use individual monitor summary, uptime, report and response-time reads; workspace lists, exports and other unfiltered workspace doors refuse. Incident detail follows the same monitor scope. Responders and editors can add comments, change their own comments and set root causes; owners/admins can also change other authors' comments. Live scoped responders or higher can take or reassign incident ownership; group acknowledgment, other follow-up and category administration remain owner-only, and incident snapshots are withheld from nonowners. This replaces the interim admin-summary exception. Read keys cannot perform incident mutations or manage members, credentials or installation archives.

## Service reports

`GET /api/v1/services/report?service=NAME&period=7d&timeZone=America/New_York` names the accessible member monitors, retains each member's full report, and sums observed monitor-time for service availability and SLA. Unknown, paused and maintenance time stay separate. Percentages and percentiles are not averaged. Monitoring keys receive only their authorized members. `format=csv` downloads matching availability rows; JSON retains per-monitor latency figures. When a member has imported history, two columns follow the original eight: `source` says in words which history each figure counts, and `cutover` gives each monitor's cutover in the report's time zone and who set it. Without imported history the file has the original eight columns only. [Scheduled reports](/docs/scheduled-reports) freezes the same figures at each recurring due instant.


## Sourced history in reports

After an [owner history import](/docs/definitions#uptimerobot-source-history-api-and-cli), per-monitor `/uptime` and `/report` JSON and each bulk `/uptime` monitor include `sourceHistory` only when source history exists. Native `availability`, SLA, incident and response-time figures keep their existing meaning. `figureSource` appears with it, on the service report too, and says in words which history the selected `availability` and SLA count (`source`) and where the cutover lies (`cutover`). The CSV `policy` rows `figureSource` and `figureCutover`, the PDF, the report page and scheduled reports carry the same words.

`sourceHistory.segments` labels each source (for example `source: UptimeRobot`) and gives covered intervals, `denominatorMs`, `upMs`, `notPassingMs` and `uptimePercent`. Source coverage is the union of imported ranges, so repeated or overlapping files do not add time twice. Each segment also gives its `blendedContribution` before the monitor's cutover. `uptimeSegment` gives observed scheduled Uptime time at or after cutover. `blended` names both sources and weights their healthy time by their separate denominators; it is always accompanied by those segments. Without a scheduled check it remains null. Source history after cutover stays visible and contributes no blended time.

`sourceIncidents` is a separate labeled list beside native incidents, with original timestamps, exact `durationSeconds` (null for an unresolved incident), period overlap, source-stated duration, source author, comments and root cause. `sourceResponseTimes` retains source millisecond samples separately from native latency. The `/response-times` JSON door also returns them as labeled `sourceSamples` when present; its native statistics and series stay unchanged. `provenance` names batch IDs, source monitor IDs, file digests, extraction time when supplied and the import/restoration receipt times. Source text never authorizes membership or follow-up. Native incident-list/current-state reads remain unchanged by import.

Report CSV and PDF include the labeled segments, their denominators, blended figure and source incident list. Bulk uptime CSV adds labeled source, Uptime-cutover and blended rows with explicit seconds; its original native row remains present. When a selected monitor has imported history, the last two columns, `figure_source` and `cutover`, say which history each row counts. They tell apart the two Uptime rows: all of Uptime's checks, and those from the cutover on. Owner API/CLI cutover adjustment is limited to side-by-side source/Uptime overlap. The owner-console report charts and move-in history preview are held follow-ups; no live-export or hosted-import acceptance is claimed.


### Selecting a source

The exact `source` query values on per-monitor `/uptime`, `/report`, bulk `/uptime` and service `/report` reads are `Uptime`, `UptimeRobot`, `Pingdom` and `blended`. The selected `availability`, seconds, SLA and `incidentSummary` use that source segment; `sourceSelection.label` identifies it and `nativeAvailability` and `nativeIncidentSummary` retain native figures when a history segment is selected. `sourceHistory` always accompanies a blended selection and contains each source's own figure and denominator. Omitting `source` keeps the existing native figures and appends source history beside them. Native latency, Slow and the native incident list retain their own meaning; source incident details stay in `sourceHistory.sourceIncidents` or the selected incident-list door.

On `/response-times`, accepted values are `Uptime` and `UptimeRobot`. The latter calculates buckets and nearest-rank statistics only from retained source samples; their location is `source: UptimeRobot`. It never combines native and incumbent percentiles. On `/incidents`, `Uptime`, `UptimeRobot` and `Pingdom` each have a separate native or source cursor space. Source rows include source author/comments/root cause and link to their sourced report; they have no workspace owner, acknowledgment or native category authority. Source incident filters accept dates, monitor/tag and open/resolved state; native root-cause category and acknowledged-state filters refuse for source rows. Keep `source` when following a cursor. Uptime category filters also refuse on sourced or blended availability reports; their source root causes are retained as text.

An unknown source, an unsupported incumbent such as `Site24x7`, or a selected source without available history/samples refuses with HTTP 400 naming it. A source unavailable on any explicitly selected bulk monitor refuses the whole request. No source selection silently substitutes native data. For example, use `GET /api/v1/monitors/{id}/uptime?period=90d&bucket=1d&source=blended` for the labeled cross-cutover figure, or `GET /api/v1/incidents?monitor={id}&source=UptimeRobot` for its source incident rows. The public OpenAPI schema lists these exact per-route value sets.

To read a blended SLA report with a scoped read key, keep the source explicit in the request and every downloaded format:

```sh
curl --fail --silent --show-error \
  --header "Authorization: Bearer $UPTIME_READ_TOKEN" \
  "$UPTIME_ORIGIN/api/v1/monitors/$MONITOR_ID/report?period=90d&bucket=1d&timeZone=America%2FChicago&sla=99.9&source=blended"
```

Read the selected `availability`/`sla` together with `sourceHistory.segments`, `uptimeSegment` and `blended`; retain their labels and denominators in a downstream dashboard. Add `format=csv` or `format=pdf` to download the same selection.
