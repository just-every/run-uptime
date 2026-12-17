# Release Uptime 0.5.80

Browser journeys can now run every 2 minutes (the floor was 5) under a shared hard 45 second whole-run deadline, and a `goto` step can state the final response its page must answer, such as 200–299 and then 200–499. The first failing page stops the run. A journey can also carry time budgets for steps and for the whole run; a late step or journey fails with the time it took, and the Worker refuses a pass that broke a budget, so a runner older than this release cannot report a budgeted journey and its part reads Unknown until updated.

A monitor can confirm by a combined alarm in place of consecutive failed checks: at least N failed scheduled runs in each of M consecutive clock-aligned periods. A rule the alarm's 96-run record could not hold is refused when saved. A scheduled run counts once however many probes, attempts or steps it had. Manual checks, slow passes and runs with missing evidence never count. Monitors with no alarm are unchanged.

Public HTTP and keyword monitors can check from managed regions (North America, Europe, Asia-Pacific), and three monitors can watch one address from the three. A region is chosen only from an operator's binding of a location to a region, network and egress addresses, verified on every signed contact from a bound address. Names, what a runner reports and the edge's reading of where it connects from select nothing. Unbound, silent, relocated, altered or re-bound capacity refuses the save or reads Unknown with its reason, and never recovers an incident. Runners now sign their claims, so update and restart runners with the Worker or their regions read Unknown. Uptime supplies no regional machines.

Earlier limits still apply. During maintenance, a failed lookup still uses an attempt and a long window can exhaust retries. A fast runner clock near a window boundary can leave delivery uncertain. A notice already starting within about a tenth of a second of the acknowledgement may still send. Suspension can extend that interval.

Erasing a primary can also remove a backup’s queued recovery even if the backup accepted the fallback alert. Erasure leaves a delivery already on hold in place. If its reservation is released before sending and its opening alert is gone, the recovery can stay queued. Unmatched recoveries left by earlier erasures can also stay queued and keep waking the dispatcher. Uptime blocks those recoveries from sending.

Update the Worker and runners together. Older runners cannot start new incident deliveries through the updated Worker. Before changing versions, stop writers and preserve a matched copy of the code and data. Keep later work separately. Returning to an earlier copy also returns to its delivery history. Reconcile uncertain sends before resuming delivery.

This release adds migration `0115_runner_regions.sql`, which is additive. Restore a matched copy of code and data rather than running an earlier version on the migrated database. The earlier upgrade from v0.5.73 added migration `0114_drill_record.sql`, and the deployment kit cannot put v0.5.73 back across that change.

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Record this environment’s serving Worker version ID and signed source before upgrading. For v0.5.79, the source is `65e5c5e74424c19d2da56e0844b628866147fc4c`. Match the serving Worker to the completed receipt and compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the pre-upgrade record. Both matches are necessary but cannot prove secret inheritance.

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
