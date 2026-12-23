# Release Uptime 0.5.96

An agent can show what Uptime would have done over your old service's outages before you switch. Checks moved in from Pingdom now really run, and such a move can be undone and done again. An update of Uptime no longer mails you about the gap it made itself.

If you moved from Pingdom before, read this first. After the update, checks that an agent brought in from Pingdom earlier start by themselves within a minute. They visit their addresses, and an outage alerts the contacts of every alert route you have already opened. Until now they looked switched on but never ran and stayed Unknown, with no error. A check that a person paused stays paused. A check does not start while the company policy has lapsed, or when its agent, its consent or its sponsor was withdrawn. To keep a check quiet, pause it before you update.

If you undid a Pingdom move before, some of its checks are still switched on. The older undo left every check running that had been edited since the move, and opening an alert route counts as an edit. Its answer called them edited. Some of them start only with this update. Pause by hand the ones you do not want. From this version on, undo pauses every check that the move brought in, keeps its settings, routes and evidence, and marks the edited ones; resume those you want to keep.

What Uptime would have done. uptime.dry_runs.run sets the old service's outages beside Uptime's own record and today's checks and alert rules. It says what Uptime saw, when it would have alerted, and what it cannot tell. An admin or owner can open every case on one page. A dry run opens no incident, tells no one and changes no check or figure. A replay assumes that every location met the same failure for the whole outage, and its alert times can be off by up to one check interval; only running both services side by side shows what Uptime would really have met.

Moving from Pingdom. After an undo you can move again; staging used to be refused for good. Checks of the undone move come back under their own history with alerts held, broughtBack in the preview names them, and checks you kept are left alone. A check you had paused comes back as the new files say. Pingdom history is continued and never counted twice. A maintenance window that Uptime cannot hold no longer refuses the whole move: everything else comes in, and losses names that window and the reason. Its checks run and alert during it until you plan it in Uptime. Applying, undoing and a dry run each stay within the 50 database calls that a free Cloudflare plan allows in one request. An installation that moved from Pingdom can export its archive again; every export was refused after a move.

Checks that cannot run yet say why. A check with a private header, login or body, or a ping check without a location of your own, now arrives paused with the reason, the one thing to do and the name of the file its value belongs in, from Pingdom, UptimeRobot, Better Stack and Site24x7 alike. Uptime neither stores nor shows the value. Nobody is mailed any more about a location that no runner has used. Such checks from an earlier Pingdom move are put right at the next full hour.

After an update. Cloudflare can miss scheduled runs for up to 15 minutes when a deployment writes the schedule again. When runs come again within 20 minutes after an update, the gap is recorded and not sent. A longer gap, one that no update explains, or one that began well before the update is sent as before. schedule in uptime.incidents.list, uptime.monitors.list and uptime.monitors.read has gaps: when nothing was checked in the past seven days, up to five, with from, to and cause. While the schedule stands still after an update, resumesBy says until when to wait; do not deploy again before then. The time of a gap stays Unknown, never up.

Erasing a monitor works while the installation keeps checking. It could be refused every time in a busy installation. A new record of that same monitor still refuses it, and the answer says that nothing was erased and to try again.

Migrations 0118_dry_runs.sql and 0119_pingdom_import_authority.sql are applied with the update. Both only add to the database. No dependency or setting changes and no new kind of grant.

To undo, return the code to v0.5.95 on the same stores and keep the database with both migrations. v0.5.95 mails about every gap again. Checks moved in with a token that has only uptime:import stop running; the others keep running. Export after a Pingdom move is refused again, and v0.5.95 does not accept an archive made after one. Dry runs stay saved but cannot be opened. Never rewind data or replay checks, approvals or deliveries.

Never return to v0.5.88 or earlier after an agent has renamed a running monitor.

Before changing code, take a matched backup. Pause producers and new handoffs at the service boundary, including Cron, console kicks, agent and native writes, private claims, queue consumers and new heartbeat submissions. Leave completion intake open for outstanding work. Drain leases and reconcile uncertain deliveries before stopping the remaining writers. Do not pause each monitor individually. That would change its operational revision. Check the latest names, original assignment and sponsor, next due times, incident state and heartbeat sequences before reopening intake and scheduling. Resume normal work once.

Earlier limits still apply. During maintenance, a failed lookup still uses an attempt and a long window can exhaust retries. A fast runner clock near a window boundary can leave delivery uncertain. A notice already starting within about a tenth of a second of the acknowledgement may still send. Suspension can extend that interval.

Erasing a primary can also remove a backup’s queued recovery even if the backup accepted the fallback alert. Erasure leaves a delivery already handed over or on hold in place.

Before changing versions, stop writers and preserve a matched copy of the code and data. Keep later work separately. Returning to an earlier copy also returns to its delivery history. Reconcile uncertain sends before resuming delivery.

The upgrade to v0.5.96 adds migrations `0118_dry_runs.sql` and `0119_pingdom_import_authority.sql`, which are additive. The upgrade to v0.5.82 added migration `0116_region_probes.sql`, which is additive; returning to v0.5.81 or earlier still needs the matched copy of that Worker and its data taken before the v0.5.82 upgrade. The upgrade to v0.5.80 added migration `0115_runner_regions.sql`, which is additive. The earlier upgrade from v0.5.73 added migration `0114_drill_record.sql`, and the deployment kit cannot put v0.5.73 back across that change.

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Record this environment’s serving Worker version ID and signed source before upgrading. For v0.5.95, the source is `f051b545c22eaa4218b72ecd3c89e758787fc3c5`. Match the serving Worker to the completed receipt and compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the pre-upgrade record. Both matches are necessary but cannot prove secret inheritance.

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
