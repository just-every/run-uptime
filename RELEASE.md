# Release Uptime 0.5.62

A company's manager can join Uptime's alerts to the company's own Lamp with no owner second factor, and a deploy can set the installation's time zone. The owner's Business agent adds the Lamp address with the new agent tool `uptime.destinations.connect_lamp`: only a new webhook, only a Lamp intake address on the origin the deploy names in `LAMP_INTAKE_ORIGIN`, only in Uptime's default signed JSON, and the audit records the exemption against the agent. Every other destination, a later change, rotation or erasure, and another person's agent still need the owner's fresh second factor (refused `lamp_address_required` or `owner_agent_required` at the tool). Lamp 1.11.81's `lamp.alerts.connect_uptime` makes the address. The saved agent summary names only the Lamp origin, so the address's key stays in Uptime's sealed credentials. The new optional deploy setting `UPTIME_TIME_ZONE` (an IANA name such as `Australia/Brisbane`) is the installation's notification time zone from the start; the first console visit no longer replaces it with the browser's zone, and an owner or admin can still save another.

Deploy with rer 0.2.220. This release adds no migrations. Before upgrading from v0.5.61, record the serving Worker and take a D1 restore point. For put-back, return the Worker to signed v0.5.61 on the same D1 and installation settings: a Lamp destination the agent added stays and keeps sending, and without `UPTIME_TIME_ZONE` support the zone falls back to a saved choice, else UTC until the next owner console visit.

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
