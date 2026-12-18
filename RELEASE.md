# Release Uptime 0.5.82

Hosted Uptime now checks public HTTP and keyword monitors from North America, Europe and Asia-Pacific itself, with nothing to run. This corrects v0.5.80, which said regional checks need machines you run: on a hosted installation they no longer do for these three regions. A region with no verified location of yours is checked from a Cloudflare Durable Object created in that region, which measures the Cloudflare data center it ran in with every check. The result is accepted only from a data center in that region and records it, for example Europe · Cloudflare LHR (`placement.colo` in the evidence). A result from outside its region, with no data center, or that does not return in time is refused, so the region reads Unknown, never Healthy, it recovers no incident, and its next check starts in a new object. That check records why, unless even the refusal comes back after the check's acceptance window: the check then reads as interrupted, with no result. Manual Run and monitors whose other regions use your locations are checked the same way. A verified location you bound to the region still comes first, and pausing a monitor keeps its bound location.

These checks leave from Cloudflare's shared addresses, which cannot be bound or allowlisted: the measured data center, not an address, is the proof. All three regions run in the installation's one Cloudflare account, so they are separate vantages, not independent providers, and a monitor with one region still needs the external check to confirm a failure. North America, Europe and Asia-Pacific are the only regions, for locations you bind too, and Asia-Pacific here does not include Oceania. To check from South America, Africa, the Middle East or Oceania, from a fixed address or from a private network, run a location there and choose it as a location, not a region. Local installations have no regions of their own. Each regional check is one Durable Object request.

Earlier limits still apply. During maintenance, a failed lookup still uses an attempt and a long window can exhaust retries. A fast runner clock near a window boundary can leave delivery uncertain. A notice already starting within about a tenth of a second of the acknowledgement may still send. Suspension can extend that interval.

Erasing a primary can also remove a backup’s queued recovery even if the backup accepted the fallback alert. Erasure leaves a delivery already handed over or on hold in place.

This release changes nothing a runner sends or receives, so runners from v0.5.80 or v0.5.81 need no update. Update older runners with the Worker: runners before v0.5.78 cannot start new incident deliveries through it, and runners before v0.5.80 do not sign their claims, so their regions read Unknown. Before changing versions, stop writers and preserve a matched copy of the code and data. Keep later work separately. Returning to an earlier copy also returns to its delivery history. Reconcile uncertain sends before resuming delivery.

The Worker gains the Durable Object class `RegionProbe` and migration `0116_region_probes.sql`, which is additive. Deploy them together with `rer deploy`, which applies the migration before it uploads the Worker and creates the Durable Object namespace. The Worker and its data move together, and v0.5.81 cannot run on the migrated database: its archive export and restore refuse the table it does not know (`Archive unclassified table: region_probes`), and it refuses every result of a monitor saved with these regions, so those monitors turn Unknown once their earlier evidence ages. The only way back is the matched copy of the v0.5.81 Worker and its data taken before the upgrade, restored together; rolling back the Worker version alone, or deploying v0.5.81 code over the migrated database, is not a way back. The upgrade to v0.5.80 added migration `0115_runner_regions.sql`, which is additive. The earlier upgrade from v0.5.73 added migration `0114_drill_record.sql`, and the deployment kit cannot put v0.5.73 back across that change.

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Record this environment’s serving Worker version ID and signed source before upgrading. For v0.5.81, the source is `eb9b7b5183bd2f7c8557a6a297bf9d4728041396`. Match the serving Worker to the completed receipt and compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the pre-upgrade record. Both matches are necessary but cannot prove secret inheritance.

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
