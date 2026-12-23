# Release Uptime 0.5.98

Uptime no longer gives up on an on-call tool that is down when an outage starts, and it tells you when a contact did not take an alarm. A job's check-in address now survives a pause and every edit. A company can move in from Pingdom, go back and come in again without losing its edits, and an agent can practise the deployment before there is a Cloudflare account. Update soon if an on-call tool or a signed webhook takes your alarms.

An alarm that is not taken. Uptime tried six times in about five minutes and then dropped the alarm. If the tool came back later, nobody was paged and nobody heard why. Now it offers the same alarm again, about every five minutes in the first hour and every fifteen after that, until the tool takes it or the outage is over. It is one alarm with one ID, so nobody is paged twice, and nothing arrives after the outage. You are told in another way: at once if the alarm is refused for good, otherwise about two minutes after the first try, and once more when it is taken or over. That message goes to another email or Slack contact that confirmed a drill, or else to the owner's sign-in address. It needs working email or such a contact. A retry limit of your own still ends the delivery. An alarm that was already waiting when you update keeps the old limit.

Job checks. Pausing a job check ended the address its job calls. After you resumed it, the job's calls were refused and a false "Down" mail followed. The address and key now stay through pause, resume, a new schedule and every other edit. They end only when you replace them, turn the check into another type or delete it. A job check that was paused or edited on an earlier version may already have lost its address: open it, choose Create or replace check-in URL, and give the job the new one. A new job check that runs every few minutes no longer turns Unknown between two calls. Existing checks keep their setting: raise "Unknown after" where you see this.

Moving in from Pingdom again. A second import kept nothing of what you had changed in Uptime. Now names, intervals, alert lists and pauses set in Uptime stay, and the preview lists what changed at Pingdom. To give up an edit for Pingdom's setting, name the check with --replace. Undo names the checks you edited that stop too, before anybody approves it.

The dry run before you switch. It called some outages alerted that Uptime would not have seen, such as a page that answered with the wrong text. It now tries every minute a check could have run, names who would have been told and who would not, and says so when nobody can tell. It counts an outage listed twice once, counts a check that is switched off as silent, and can be told that the old service reached nobody. Only running both services side by side shows everything.

The practice deployment. rer deploy --dry-run printed its whole plan and then ended as an error when something was still missing. It now succeeds and lists what the real deployment needs. A wrong value is still an error, and the real deployment still refuses until everything is there.

Smaller things. The weekly mail says how many checks are paused, and no longer says "all healthy" when most are. Running a paused check by hand, or creating a disposable check that starts at once, is refused with the reason.

There is no migration, and no dependency or setting changes. The update itself sends no mail.

To undo, return the code to v0.5.97 on the same stores. Alarms still being offered then end after ten minutes, and you are not told; look at open outages first. Job addresses that work go on working, but pausing or editing a job check there ends its address again. Kept edits, contacts and history stay. Never rewind data or replay checks, approvals or deliveries.

Never return to v0.5.88 or earlier after an agent has renamed a running monitor.

Before changing code, take a matched backup. Pause producers and new handoffs at the service boundary, including Cron, console kicks, agent and native writes, private claims, queue consumers and new heartbeat submissions. Leave completion intake open for outstanding work. Drain leases and reconcile uncertain deliveries before stopping the remaining writers. Do not pause each monitor individually. That would change its operational revision. Check the latest names, original assignment and sponsor, next due times, incident state and heartbeat sequences before reopening intake and scheduling. Resume normal work once.

Earlier limits still apply. During maintenance, a failed lookup still uses an attempt and a long window can exhaust retries. A fast runner clock near a window boundary can leave delivery uncertain. A notice already starting within about a tenth of a second of the acknowledgement may still send. Suspension can extend that interval.

Erasing a primary can also remove a backup’s queued recovery even if the backup accepted the fallback alert. Erasure leaves a delivery already handed over or on hold in place.

Before changing versions, stop writers and preserve a matched copy of the code and data. Keep later work separately. Returning to an earlier copy also returns to its delivery history. Reconcile uncertain sends before resuming delivery.

The upgrade to v0.5.96 added migrations `0118_dry_runs.sql` and `0119_pingdom_import_authority.sql`, which are additive. The upgrade to v0.5.82 added migration `0116_region_probes.sql`, which is additive; returning to v0.5.81 or earlier still needs the matched copy of that Worker and its data taken before the v0.5.82 upgrade. The upgrade to v0.5.80 added migration `0115_runner_regions.sql`, which is additive. The earlier upgrade from v0.5.73 added migration `0114_drill_record.sql`, and the deployment kit cannot put v0.5.73 back across that change.

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Record this environment’s serving Worker version ID and signed source before upgrading. For v0.5.97, the source is `df7a27f84a3f67c913720b46e48da8782593c851`. Match the serving Worker to the completed receipt and compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the pre-upgrade record. Both matches are necessary but cannot prove secret inheritance.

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
