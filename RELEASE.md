# Release Uptime 0.5.63

Uptime keeps checking a monitor that a company's agent made after one of its scheduled checks is refused. Such a monitor's check is handed to its runner once per due time. When that handoff was refused (the Business's agent policy renewed late, the agent's minute of door calls spent, a busy database), the due time stayed put and the spent handoff came back every minute, so the monitor was never checked again until someone paused and resumed or edited it; a manual check did not restart it. This was so since 0.5.0. The next run now hands over again a check that was not taken, and a check that was taken is never sent twice. A monitor already stuck this way is checked again at the first scheduled run after this update.

A deploy keeps the settings Uptime reads. `deploy.json` declares `LAMP_INTAKE_ORIGIN`, `UPTIME_TIME_ZONE`, `ONCALL_HANDOFF_URL` and `UPTIME_DECLARED_HEARTBEATS`, so rer no longer says it leaves them out, and the deploy now binds `UPTIME_TIME_ZONE`, which 0.5.62's deploy never passed to the Worker, even when a checkout declared it. A company checkout that declared `LAMP_INTAKE_ORIGIN` and `UPTIME_TIME_ZONE` itself updates over that commit without a conflict and can drop it.

`rer deploy --answers answers.json` works, as the set-up skill says: the deploy takes the owner's email and name, `BUSINESS_NAME`, `UPTIME_FIRST_RUN` and `UPTIME_START_URL` from the answers. Deployment settings (mail, `LAMP_INTAKE_ORIGIN` and the like) still go in `--env-file`.

Deploy with rer 0.2.220. This release adds no migrations. Before upgrading from v0.5.62, record the serving Worker and take a D1 restore point. For put-back, return the Worker to signed v0.5.62 on the same D1 and installation settings: nothing stored changes, and a later full deploy of 0.5.62 leaves `UPTIME_TIME_ZONE` unbound again.

Use the exact `@runeditrun/rer` version pinned in `package.json` (currently
0.2.220), Node 22.20.0, pnpm 10.12.4, Git, Python 3, Gitleaks 8.30.1 and the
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
