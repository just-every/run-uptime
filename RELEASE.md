# Release Uptime 0.5.59

An owner who has completed second-factor verification can issue an expiring credential to add staff notes to open incidents on one selected monitor. If a reply is lost, the responder can read the incident and match the saved note to its credential and original request key. Staff can see the note and its activity entry in the incident. Acknowledging a drill incident now leaves ordinary incidents and their reminders alone, even when the monitors share a service or group. The agent door now accepts Business bearers that live up to 24 hours. Stop, a lost owner or sponsor, revoked consent and every policy change still end a day-long bearer on its next request.

Deploy with rer 0.2.209. Record the serving Worker, D1 identity and restore point before applying migration 0111_agent_note_origin.sql. For put-back, pause the responder, keep its pending request keys, and return the Worker to signed v0.5.58 on the same D1. Preserve the migration ledger, credentials, comments and timeline. Keep archive operations and responder work on hold until forward recovery. While serving v0.5.58, give each drill its own service and leave its group empty. After rolling forward, read the original note before retrying a pending request. The agent door now accepts Business bearers that live up to 24 hours and advertises that limit as `bearer_max_lifetime_seconds` in its resource metadata; Stop and policy changes still stop a day-long bearer on its next request, so nothing needs reissuing early. Before returning to an earlier release, remove the door's adoption time from the stored policy with `UPDATE agent_door_state SET envelope=json_remove(envelope,'$.adopted_at') WHERE id=1`, or have the Business adopt a new policy sequence straight after the put-back: the earlier Worker refuses a same-sequence renewal of a policy that carries it.

Use the exact `@runeditrun/rer` version pinned in `package.json` (currently
0.2.209), Node 22.20.0, pnpm 10.12.4, Git, Python 3, Gitleaks 8.30.1 and the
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
