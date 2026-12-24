# Release Uptime 0.5.100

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

Never return to v0.5.88 or earlier after an agent has renamed a running monitor.

Before changing code, take a matched backup. Pause producers and new handoffs at the service boundary, including Cron, console kicks, agent and native writes, private claims, queue consumers and new heartbeat submissions. Leave completion intake open for outstanding work. Drain leases and reconcile uncertain deliveries before stopping the remaining writers. Do not pause each monitor individually. That would change its operational revision. Check the latest names, original assignment and sponsor, next due times, incident state and heartbeat sequences before reopening intake and scheduling. Resume normal work once.

Earlier limits still apply. During maintenance, a failed lookup still uses an attempt and a long window can exhaust retries. A fast runner clock near a window boundary can leave delivery uncertain. A notice already starting within about a tenth of a second of the acknowledgement may still send. Suspension can extend that interval.

Erasing a primary can also remove a backup’s queued recovery even if the backup accepted the fallback alert. Erasure leaves a delivery already handed over or on hold in place.

Before changing versions, stop writers and preserve a matched copy of the code and data. Keep later work separately. Returning to an earlier copy also returns to its delivery history. Reconcile uncertain sends before resuming delivery.

The upgrade to v0.5.100 adds migrations `0127_waiting_handoffs.sql` and `0128_restore_pages.sql`. The upgrade to v0.5.99 added migrations `0120_local_mail_authority.sql` to `0126_policy_receipt.sql`. The upgrade to v0.5.96 added migrations `0118_dry_runs.sql` and `0119_pingdom_import_authority.sql`, which are additive. The upgrade to v0.5.82 added migration `0116_region_probes.sql`, which is additive; returning to v0.5.81 or earlier still needs the matched copy of that Worker and its data taken before the v0.5.82 upgrade. The upgrade to v0.5.80 added migration `0115_runner_regions.sql`, which is additive. The earlier upgrade from v0.5.73 added migration `0114_drill_record.sql`, and the deployment kit cannot put v0.5.73 back across that change.

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Record this environment’s serving Worker version ID and signed source before upgrading. For v0.5.99, the source is `67070638635bc6e62ae2dc79be0714263952ddc7`. Match the serving Worker to the completed receipt and compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the pre-upgrade record. Both matches are necessary but cannot prove secret inheritance.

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
