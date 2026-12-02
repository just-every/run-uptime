You can bring your UptimeRobot monitors into Uptime without risking either service. Uptime reads a saved copy of your monitor list, shows you what it would create and what it cannot reproduce, and creates nothing until you apply. Every imported monitor arrives paused, so your UptimeRobot checks keep running until you have checked the Uptime ones and turned them on.

## Move saved company files from the terminal

Run the command against the receiving Uptime installation with an owner session in `UPTIME_SESSION_COOKIE` and a fresh second factor. Open **Locations** first to establish its first runner. Take an Uptime backup before applying to an installation with data.

Save the response bodies from the [UptimeRobot v3 API](https://uptimerobot.com/api/v3/) with read-only access. Keep them private. The command takes one raw JSON response or a JSON array of its saved pages in order. Follow every `nextLink` when capturing the files. The CLI refuses an unfinished page chain and reports overlapping rows by ID. It never opens a source link or connects to UptimeRobot.

| Option | Saved response |
| --- | --- |
| `--monitors` | `GET /monitors`, required |
| `--seats` | `GET /user/all-alert-contacts`, including nested alert contacts |
| `--incidents` | `GET /incidents`, with the actual capture time passed in `--extracted-at` |
| `--incident-details` | `GET /incidents/{id}` for a saved incident, or an array of detail responses |
| `--incident-comments` | A directory with each saved `GET /incidents/{id}/comments` response or page array named `<incident-id>.json` |
| `--status-pages`, `--announcements` | `GET /psps`, `GET /psps/{id}/announcements` |
| `--maintenance-windows`, `--monitor-groups`, `--tags`, `--integrations` | The corresponding v3 list responses, for reconciliation |

```sh
node scripts/move-uptimerobot.mjs preview --origin "$UPTIME_ORIGIN" \
  --monitors monitors.json --seats seats.json --incidents incidents.json \
  --extracted-at 2026-12-02T08:00:00Z
```

The JSON receipt shows counts per entity, every source row's disposition and its destination ID or reason. Preview shows records ready to apply without writing product data. Review the differences and repeat the command with `apply` and `--digest` set to the preview's digest. Apply reconciles the monitor writes before importing mapped incidents and then writes the disabled destinations. Each stage commits through its own Uptime door. If a later stage fails, preview the same files again to resume from what has already arrived. Retrying the same apply after completion returns current counts and creates no product records or revisions. Changed contacts are reported for owner review.

Monitor definitions arrive paused. Incidents and available comments remain attributed source history. Times retain their original instant, and source comment publication flags remain historical. Temporary diagnostic downloads stay behind. The owner can see the monitors in **Monitors**, destinations in **Settings › Alerts**, and sourced incidents using [the incident read API](/docs/read-api). Email contact names and addresses arrive disabled and carry no send authority. The receipt reports contact verification, routing rules, address-less or unsupported recipients, and seat access that could not be reproduced. Saved seats do not contain a verified login address, role, scope or membership state. No person is sent an invitation or confirmation, and no imported history schedules a notification.

Lamp owns customer status pages and announcements. The receipt gives the IDs and handoff reasons for those rows. The published UptimeRobot API exposes the status page subscription setting without its subscribers. Obtain an owner-authorized export that identifies confirmed subscribers before moving them into Lamp. A historical announcement's send count cannot establish the subscriber count.

## Save your monitor list

Uptime does not sign in to UptimeRobot or call it. You save the list yourself from UptimeRobot's API v3 `GET /monitors` endpoint, using a read-only API key:

```sh
curl -s -H "Authorization: Bearer $UPTIMEROBOT_READ_ONLY_KEY" "https://api.uptimerobot.com/v3/monitors?limit=200" > uptimerobot-monitors.json
```

The response is one page, `{"data": [...], "nextLink": ...}`. If `nextLink` is not null, fetch that link too and append the next page to the same file. Uptime reads pages written one after another, or a JSON array of pages. Keep the file private: it can contain your heartbeat URLs and request settings.

A monitor CSV headed `Friendly Name,URL/IP,Type,Interval (min)` is not the saved v3 format this importer reads. Use the JSON response above, including every page. Uptime does not infer monitor types or minute-based intervals from that CSV. For a simple URL list instead, use **New monitor › Paste many URLs or a CSV** with Uptime's `url,name,interval` header and intervals in seconds.

## Preview and apply

Open **New monitor › Import a file** (also available under **Settings › Backup and files**), choose the file or **Paste it instead**, and select **Preview**. **Accepted files and export steps** shows the supported formats, samples and provider guides. Uptime detects the UptimeRobot format; if it cannot, choose it under **Choose the source**. The preview counts entries that are importable, importable with listed differences, and unsupported, then shows each monitor with its notes. Apply creates the importable monitors, paused. You can undo the whole import from the batch list. From a terminal, `node scripts/definitions.mjs preview --input uptimerobot-monitors.json` does the same.

## What moves

- **HTTP(S) monitors** become HTTP(S) monitors with the same URL and method. UptimeRobot's default method is HEAD; a QUERY method is unsupported.
- **Keyword monitors** keep their condition: alert-when-missing requires the text (`bodyIncludes`), and alert-when-present requires its absence (`bodyExcludes`). Uptime matches the text exactly, so a case-insensitive keyword is listed as a difference for either condition. An unspecified or unrecognised case setting is also named for review before enabling.
- **Expected status codes.** Exact codes, sets and inclusive ranges move without narrowing the accepted responses. For example, `200, 201, 204`, `200-299` and UptimeRobot's default `2xx, 3xx` keep every accepted status. An unrecognised code or range makes the entry unsupported; the importer never replaces it with 200.
- **Timeouts** move in seconds, within Uptime's range of 0.05 to 10 seconds. A longer timeout becomes 10 seconds, and the preview says so.
- **Intervals** move unchanged from seconds to milliseconds. An interval under 5 seconds or over one day is shown with its number and not imported. If an interval ever had to change, the preview would state it as a cadence change.
- **Heartbeat monitors** become Uptime heartbeats that expect a call within the interval plus UptimeRobot's grace period, up to one day in all. When the interval plus grace is longer than one day, such as a daily heartbeat with a grace period, Uptime keeps the interval and shortens the grace so the total is one day; the preview names the original and the shortened numbers. Their old heartbeat URL stops working for Uptime: issue a new token on the monitor's page and repoint your jobs to it. The receipt keeps the source monitor ID. Find its job using that ID in your private export.

Every imported monitor checks from probe `local-a` on your own runner, and its evidence counts as fresh for at least three intervals. Uptime needs two independent vantages before it calls a target down. With one runner network, enabling a monitor takes the installation's External check URL (change it in Settings), or add a second location or give that monitor its own external check URL in its settings.

## What does not move

The preview lists each of these on the monitor it affects. Nothing is dropped without a note.

- **Ping, port, DNS, UDP, API-assertion, visual comparison and dependency monitors** are unsupported by this importer. It maps HTTP(S), keyword and heartbeat monitors. Browser checks are outside the supported public feature set.
- **Authentication, custom request headers and POST bodies** are not imported, because they can hold secrets. The monitor is created with a local credential reference such as `uptimerobot-123456`, which you set up on your own runner before enabling it.
- **Locations and regions.** UptimeRobot's own vantage points are not reproduced. Uptime checks from your runners.
- **Alert contacts and notification settings.** Reconnect destinations in Uptime under **Settings › Alerts**. Importing sends nothing to anyone.
- **Status pages** are a different product. Lamp is the public status page product.
- **Maintenance windows.** Set maintenance on the monitor in Uptime.
- **Tags and groups**, and certificate or domain expiry reminders.
- **Ignored certificate errors and turned-off redirects.** Uptime fails a check on a certificate error and follows redirects, validating each hop. The preview notes monitors where UptimeRobot did otherwise.

## Move log CSV as source history

UptimeRobot's dashboard exports past events as CSV. The monitor file dialog counts those rows in preview. Use the [source history commands](/docs/definitions) to store an accepted log export as labelled history. Source records cannot confirm a failure, close a current incident or turn an unchecked monitor Healthy.

## What has been tested

The mapping follows the field names in UptimeRobot's published v3 API description. The synthetic-file journey covers preview, paused apply, reading the saved definitions, export and undo, including status sets/ranges and both keyword conditions. The terminal company-file journey also runs against a 73-row synthetic capture modelled on the published v3 schema. Live account extraction and the Lamp handoff remain open. It has not been tested with a real UptimeRobot account. UptimeRobot does not publish its log export columns; Uptime looks for a date or time column and an event column.

## Owner-approved moves through Business

Business can drive this same saved-monitors mapping through Base's optional import door. It starts off. In **Settings › Integrations**, turn on **Allow owner-approved imports from Business** under **Business imports**; it saves as you change it. When Run Edit Run installs Uptime for a Business plan you approved, it sets `RER_IMPORT_DOOR=on` and the door opens with your first owner claim instead; switching it off there keeps it off, and a later claim or sign-in never turns it back on. A self-hosted `rer deploy` never sets the variable. The installation must already have its owner-claim issuer, installation ID, app origin and public signing-key ring configured. Open Locations first to establish its first location. No UptimeRobot credential is sent to Uptime.

The door accepts saved v3 pages as NDJSON (one `{data: [...], nextLink: ...}` page per line), up to 2 MiB and 500 source records; a source monitor's `id` keeps its identity across moves, and one without an `id` is identified by its position. Grants name the `uptimerobot` namespace; Uptime's server-side source list, the same one the move-in screen uses (`uptimerobot`, `pingdom`, `betterstack-heartbeats`, `uptimerobot-log` and one `uptime.monitors:<id>` namespace per reviewed definition file), refuses any other namespace with 403 `unknown_import_source` before writing anything. Saved pages must not carry live credentials: an upload holding one by the import door's own rule in a request field Uptime withholds (a credential-named field such as `httpPassword` or `apiKey`, a credential header such as `Authorization` under `customHttpHeaders`, or a URL with a user name and password) is refused with 400 `source_secrets_withheld` and discarded. Run Edit Run's UptimeRobot export removes exactly these before upload and marks each one (`"[removed]"`, a `removed@` user name, `?api_key=removed`), so its pages are accepted as they are, user names, other headers and request bodies included. Uptime withholds every request field itself: `httpUsername`, `httpPassword`, `customHttpHeaders` and `postValueData` values, Pingdom header values, user names, passwords and post data never reach a monitor, revision, plan or import record, and the entry is mapped to a local credential reference or refused exactly as the move-in screen does (a monitor whose URL carries a user name or a credential parameter such as `?api_key=` is refused alone, with its reason, and the door removes the parameter's value). The door keeps an upload's original bytes under their hash, installation-local, as Base's door does, except that a plan drops them when they held a URL credential part, even a marker. It uses the existing importer’s supported types, differences, credential references and validation. A record matches the monitor its earlier move created, otherwise the monitor with its name, which it changes in place and leaves running or paused as it was. Imported monitors count toward the installation’s ordinary monitor limit and arrive paused. Catch-ups retain source IDs; Base refuses native edit conflicts and reports missing source records without deleting them.

The signed-grant protocol is documented in [the vendored Base door](https://github.com/runeditrun/base/blob/052e5ea88c1e7b73cca10c4813524a5f72580af8/modules/import-kit/src/door/README.md) (rer 0.2.71). The same pipeline is the owner's own import path: **Settings › Backup and files** and `node scripts/definitions.mjs apply` call `POST /api/operator/import/{uploads,plan,apply,status,reconcile,undo}` with the owner's session, the exact app `Origin` and an `X-Import-Source` header naming the source, whether or not Business imports are on. There is no other import route. Each request needs a fresh short-lived ES256 grant. Upload checks every chunk and the complete bundle hash. Plan writes no native monitor or evidence; apply requires the retained plan’s exact reviewed fingerprint and signed owner approval. Reconcile reads the actual monitors and import provenance. Original bytes, plans and grants stay in this installation and are excluded from portable archives; native definitions and revisions use Uptime’s existing archive.

Business imports appear in **Settings › Backup and files** under **Past imports** with “Approved via Business by” the owner, the approval time and fingerprint; the owner's own door imports read “Approved by”. An apply that fails shows as **Apply failed** with its reason code, never as applied: that plan cannot be applied again, so plan the export again for a fresh approval. If the failed apply had already written some monitors, **Undo this batch** rolls it back first. **Undo this batch** remains available even after Business is switched off or its signing key is revoked. Undo releases the monitors a move created: they stay in Uptime, paused, with their revisions and evidence. Undo leaves a monitor the owner edited or enabled since the move as the owner left it and reports it in the batch; it releases the rest, and the batch reads as undone with its time. Undo snapshots newest first. Each source keeps one lineage, so a later move of the same source is a catch-up of the last applied snapshot, or a new baseline once every snapshot is undone. A new baseline never takes back a released monitor: its plan explains each such record ("Imported before and released by undo or erasure; it stays in Uptime as its own monitor. Erase that monitor to import it again.") instead of offering it as an addition, and an unchanged released record reads as unchanged. Reconcile and catch-up planning read the imported set in a number of queries that does not grow with the set or the chain: in a chain of 15 catch-ups at the 100-monitor limit, every catch-up from the second on plans with the same statement count (the first reads no earlier catch-up's history, so it needs three fewer), and every reconcile after the base import reads the same count.

Erasing a monitor also withdraws the indivisible source exports of its source's lineage and retires that lineage's retained uploads, plans, approvals, failure facts and undo authority, in the same database transaction. An archive Business took of an export that names the monitor goes the same way, even when it is the only copy left: its bytes are withdrawn, its header (id, tool, time, hash, size and counts) stays, and `restore-check` answers 410 `archive_withdrawn`. The next move of that source starts a new baseline, in which the erased monitor's record can be imported again. Other monitors from that export remain in Uptime with their own revisions and evidence; they are released, so that baseline explains them instead of re-creating them.

Run Edit Run shows whether your private runner is online by calling `POST /api/rer/runner-status` with a signed `runner-status` grant under the same key ring. Uptime answers only `{"state": "fresh"|"stale"|"never", "lastContactAt"}`: fresh means a private runner's authenticated request within the console's 2-minute contact window, and hosted Worker checks never count. The runner key stays in Uptime. Any other grant, an expired one, one for another installation or key, a revoked key and an unsigned request are refused.

During a switch-over, Run Edit Run checks what Uptime sent and created by calling `POST /api/rer/cutover-status` with a signed `cutover-status` grant and the body `{"since": "<ISO time>"}`. It is read-only and answers counts, ids and hosts only: `deliveries`, one `{destination_id, host, sent_since, ok_since}` per alert destination (a webhook or Slack destination's host, `null` for email; deliveries that made an attempt since that time and those the receiver accepted), and `created_since: {monitors, incidents}`. Destination names, email addresses, endpoint paths, signing secrets and monitor or incident content never leave Uptime. A self-hosted install without the owner-claim trust answers 404; an unsigned request 401; any other grant, an expired one, one for another installation, owner or key, and a revoked key 403; a request other than POST 405; and a body without an ISO `since` 400.

To revoke access, switch Business imports off or expand **Grant signing keys**, select the key ID and save. Revoking a key is permanent for that ID, including after re-enabling imports; configure a new signing-key ID to grant access again. A synthetic public-door journey covers off-by-default 404, upload, zero-write native plan, fingerprint-checked apply, reconciliation, history, undo and persistent revocation, and runs Base's public conformance check through both the Business and owner doors. No real customer export was used.
