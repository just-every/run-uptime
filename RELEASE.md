# Release Uptime 0.5.99

A company can now move here from UptimeRobot, StatusCake or Better Stack without losing an alarm, and go back again. When a new company's agent asks its first question, the question reaches the owner's Business at once. An owner can also let his own agent in with a key, without a Business. And Uptime no longer gives up on the email that says a site is down. Please update soon.

Look at two things once after the update.
- Who is warned of expiring certificates and domains. Only the contacts and teams named in the alert route of the check are warned, and told of the renewal. A contact that is named only as a fallback is not. To warn somebody, name that contact in the route; it then hears of that monitor's outages too. Checks without a route of their own follow Settings › Alerts › Who is told by default.
- Outages that are open during the update. An email that failed before the update is not sent again. In Settings › Alerts, Sent alerts shows it as Failed or Uncertain: tell those people yourself.

Messages that name monitors, about an alarm nobody took or about a check that fails inside Uptime, go only to an email or Slack contact that hears of every monitor, or else to the owner's sign-in address.

An email about an outage that the mail provider does not take. It had one try. Now Uptime offers it again, after about a minute at first and then with growing pauses, until it is taken or the outage is over. A contact that could not be reached before the end gets one email, "Was down", with both times. It stops when somebody acknowledges the outage and that contact's reminders stop on it, stops the follow-up, pauses the monitor or changes the address. The page of an incident says whether anybody was told, and an agent reads the same. Reminders, reports, tests, drills and Slack messages still get one try.

Two limits to know.
- The message to you that an alarm was not taken goes through the same mail provider as the alarms. In six of nine nights we played with a failing provider, the owner heard neither that an alarm was not taken nor how it ended; the contacts did hear, late. Let a Slack contact hear of every monitor and confirm a drill: it does not depend on the mail provider.
- Do not switch from UptimeRobot while an outage is open. Nobody is told of that outage by Uptime, nor that it is over.
The same "Down" email can also arrive up to three times when the provider gave no clear answer. Resend drops the repeats for 24 hours; we know of no such protection at SendGrid, Cloudflare Email Sending or the RER mail relay.

Your own agent, with a key. On the Agents page, under Your own agent, an owner makes a key for Claude Code, Codex or another agent, for 7, 30 or 90 days. No Business is needed. Look only reads, the private evidence of failed checks included, and is refused every change. Look and work also makes changes, within your agent policy. Without a Business and a policy of your own it does so without asking you, also when it changes who is told of an outage. Uptime shows the key once. Stop ends it at once, Pause holds every agent. Checks that the agent saved are yours and go on running and alarming after you stop the key. No key can bring in data, give access or erase.

The first question of a company's agent. When a call must wait for you, the answer now holds the request that the agent brings to your Business, so you hear of it there. Open Uptime from your Business and answer: that proves who you are, and no email is needed. If you came in another way, Uptime asks for such a proof before your first yes. Requests that wait during the update are closed; the agent asks again.

Imports have a switch. In an installation linked to a Business, that Business can bring records in unless you turn it off. Before, you had to turn it on. Each import still asks you where your rules say so. If you switched it off earlier it stays off. The switch stands on the Agents page, under Records coming in. It does not hold back an import that you run yourself.

Moving in. The guides for UptimeRobot and Better Stack give the order of the switch and the way back. A check you made by hand stays as it is when a list from another product comes in, and the plan names it. StatusCake and Better Stack checks keep more of their settings, and the plan says what is lost in words you can act on. Texts through a text message company need no template any more: choose Text message (to, text) for a webhook.

When Uptime itself stops, it cannot tell you, but a heartbeat service elsewhere can. Name its address in Settings › Alerts, under When Uptime itself stops. An agent can propose one; Uptime calls it only after your yes.

Nobody left out by accident. An alert route now names the hours of the week in which an outage would tell nobody. An outage that began before a maintenance window goes on as usual during it. A contact whose first notice failed still gets its reminders and the all-clear. Certificates and domains about to end stand in the list of monitors and beside the incidents. A job that never got its new check-in address is missed on time, and an agent is told when a job check has no address.

Backups. rer import --journal names a later backup of the same installation. Uptime now refuses an older backup that would bring back something erased since, restores nothing of it, and says which one to use.

Seven migrations, 0120 to 0126, are applied with the update. They add to the database and close the agent requests that wait at that moment. No setting changes. rer is now 0.2.282.

To undo, first tell the people yourself whose "Down" email still waits; v0.5.98 does not send it. Pause the check at an outside service whose address you set in Settings, or give the address as UPTIME_HEARTBEAT_URL. Put alert.name and monitor.name in webhook templates that use alert.title. Own keys do not work in v0.5.98, and its older switch in Settings decides again about imports from your Business. While v0.5.98 runs on this database it refuses to export and to erase; checks, alarms and agents of your Business go on. If you need an export or have to erase somebody, come back to v0.5.99 first. Then return the code to v0.5.98 on the same stores. Never rewind data or replay checks, approvals or deliveries.

Never return to v0.5.88 or earlier after an agent has renamed a running monitor.

Before changing code, take a matched backup. Pause producers and new handoffs at the service boundary, including Cron, console kicks, agent and native writes, private claims, queue consumers and new heartbeat submissions. Leave completion intake open for outstanding work. Drain leases and reconcile uncertain deliveries before stopping the remaining writers. Do not pause each monitor individually. That would change its operational revision. Check the latest names, original assignment and sponsor, next due times, incident state and heartbeat sequences before reopening intake and scheduling. Resume normal work once.

Earlier limits still apply. During maintenance, a failed lookup still uses an attempt and a long window can exhaust retries. A fast runner clock near a window boundary can leave delivery uncertain. A notice already starting within about a tenth of a second of the acknowledgement may still send. Suspension can extend that interval.

Erasing a primary can also remove a backup’s queued recovery even if the backup accepted the fallback alert. Erasure leaves a delivery already handed over or on hold in place.

Before changing versions, stop writers and preserve a matched copy of the code and data. Keep later work separately. Returning to an earlier copy also returns to its delivery history. Reconcile uncertain sends before resuming delivery.

The upgrade to v0.5.99 adds migrations `0120_local_mail_authority.sql` to `0126_policy_receipt.sql`. The upgrade to v0.5.96 added migrations `0118_dry_runs.sql` and `0119_pingdom_import_authority.sql`, which are additive. The upgrade to v0.5.82 added migration `0116_region_probes.sql`, which is additive; returning to v0.5.81 or earlier still needs the matched copy of that Worker and its data taken before the v0.5.82 upgrade. The upgrade to v0.5.80 added migration `0115_runner_regions.sql`, which is additive. The earlier upgrade from v0.5.73 added migration `0114_drill_record.sql`, and the deployment kit cannot put v0.5.73 back across that change.

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Record this environment’s serving Worker version ID and signed source before upgrading. For v0.5.98, the source is `0dc76eda759019381b56009c17631a44194419f9`. Match the serving Worker to the completed receipt and compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the pre-upgrade record. Both matches are necessary but cannot prove secret inheritance.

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
