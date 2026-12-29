_Authored by sd, 2026-11-17 (UTC). Public source documentation checked on that date._

## Move a company into a fresh installation

Set up Uptime for the company, then pair the installation with its Business. The move can also land in an installation that already runs monitors and destinations: imported contacts are reached only by their own imported routes, never by an existing all-recipients route, and a Pingdom check whose URL (or host and port) and protocol a local monitor already watches arrives paused. The preview lists each one in `alreadyWatched` with the local monitor it matches. Imports are open once the installation is linked to its Business. The owner turns them off and on under **Records coming in** on the Agents page (`/agents`), or with **Allow owner-approved imports from Business** under **Settings › Integrations › Business imports**. While they are off, or agents are paused, the move answers `imports_closed`; undo still works. Use the company's approved agent and its installation-scoped access token with `uptime:import` in `UPTIME_BUSINESS_AGENT_TOKEN`; `uptime:operate` does not reach the move. The agent runs the move through `scripts/pingdom-move.mjs`. The signed-in console can inspect the resulting monitors, routes and history.

Save successful, unmodified JSON response bodies from [Pingdom Public API 3.1](https://docs.pingdom.com/). The destination tool reads those files directly. Save each page as its own file and pass repeated `--response PATH=FILE` arguments for that endpoint. The path is relative to `/api/3.1` and omits the query string.

| Source GET | Save |
| --- | --- |
| `/checks?include_tags=true&include_severity=true` | Every page of uptime checks, with tags, status and severity. |
| `/checks/{id}?include_teams=true` | Each check's detail, including its team relationships. |
| `/alerting/contacts`, `/alerting/teams` | The full contact and team lists. |
| `/maintenance` | Every page of maintenance definitions. If Pingdom refuses the read key (HTTP 403), save that error response instead: the preview then reads `unknown: ["maintenance windows: unknown (Pingdom refused the read)"]` and carries no windows. |
| `/summary.outage/{id}` | Outage and uptime intervals for each check, with the explicit date range you want to retain. |

Run `stage` with the saved response files and `--captured-at` set to the UTC Unix timestamp in seconds at the end of capture. Uptime reports each unmatched source region and names the installation’s default location for that check. Eligible public checks run on the Cloudflare Worker in a hosted installation. Checks the Worker cannot run, such as ping or a check that sends a private header, use a private location that has joined; without one they arrive paused with no location, and the preview says so. A local installation uses its own runner. For equivalent placement, pass `--locations locations.json` mapping exact source filters to previously installed Uptime runner IDs, or to a managed region (`na`, `eu`, `apac`, which are Pingdom's own NA, EU and APAC). A region resolves to a location its operator bound to the region and whose signed contact verifies it, never to one that is merely named for it; map all of a check's filters to regions or all to runners, and the preview refuses a region with no verified location by name. A Pingdom check with several region filters imports as one monitor that needs agreement across them; it is not split for you. To watch from each region on its own schedule, with its own incidents and history, make one monitor per region (the operator does this). See [Check from managed regions](/docs/runner#check-from-managed-regions).

```sh
node scripts/pingdom-move.mjs stage --origin "$UPTIME_ORIGIN" --captured-at "$PINGDOM_CAPTURED_AT" \
  --response /checks=checks.json --response /checks/123=check-123.json \
  --response /alerting/contacts=contacts.json --response /alerting/teams=teams.json \
  --response /maintenance=maintenance.json --response /summary.outage/123=outages-123.json
node scripts/pingdom-move.mjs preview --origin "$UPTIME_ORIGIN" --stage-id "$STAGE_ID"
node scripts/pingdom-move.mjs apply --origin "$UPTIME_ORIGIN" --stage-id "$STAGE_ID" --digest "$DIGEST"
node scripts/pingdom-move.mjs replay --origin "$UPTIME_ORIGIN" --stage-id "$STAGE_ID" --digest "$DIGEST"
node scripts/pingdom-move.mjs undo --origin "$UPTIME_ORIGIN" --stage-id "$STAGE_ID" --digest "$DIGEST"
```

Use `stageId` from stage and `digest` from preview. Use the same Business agent, sponsoring person, client and consent for every step. The Business token, current company policy and native import authority apply at each step. Preview names missing or unsupported data. Apply commits configurations and history together. Replay returns the original check and contact mappings, losses and hold status without changing anything. Undo pauses every check the move brought in, also those you edited since, such as by opening an alert route. It keeps their settings, routes and monitoring evidence and the source contact records, marks each edited check with `edited` in its answer and names them in `notice`. If your policy asks for approval first, the request names them too. Resume a check you want to keep. Replaying apply after undo leaves the checks paused. A stage expires after one hour. Apply clears the staged data immediately.

After an undo you can move again, from the same or newer files. Stage them, then preview and apply. One move can be in place at a time. No check is made twice: one the undone move brought in comes back under its own history, with alerts held again, and `broughtBack` names it.

- **What you changed in Uptime stays.** `keptEdits` lists those settings, such as `name`, `intervalMs` or `alertList`. A check you paused yourself stays paused (`enabled`).
- **Everything else follows Pingdom.** `pingdomChanges` lists what changed there since the last move. `applied` is `false` where your own setting stays instead.
- **To take Pingdom's settings for a check after all**, stage again with its Pingdom ID: `--replace 123`, once for each check (`replace: [123]` in the stage request). The preview then lists what you give up in `replacedEdits`. Your settings stay in the check's revisions.
- **A check that runs is yours.** One you resumed or left running since stays exactly as it is. `alreadyWatched` lists it, with what changed at Pingdom.
- **Checks no longer in the files** stay as they are, listed in `goneAtPingdom`. A check you erased here comes in as a new one, listed in `comesInAnew`.

An alert list set to follow its service, group or installation cannot be held. Such a check gets Pingdom's contacts, held, and `losses` says so. A contact that is still here keeps its name, address and on or off state. Pingdom history that is already here stays, and only what comes after it is added, so files that reach further back add nothing earlier.

| Pingdom data | Uptime result |
| --- | --- |
| HTTP, TCP, Ping, supported DNS and SMTP checks | Check IDs, monitor settings, cadence, names and labels carry. The preview names source regions assigned to the default runner. Active checks that have the settings they need can start observing. Source-paused checks stay paused. Checks needing authentication, custom headers or a request body arrive paused, and source request values are withheld. An HTTP check like that names the file its values belong in, such as `pingdom-8101.json`. To start it, [add a location](/docs/runner), put the values in that file on its machine ([Request secrets stay with the runner](/docs/runner#request-secrets-stay-with-the-runner)), then switch the check on. The check itself says this to you and to your agent until it first runs. |
| Alert email contacts and teams | Enabled emails stay enabled, paused emails stay disabled. Saved direct and team recipients are resolved to per-check email selections with their severity, recovery preference and repeat interval in check-resolution minutes. Missing recipient evidence is reported. SMS targets appear as held in the move result, without their phone numbers or delivery authority. Pingdom account memberships and login roles remain with SolarWinds. |
| Alert routing | Imported routes match no alert origin until the company edits them. To turn on delivery deliberately, use **Alerts → Edit alert route → Alert origin** on the monitor. Select the origins you want or turn off **Only some**, then preview and apply. Source incidents never queue notifications. |
| Maintenance windows | UTC one-time, daily and simple weekly windows carry to the affected monitors. A window Uptime cannot hold, such as a repeating one that runs for more than 366 days, is left out and the rest comes in: `losses` in the preview has an entry with its number, its name and the reason, with field `left out`. Its checks run and alert during it until you plan it in Uptime. Other recurrence needs explicit occurrences and is refused. |
| Outages | Source-labelled up, down and unknown intervals appear in reports. Gaps and unknown intervals stay out of the uptime denominator. Open source outages are bounded by the capture time for duration. |
| Other source data | Transaction and Page Speed checks, unsupported protocol options, webhooks, SMS and mobile push delivery, and public status-page subscribers require their own migration. Source integrations, login access and request secrets acquire no authority here. |

Open **Monitors**, each check's **Alerts** or **Period report**, and **Settings → Alerts** to check the move. Filter the period report over the source date range and expand **Pingdom history**. See SolarWinds' [alerting guide](https://documentation.solarwinds.com/en/success_center/pingdom/content/topics/alerting-setup.htm) for its distinction between alert contacts and sign-in users.

Before you end Pingdom, name a service elsewhere that notices when Uptime itself stops, in **Settings › Alerts › When Uptime itself stops**. Until it says **Working**, nobody would be told.

## See what Uptime would have done before you switch

A company's agent can call `uptime.dry_runs.run` to set the old service's outages beside Uptime. It works for any monitoring service. It needs an admin or owner as sponsor, without a team limit.

```json
{"from":"2026-11-01T00:00:00Z","to":"2026-12-01T00:00:00Z","service":"CloudWatch canaries",
 "events":[{"address":"https://shop.example.com/","from":"2026-11-10T09:02:00+01:00","to":"2026-11-10T09:31:00+01:00","alertedAt":"2026-11-10T09:07:00+01:00"}]}
```

Leave `events` out to use the outage history already imported here. Give `alertedAt` as the moment an alert of the old service first reached somebody. Use `null` when it reached nobody, because none was sent or delivered. Leave it out when that is unknown: the answer then does not say who did better. An outage that has not ended has `"to": null`.

Old checks count more as an outage than an address that does not answer. Say in `failures` what the check found: `no_answer`, `slow`, `content` or `journey`. Where the old record does not tell them apart, give every one that check looks for, with `slowerThanMs` for its response-time limit and `expectedText` for its text. For example, a Pingdom check with `responsetime_threshold` 5000 gets `"failures":["no_answer","slow"],"slowerThanMs":5000`. The answer then says what Uptime does in each case: a slow answer is judged by the check's own slow rule, which tells its contacts but counts no outage. Where one would alert and another would not, nobody can tell. Without `failures` each outage is replayed as no answer. Leave out times when the old service was not looking.

An old service records a start when it notices, which can be long after the trouble began. Give that time in `startLagMs`: the time between its checks, times the bad results it waits for. A Pingdom check with `resolution` 5 gets 300000, and a CloudWatch alarm over two five-minute periods gets 600000. The replay then also tries an outage that much older, and says so where it decides whether Uptime alerts or who was first. A minute or less changes nothing.

An event with the same address, start and end as another counts once. A recorded incident must overlap the outage. If a check confirms recovery at 10:28, a new outage starting at 10:28 gets its own comparison, even if the recovery message arrives later. Outages that share an open incident stay separate cases. The later ones name the first, and the opening alert counts once. One call takes up to 366 days and 300 outages. Where Uptime was already checking, it takes up to 120 outages that Uptime raised no incident for. Above that it asks for a shorter period.

- **Where Uptime checked during the outage**, the answer uses its record. If Uptime started checking partway through, the earlier time stays unknown. The case shows when the first check was due and measures the wait from the start the old service reported. An incident that opened while no contact was switched on is answered by today's alert route, so you can run Uptime silently beside the old service and still see what it would have sent.
- **When the record has a gap**, a reported receipt still tells you when the old alert reached somebody. If no retained result covers the time compared and no incident overlaps the outage, Uptime leaves the case and the affected totals unjudged. It counts the receipt without crediting the old service with an exclusive alert. For example, a receipt at 09:03:20 tells you nothing about how Uptime handled an unobserved minute from 09:03 to 09:04. Check the full report and use `uptime.monitors.history` for the same interval before deciding to switch.
- **Elsewhere it replays each outage** through the check, retries, confirmation, maintenance and alert route saved today. This assumes that every location met the same failure for the whole outage, so it cannot show outages the old service missed, nor tell its false alarms from real outages. It counts each alert from the full minute after the incident opens or the contact's delay ends, when the scheduled run sends it. A check every five minutes could have run in any of those five minutes, and the old service's own times are exact only to its own checks. So the replay tries each minute. It gives the earliest and latest alert, and says that nobody can tell where one minute would alert and another would not. Such an outage is never counted as alerted. A check that is off today counts as silent, and its case adds what it would do switched on. When every check these outages concern is still off, as right after a move, the answer takes them all as switched on and says so.

The timing comparison uses the old service's reported receipt and the first time a provider accepted Uptime's opening alert. It lists projections separately. Neither a projection nor a provider acknowledgment proves that a person received the alert. Before retiring the old pager, verify receipt with the people who depend on it.

Earlier saved comparisons keep their original scores. They may credit the old service with a win when Uptime had no check result. Keep the original export and link, then run the comparison again with the same events and any corrected receipts. Save the new link alongside the first one.

The answer has a headline, the main measures, up to 12 examples with the worst for Uptime first, and what it cannot show. `url` opens a page with every case, for a signed-in admin or owner. Three outages or fewer are too few to choose a service by, and the headline says so. Uptime keeps the newest 20 dry runs. A dry run opens no incident, tells no one and changes no check, status or uptime figure. Each projected alert names the contacts today's alert route would have told and when, and those it would not and why. A delay, quiet hours or planned maintenance may have lasted until the page was back. Erasing a monitor or a contact also erases the dry runs that name it.

## Import individual check definitions

Open **Settings › Backup and files** to preview saved Pingdom check details or a documented capture package. Review every difference before applying. Accepted definitions arrive paused; credentials, runner authority and notification authority require local setup. Importing never executes a source script, contacts an incumbent account, enables monitoring or turns a source status snapshot into current health.

## Saved responses and capture packages

The [Pingdom API 3.1 schema](https://docs.pingdom.com/API_3.1.yaml) documents uptime details at `GET /api/3.1/checks/{id}`, inside a `check` object. Save each response separately or collect detail responses in a JSON array; complete responses written sequentially are also accepted. The CLI uses the same preview and reviewed apply as the console:

```sh
node scripts/definitions.mjs preview --input saved-checks.json --source pingdom --json
node scripts/definitions.mjs apply --input saved-checks.json --source pingdom --digest REVIEWED_DIGEST --json
```

A bare `/checks` summary cannot supply missing HTTP/protocol settings. In a capture package, list pages and detail requests retain separate identities. Native response bodies remain unchanged. The Uptime packaging records the request method, path, query and source identity alongside each response; it is not a provider export format. The current package accepts only explicitly synthetic captures (`synthetic: true`). A package identifies itself with `format: "uptime.incumbent-capture.v1"`, `source`, `synthetic`, `seed`, `capturedAt`, `scope`, `schemaNotes` and `records`. Each record has `kind`, `request` and `response`; detail records require a stable `sourceId` matching their list/request identity. Request metadata describes the saved operation; separately supplied local input/transcription uses `LOCAL`. TMS details lack an ID in the published schema, so their identity comes from the list/request metadata, never array position.

Capture metadata and page tokens describe saved evidence. Import does not follow URLs, tokens, code references or presigned artifact locations. Missing details, offset gaps, repeated tokens and conflicting identities are reported or refused rather than filled by a live request. The current file bound applies to expanded resource rows as well as native companions; the entire history corpus is not a single apply file. The existing bounded apply remains a sequence of guarded batches; an earlier successful batch is not rolled back when a later batch fails.

## What converts today

HTTP, TCP, DNS and SMTP detail settings have bounded conversions; ping also has an adapter convention. See the [field-level conversion table](/docs/definitions#pingdom-saved-check-details) for protocol restrictions, trust settings and timing differences. New definitions remain paused, re-import reconciles stable source identities, and undo preserves history and later local edits.

HTTP headers are documented as an array of colon-separated strings. Header/body/authentication values are withheld and must be re-entered in a monitor-bound local credential file. Header names are not currently preserved by the withholding path. A nonempty TCP send payload or SMTP credentials remains unsupported. SMTP's exact expected greeting and source IPv6 intent are not currently carried. DNS uses the named server over TCP port 53 with includes matching. Nonempty geographic filters refuse the check and name the filters; source probes never become authorized Uptime runners.

A response-time threshold becomes a one-slot native Slow policy for HTTP; Pingdom describes that threshold as a down-alert condition. Review the resulting downtime difference. Failure counts used as native confirmation slots and the separate contact-timing preview also need joint review so a delay is not counted twice. Repeated alerts, recovery preferences and integration IDs do not become notification routes through definition import.

Certificate-expiry settings can expand one source HTTP check into an HTTP definition and a separate TLS companion. Count the original check once and show the companion separately in native create/change/refusal totals and quota usage. The TLS check verifies trust even if the source HTTP check ignores certificate errors. Current expansion also occurs with source verification disabled, although Pingdom says expiry is ignored in that case; this remains a visible semantic limitation. Review and activate each resulting monitor separately.

## Source-schema defects and absent exports

These are explicit source ambiguities, not invented native export formats:

- **Ping:** create/list types include ping, but GET detail's `oneOf` omits it. Captures therefore retain documented ping summaries and label any normalization separately. `type: {"ping": {}}` is an adapter convention, not a documented GET response. Missing policy cannot be inferred from a status summary; packet loss, RTT and retry settings must not be fabricated.
- **Response threshold:** the GET schema declares `responsetime_threshold` boolean but gives integer example `30000`; create/modify describe integer milliseconds triggering a down alert. The importer validates integers and reports the native Slow semantic difference. A boolean is not silently converted to milliseconds.
- **Contacts:** the published example uses channel-keyed `notification_targets.email` and `.sms`; the schema describes alternative arrays. Synthetic captures retain both labelled variants. Integration IDs remain distinct from contact IDs, and neither source owner flags nor team membership grant local roles.
- **Keywords:** source descriptions prohibit combining inclusion and exclusion. Positive captures separate them; their combination is a negative case. An undocumented regex extension is labelled separately.
- **Page Speed:** the [Page Speed guide](https://documentation.solarwinds.com/en/success_center/pingdom/content/topics/page-speed-check.htm) and [setup guide](https://documentation.solarwinds.com/en/success_center/pingdom/content/gsg/set-up-page-monitoring.htm) describe UI settings and results, but API 3.1 supplies no established native Page Speed export schema. A transcription of name, URL, 30-minute cadence and region is explicitly operator-entered evidence, not an API export or an automatic conversion. Median load time, YSlow grade, waterfall, filmstrip and source history remain unconverted. [Uptime response time and full-page load time differ](https://documentation.solarwinds.com/en/success_center/pingdom/content/topics/difference-between-response-time-and-page-load-time.htm); an uptime threshold is not a Page Speed budget.

## Reading the reconciliation report

Expand **Field report** in the console and use **Download field report JSON** to save it. CLI `preview --json` includes the same `fieldReport`; ordinary terminal output includes field-disposition summaries in entry differences. For capture packages, the report contains:

- `counts.sourceChecks`: distinct uptime/TMS check identities, deduplicating list/detail representations.
- `counts.sourceRecords`: supplied resource rows, including unsupported resources; these are not all runnable checks.
- `counts.nativeEntries`: potential native plan entries, including refused/unsupported check details and expanded TLS entries. This is not a successful-create count.
- `counts.tlsCompanions`: generated companion entries, counted separately from original checks; `counts.leaves` counts supplied leaf paths.
- `fields`: each path, disposition and reason, with `sourceId` and `target` where available. Unknown fields and empty containers are included. `records` accounts for resource identities/paths/kinds; `containers` accounts for every nested object/array record; `captures` accounts for request descriptors. `schemaNotes` retains the public-schema defects.

The `summary` groups dispositions as `mapped`, `lossy` (changed semantics), `withheld` (local re-entry needed), `metadata` (source attribution only), `unsupported` and `refused`. Read the reason and target for review work. Source paths identify the saved record without displaying secret values. A field being present in the sanitized package or report does not mean it has an operative native mapping.

Review the report after apply/reconcile as well as before apply. Source up/down/unknown snapshots, lifecycle timestamps, result samples, outages and aggregates remain attributed source data; this definition import does not create observations, incidents or Healthy state from them. TMS scripts/recordings, Page Speed transcription, contacts, teams, integration relationships, maintenance and Pingdom history remain explicitly unsupported or not carried. The separate contact delay/repeat/recovery preview still requires explicit local destination mapping; it is not account extraction. AWS captures likewise do not establish a canary, code, schedule or alarm converter.

Request secrets, device authority and credential-bearing URLs must never appear in the report, download, logs, retained uploads or archives. Review local re-entry requirements instead of relying on source credentials to travel. Reports may name fields whose values were withheld.

## Synthetic evidence and remaining work

The checked-in corpus is generated offline with `node scripts/generate-incumbent-import-fixtures.mjs`. Its fixed seed is `ct-import-plan-uptime-1`, capture clock is `2026-11-01T00:00:00Z`, and manifests describe request metadata, file byte lengths and SHA-256 hashes. All identities, contacts, domains, IPs, account IDs and code artifacts are synthetic. Regeneration is evidence about saved-file behavior; it does not prove authentic provider extraction or a live account cutover.

| Capture set | Contents and accounting |
| --- | --- |
| Uptime checks | 65 source summaries in pages of 25/25/15: 25 HTTP, 10 TCP, 10 ping, 10 DNS and 10 SMTP. The 55 non-ping checks have separate native detail responses. Eight expiry settings can produce eight native TLS companions; those companions are not part of the 65 source count. The 55 details repeat existing source check identities; they are not 55 additional checks. Ping adapter conventions are labelled separately; documented ping summaries remain unsupported pending reviewed normalization. |
| Relationships | Two teams, five contacts spanning email/SMS/device and login/notify-only distinctions, two integration IDs different from contact IDs, one one-time and one recurring maintenance window, and explicit occurrences spanning November US DST. Native epochs carry no invented timezone. |
| History | A 60-day interval with three outages, 1,205 samples in 200-record pages, daily and overlapping aggregates, a 90-day report window spanning cutover, an unmapped ID and duplicate-page overlap. These are source fixtures, not imported native history or fresh observations. |
| Transactions | Two scripts and two recordings with separate lists/details: login, signup and sandbox checkout examples plus an unsupported-command case. Scripts are inert source data; conversion and browser execution remain separate work. |
| Page Speed | A labelled UI transcription with unconverted measurement/history requirements. No native API export is claimed. |
| AWS | Two synthetic canaries across two token pages and an empty terminal page, matching GetCanary responses, explicit account/region context, separate deterministic local source ZIPs, metric and composite alarms, and schedule/runtime/placement/visual variants. No AWS migration mapping is implied. |
| Negative inputs | Empty resources, malformed JSON/UTF-8/envelopes/types/numbers/dates, duplicate identity conflicts, missing details, paging defects, unknown/prototype keys, XSS text, credential URLs, deep/oversized inputs, expanded-companion limits and 501 monitors; separate hostile ZIP/code/target cases. Whole-file failures are kept outside the valid corpus. |

AWS's [CanaryCodeOutput](https://docs.aws.amazon.com/AmazonSynthetics/latest/APIReference/API_CanaryCodeOutput.html) provides handler/storage references, including `SourceLocationArn`; it does not return script bytes. S3 coordinates and base64 `ZipFile` belong to [CanaryCodeInput](https://docs.aws.amazon.com/AmazonSynthetics/latest/APIReference/API_CanaryCodeInput.html). A local ZIP is a separately supplied artifact, not a field manufactured inside GetCanary's `Code`. [DescribeCanaries](https://docs.aws.amazon.com/AmazonSynthetics/latest/APIReference/API_DescribeCanaries.html), [GetCanary](https://docs.aws.amazon.com/AmazonSynthetics/latest/APIReference/API_GetCanary.html) and [DescribeAlarms](https://docs.aws.amazon.com/AmazonCloudWatch/latest/APIReference/API_DescribeAlarms.html) are separate captures. Alarm action ARNs are inert source references, never local destinations or authorization to send. No source reference is fetched and no supplied code is executed during import.

Absent public-page or integration-detail captures mean the source count is unknown, not zero; they do not prove that an account has no such resources. Live extraction, complete relationship/history conversion, TMS and Page Speed conversion, managed geographic equivalence, invitations/channel reauthorization, Lamp handoff and side-by-side account cutover remain unfinished. Authentic extraction/cutover needs owner-authorized test-account evidence; authentic Page Speed export parsing needs an established export/schema. Synthetic capture coverage does not complete MIGRATE-002, MIGRATE-005 or HISTORY-001, and does not establish product publication or deployment.
