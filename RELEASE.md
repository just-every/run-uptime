# Release Uptime 0.5.97

You can now move the end of a quiet window in one act, with no gap in which people are paged. A copy of Uptime on your own computer says plainly when nobody is told and when an outage cannot be confirmed, and it no longer fills the disk. The public pages take a newcomer to a watched site.

Work that takes longer. A planned or running quiet window could only be cancelled and planned again, and a check that failed in between paged people. Change end on the monitor page, or uptime.maintenance.move_end for an agent, now gives the window another end that is still ahead, on every monitor it covers. Its start, monitors and mode stay as they are. The window lists who moved its end, when, and from what to what. If somebody else moved the end first, nothing changes and you see the present end. An agent can lengthen any window it may plan, but it can shorten or cancel only a window that is wholly its own. A window that is over stays over, and a weekly window has no single end to move: plan a one-time window beside it. uptime.maintenance.read now names the monitors that each window covers.

A page that was open before the end moved could put the old end back when it saved something else, such as Pause or Quiet alerts. That no longer happens. Reload pages that were open during the update.

Nobody is told. A copy that runs on your own computer sends no email, yet it listed the owner's email as a contact that hears about outages. With only email contacts, its pages and its answers to an agent now say that nobody is told, and ask for Slack or a webhook. A dry run on such a copy no longer counts a recorded email as an alert. Hosted installations with working email are not affected.

An outage that is never confirmed. With one location, a failure counts as an outage only while the external check still loads there. When the external check fails too, no alert goes out. The monitor page now says so, names the address that does not load, and says where to choose another.

A copy on your own computer. It kept a trace of every request, private check-in addresses included, and could fill the disk within days while it watched. It now keeps none, and the next start removes the old ones. Monitors, results and settings are not touched. The practice demo starts in a checkout that was set up at localhost, and the sign-in and second-factor commands answer at once when an agent runs them.

The public pages. Getting started explains how to leave a copy watching after a restart, how to keep its port, and which steps ask for a second factor. Notifications says where to see how long something was down and who was told. Statements about checks, alert routes and heartbeats that contradicted each other are corrected.

There is no migration, and no dependency or setting changes.

To undo, return the code to v0.5.96 on the same stores. Quiet windows that were moved keep their new end and stay quiet until then, but v0.5.96 cannot move an end and does not show who moved it. There, an agent that lengthened a person's window can also cancel it, and a page opened before a move can put the old end back. A copy on your own computer lists email as a contact again and stores request traces again. Never rewind data or replay checks, approvals or deliveries.

Never return to v0.5.88 or earlier after an agent has renamed a running monitor.

Before changing code, take a matched backup. Pause producers and new handoffs at the service boundary, including Cron, console kicks, agent and native writes, private claims, queue consumers and new heartbeat submissions. Leave completion intake open for outstanding work. Drain leases and reconcile uncertain deliveries before stopping the remaining writers. Do not pause each monitor individually. That would change its operational revision. Check the latest names, original assignment and sponsor, next due times, incident state and heartbeat sequences before reopening intake and scheduling. Resume normal work once.

Earlier limits still apply. During maintenance, a failed lookup still uses an attempt and a long window can exhaust retries. A fast runner clock near a window boundary can leave delivery uncertain. A notice already starting within about a tenth of a second of the acknowledgement may still send. Suspension can extend that interval.

Erasing a primary can also remove a backup’s queued recovery even if the backup accepted the fallback alert. Erasure leaves a delivery already handed over or on hold in place.

Before changing versions, stop writers and preserve a matched copy of the code and data. Keep later work separately. Returning to an earlier copy also returns to its delivery history. Reconcile uncertain sends before resuming delivery.

The upgrade to v0.5.96 added migrations `0118_dry_runs.sql` and `0119_pingdom_import_authority.sql`, which are additive. The upgrade to v0.5.82 added migration `0116_region_probes.sql`, which is additive; returning to v0.5.81 or earlier still needs the matched copy of that Worker and its data taken before the v0.5.82 upgrade. The upgrade to v0.5.80 added migration `0115_runner_regions.sql`, which is additive. The earlier upgrade from v0.5.73 added migration `0114_drill_record.sql`, and the deployment kit cannot put v0.5.73 back across that change.

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Record this environment’s serving Worker version ID and signed source before upgrading. For v0.5.96, the source is `aac829b6dc11dfd5fb5ad872a3907563d7d4222b`. Match the serving Worker to the completed receipt and compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the pre-upgrade record. Both matches are necessary but cannot prove secret inheritance.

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
