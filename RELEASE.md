# Release Uptime 0.5.95

One call now says what is broken and why. A check that is paused or does not run is never read as healthy, and a notice about slowness no longer shows as an outage.

What an agent can now do. Call uptime.incidents.list with no arguments. Each open incident says what confirmed it in reason, and lampRefused shows when Lamp took no notice from an alert. recovered lists the incidents that passing checks ended in the last 24 hours, with start, end and length. schedule says whether Uptime itself is running, when it last completed a run and what is failing. uptime.monitors.read gives an agent that may change the monitor the address and assertions checked now, in check. Creating a monitor answers with where it is watched from and warns when nobody would hear about an outage. uptime.destinations.propose saves an email address switched off for a person to confirm with a second factor; it needs the grant that changes destinations. uptime.destinations.read shows the answer to the last test. uptime.maintenance.cancel cancels or ends a window this agent planned. uptime.definitions.preview plans a move from another product without creating anything. uptime.reports.read also takes 90d, mtd, qtd, ytd and last-month.

A whole UptimeRobot account can be moved. Port, ping and DNS monitors, certificate reminders, tags and longer timeouts now come across. Importing a file again after this update may show changes and new checks. It has not been tried with a real UptimeRobot export.

When Uptime itself fails. One failing part of the scheduled run, or one broken monitor, no longer stops the rest. After two minutes the owner gets one message, and one more when it works again, at the email and Slack destinations whose recipient confirmed a drill, or else at the sign-in address. While checks do not run, an old result reads Unknown. Public /health gives the last run and the last complete run. Uptime cannot send anything if its schedule never starts or its database is down, so watch those from outside.

Pausing closes the incident. Pausing a monitor now closes its open incident with closedReason monitor_paused. It does not count as recovered, and repeat reminders for it stop. The alert of the outage itself still arrives, through a fallback contact if nobody has accepted it. Nobody is told of the pause. After you resume it and it passes, those who were told of the outage get the recovery. A connected Lamp or Oncall is told nothing at the pause or when a monitor is removed. An incident that a pause made before this update left open closes the same way at the next full hour (UTC), dated at the pause; repeat reminders for it can still arrive until then. The exception is a paused Oncall drill check, whose incident stays open until you resume it and it passes.

Slow notices. Lamp and Oncall take outages only, so Slow notices are no longer sent to them. Saving an email destination without changing its address no longer fails.

No migration, dependency or setting changes, and no new kind of grant. A healthy scheduled run makes one more database call than before, and a run in which something failed up to four more. Nothing needs doing after updating.

To undo, return the code to v0.5.94 on the same stores. An incident that a pause closed, whose monitor has not passed since, shows as open again, without reminders or escalations. One that was resumed and passed shows as recovered. Export and restore keep working. Lamp and Oncall get Slow notices again. A proposed address stays saved and switched off, but switching it on no longer asks for a second factor and agents can test it. Keep the database, revisions, approvals and queues. Never rewind data or replay checks, approvals or deliveries.

Never return to v0.5.88 or earlier after an agent has renamed a running monitor.

Before changing code, take a matched backup. Pause producers and new handoffs at the service boundary, including Cron, console kicks, agent and native writes, private claims, queue consumers and new heartbeat submissions. Leave completion intake open for outstanding work. Drain leases and reconcile uncertain deliveries before stopping the remaining writers. Do not pause each monitor individually. That would change its operational revision. Check the latest names, original assignment and sponsor, next due times, incident state and heartbeat sequences before reopening intake and scheduling. Resume normal work once.

Earlier limits still apply. During maintenance, a failed lookup still uses an attempt and a long window can exhaust retries. A fast runner clock near a window boundary can leave delivery uncertain. A notice already starting within about a tenth of a second of the acknowledgement may still send. Suspension can extend that interval.

Erasing a primary can also remove a backup’s queued recovery even if the backup accepted the fallback alert. Erasure leaves a delivery already handed over or on hold in place.

Before changing versions, stop writers and preserve a matched copy of the code and data. Keep later work separately. Returning to an earlier copy also returns to its delivery history. Reconcile uncertain sends before resuming delivery.

The upgrade to v0.5.82 added migration `0116_region_probes.sql`, which is additive; returning to v0.5.81 or earlier still needs the matched copy of that Worker and its data taken before the v0.5.82 upgrade. The upgrade to v0.5.80 added migration `0115_runner_regions.sql`, which is additive. The earlier upgrade from v0.5.73 added migration `0114_drill_record.sql`, and the deployment kit cannot put v0.5.73 back across that change.

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Record this environment’s serving Worker version ID and signed source before upgrading. For v0.5.94, the source is `09b79b1bad1943ae01c2fc6c2d6c6c1e1f307720`. Match the serving Worker to the completed receipt and compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the pre-upgrade record. Both matches are necessary but cannot prove secret inheritance.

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
