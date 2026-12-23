You can bring your UptimeRobot monitors into Uptime without risking either service. Uptime reads a saved copy of your monitor list, shows you what it would create and what it cannot reproduce, and creates nothing until you apply. Every imported monitor arrives paused, so your UptimeRobot checks keep running until you have checked the Uptime ones and turned them on.

## Save your monitor list

Uptime does not sign in to UptimeRobot or call it. You save the list yourself from UptimeRobot's API v3 `GET /monitors` endpoint, using a read-only API key:

```sh
curl -s -H "Authorization: Bearer $UPTIMEROBOT_READ_ONLY_KEY" "https://api.uptimerobot.com/v3/monitors?limit=200" > uptimerobot-monitors.json
```

The response is one page, `{"data": [...], "nextLink": ...}`. If `nextLink` is not null, fetch that link too and append the next page to the same file. Uptime reads pages written one after another, or a JSON array of pages. Keep the file private: it can contain your heartbeat URLs and request settings.

A monitor CSV headed `Friendly Name,URL/IP,Type,Interval (min)` is not the saved v3 format this importer reads. Use the JSON response above, including every page. Uptime does not infer monitor types or minute-based intervals from that CSV. For a simple URL list instead, use **New monitor › Paste many URLs or a CSV** with Uptime's `url,name,interval` header and intervals in seconds.

## Preview and apply

An agent connected to Uptime can plan the move first: `uptime.definitions.preview` takes the text of the file and returns the plan with every note, creates nothing, and says why it cannot read a file. The owner makes the decision to apply.

Open **New monitor › Import a file** (also available under **Settings › Backup and files**), choose the file or **Paste it instead**, and select **Preview**. **Accepted files and export steps** shows the supported formats, samples and provider guides. Uptime detects the UptimeRobot format; if it cannot, choose it under **Choose the source**. The preview counts entries that are importable, importable with listed differences, and unsupported, then shows each monitor with its notes. Apply creates the importable monitors, paused. You can undo the whole import from the batch list. From a terminal, `node scripts/definitions.mjs preview --input uptimerobot-monitors.json` does the same. Importing the same file again changes nothing.

## What moves

- **HTTP(S) monitors** become HTTP(S) monitors with the same URL and method. UptimeRobot's default method is HEAD; a QUERY method is unsupported.
- **Keyword monitors** keep their condition: alert-when-missing requires the text (`bodyIncludes`), and alert-when-present requires its absence (`bodyExcludes`). Uptime matches the text exactly, so a case-insensitive keyword is listed as a difference for either condition. An unspecified or unrecognised case setting is also named for review before enabling.
- **Port, ping and DNS monitors** become TCP, ping and DNS monitors. A ping check needs a private runner with the `ping` command. A DNS monitor that names several record types becomes one Uptime monitor per type and expects exactly the values in the file.
- **Certificate reminders** become a TLS monitor beside the site, named after it with "– certificate". It warns on the same days, up to five of them; the day of expiry itself is not a warning day. Monitors of one site with the same days share one. It also fails when the server cannot be reached, so a site that is down for more than an hour can report twice; send its alerts to a quieter destination if you do not want that. A file whose certificate monitors would take it past 500 entries gets none, and each site says so.
- **Expected status codes.** Exact codes, sets and inclusive ranges move without narrowing the accepted responses. For example, `200, 201, 204`, `200-299` and UptimeRobot's default `2xx, 3xx` keep every accepted status. An unrecognised code or range makes the entry unsupported; the importer never replaces it with 200.
- **Timeouts** move in seconds, from 0.05 to 60 seconds for a website and up to 10 seconds for a port. A longer timeout is shortened, and the preview says so.
- **Slow-response thresholds** set by hand move. One that UptimeRobot learned itself does not, and the preview says so.
- **Intervals** move unchanged, from 5 seconds to one day. The Cloudflare Worker checks at most once a minute, so on a hosted installation a faster check becomes a one-minute check, and the preview says so. A private runner can keep the faster interval.
- **Heartbeat monitors** become Uptime heartbeats with the same expected period, up to 31 days, and the same grace, up to 24 hours. Uptime looks for a missed run every minute. The old heartbeat URL does nothing in Uptime: issue a new one on the monitor's page and repoint your jobs to it. The preview lists the old URL so you know which jobs to change.
- **Tags** become tags.
- **Names.** UptimeRobot lets several monitors share a name and Uptime does not. The second one gets its UptimeRobot id after the name. If both check the same address, the preview says so: resume only one.

Every imported monitor checks from probe `local-a` on your own runner, and its evidence counts as fresh for at least three intervals. Uptime needs two independent vantages before it calls a target down. With one runner network, enabling a monitor takes the installation's External check URL (change it in Settings), or add a second location or give that monitor its own external check URL in its settings.

## What does not move

The preview lists each of these on the monitor it affects. Nothing is dropped without a note.

- **API-assertion, UDP, visual comparison and dependency monitors** are not converted by this importer. Uptime has [API monitors](/docs/monitors) of its own: create one with the same assertions.
- **Authentication, custom request headers and POST bodies** are not imported, because they can hold secrets. The monitor is created with a local credential reference such as `uptimerobot-123456`, and says what is missing until it first runs: [add a location](/docs/runner), put the values in `uptimerobot-123456.json` [on its machine](/docs/runner#request-secrets-stay-with-the-runner), then switch the monitor on. The preview names the headers, never their values. A monitor whose URL holds a key, such as `?api_key=`, is refused with that reason.
- **Locations and regions.** UptimeRobot's own vantage points are not reproduced. Uptime checks from your runners.
- **Alert contacts and notification settings.** Reconnect destinations in Uptime under **Settings › Alerts**. The preview names each contact's delay and repeat. Importing sends nothing to anyone.
- **Maintenance windows.** The preview names each window's days, time and length. UptimeRobot's file does not hold the time zone: it is in your UptimeRobot account settings. Schedule the window in Uptime, or give an agent the time zone and let it use `uptime.maintenance.preview` and `uptime.maintenance.update`. UptimeRobot counts Monday as 1 and Sunday as 7; Uptime counts Sunday as 0. A weekly window runs for at most 366 days, so renew it each year.
- **Status pages** are a different product. Lamp is the public status page product.
- **Groups and domain expiry reminders.** Add a domain monitor for each registered name you want to be reminded of.
- **Ignored certificate errors and turned-off redirects.** The reviewed certificate exception needs a private runner. Uptime follows redirects, validating each hop.

## Switch over without a gap or a double alert

1. Apply the import. Everything is paused, and UptimeRobot keeps watching.
2. Leave every monitor paused that the preview marks **Paused in UptimeRobot**. Set the maintenance windows, the external check URL, the local credentials and the new heartbeat URLs.
3. Resume the other monitors **before you add an alert destination**. Uptime now checks beside UptimeRobot and can tell nobody. Wait until each monitor has a result and compare it with UptimeRobot. A site that is already down opens an incident in Uptime without an alert.
4. In one sitting, add and test the alert destinations in Uptime, then pause the monitors in UptimeRobot. Between the two, a new outage can alert twice; the other order leaves a moment in which nobody is told.
5. Outages that were open before step 4 were announced by UptimeRobot, and Uptime does not announce them again. Follow them in Uptime's incidents.

You can close the UptimeRobot account when every monitor you need has a fresh result in Uptime, every job reports to its new heartbeat URL, a test alert reached each person, your status pages have a new home and you have saved the incidents. UptimeRobot deletes incidents after 3 to 24 months, depending on the plan.

## Go back to UptimeRobot

You can go back as long as the UptimeRobot account exists. Uptime does not change anything there; you or your agent do.

1. Leave Uptime's alerts on. Start the paused monitors in UptimeRobot and wait until each has a result. Their history has a gap for the time they were paused, and Uptime's checks cannot fill it.
2. Put the people on UptimeRobot's lists who get the alerts **today**. A list saved before the switch brings back old addresses and people who have left. Copy also what changed in Uptime since: new and removed sites, keywords, intervals and planned silences.
3. Raise one test alarm in UptimeRobot and let each person say that it arrived. Only then set the alert routes in Uptime to nobody. In between, an outage alerts twice; the other order leaves a moment in which nobody is told.
4. Let the scheduled jobs report to both services until each has reported to UptimeRobot once.
5. Pause the monitors in Uptime, and take away its call to an outside watcher if you set one up (`UPTIME_HEARTBEAT_URL`), or that watcher raises an alarm. Settings, history and incidents stay in Uptime, and paused monitors alert nobody.

Pausing a heartbeat monitor retires its check-in address. If you come back to Uptime, resume the monitors, then create a new address for each job in the console and give it to the job.

## Keep your old history

Uptime can keep your saved incidents as **UptimeRobot source history**. The owner previews and applies the saved `GET /v3/incidents` pages, or a CSV, through the API or the command line; there is no console screen for it yet. Do this after the monitors are imported, because rows are matched by UptimeRobot monitor id:

```sh
node scripts/definitions.mjs preview --input uptimerobot-incidents.json --source uptimerobot-log --extracted-at ISO_TIME --json
node scripts/definitions.mjs apply --input uptimerobot-incidents.json --source uptimerobot-log --extracted-at ISO_TIME --digest REVIEW_DIGEST --json
```

`ISO_TIME` is when you saved the file, the same in both commands. The history stays apart from Uptime's own measurements: no row becomes an Uptime check, incident or state, and no uptime figure of Uptime's own includes it. Reports carry it as `sourceHistory` beside those figures, and `uptime.reports.read` with `from` and `to`, in UTC epoch milliseconds, finds an incident from last year. See [UptimeRobot source history](/docs/definitions#uptimerobot-source-history-api-and-cli) for the accepted columns and limits. The console's own preview of a CSV log only counts its rows and stores nothing.

With that history imported, a company's agent can call `uptime.dry_runs.run` to see what Uptime would have done about each old outage. See [before you switch](/docs/migrating-pingdom#see-what-uptime-would-have-done-before-you-switch).

## What has been tested

The mapping follows the field names in UptimeRobot's published v3 API description. The synthetic-file journey covers preview, paused apply, reading the saved definitions, export and undo, including status sets/ranges and both keyword conditions. An invented company of 91 monitors is moved, switched over, run for a week and undone by `tests/uptimerobot-company/rehearse.mjs`. Live account extraction, alert-contact mapping and status-page handoff are not implemented by this importer. It has not been tested with an export from a real UptimeRobot account. UptimeRobot does not publish its log export columns; Uptime looks for a date or time column and an event column.

## Owner-approved moves through Business

Business can drive this same saved-monitors mapping through Base's optional import door. It starts off. In **Settings › Integrations**, turn on **Allow owner-approved imports from Business** under **Business imports**; it saves as you change it. When Run Edit Run installs Uptime for a Business plan you approved, it sets `RER_IMPORT_DOOR=on` and the door opens with your first owner claim instead; switching it off there keeps it off, and a later claim or sign-in never turns it back on. A self-hosted `rer deploy` never sets the variable. The installation must already have its owner-claim issuer, installation ID, app origin and public signing-key ring configured. Open Locations first to establish its first location. No UptimeRobot credential is sent to Uptime.

The door accepts saved v3 pages as NDJSON (one `{data: [...], nextLink: ...}` page per line), up to 2 MiB and 500 source records; a source monitor's `id` keeps its identity across moves, and one without an `id` is identified by its position. Grants name the `uptimerobot` namespace; Uptime's server-side source list, the same one the move-in screen uses (`uptimerobot`, `pingdom`, `betterstack-heartbeats`, `uptimerobot-log` and one `uptime.monitors:<id>` namespace per reviewed definition file), refuses any other namespace with 403 `unknown_import_source` before writing anything. Saved pages must not carry live credentials: an upload holding one by the import door's own rule in a request field Uptime withholds (a credential-named field such as `httpPassword` or `apiKey`, a credential header such as `Authorization` under `customHttpHeaders`, or a URL with a user name and password) is refused with 400 `source_secrets_withheld` and discarded. Run Edit Run's UptimeRobot export removes exactly these before upload and marks each one (`"[removed]"`, a `removed@` user name, `?api_key=removed`), so its pages are accepted as they are, user names, other headers and request bodies included. Uptime withholds every request field itself: `httpUsername`, `httpPassword`, `customHttpHeaders` and `postValueData` values, Pingdom header values, user names, passwords and post data never reach a monitor, revision, plan or import record, and the entry is mapped to a local credential reference or refused exactly as the move-in screen does (a monitor whose URL carries a user name or a credential parameter such as `?api_key=` is refused alone, with its reason, and the door removes the parameter's value). The door keeps an upload's original bytes under their hash, installation-local, as Base's door does, except that a plan drops them when they held a URL credential part, even a marker. It uses the existing importer’s supported types, differences, credential references and validation. A record matches the monitor its earlier move created, otherwise the monitor with its name, which it changes in place and leaves running or paused as it was. Newly imported monitors arrive paused. Catch-ups retain source IDs; Base refuses native edit conflicts and reports missing source records without deleting them.

The signed-grant protocol is documented in [the vendored Base door](https://github.com/runeditrun/base/blob/052e5ea88c1e7b73cca10c4813524a5f72580af8/modules/import-kit/src/door/README.md) (rer 0.2.71). The same pipeline is the owner's own import path: **Settings › Backup and files** and `node scripts/definitions.mjs apply` call `POST /api/operator/import/{uploads,plan,apply,status,reconcile,undo}` with the owner's session, the exact app `Origin` and an `X-Import-Source` header naming the source, whether or not Business imports are on. There is no other import route. Each request needs a fresh short-lived ES256 grant. Upload checks every chunk and the complete bundle hash. Plan writes no native monitor or evidence; apply requires the retained plan’s exact reviewed fingerprint and signed owner approval. Reconcile reads the actual monitors and import provenance. Original bytes, plans and grants stay in this installation and are excluded from portable archives; native definitions and revisions use Uptime’s existing archive.

Business imports appear in **Settings › Backup and files** under **Past imports** with “Approved via Business by” the owner, the approval time and fingerprint; the owner's own door imports read “Approved by”. An apply that fails shows as **Apply failed** with its reason code, never as applied: that plan cannot be applied again, so plan the export again for a fresh approval. If the failed apply had already written some monitors, **Undo this batch** rolls it back first. **Undo this batch** remains available even after Business is switched off or its signing key is revoked. Undo releases the monitors a move created: they stay in Uptime, paused, with their revisions and evidence. Undo leaves a monitor the owner edited or enabled since the move as the owner left it and reports it in the batch; it releases the rest, and the batch reads as undone with its time. Undo snapshots newest first. Each source keeps one lineage, so a later move of the same source is a catch-up of the last applied snapshot, or a new baseline once every snapshot is undone. A new baseline never takes back a released monitor: its plan explains each such record ("Imported before and released by undo or erasure; it stays in Uptime as its own monitor. Erase that monitor to import it again.") instead of offering it as an addition, and an unchanged released record reads as unchanged. Reconcile and catch-up planning read the imported set in a number of queries that does not grow with the set or the chain: in a chain of 15 catch-ups at the 100-monitor limit, every catch-up from the second on plans with the same statement count (the first reads no earlier catch-up's history, so it needs three fewer), and every reconcile after the base import reads the same count.

Erasing a monitor also withdraws the indivisible source exports of its source's lineage and retires that lineage's retained uploads, plans, approvals, failure facts and undo authority, in the same database transaction. An archive Business took of an export that names the monitor goes the same way, even when it is the only copy left: its bytes are withdrawn, its header (id, tool, time, hash, size and counts) stays, and `restore-check` answers 410 `archive_withdrawn`. The next move of that source starts a new baseline, in which the erased monitor's record can be imported again. Other monitors from that export remain in Uptime with their own revisions and evidence; they are released, so that baseline explains them instead of re-creating them.

Run Edit Run shows whether your private runner is online by calling `POST /api/rer/runner-status` with a signed `runner-status` grant under the same key ring. Uptime answers only `{"state": "fresh"|"stale"|"never", "lastContactAt"}`: fresh means a private runner's authenticated request within the console's 2-minute contact window, and hosted Worker checks never count. The runner key stays in Uptime. Any other grant, an expired one, one for another installation or key, a revoked key and an unsigned request are refused.

During a switch-over, Run Edit Run checks what Uptime sent and created by calling `POST /api/rer/cutover-status` with a signed `cutover-status` grant and the body `{"since": "<ISO time>"}`. It is read-only and answers counts, ids and hosts only: `deliveries`, one `{destination_id, host, sent_since, ok_since}` per alert destination (a webhook or Slack destination's host, `null` for email; deliveries that made an attempt since that time and those the receiver accepted), and `created_since: {monitors, incidents}`. Destination names, email addresses, endpoint paths, signing secrets and monitor or incident content never leave Uptime. A self-hosted install without the owner-claim trust answers 404; an unsigned request 401; any other grant, an expired one, one for another installation, owner or key, and a revoked key 403; a request other than POST 405; and a body without an ISO `since` 400.

To revoke access, switch Business imports off or expand **Grant signing keys**, select the key ID and save. Revoking a key is permanent for that ID, including after re-enabling imports; configure a new signing-key ID to grant access again. A synthetic public-door journey covers off-by-default 404, upload, zero-write native plan, fingerprint-checked apply, reconciliation, history, undo and persistent revocation, and runs Base's public conformance check through both the Business and owner doors. No real customer export was used.
