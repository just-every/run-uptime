# Release Uptime 0.5.101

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

Never return to v0.5.88 or earlier after an agent has renamed a running monitor.

Before changing code, take a matched backup. Pause producers and new handoffs at the service boundary, including Cron, console kicks, agent and native writes, private claims, queue consumers and new heartbeat submissions. Leave completion intake open for outstanding work. Drain leases and reconcile uncertain deliveries before stopping the remaining writers. Do not pause each monitor individually. That would change its operational revision. Check the latest names, original assignment and sponsor, next due times, incident state and heartbeat sequences before reopening intake and scheduling. Resume normal work once.

Earlier limits still apply. During maintenance, a failed lookup still uses an attempt and a long window can exhaust retries. A fast runner clock near a window boundary can leave delivery uncertain. A notice already starting within about a tenth of a second of the acknowledgement may still send. Suspension can extend that interval.

Erasing a primary can also remove a backup’s queued recovery even if the backup accepted the fallback alert. Erasure leaves a delivery already handed over or on hold in place.

Before changing versions, stop writers and preserve a matched copy of the code and data. Keep later work separately. Returning to an earlier copy also returns to its delivery history. Reconcile uncertain sends before resuming delivery.

The upgrade to v0.5.101 adds no migration. The upgrade to v0.5.100 added migrations `0127_waiting_handoffs.sql` and `0128_restore_pages.sql`. The upgrade to v0.5.99 added migrations `0120_local_mail_authority.sql` to `0126_policy_receipt.sql`. The upgrade to v0.5.96 added migrations `0118_dry_runs.sql` and `0119_pingdom_import_authority.sql`, which are additive. The upgrade to v0.5.82 added migration `0116_region_probes.sql`, which is additive; returning to v0.5.81 or earlier still needs the matched copy of that Worker and its data taken before the v0.5.82 upgrade. The upgrade to v0.5.80 added migration `0115_runner_regions.sql`, which is additive. The earlier upgrade from v0.5.73 added migration `0114_drill_record.sql`, and the deployment kit cannot put v0.5.73 back across that change.

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Record this environment’s serving Worker version ID and signed source before upgrading. For v0.5.100, the source is `c7c722a1a07a6bd7cbc163e59510cb6fe7e42204`. Match the serving Worker to the completed receipt and compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the pre-upgrade record. Both matches are necessary but cannot prove secret inheritance.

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
