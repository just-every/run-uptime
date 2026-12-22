# Release Uptime 0.5.93

An agent can now go from a web address to a proven alert, plan maintenance and ask once what is broken.

Alert the owner. uptime.destinations.connect_owner adds the owner's own sign-in address as an email destination, so alerts reach somebody before anyone opens Settings. It takes no address, sends nowhere else and works only for the owner's own agent. If that destination already exists, it is returned as the owner left it. A person still adds any other address, Slack or webhook. Send uptime.destinations.drill, then read latestDrill and proof with uptime.destinations.read. Accepted means only that the mail provider took the message. It is not received until the owner opens the message and confirms the drill.

Plan maintenance. uptime.maintenance.preview and uptime.maintenance.update now describe the window they take, one-off or weekly. A refused window gives its reason, and uptime.maintenance.read shows what was saved.

Ask what is broken. uptime.incidents.list with no arguments returns every open incident the agent can see and why its monitor is in that state. It also lists running monitors that are failing, degraded, recovering, unknown or slow without an incident. uptime.incidents.root_cause records the cause.

Report on a period. uptime.reports.read takes from and to for exact dates, such as a working week, and returns response times at a readable size. Monitor reads show a certificate or domain registration that is about to expire. uptime.visits.read gives sampled real-user figures.

Refusals explain more. An agent that may read a disposable monitor but not remove it now gets owner_removal_required with the reason, instead of not_found. A workspace owner must then remove it. Saving a slow-response policy that would notify nobody returns a warning.

No migration, dependency or new kind of grant is added. Reads use uptime:read, and changes use uptime:operate under company policy. uptime.destinations.connect_owner and uptime.visits.read need the agent of an owner who covers the whole workspace. Only that agent sees linked Lamp and Oncall records in uptime.incidents.list. uptime.incidents.root_cause needs permission to respond to incidents and does not accept API keys. Scoped monitoring keys see a monitor's state without the reasons.

This release includes the v0.5.92 fix for scheduled checks and alerts that stop after someone has used a second factor. If you are updating from v0.5.91 or earlier, read the v0.5.92 notes too. They say how to tell if yours stopped.

To undo, return the code to v0.5.92 on the same stores. An owner inbox already added and saved maintenance windows stay and keep working. The new tools are no longer offered, and uptime.incidents.list again needs monitorId, from and to. Keep the database, revisions, approvals and queues. Never rewind data or replay checks, approvals or deliveries.

Never return to v0.5.88 or earlier after an agent has renamed a running monitor.

Before changing code, take a matched backup. Pause producers and new handoffs at the service boundary, including Cron, console kicks, agent and native writes, private claims, queue consumers and new heartbeat submissions. Leave completion intake open for outstanding work. Drain leases and reconcile uncertain deliveries before stopping the remaining writers. Do not pause each monitor individually. That would change its operational revision. Check the latest names, original assignment and sponsor, next due times, incident state and heartbeat sequences before reopening intake and scheduling. Resume normal work once.

Earlier limits still apply. During maintenance, a failed lookup still uses an attempt and a long window can exhaust retries. A fast runner clock near a window boundary can leave delivery uncertain. A notice already starting within about a tenth of a second of the acknowledgement may still send. Suspension can extend that interval.

Erasing a primary can also remove a backup’s queued recovery even if the backup accepted the fallback alert. Erasure leaves a delivery already handed over or on hold in place.

Before changing versions, stop writers and preserve a matched copy of the code and data. Keep later work separately. Returning to an earlier copy also returns to its delivery history. Reconcile uncertain sends before resuming delivery.

The upgrade to v0.5.82 added migration `0116_region_probes.sql`, which is additive; returning to v0.5.81 or earlier still needs the matched copy of that Worker and its data taken before the v0.5.82 upgrade. The upgrade to v0.5.80 added migration `0115_runner_regions.sql`, which is additive. The earlier upgrade from v0.5.73 added migration `0114_drill_record.sql`, and the deployment kit cannot put v0.5.73 back across that change.

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Record this environment’s serving Worker version ID and signed source before upgrading. For v0.5.92, the source is `768dfcb5b24ab5d07b2b17dd511919f4038adc41`. Match the serving Worker to the completed receipt and compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the pre-upgrade record. Both matches are necessary but cannot prove secret inheritance.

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
