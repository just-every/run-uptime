Your monitoring history is yours to take with you. Uptime can export an archive of your installation and restore it into a new installation with empty product data and an established receiving owner. This page covers the commands, what travels, and what you have to do after a restore or erasure.

## Export and restore

In the console, open **Settings › Backup and files** to download or restore a backup. A download holds up to 2 MiB, about a day of one monitor checked every minute, and is refused beyond that. Whatever it saves, it also restores. Because a restore keeps the original of each record that it pauses, a restored installation near that size can be too large for the next download: then [back it up in pages](#back-up-a-large-installation). Set up the receiving installation without `UPTIME_START_URL` so the monitor list stays empty. If you chose owner review, leave **Your website** empty and choose **Continue** before restoring.

### Replace a local computer

A new checkout supplies the software. **Export monitors** supplies the monitor
rules. To take check history and incidents too, use **Download backup** and
**Restore a backup** together, or the [CLI archive](#transfer-from-the-command-line)
when the console file would exceed 2 MiB. Never reset the source to make room.

1. Prepare a separate installation with its own owner. Leave **Your website**
   empty. Even a single existing monitor prevents a restore. Identify who will
   watch for problems while checks are stopped.
2. Record the original monitor count, schedule, rules, last passing check and
   the start and recovery times of the last incident. Use UTC on both sides.
   Note location, time zone, External check URL and who should receive alerts.
   Take a final full backup. Keep it private. Copy just the finished file.
3. Restore into the empty installation. Check the same monitor IDs and incident
   times before resuming. A name alone proves neither history nor file integrity.
   A paused monitor can show old passing results without checking anything now.
   If an incident was open at backup, **Incidents** shows its imported history
   with recovery unknown. Time stops at the last saved evaluation that still
   identified that incident as open. If only the confirmation is known, the
   record adds zero time. The receiver starts with no active incident.
4. Review the receiving settings and contacts. For an HTTP monitor, edit the
   existing monitor and choose a receiving location under **Check from**.
   For local practice only, use the new address from `rer run practice-target`
   with the same path. Save and choose **Resume**. Wait for new scheduled
   results. Check that the next incident can open and recover separately.
5. Keep the original stopped and intact until the owner has checked continuity
   and made a backup of the replacement. A completed restore has no batch Undo.
   If the move fails, stop the replacement before returning to the original.
   Preserve any newer records separately. The installations cannot merge histories.

### Check your backup

For a local or hosted console backup, choose **Download backup** under **Settings › Backup and files**. Open the downloaded `.json` and search for your monitor names, or list the names with `jq`. Replace `uptime-backup.json` with your filename.

```sh
jq -r '.payload.tables.monitors[].definition | fromjson | .name' uptime-backup.json
```

For a CLI `.rer` archive, run this with Python 3 and supply the file you just exported. It decodes the Uptime payload locally and prints the monitor names.

```sh
python3 - exports/uptime.rer <<'PY'
import base64
import json
import sys

with open(sys.argv[1], encoding="utf-8") as archive:
    payload = b"".join(
        base64.b64decode(item["data"], validate=True)
        for line in archive for item in json.loads(line).get("items", [])
        if item["kind"] == "payload" and item["name"] == "uptime"
    )

lines = iter(payload.splitlines())
header = json.loads(next(lines, b"null"))
if header is None:
    sys.exit("No Uptime payload in this archive")
if header.get("kind") == "uptime-chunks":
    rows = []
    fragment = bytearray()
    for line in lines:
        chunk = json.loads(line)
        if chunk["table"] != "monitors":
            continue
        if chunk["kind"] == "chunk":
            rows.extend(chunk["rows"])
        elif chunk["kind"] == "fragment":
            fragment.extend(base64.b64decode(chunk["data"], validate=True))
            if chunk["last"]:
                rows.append(json.loads(fragment))
                fragment.clear()
    if fragment or len(rows) != header["counts"]["monitors"]:
        sys.exit("Incomplete monitor records in this archive")
else:
    rows = json.loads(payload)["payload"]["tables"]["monitors"]

for row in rows:
    print(json.loads(row["definition"])["name"])
PY
```

To check archive integrity and confirm that the data restores, follow the restore procedure into a separate empty installation.

### Transfer from the command line

Both commands need a native owner session with a second factor verified in the previous five minutes. Verify it **while dev is still running**.

1. Enroll a factor under **Settings › People › Security and keys › Manage second factors** if you need one. See [Second factors](/docs/mfa) for enrollment and recovery codes.
2. In a private Bash or Zsh terminal in the checkout, replace the example address below with the exact address printed as `RER_READY`. The `local-session` command issues a new native session that still needs factor verification, even if you already verified in the browser. Copy the `cookie` value, including its name and the equals sign, into the hidden prompt in the second block. Keep it out of shell history and logs.

   ```sh
   UPTIME_ORIGIN=http://127.0.0.1:8787
   rer run --script scripts/mfa.mjs local-session --origin "$UPTIME_ORIGIN"
   ```

   ```sh
   read -rs UPTIME_ACCESS_COOKIE && export UPTIME_ACCESS_COOKIE
   ```

3. With a passkey, [verify this CLI session in your browser](/docs/mfa#verify-a-local-cli-session-with-a-passkey), then go to step 4. With an authenticator, run the first line below, type your current code and press Enter, then run the remaining lines. For an unused recovery code, use `recovery-use` in place of `totp-verify`. If you just used an authenticator code in the browser, wait for the next one.

   ```sh
   read -rs UPTIME_MFA_CODE
   ```

   ```sh
   UPTIME_MFA_CODE="$UPTIME_MFA_CODE" rer run --script scripts/mfa.mjs totp-verify --origin "$UPTIME_ORIGIN"
   unset UPTIME_MFA_CODE
   ```

4. Once verification succeeds, stop dev with Control-C in its terminal, or run `rer dev --stop` if it is in the background. Within five minutes of verification, run:

   ```sh
   rer export --output exports/uptime.rer
   unset UPTIME_ACCESS_COOKIE
   ```

To restore into a new local installation, make a separate folder and run `rer install just-every/run-uptime` there. In its new `run-uptime` checkout, run `rer setup --owner-email EMAIL --non-interactive`, replacing `EMAIL` with the receiving owner's address. Omit `UPTIME_START_URL` so the receiving monitor list stays empty. Start `rer dev` and open its private `RER_OPEN` link to sign in. Copy the archive to `exports/uptime.rer` in that checkout and keep the file private. Repeat steps 1–3 with the receiving owner's own session and second factor. Stop receiving dev and run the following within five minutes of verification:

```sh
rer import --input exports/uptime.rer --yes
unset UPTIME_ACCESS_COOKIE
```

If the proof expires, start dev again and verify before retrying. Restore keeps the receiving installation’s owner and settings. Archives from 0.1.2 or earlier must be re-exported from the upgraded installation first.

Exports refuse to run, and name the reason, when an installation exceeds the archive limits, rather than silently cutting data off.

## Back up a large installation

An installation that has run for months outgrows a single archive: the console download ends at 2 MiB and `rer export` at 64 MiB. Both refuse such a history after a short look at its size. Use these instead.

| What | Works on a database of several gigabytes | What it does to checks and alerts |
| --- | --- | --- |
| Backup in pages (`scripts/backup.mjs`) | Yes. Reads everything an archive carries, a piece at a time, and restores into an empty installation. [Its limits](#limits-of-a-backup-in-pages) | They go on between two pages. In a local test on a 2.3 GB store the slowest page took about 0.2 seconds, and every check of the minutes in between completed |
| [Cloudflare's Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) | Yes. Always on, nothing to run beforehand. Reaches back 30 days on the paid plan, 7 on the free one | None until you restore. A restore overwrites the whole database and cancels the requests under way |
| [Cloudflare's SQL export](https://developers.cloudflare.com/d1/best-practices/import-export-data/) (`wrangler d1 export`) | Yes, by Cloudflare's documentation; not timed here on a large store | It blocks every other request to the database while it runs, so checks and alerts stop. Run it only when you can accept that |
| Console download, `rer export` | No, they refuse | Next to none |

**Before a risky change**, note a Time Travel bookmark from the checkout that deployed the installation. Restoring to it undoes everything after it, including erasures, so repeat any erasure made since.

```sh
rer run --script ./node_modules/wrangler/bin/wrangler.js d1 time-travel info uptime-monitor-NAME-db
```

### Save a backup in pages

Put a live session of a workspace owner or administrator in `UPTIME_ACCESS_COOKIE`, with a [second factor verified](/docs/mfa) in the last five minutes. For a local installation, [take the session from the command line](#transfer-from-the-command-line) and leave dev running. For a hosted one, sign in with your browser, verify your factor there, and copy the session cookie from the browser's developer tools as `NAME=VALUE`. Type it into a hidden prompt, so that it stays out of your shell history:

```sh
read -rs UPTIME_ACCESS_COOKIE && export UPTIME_ACCESS_COOKIE
```

Then run this from the checkout:

```sh
rer run --script scripts/backup.mjs save --origin https://uptime.example.com --output uptime-backup.ndjson
```

The five-minute rule holds for each page, so a long backup stops when the proof ends. Verify the factor again and run the same command: it goes on after the last complete page. A lost connection is treated the same way. When it is done, it checks the digest of every page and prints how many rows of each kind the file holds. To check a file again later:

```sh
rer run --script scripts/backup.mjs check --input uptime-backup.ndjson
```

The file holds one JSON object on each line, in this order:

1. What the backup consists of, and when it began.
2. The settings, incidents and alerts, with the checks they name (`records`).
3. The checks with their results (`slots`).
4. The audit (`uptime_audit`).
5. The passing checks that Uptime stores in less room (`waiting_checks` and `packed_checks`).
6. A closing line that says whether anything was erased meanwhile (`end`).

It carries [what an archive includes](#what-an-archive-includes) and leaves out [what an archive leaves out](#what-an-archive-leaves-out). Keep it private. A check that changed its place while the backup ran can be in the file twice, under one `id`; a restore takes it once.

### Restore a backup in pages

The file goes into an empty installation, never over a running one.

1. Set up a new installation of the same version, [locally](/docs/install) or [hosted](/docs/deploy). Leave out `UPTIME_START_URL`, and if you chose owner review, leave **Your website** empty, so that the monitor list stays empty. Its owner can be someone else than the owner of the old one.
2. Sign in there, enroll a [second factor](/docs/mfa) and verify it. Put that session in `UPTIME_ACCESS_COOKIE`, as for the backup. The session of the old installation does not work here.
3. Run this from the checkout:

   ```sh
   rer run --script scripts/backup.mjs restore --origin https://new-uptime.example.com --input uptime-backup.ndjson
   ```

4. If anything was erased in the old installation after this backup, export its erasure journal and add `--journal uptime-erasure-journal.json`. A backup that still holds something erased is refused. See [Erase a record](#erase-a-record).
5. When it is done, the command prints what came in and what was left out. Every monitor is paused and every alert destination is off. Enter webhook and Slack addresses and signing keys again, invite your people, set up alert routes, status pages and [runners](/docs/runner), enable each destination, and then resume each monitor.

The command reads the whole file first. If a page is missing or was changed, it says so and sends nothing. The new installation then checks every piece again when it arrives.

**If it stops**, run the same command again: it goes on after the last piece that arrived. That is also what to do when the five minutes of your second factor end, after you have verified it again.

**Until the last step, the new installation is still empty.** Its monitor list shows nothing, it checks nothing, and it refuses to create monitors, alert destinations, imports or discovery sources. The last step adds the settings, incidents and alerts and ends the restore in one transaction, so there is never half a restored installation. Do not deploy another version in the middle.

**To give up**, run this. It removes what arrived, a piece at a time, and leaves the installation empty and ready for another backup:

```sh
rer run --script scripts/backup.mjs abandon --origin https://new-uptime.example.com
```

What an installation has learned about erasures stays, also after you give up.

### Limits of a backup in pages

- **Settings, incidents and alerts together: 8 MiB.** They come back in one step, within the memory of a Worker. In a local test, 484 incidents of 60 monitors came to just under it, each incident with a down and an up alert to three destinations. An installation with more is refused when the backup begins, not when you need it: use Time Travel or a SQL export for it. The number of checks and audit entries has no such limit.
- **A restored installation takes the same room again.** A restore pauses or closes records, and keeps the original of each beside it. The backup holds such a record once for as long as nobody changes it, and the next restore pauses it and keeps the same original again. So you can back up a restored installation and restore that backup, as often as you need, also when the first one was at the limit. Only this backup does so: the console download and `rer export` hold both, and can grow to nearly twice the size after a restore.
- **What you do after a restore takes more room.** Each monitor that you resume adds about 1 KiB to the next backup for each recovery, because its earlier settings, its pause and its state from before all stay. An alert destination that you enable again adds its original too, and new incidents count as always. An installation that was restored may use 64 KiB more than the 8 MiB for this. If it was at the limit and you go beyond that, its next backup is refused when it begins. Nothing is lost, but then only Time Travel or a SQL export can save it.
- **Uptime 0.5.99 and earlier cannot read this file.** If you go back to one of them, keep the file and restore it with 0.5.100 or later. Time Travel and a SQL export do not depend on the version.
- **History from after the backup began belongs to the next backup.** The file holds every check that was finished when the backup began. A check that was still running can come back finished, as interrupted, or not at all.
- **An erasure while the backup runs makes the file useless**, because it may still hold what was erased. That includes a temporary monitor that an agent removes. The command says so: remove the file and save a new one.
- **The digests show that bytes changed, not who made the file.** Restore only files you trust.
- **It takes time and database writes.** In a local test, 1.3 million checks made a file of 689 MiB with 1,893 pages. It was saved in 97 seconds, with checks running, and restored in 220 seconds, both without the tenth of a second that the command waits between two pages. The restore wrote up to a million rows. A hosted installation has not been timed; expect it to be slower, and to verify your second factor several times.

**What not to run on a large database:** `SELECT COUNT(*)` over its tables, or any query without a bound. D1 answers one request at a time and a count reads every row, so checks, alerts and clean-up wait or fail meanwhile. An agent asks `uptime.storage.read` instead: it gives the size of the database and the most rows each table can hold, and reads two rows of each table.

## Export selected monitors

The authenticated archive endpoint accepts repeated `monitor` parameters, for example `GET /api/archive?monitor=MONITOR_ID&monitor=OTHER_MONITOR_ID`. Use an existing workspace owner or administrator session with a second factor verified within the last five minutes. Scoped accounts cannot export workspace archives. Omitting every query parameter keeps the ordinary whole-installation export. Empty, duplicate, unavailable or more than 500 selected IDs are refused; unsupported query parameters, including a time range, are refused too.

A selected archive contains exactly those monitor IDs, every retained revision and slot for them, their observations, unexpired failure snapshots, heartbeat runs, source history, cleanup debt, incident collaboration, outbox events, scheduled reports and associated notification jobs, deliveries and attempts. Flat original-history copies follow the same selection. No selected history is clipped to a date or to the console's history page limit. Credential exclusions and inactive restore rules are the same as for an ordinary archive.

Some history belongs to the installation as a whole. Every selected archive preserves all permanent audit entries, erasure receipts and the complete source erasure journal, migration records, destination definitions and their original-history copies, incident category settings, definition-batch headers, auxiliary attempt journals and discovery sources with their finished run snapshots. Rejected discovery decisions and notification test jobs also remain shared history. Adopted discovery decisions and definition-batch entries follow their monitor. Batch header counts describe the original source batch, including entries outside the selection; they are not a claim about the number of selected entries. Shared destination definitions may include email addresses even when that destination has no selected monitor history. Review this shared content before giving an archive to anyone else.

Replay records with a JSON event body follow that body's monitor identity; unscoped test replays remain shared. An opaque or unidentifiable replay refuses a selected export because it cannot be scoped safely. Use a whole-installation export for that history. A monitor dependency in any retained revision, a service report naming an unselected member or another unresolved cross-selection relationship also refuses the export. Explicitly select every referenced monitor, within the existing bounds. Uptime never adds a monitor implicitly or drops a referenced record to make the export pass.

The archive digest covers a `selection` object containing the sorted requested IDs and the shared-record policy `installation-history-v1`. Restore verifies that those IDs exactly match the archive's monitors and validates the complete portable relationships before writing. After restore, a new ordinary export describes the receiving installation; request a selection again to record new selection metadata.

Limits still apply to the projected archive, including shared history: 500 monitors, 10,000 rows per table and 2 MiB for the entire JSON document. An over-bound request returns an error without a partial archive or product changes. Successful selected exports record an authorization audit receipt after taking their snapshot; refusals add no export receipt. Larger resumable transfers use the separate chunk transport below. Time-range selection, hosted-scale qualification and console selection and bound controls remain pending.

## What an archive includes

- Monitor definitions and their immutable evidence.
- Outbox events, the record of incident changes.
- Notification destination definitions and delivery history that remain in the source after erasure: kind, name, enabled setting and, for email, the address.
- Erasure receipts with per-table affected-row counts and completion time.
- The permanent action audit, with opaque subject references and anonymised actor references.
- The source erasure journal used to prevent later restores from reviving erased source rows.

## What an archive leaves out

- Sign-in sessions.
- Runner grants and heartbeat keys.
- Request credential references.
- Legacy local sign-in records. They are installation-local, have no viewer, and remain until their associated operator is erased or the local installation is reset.
- Webhook and Slack URLs and signing keys.
- Every other installation credential.

Your private settings file is not part of the archive either. See below.

## Restore rules

Restore is deliberately cautious, so that importing history can never wake anyone or start checking by surprise.

1. **Product data must be empty.** Restore does not merge into existing product or history records. Before local CLI import, set up the receiving checkout with its owner and private settings; restore preserves them.
2. **Monitors start paused.** Nothing runs until you deliberately resume monitoring.
3. **Destinations start disabled.** Re-enter each webhook or Slack URL, and any email address missing from the archive, then enable the destination yourself.
4. **Unfinished work is interrupted.** Checks that were mid-flight are marked interrupted, not completed.
5. **Imported alerts are quarantined.** Imported notifications never send automatically.

Imported evidence stays as history. It cannot make a restored monitor look healthy now.

An archive carries a digest, which detects changed bytes. It does not tell you who made the archive, so only restore archives you trust.

## Erase a record

An owner can erase a monitor, notification destination, or operator while at least one active owner remains. Monitor erasure removes its revisions, scheduled evidence, heartbeat authority, incidents, related notification work and archive-history copies. Destination erasure removes the destination and all its credential versions, dependent notification jobs, delivery attempts and outcomes, replay entries, and matching archive-history copies. Operator erasure removes that operator's sessions, sign-in tokens, invitations and legacy development sign-in records. The original owner can also be erased while another active owner remains: its setup claim stays closed, with its operator reference replaced by an unrelated anonymous identifier. The receipt counts that bootstrap row as anonymised. The console returns a receipt with the entity kind, per-table affected-row counts and completion time. Its count record is stored with the permanent product data and travels in later archives.

The monitor action asks you to type its current name. Deleting a notification destination is an erasure. Audit entries remain; their subject references do not contain the erased monitor name, address or URL. When an operator is erased, earlier audit entries retain the action and time while that operator's actor reference is anonymised. The audit travels in later archives.

**Before erasing an operator, use 0.5.121 or later.** In 0.5.120 a runner request could carry an agent’s key in several parts. Searching across the separators could mistake part of another address for the operator’s address and redact the other request’s decision and replay record. Uptime now checks each part separately, including on existing requests. An exact mention still counts. The fix cannot reconstruct previously redacted records.

Give each new action an opaque idempotency key, such as a random UUID. Keep the same key when checking its outcome. Avoid names and addresses in keys. An agent’s key can also travel with saved monitoring instructions. Erasing an operator does not search and rewrite arbitrary text in those instructions.

Erasing an operator does not change `OWNER_EMAIL` in saved settings or the hosted Worker binding. If it named the erased operator, a surviving owner can still sign in with their own email and export from the console. Before using local `rer` commands again, stop dev and change only `OWNER_EMAIL` in `data/local-secrets.json` to an existing surviving active owner. Preserve every generated key and all other settings, then run `rer setup --owner-email EMAIL --non-interactive` with that same email. Supplying the new email to setup without first updating the saved setting is refused. This selects an existing owner; it does not create or transfer an identity. On hosted installations, the deployment owner must update the `OWNER_EMAIL` binding separately; D1 erasure does not change provider configuration.

The last active owner cannot be erased. For a local installation, use `rer reset --yes` to remove the installation and set it up again. For a hosted installation, redeploy a replacement installation and establish its owner.

Uptime has no R2 storage or upload feature, so there are no uploaded attachments associated with an entity. Local erasure cannot remove an archive that someone already downloaded, recall an email, webhook or Slack message already sent outside the installation, or stop a request already in progress from reaching its provider.

To restore a backup that is older than an erasure, name a later backup of the same installation with it:

```sh
rer import --input exports/older-uptime.rer --journal exports/later-uptime.rer --yes
```

Uptime reads from the later backup what was erased up to then. If the older one still holds any of it, the restore is refused and none of its data comes in. Restore the later backup instead.

You can also use the erasure journal alone. After an erasure, open **Runner / Archive** in the source installation and choose **Export erasure journal**. If you need to restore an older offline archive, provide that later journal with it. For local import, use its absolute path in `UPTIME_LATER_JOURNAL`:

```sh
UPTIME_LATER_JOURNAL=/absolute/path/to/uptime-erasure-journal.json rer import --input exports/older-uptime.rer --yes
```

The console restore accepts the same JSON file under **Later erasure journal**. An old archive by itself cannot reveal a later erasure when restored into a brand-new installation that has never received the journal. This is a limit of Base's offline transfer model. Keep the current post-erasure archive or journal available with any older offline copy.

## Keep your settings separately

Your private settings are installation credentials, and they are not portable archive data. Keep them in their own backup, apart from the archive.

- Local installation: `data/local-secrets.json`.
- Hosted installation: `.rer/deploy/production-secrets.json`, and `.rer/deploy/environments/<environment>/secrets.json` for each separate environment.

Notification credentials are encrypted with a key derived from the installation's `SESSION_SECRET`. If that secret is lost, destinations need their addresses entered again. See [Notifications](/docs/notifications).

## Storage growth

Observation metadata and legacy development sign-in records are not deleted by age or count. Erasing an operator removes captures tied to that operator; `rer reset --yes` clears local captures with the installation. Operator erasure is explicit and separate from retention. Limits on views and archives are not a retention policy. Plan to watch storage over time: a hosted D1 database ends at 10 GB, or 500 MB on Cloudflare's free plan.

A monitor an agent made can take more room because Uptime checks and records the agent's authority on each scheduled check: one decision that names the check, the agent and the policy, and one receipt in Uptime's own audit. An agent reading the results also adds audit records. Even with a fixed set of monitors, history keeps growing.

- Uptime can pack an eligible passing Worker check into its availability record after two days. You can still read its attempts, timing and results. The newest day of each monitor's separate check rows stays in place. Failed checks, retries and checks linked to alerts keep their rows.
- A delivered handover to a runner can give up its duplicate instructions after one day and its remaining row after 31 days. A completed agent request with a repeatable result has a 30-day replay window. After that, repeating the request can start new work.
- Automatic cleanup keeps both the agent's decision history and Uptime's permanent audit. New agent reads and autonomous scheduled checks keep the policy rules that could decide them. Earlier audit entries retain the policy evidence originally recorded. The installation holds the agent's records locally. The product backup includes Uptime's audit and erasure receipts.

These ages are eligibility thresholds. Packing and handover cleanup run in small batches every five minutes after the checks and alerts. They wait an extra day for work to collect, and a backlog can take longer. The database can reuse space without shrinking the file.

### What maintenance costs

For a passing check stored from individual rows, Uptime can read fixed settings from the monitor revision that ran. It still saves each probe’s actual comparison address, response evidence and receipt time. This leaves existing packed history alone. After scheduled cleanup has emptied a delivered handover, a separate step can help the database reuse its space. It keeps every field and key, skips handovers already due for expiry and runs on the same five-minute schedule.

**Allow for extra writes.** The step follows new arrivals and does less work when they slow down. It can touch up to 30 rows in a five-minute period. In local D1 tests that cost up to 120 row and index writes plus one progress write, or two when first saving progress. That gives a maximum of **34,849 extra writes over 288 successful periods** for this step on the tested schema. Checks, polling, expiry, other databases and failed work need their own allowance.

On a fictional installation with a month of handovers and 16,560 more arriving daily, the step caught up in just under 19 days. It still cost about **0.81 extra writes per new handover** over the next three full days. In a separate busy day with 16,560 actual agent checks, 0.5.120 already used 882,870 writes, above the 100,000 daily reference. The same work used 896,337 in 0.5.121. Check the actual plan and account usage before relying on a budget.

**Keep watching growth.** One local comparison measured 16.7% less added space including catch-up. After older handovers expired, growth was about 4% lower with closely spaced checks and 1.4% higher with sparse checks. Page layout, workload and expiry affect the result. History and audit records keep growing. These examples cannot predict hosted savings or extra days before a limit.

### When database space runs low

**Open Monitors as the owner.** If the database is likely to reach a D1 limit in less than 30 days, look above the monitor list for a date in UTC, current size, net growth per day and the time observed. An agent with workspace-wide owner authority sees the same `storageWarning` in `uptime.monitors.list`. A monitoring key cannot read it.

**Check the actual plan first.** Uptime cannot see your subscription. It considers Free (500 MB) while the size could fit there, and Paid (10 GB). A Free warning can appear on a paid account. Above 500 MB only the paid projection applies. These are decimal estimates per database. Neither the daily write allowance nor account-wide storage is measured here.

A scheduled run takes the size from an ordinary D1 answer at most once every six hours. Uptime keeps at most 29 time and size pairs and the current warning state in this installation. It divides the change between the oldest and newest sizes in the last seven days by the elapsed time. It needs a day of observations for a rate. It can show a limit already reached sooner. Flat or shrinking sizes give no future date. Missing sizes add no sample. After 12 hours without a new reading the last warning is marked stale. A gap of more than a week means building a new history.

A burst, maintenance or missing runs can change the estimate. **No warning does not establish that there is enough space.** When owner mail is configured, Uptime makes one attempt to the owner’s sign-in address after another sample confirms the risk, or immediately within a day of the limit. An interruption after claiming the message can lose that attempt. Uptime does not repeat it after an uncertain send. The notice in Monitors follows the latest reading. A new email needs a new risk after at least a day of observed relief with 35 days of headroom or no growth.

Verify a backup and test a restore in isolation while there is room. Arrange independent monitoring and alerts. Review unnecessary checks with the owner. Longer intervals can slow growth but delay detection. Ask an owner-authorized agent for `uptime.storage.read` to investigate. Its table sizes are upper bounds on row counts. A single row can hold hundreds of checks. Its `limitBytes` is the largest supported limit, not a plan lookup.

### If the database refuses writes

A scheduled check needs to save its claim before probing. A probe can also run and fail to save the result. Either way there may be no new evidence, incident, alert or recovery. Even the record of a scheduled run can be missing. Never rely on a final alert.

In a local test, we blocked writes at the database on an invented installation. The signed-in owner could still read the last saved data. The overview showed **Unknown** after the schedule went stale. The health endpoint and agent listing needed writes and returned HTTP 503. With only the result write blocked, a probe ran and left no result. Once writes worked again, Uptime recorded that check as interrupted. New checks detected the continuing outage and then its recovery. A local receiver got an opening and a recovery. The missing intervals stayed missing. This exercise did not exhaust a hosted database.

A read that also records access can fail. An alert already handed off may arrive even if Uptime could not save its receipt. After restoring capacity, verify fresh scheduled results and check open incidents, pending deliveries and receipts against the receiver. Keep gaps unknown. Do not replay checks or resend alerts to fill a gap.

## Resumable chunk transfers

Uptime has no fixed total monitor count. Whole-installation archives remain subject to byte and table limits. An explicit selection accepts up to 500 monitor IDs. Check runner throughput, storage and hosted quotas before enabling more checks.

`rer export` writes a Base installation archive containing a chunked Uptime payload. The payload begins with a manifest of table counts and chunk descriptors. Each descriptor names its table, row count, UTF-8 byte count and SHA-256 digest of the following chunk's JSON bytes. Each JSON chunk is at most 128 KiB. A larger row, such as a frozen service report, travels as ordered byte fragments with explicit offsets and a final marker; its complete UTF-8 row is validated before restore. A long erasure journal also travels in digest-checked chunks, with its complete count in the manifest. Base additionally verifies each transport part and the complete archive. No chunk becomes product data until the complete graph passes the same schema, references, original-history, owner and erasure checks as an ordinary restore.

If the command is interrupted after its job is created, repeat the same command with the same absolute archive location. A private checkpoint beside the archive binds its job to the installation, owner, direction and file. Import also binds the complete input file digest. Reverify a second factor and supply a current `UPTIME_ACCESS_COOKIE` before retrying. A fresh session of the same owner can resume; the checkpoint itself grants no access. Changed files, foreign handles and source captures invalidated by erasure refuse. Failed transfers keep their job and partial file; successful export releases its source job and removes its checkpoint. The final destination archive must still be a new file.

Native clients use `/api/archive-transfer/exports` and `/api/archive-transfer/imports`. Every request needs a live workspace archive session with a factor verified in the last five minutes; writes also require the installation's exact `Origin`. Read `GET /api/archive-transfer/exports` for current table counts and transfer bounds before creating a job. Create an export with `POST {}` or `POST {"monitors":["MONITOR_ID"]}`. Advance it with `POST /ID/advance` and `{"expectedPart":0,"maxParts":16}`; read `GET /ID` after interruption and continue from its `completed` count. Once complete, `GET /ID/download` streams the manifest, verified parts and closing receipt. Keep the job ID privately, download and verify the archive, then `POST /ID/abort` to release its saved capture.

To restore, `POST {"confirmed":true,"manifest":MANIFEST}` to the imports collection in an empty receiving installation. Upload each transport part with `PUT /ID/parts/INDEX`. Read `GET /ID` after interruption; previously accepted identical parts are idempotent and conflicting parts refuse. Finish with `POST /ID/finalize` and the closing `contentHash` and `archiveHash`, plus `laterJournal` when required. Creation and finalization admit up to 8 MiB of metadata so the full existing erasure journal can travel independently of the small part-upload bound. Restored definitions remain paused, unfinished leases become interrupted, delivery stays quarantined, original history remains immutable and the receiving owner and local settings remain local. A revoked session or stale factor cannot advance, upload, finalize or download.

The new transport currently retains an encoded payload bound of 64 MiB, one million rows per table and a 128 KiB manifest. These are explicit refusal bounds, never truncation or storage measurements; validation still materializes the graph and needs memory beyond the encoded size. The ordinary console JSON route still has its legacy 2 MiB document and 10,000-row limits; use the chunk transfer for larger history. Completely bounded-memory snapshot construction and restore, the full 500-monitor and 90-day proof, OPS-001 qualification at that scale, time-range integration through its existing landing owner, hosted measurements and console selection and bound controls remain outstanding. Synthetic revision-load tests are engineering fixtures, never substitutes for that monitoring history.
