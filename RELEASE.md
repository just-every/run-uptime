# Release Uptime 0.5.92

Update now if anyone has used a second factor on your installation. Scheduled checks and alerts may have stopped without notice.

Who is affected. Any installation of v0.5.0 to v0.5.91 where someone used a second factor, such as an authenticator app, a passkey or a recovery code. About a week after that person signed in, their session expired. The clean-up at the start of each scheduled run then failed and stopped the whole run. From then on the hosted Worker ran no scheduled checks and sent no alerts, reminders or scheduled reports, and nobody was told.

What the update does. It fixes the clean-up. A stopped installation recovers at its first scheduled run after the update. You do not need to edit any data. Missed checks are not filled in afterwards, so that time stays Unknown in history and reports, and an outage during it was not recorded.

How to tell if yours stopped. Before updating, find a monitor that the hosted Worker checks and that is enabled and not paused. If its last check is much older than its interval, scheduled checks have stopped. A stopped monitor does not keep saying it is up. When its last result passes the monitor's Unknown after limit, three minutes by default for a new monitor, its state becomes Unknown. During planned maintenance it shows Maintenance instead. The 24-hour passing figure can still look good for up to a day, because it counts only time with results.

In the console, open Monitors. The line under each monitor's name ends with when it was last checked, such as checked 6d ago. The monitor's own page says No recent result. Waiting for the next check. Settings and Locations do not show the fault, and Locations still says Hosted.

For an agent, call uptime.monitors.list, or uptime.monitors.read for one monitor. Compare current.lastCheckAt, in epoch milliseconds, with definition.intervalMs where enabled is true. current.state is Unknown.

For metrics, read uptime_last_check_timestamp_seconds from GET /api/v1/metrics and compare it with the current time. uptime_monitor_state with state="Unknown" is 1. With format=json, read current.lastCheckAt for each monitor. The scrape itself still succeeds.

Saving a monitor or choosing Run now can start a few due checks on a stopped installation. If you have just done either, wait a few intervals and look again. A private runner can keep checking, so its monitors can look current.

No migration, dependency, permission or setting changes. To undo, return the code to v0.5.91 on the same stores. That brings this fault back. Keep the database, revisions, approvals and queues. Never rewind data or replay checks, approvals or deliveries.

Never return to v0.5.88 or earlier after an agent has renamed a running monitor.

Before changing code, take a matched backup. Pause producers and new handoffs at the service boundary, including Cron, console kicks, agent and native writes, private claims, queue consumers and new heartbeat submissions. Leave completion intake open for outstanding work. Drain leases and reconcile uncertain deliveries before stopping the remaining writers. Do not pause each monitor individually. That would change its operational revision. Check the latest names, original assignment and sponsor, next due times, incident state and heartbeat sequences before reopening intake and scheduling. Resume normal work once.

Earlier limits still apply. During maintenance, a failed lookup still uses an attempt and a long window can exhaust retries. A fast runner clock near a window boundary can leave delivery uncertain. A notice already starting within about a tenth of a second of the acknowledgement may still send. Suspension can extend that interval.

Erasing a primary can also remove a backup’s queued recovery even if the backup accepted the fallback alert. Erasure leaves a delivery already handed over or on hold in place.

Before changing versions, stop writers and preserve a matched copy of the code and data. Keep later work separately. Returning to an earlier copy also returns to its delivery history. Reconcile uncertain sends before resuming delivery.

The upgrade to v0.5.82 added migration `0116_region_probes.sql`, which is additive; returning to v0.5.81 or earlier still needs the matched copy of that Worker and its data taken before the v0.5.82 upgrade. The upgrade to v0.5.80 added migration `0115_runner_regions.sql`, which is additive. The earlier upgrade from v0.5.73 added migration `0114_drill_record.sql`, and the deployment kit cannot put v0.5.73 back across that change.

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Record this environment’s serving Worker version ID and signed source before upgrading. For v0.5.91, the source is `b5c7d3e3e1dc3ce2b27fe13ecef837950982df93`. Match the serving Worker to the completed receipt and compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the pre-upgrade record. Both matches are necessary but cannot prove secret inheritance.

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
