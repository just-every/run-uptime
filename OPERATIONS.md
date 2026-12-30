# Uptime operations

Uptime serves owner-only console documents and APIs from a Cloudflare Worker.
D1 stores immutable observations, scheduled slots, incident state and Base
operator sessions. The hosted Worker performs public website checks and notification delivery. A separately supervised Node runner performs private probes, heartbeat evaluation and website discovery.
Owner-console requests also prompt due hosted checks and sends. The one-minute Cron trigger can take up to about two hours to activate after deployment. Cron runs the due checks first, then checks stale runner contact, sends due alerts, pings the configured external heartbeat and sends the weekly healthy digest. It clears lapsed acceptance windows and expired auth records last, so a failing clean-up never stops monitoring; see [When clearing expired records fails](docs/resilient-monitoring.md#when-clearing-expired-records-fails).

## Run it locally

rer brings the pinned Node 22.20.0 and pnpm 10.12.4. Get the checkout with `npx -y @runeditrun/rer install just-every/run-uptime` (or start it directly with `npx -y @runeditrun/rer dev just-every/run-uptime`), then from the repository root:

```sh
rer setup --owner-email owner@example.test --non-interactive
rer dev
```

Use the owner's email. Setup creates one owner, preserves existing owner/data/settings and stops its temporary app. Open the printed `RER_READY` address and complete dev’s browser sign-in handoff. Keep access credentials private; no captured-mail page is exposed. Ordinary local email uses the configured sender. Dev starts real Vite assets/HMR, the synthetic target and signed private runner. It stays in the foreground in an interactive terminal (Control-C stops it), and returns once ready in a non-interactive shell, leaving the app running. `rer dev --detach` requests a background run explicitly. `rer preview` instead builds and serves the fixed production output with the same target and runner. Use `rer dev --stop` or `rer preview --stop` to stop the corresponding runtime and its owned processes. Public commands run the pinned `@runeditrun/rer` (`rer VERB`); `build:app` and `verify:app` are internal adapter targets. The root `rer-setup.json` owns all setup fields and generated secrets. Inspect `rer describe --json`; `check --profile first-party` works without dependencies or credentials.

Local durable data is `.wrangler/state`, private settings are `data/local-secrets.json` (0600), CLI bookkeeping is `.rer/local` and command captures are `.seed/installer`. Secret directories are 0700. Builds exclude private settings and restore their exact bytes. Setup refuses conflicting owner/origin answers and never rotates existing credentials.

First-run completion is installation-local D1 state and is excluded from product archives with owner identity and sessions. The receiving checkout's verified owner claim finishes setup. Omit the start URL when preparing an empty installation for restore. Upgrading an installation that already has monitors preserves its completed first-run status.

Stop dev or preview before deployment (including a dry run), data movement or reset. Export to a new private path with `rer export --output exports/archive.rer`. On the receiving checkout, first run `rer setup --owner-email EMAIL --non-interactive` to establish its owner and private settings, then import with `rer import --input exports/archive.rer --yes` into an empty product-data store. If local D1 already has active owners, setup requires the configured email to match one; when several are active, configure one explicitly. Base owns integrity and transfer bookkeeping; its named payload uses Uptime's complete archive and atomic inactive-restore transaction. No remote CLI transfer is declared.

`rer reset --yes` lists and removes only `.wrangler/state`, `.rer/local`, `.seed/installer` and declared generated settings/recovery files. It refuses active dev or transfers. Source, dependencies, export files and `.rer/deploy` receipts remain. A second reset succeeds with an empty inventory; setup can then create a fresh owner.

Erasing an operator does not change `OWNER_EMAIL` in saved settings or the hosted Worker binding. If it named the erased operator, a surviving owner can still sign in with their own email and export from the console. Before using local `rer` commands again, stop dev and change only `OWNER_EMAIL` in `data/local-secrets.json` to an existing surviving active owner. Preserve every generated key and all other settings, then run `rer setup --owner-email EMAIL --non-interactive` with that same email. Supplying the new email to setup without first updating the saved setting is refused. This selects an existing owner; it does not create or transfer an identity. On hosted installations, the deployment owner must update the `OWNER_EMAIL` binding separately; D1 erasure does not change provider configuration.

### State recovery

Unexpected state placement or multiple databases refuse rather than move or delete data. Stop all runtimes and back up the entire data directory and exact private settings together outside the checkout before recovery. Inspect the D1 v3 subtree and permanent migration ledger; recover one complete database into an absent `.wrangler/state`. Preserve every credential byte and the existing owner. Settings require `AUTH_ORIGIN` and `UPTIME_ORIGIN` to match the saved loopback origin, with file permissions 0600. Never merge ambiguous databases or reset the only copy. Run setup with the retained owner and origin after recovery.

## Verification

`rer verify` builds, typechecks and runs the complete product and browser checks, then serves the production build as `rer deploy` hosts it and fails if a built file would answer anything but 200 or `/health` lacks the deploy identity. Install pinned Playwright Chromium with `pnpm exec playwright install --only-shell chromium`; Linux CI also requires `--with-deps`. Shared caches can use `PLAYWRIGHT_SKIP_BROWSER_GC=1` during browser installation. Test transports replace only authorized network/provider edges; no live provider request is required. Push and pull-request Verify use parallel shards from `.github/scripts/verify-ci.mjs`, with a 12-minute limit per shard. Installer and README clone journeys run nightly and on tags; manual workflow dispatch runs all tiers. The aggregate requires all selected shards and the credential-free preparation job. The hosted shard retains production-output and hydration checks. A local `rer verify` still runs the complete plan.

## Managed hosting mail

Managed hosting uses the RER mail relay for sign-in links and email notifications, with no mail-provider account or API key for the owner to enter. Configure fills and hides public `MAIL_PROVIDER=rer`, `MAIL_FROM`, `MAIL_RELAY_URL` and private `MAIL_API_KEY`. The relay credential belongs to one installation and environment, is stored with encrypted private settings, and is indexed only by its hash at the relay. The upstream provider key stays with RER. Assisted and Free hosting retain the existing SendGrid, Resend and Cloudflare Email Sending options and their credentials.

Production and preview share an allowance of 20 messages per minute, 200 per hour and 1,000 per day per installation; valid attempts consume allowance even when the provider fails. A 202 response means provider acceptance, not inbox receipt. Relay errors follow Uptime's normal mail delivery policy; uncertain notification attempts are never automatically resent. Disconnect or effective hosting exit revokes the relay credentials. Rotating a credential invalidates pending releases: build and publish again to bind the replacement. An ordinary Configure save preserves an existing credential and cannot revive one explicitly revoked.

## Deploy in your own Cloudflare account

Stop dev with `rer dev --stop` (or stop preview with `rer preview --stop`) before any deployment command, including `--dry-run`. For a fresh company checkout, use the [company answers and deploy commands](docs/deploy.md#first-deploy-for-a-company). For an individual deployment with `OWNER_EMAIL` in the environment, use `rer deploy --owner-name "Your name"`. Omit the flag if setup already saved the name. Use `--environment NAME` to select an environment. Adding `--dry-run` prints the Worker, D1, migrations, Cron and binding plan with zero provider requests. Missing required inputs block a real deployment; a dry run succeeds without them and lists them. The `--json` result of a successful dry run includes `plan`, `pendingVariables` and, when something is still missing, `neededForRealDeploy`. Cloudflare assigns the hosted origin during a real deploy. It builds with provider credentials
excluded, then provisions a Worker, D1 database, migrations and one-minute
Cron through Base deploy-kit. Supply `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_API_TOKEN`, plus `OWNER_EMAIL` and the owner name. With email enabled, also supply `MAIL_FROM` and the selected mail provider's credentials. The deployment token needs the account permission groups **Workers Scripts: Edit** and **D1: Edit**, scoped to that account (Run Edit Run fleet, 2026-11-16).
Uptime has no name or prefix input: the Worker is `uptime-monitor-<environment>` and D1 is `<worker>-db`; name a copy through `--environment` only (Run Edit Run fleet, 2026-11-16).
When outbound email is enabled, hosted email-link sign-in requires a configured Base mail adapter, verified sender and that provider's credentials. An explicit `MAIL_PROVIDER=none` instead uses guarded `rer signin` from the deploying checkout (Run Edit Run fleet, 2026-11-15).
`MAIL_PROVIDER` selects `resend`, `sendgrid`, `cloudflare`, managed `rer`, or `none` (the default when unset). Resend uses `MAIL_PROVIDER_API_KEY`; SendGrid uses
`SENDGRID_API_KEY`; Cloudflare Email Sending uses `CLOUDFLARE_MAIL_API_KEY` and
`MAIL_ACCOUNT_ID`. rer checks the selected provider's mail configuration
before building. Supply `MAIL_PROVIDER`, `MAIL_FROM` and the selected provider's
key in the environment or `--env-file`; the shared `MAIL_API_KEY` input can also
supply a direct provider's key. Updates may reuse the existing deployment's mail
credential. There is no automatic fallback between providers. Development and demo email completes successfully without sending. Optional `UPTIME_HEARTBEAT_URL` enables the
independent heartbeat; the owner can also set its address in Settings › Alerts.
Cloudflare Workers is the default owner deployment target. Uptime also declares
the container platform in `deploy.json`; see [the deployment guide](docs/deploy.md)
for that separate path and its unverified acceptance status. The production plan declares Worker `uptime-monitor-production` and database
`uptime-monitor-production-db`; Cloudflare supplies the hosted origin after
deployment. Independent `SESSION_SECRET`, `SETUP_TOKEN` and `UPTIME_RUNNER_KEY`
values are generated for a new installation; later deployments reuse saved
session and runner keys, while the one-use setup token is retired after owner
claim. Each environment's sole kept settings file is the owner-only
`.rer/deploy/<environment>.secrets.env` (production:
`.rer/deploy/production.secrets.env`), with mode 0600. Keep it private and back
it up separately from D1. Fresh installs create no legacy JSON settings files.

With rer's newer custom-deployment lifecycle (0.2.3 and later), `rer deploy` wraps Uptime's deployment hook, claims the owner automatically and retires the one-use hosted `SETUP_TOKEN` after permanent admission. Inspect the command's `claimed` or `kept` owner outcome and token-retirement result, then open the hosted `/login` for ordinary email-link sign-in and finish the signed-in `/setup` page to enter `/app`. Owner admission is the permanent `oa_bootstrap` singleton; first-run completion is the separate `uptime_first_run` record. Retirement works before first-run completion and after original-owner erasure, which anonymises but retains admission. App documents return unfinished owners to `/setup`; signed-out visitors go to `/login`.

This checkout pins the unmodified published `@runeditrun/rer` at the exact version in `package.json`. Its lifecycle wraps the Uptime upload and health-check hook to claim the owner and retire `SETUP_TOKEN`. If upload, health check, automatic claim or retirement is incomplete, retain `.rer/deploy/<environment>.json` and private settings, rerun the same deployment command with the same environment, and inspect the reported stage, owner outcome and retirement result. Never enter a retired token at `/claim`. See the [deployment guide](docs/deploy.md#owner-claim-and-sign-in). Other environments retain their own ownership record and `.rer/deploy/<environment>.secrets.env` settings; back up each environment's records and settings. Before `node scripts/runner-start.mjs --environment NAME`, export `UPTIME_CONTROL_ORIGIN` as that environment's exact hosted HTTPS origin, without a path or trailing slash. The wrapper reads its saved runner key privately; the complete example is in [the deployment guide](docs/deploy.md#hosted-checks-and-the-private-runner).

Start a private runner separately on an authorized host for heartbeats, website discovery, private targets or runner-local credentials. Public hosted website checks and notifications run without it. See [Runner and targets](#runner-and-targets). The owner-account deployment path was exercised end to end once on v0.1.1; that historical run and a local readiness result do not establish the newer lifecycle or hosted operation.

### Update an existing hosted installation

Before upgrading, [check the installed rer launcher and record the serving Worker](#worker-recovery-after-an-upgrade). Installing a launcher after the upgrade cannot establish secret inheritance.

Start with the existing deployment checkout and a clean tracked tree (`git status --short`); resolve local changes before updating. Preserve `.rer/deploy/<environment>.json`, `.rer/deploy/<environment>.secrets.env` and the private backups, plus any legacy JSON settings until migration is verified. On public `main`, run `git pull --ff-only origin main`, or fetch the public repository and check out a reviewed public commit. Refresh dependencies with `rer install` if the new source requires it, then use the same `rer deploy --environment NAME` with the same account, environment and settings. Do not reset ownership records or generate a replacement installation. Compare the Worker and D1 identities with the retained record: IDs, owner, monitors, history, destinations and saved private settings must be retained while additive migrations and new code are applied.

A legacy SendGrid installation that kept a key without a selector must explicitly choose SendGrid before updating. With the retained deployment checkout and its existing private inputs, run `MAIL_PROVIDER=sendgrid rer deploy --environment NAME`. The selector is public; keep the existing credential and installation keys. Without a selection, the new default is `none`, so a sending credential is refused with “Remove it or choose a mail provider.”

The next deploy automatically moves legacy `.rer/deploy/production-secrets.json` and `.rer/deploy/environments/<environment>/secrets.json` settings into rer's environment settings files, preserving `OWNER_EMAIL`, `MAIL_FROM`, `SENDGRID_API_KEY` and every environment's saved keys and inputs. Production keys are not regenerated. The installation's own `SESSION_SECRET`, `SETUP_TOKEN` and `UPTIME_RUNNER_KEY` from the legacy files replace any unused copies rer generated beside them, because those are the keys the installation was deployed with; the deploy names the keys it kept, never their values. Any other differing value already kept by rer stops deployment with the key name and file paths, never values; resolve the conflict privately before rerunning. Old JSON files are removed only after the move is verified, then are never read or recreated. No manual conversion or rotation is needed.

Inspect deployment readback and `node scripts/deployment/owner-cli.mjs health --environment NAME` under Node 22.20.0, including the deployed-source identity matching the reviewed public commit, then test ordinary email sign-in at `/login`. An unfinished owner must reach `/setup`; an already completed owner must reach `/app` with existing monitors and history. Confirm the separately supervised runner's contact and real results independently. The CLI does not update or supervise that host for you.

After an update, call `uptime.incidents.list`. `schedule.state` should be `running`, with a `lastRunAt` later than the update. If it reads `stopped`, wait until `resumesBy` before acting: deploying again can write the schedule again and start the wait over. If it is still `stopped` after that, the checks have really stopped.

### Worker recovery after an upgrade

**Do not restore a predecessor from any pre-fix record with opaque secrets**, even if you believe nothing changed. A restore can bring back old secret values. rer 0.2.237 and earlier lack proof that the upgrade inherited every secret from that exact Worker.

Before upgrading and for every subsequent mutation, retry or restore, use an installed rer launcher that has been publicly released. Confirm it is first on the job’s PATH with `command -v rer` and `rer --version`. Installing it later cannot prove earlier uploads.

Match the serving Worker to the completed receipt. Compare `.receipt.previous.source.sha` and `.receipt.previous.provider.versionId` with the signed source and serving Worker version ID recorded for this environment before the upgrade. Both matches are necessary but cannot prove secret inheritance. [Inspect the receipt locally](docs/deploy.md#put-back-the-recorded-worker).

Stop on any mismatch, missing proof, changed settings or incomplete operation. Keep the serving Worker and current settings. Preserve the receipt, journal and private backups. Do not redeploy an old build, detach consumers manually or reconstruct a receipt.

### Remove a hosted installation

First export the hosted product archive from the owner console and back up D1; preserve private settings separately. Run `rer deploy --environment NAME --remove --yes`. Removing D1 permanently destroys the installation's monitors and history. The command checks recorded ownership of the Worker and D1 before deleting, removes only owned resources, and reads back their absence. The Worker owns its Cron trigger; The deployment also owns the four monitor check queues introduced in v0.5.71. Successful removal deletes only the selected environment's `.rer/deploy/<environment>.secrets.env`; a later deployment generates fresh keys. Use the private backup to supply saved owner and mail inputs again when recreating it. Other environments' settings remain.

Inspect the removal result. A mismatch or uncertain ownership must stop deletion; an incomplete removal retains its ownership record for recovery. Keep `.rer/deploy` records and settings until the outcome is reconciled, including any other environments using the settings. Manual provider inspection is a recovery step for mismatches or interrupted removals, not the routine removal path. See [docs/deploy.md](docs/deploy.md#remove-a-deployment).

`node scripts/deployment/owner-cli.mjs health` checks the owner deployment through Cloudflare without changing hosted resources; add `--environment NAME` for another environment. It needs the Cloudflare account credentials and the installed deployment checkout under Node 22.20.0. If pnpm is on PATH, `pnpm run health -- --environment NAME` also works, including its forwarded separator. It does not prove that the runner is active, targets are healthy, or
mail and notifications reached a person.

## Monitor definition files

`node scripts/definitions.mjs validate|preview|apply|export|batches|undo` runs
the same planner and the same import door as the console's Definitions view
(`/api/operator/import/*`, owner session, configured origin and the source named
in `X-Import-Source`; Business grants use the same door at `/api/rer/import/*`).
Stop dev and preview first: it holds the local operation like export and import.
Preview and validate write nothing; apply plans through the door as the owner,
needs `--digest` from the preview and refuses a plan that reads differently;
export writes a new private file; apply and undo apply pending local migrations
first. Every import, from the console, the command line or Business, is one
history with undo. See `docs/definitions.md` and
`docs/moving-from-uptimerobot.md`.

## Artifact-controller deployment

The separate artifact route remains available for isolated CI or a reviewed
controller. Build in a credential-free ephemeral Linux job and never install or
build beside provider or mail credentials. Keep nonempty `NODE_OPTIONS` and
`NODE_PATH` out of both job environments; these boundaries reject them. The
preparation workflow creates its own home, writes its artifact outside the
checkout, and records the exact source and run identity.

`pnpm run artifact-prepare` packages clean source with `RER_PREPARE_ISOLATION`,
`RER_PREPARE_HOME`, `RER_DEPLOY_ARTIFACT`, `RER_DEPLOY_SOURCE_SHA`,
`RER_DEPLOY_RUN_ID` and `RER_DEPLOY_RUN_ATTEMPT`. The artifact path and private
home must be absent before the job starts and outside the checkout. Set the
isolation marker to `ephemeral-credential-free-job` only in that isolated
credential-free Linux job. The preparation step needs no provider credentials.

`pnpm run artifact-deploy` consumes the artifact, its SHA-256, source and run
identity, a private receipt path, `CLOUDFLARE_ACCOUNT_ID`,
`CLOUDFLARE_API_TOKEN`, `UPTIME_WORKER_NAME` and exact HTTPS `UPTIME_ORIGIN`.
For a fresh deployment, also provide `OWNER_EMAIL`, `MAIL_FROM`, the selected
mail provider's credentials (see above; explicitly select `MAIL_PROVIDER` for enabled email), and independent `SESSION_SECRET`, `SETUP_TOKEN` and
`UPTIME_RUNNER_KEY` values. The controller writes a private identity receipt,
checks deployment state and health, and preserves already configured opaque
secrets. `pnpm run artifact-health` is read-only and needs the same artifact
identity, receipt, account credentials, Worker name and origin; it does not
need application secret values. Use a new receipt path for a changed artifact.

The artifact controller parses the build as inert JSON and never executes it.
Its migration history and provider state are reviewed separately. A migration
that is interrupted or uncertain fails closed and requires inspection. The
edition owns migration numbering; all migrations remain additive and preserve
prior observations and authority ledgers.

## Runner and targets

Starting the runner performs signed enrolment automatically. Repeat starts receive the same installation-local identity; preserve D1 and the matching scoped key across restarts. An invalid enrolment signature is refused before registration or contact changes. Registration identifies the installation's self-runner, not exclusive possession of the key or continuous process liveness.

Set the private runner's `UPTIME_CONTROL_ORIGIN` to the exact HTTPS origin and
`UPTIME_RUNNER_KEY` to the matching scoped key, then run
`node runners/src/private-runner.mjs` under a supervisor. Control requests reject
redirects and results are timestamped and HMAC signed. The limited HTTP loopback
origin is only for local review. Probe credentials remain owner-only files in
`UPTIME_CREDENTIAL_DIR`, referenced by immutable monitor definitions and bound
to one monitor ID and a target origin. Discovery source credentials (DISCOVERY-001) are `provider-<reference>.json` files in the same folder, bound to their provider and the zone, repository, project, site or application they read; the runner uses them only for the documented read-only requests and the Worker never receives them. The first `rer setup` or `rer dev` that uses a credential folder without `.monitor-credential-upgrade.json` binds valid unbound files referenced by exactly one existing monitor, counting paused monitors, and records that mark; later setup and dev starts only report, and preview never binds. Shared or unused files remain unbound and report the intended IDs and numbered binding command with `runners/migrations/0001-monitor-credentials.mjs`; see docs/runner.md for the command, rotation and local erasure. Never put bearer credentials in a URL.

The Worker's clock defines every time that sets a schedule. A claim answer carries the Worker's `now`; the runner measures its own offset from the quickest of its last twenty exchanges and reports attempt starts, completions and signature timestamps in the Worker's clock, so a runner whose clock is seconds off still has its evidence accepted and its checks start at least one interval apart by the Worker's claim times. A scheduled check never starts sooner than one interval after the previous one started (after an interval change, the shorter of the old and new interval; a manual Run now never moves the floor). Because each next due time slides to the runner-reported start plus one interval, real cadence is slightly slower than configured: about 0.26 s per check at the 5 s minimum interval (5 % slower) and about 0.4 s per check at 60 s on loopback, with the runner's 1 s poll (see docs/monitors.md).

A runner needs a browser to serve a flow monitor: install the pinned Playwright Chromium on that runner (`pnpm exec playwright install chromium`). The runner reports whether it has one when it enrols; a flow assigned to a runner without one is Unknown with that reason. Each flow run is its own process with a fresh private profile folder and sanitized environment, all browser traffic goes through the runner's filtering proxy, and credentials for fill steps are owner-only files in `UPTIME_CREDENTIAL_DIR` holding `{"monitorId","origin","value"}`. `UPTIME_RUNNER_BROWSER=off` keeps a runner from running flows. See docs/runner.md and docs/limits.md for the bounds.

A database fault on a runner or console route answers 409 `conflict` (a racing writer or failed guard) or 503 `storage_unavailable` with `Retry-After` (anything else), names the failing operation, and is logged by the Worker and by the runner as one line with the operation, class, status and a sanitized cause; the runner's next poll is the retry.

Public HTTP/HTTPS targets permit ordinary query parameters. Every target and
redirect hop rechecks credentials, scheme, DNS answers and public IP ranges;
sockets pin validated addresses, TLS verifies the original hostname, cross-origin
redirects strip credentials/body, and HTTPS downgrade is forbidden. Synthetic
loopback fixtures retain their separate process identity and exact path grants.

For a heartbeat monitor, issue a key using
`POST /api/monitors/:id/heartbeat-key`. Send an empty JSON object to its returned
receipt path with `Authorization: Bearer <token>` and a strictly increasing
`X-Heartbeat-Sequence`. Keys are revision-scoped hashes. Each monitor admits at
most 60 authorized increasing receipts per 60-second window, atomically in D1;
excess requests return HTTP 429. Limits survive Worker restarts and key rotation.
Receipts do not change target health until the runner evaluates a scheduled slot.

## Notification destinations

The owner-only **Notifications** view manages destinations for every monitor in
one installation. Email uses the same `MAIL_FROM` and selected mail provider
configuration as operator sign-in. The hosted Worker sends email, signed JSON and Slack incoming webhooks without a private runner. Owner-console requests prompt due checks and sends while the console is open; the one-minute Cron trigger continues background work after activation, which Cloudflare can delay for up to about two hours on a new deployment. A private runner may also claim notifications when polling, using the same durable claim and attempt rules.
Email, signed JSON and Slack destinations are available installation-wide. Confirmed incidents select contacts through explicit monitor → service → group → installation inheritance in each monitor’s Alert recipients panel. Route previews disclose missing/disabled contacts and affected monitors; route changes are audited. Recovery uses only the accepted trigger’s unchanged contact/credential. Route settings and detailed matching/history stay installation-local; archives keep opaque audit, and restored monitoring remains inactive. Expiry/renewal notices still use installation-wide destinations. The **Send test** action queues a separate test event and
does not change monitor state or incident history.

Add a signed JSON destination with a public HTTPS URL and copy its displayed
signing secret when it is created. Uptime shows the secret only at creation or
rotation. The request includes Base headers `webhook-id`, `webhook-tenant`,
`webhook-destination`, `webhook-event`, `webhook-timestamp`, and
`webhook-signature`. The Base signature binds destination, event, delivery ID,
timestamp, and exact JSON body. Use the Base webhook verification contract at
the receiving service, including tenant and destination checks, freshness, and
replay protection.

For Lamp's native alert intake, create an HMAC-SHA256 source in **Alerts** and
use the endpoint Lamp displays. Configure timestamp header `x-lamp-timestamp`,
signature header `x-lamp-signature`, deduplication path `$.incidentKey`, title
path `$.title`, state path `$.state`, and recovered value `recovered`. These
paths match the top-level fields in Uptime's notification JSON. Use the
destination's displayed signing secret as literal UTF-8 bytes; do not
hex-decode it. Uptime sends an ISO 8601 UTC timestamp ending in `.000Z` and an
unprefixed, unpadded base64url HMAC-SHA256 signature over the exact UTF-8
timestamp, a dot, and the exact request body. Lamp checks the timestamp within
five minutes. Uptime also sends Base `webhook-*`
headers for Base-compatible receivers; Lamp's native intake authenticates with
its configured `x-lamp-*` pair. A test event has `incidentKey: null` and
`state: "test"`, so Lamp records it as an invalid intake. Use a controlled
firing/recovery event to verify Lamp's alert mapping.

Use an exact Slack incoming-webhook URL from Slack's `hooks.slack.com` service.
Slack message links and markup are escaped or disabled by the integration. A
test send creates a separate test notification; only real scheduled incident
transitions create trigger and recovery notifications. Maintenance suppresses
incident events, and manual checks do not create or recover them.

Each event and destination has one automatic send attempt. HTTP `500`, timeout,
connection loss, and unknown responses remain uncertain; they are never sent
again automatically. A provider's accepted response means the request was
acknowledged, not that a person read the notification. A hosted recipient test
must be explicitly authorized and scoped to its intended destination. Keep its
receipt limited to the test delivery identity, outcome, and timing; do not
retain secrets, full destination URLs, or message bodies as public evidence.
There is no Teams, Discord, SMS, on-call paging, incident escalation, or public
status delivery.

## Evidence, recovery and limits

Archives include product definitions, evidence, outbox events, notification
destination definitions and delivery history. They omit sessions, keys,
receipts, local request credential values, runner grants, webhook and Slack
URLs, signing keys, and other installation credentials. The owner accepted
this archive policy on 2026-10-13; available email addresses remain portable
destination definitions. Restore creates paused monitor definitions and
disabled destinations, interrupts outstanding leases, and quarantines imported
alerts. Re-enter destination credentials and deliberately enable them before
use; imports never replay notifications. Manual checks do not advance scheduled
incident policy. Missing, incomplete or stale observations remain Unknown.
Runner contact is authenticated receipt time, not process health.

Use `rer export --output FILE` and `rer import --input FILE --yes` for local archive files. Run setup on the receiving checkout before import so its owner and private settings are established; product data must be empty. Hosted owners use the console export and restore actions. Imports require explicit confirmation.

The `/health` endpoint checks D1 readiness, credential-custody storage and an actual emitted `/app.js` through `ASSETS`, and returns the exact deployment identity. Its `schedule` gives `state`, `lastRunAt` and `lastCompleteRunAt` of the scheduled run and names nothing else. A stopped or failing schedule leaves `status` as it is, so an outside watcher must compare `lastRunAt` with the clock. Public admission and dependency checks share a 3 s global response deadline; unavailable or hung dependencies return 503. Deadline expiry cannot cancel an underlying D1 operation. The retained original local health log's 15-case matrix (healthy plus 14 faults) returned 503 for every fault within 906 ms and recovered after each; 20 sequential healthy samples gave p95 6 ms and maximum 7 ms. These are local measurements, not hosted latency or capacity proof. Health does not establish runner operation, target health, provider acceptance, mailbox receipt, or a person being notified. Confirm each intended receiver with an authorized test
and review its delivery history before relying on it.

### External requests and retained data

`seed.json → externals` records the declared destinations and data categories.
Public monitor and canary requests expose their destination host, request path
and query, method, time and runner address to the target; owner-configured
headers, bodies and credentials are sent only under their documented origin
rules. A canary is a status-only GET with no request credentials and no body
read. Redirects are checked at each hop and cross-origin monitor redirects
strip credentials, custom headers and body.

Discovery requests the URL an owner selects, its public redirects, robots files,
and permitted site/API/status pages. The runner reads bounded HTML, JSON and
spec bodies in memory, then returns only derived proposals, URLs, hostnames,
notes and request summaries. Raw target HTML is not sent to the console or
rendered as console HTML. A browser flow sends normal browser traffic to its
declared top-level origins and to public subresources and WebSocket destinations
reached by those pages. A flow credential is submitted only when the page is at
its exact configured origin; every destination still passes through the
runner's filtering proxy.

The private runner sends signed enrollment, claims, discovery answers, contact
and attempt results to the configured control plane, and receives assigned
monitor/flow definitions and discovery jobs from it. For a
notification job it receives the selected endpoint credential and event payload
for the one send. Selected email providers receive API-key authorization, sender and recipient addresses, subject and text/HTML body, sign-in links, incident/test/watch content and drill confirmation links. Cloudflare also receives the configured account identity; SendGrid receives the delivery ID in custom arguments and Resend receives it in the idempotency header. The Worker sends mail; the runner does not receive the provider credential. Webhook and Slack endpoints receive
the event fields declared for that destination; runner-local watch endpoints
receive only outage/recovery state and times. An optional external heartbeat
service receives an empty HTTPS request but can see its configured capability
path, source address and request time. Hosted deployment sends the Worker,
migrations, configured secrets and resource settings to the owner's Cloudflare
account. DNS resolvers see queried hostnames, source address and lookup timing.
When the owner runs a discovery source, the runner reads the provider account
it names (Cloudflare, Route 53, GitHub, Vercel, Netlify or CodeDeploy) with that
account's identifiers and documented read-only requests, or the owner's own DNS
names, sitemap and OpenAPI document; only derived candidates return to the Worker.
Following a catalog provider has the runner read the catalog's own status-source
address once before the provider is followed.

The shared local lifecycle also requests readiness at the selected application
origin (normally local loopback, possibly an owner-selected remote origin). It
sends a GET without an authorization header or body, follows HTTP redirects and
reads only the readiness status/value. DNS lookups expose hostnames, source
address and timing to the runner or system resolver; public target, canary,
discovery, browser and provider redirect policy is described in the product
contract.

An optional owner-configured management editor uses only its configured exact
origin. Its hidden frame is requested when an authenticated owner page mounts;
the integration sends installation identity, parent origin and editor surface,
then the page path after the handshake. It sends visible page text only when the
owner opens the editor and enables context sharing. Uptime has no public embeddable widget. BASE-DATA-005 is explicitly replaced by native standalone operation without a marketplace/author dependency plus this optional owner-configured editor; an author-hosted management origin may be contacted when opted in. No absolute author-zero-egress claim applies in that case, and the exception authorizes no telemetry, licence check or kill switch. Leave `IDENTITY_PROVIDER` omitted for native email-link setup. The completed probe passes native setup, sign-in, revocation and exact repeat preservation. Selecting a provider reads dependency metadata from a local issuer edge, then fails at the unmounted app dependency-approval route (404) before owner creation; no link request is made. Dependency/OIDC routes remain unavailable after a separate native bootstrap, so linked callback, repeat and revocation remain unreachable. The default is a separate scoped Base adoption round; runtime OIDC is not ready. A source inventory documents these flows; it does
not prove complete optional-provider or hosted/deployment egress. A scoped emitted-runtime proof with the editor and linked provider absent passed native sign-in, local-edge monitoring failure/recovery, history and export while outside Worker/browser requests and the exercised runner HTTP(S) transport were denied. Its 1440/390 browser trace made no outside request. That proves the tested standalone flows do not need an author or marketplace service, not every possible integration configuration.

Observation, definition, audit, notification and legacy development capture
history has no automatic age/count deletion. The local runtime retention scan
compared all 76 migrated tables in a populated installation; 36 had rows before
maintenance. Only aged `oa_sessions`, `oa_limits`, `login_attempts` and
`public_rate_limits` rows were deleted, and other preexisting row identities survived the measured cleanup
paths and Worker restart. Not every active automatic transition or optional
provider integration was exercised. Scheduled cleanup removes expired sessions,
their second-factor proofs and challenges, and stale rate-limit/auth-attempt counters. Discovery timeout changes job state
but keeps the row; drill expiry clears the one-time capability but keeps drill
history; retired endpoint secrets are scrubbed after owner action and any
in-flight send; and a proven-unsent attempt reservation may be removed while
delivery history remains. Legacy development captures remain until the
associated operator is erased or local reset. View, export and archive bounds
are not a retention policy or capacity claim.

The main monitor, discovery and notification execution classes have route-visible
durable results in measured cases. BASE-OPS-004 remains partial: Worker stale contact notices keep only their latest per-window outcome and have no lease-expiry reconciliation; external-heartbeat watch keeps only its latest outcome,
the external-heartbeat row can be overwritten, runner-local outage/recovery
state is in memory, and authentication-mail audit records an attempt but not a
durable provider outcome or crash reconciliation. No all-execution-class
ledger is claimed.

## Notification credential custody and upgrades

Older builds did not record whether a queued test was requested while the destination was disabled. The first notification poll or hosted run stops these unmarked tests on disabled destinations. Enabling a destination before that poll also stops its unmarked tests. Check **Settings › Alerts › Sent alerts** for **Not sent** and the reason. Use **Send test** only for a new, deliberate request. A destination already re-enabled on the older build has no record of that switch on the job. Reconcile any such queue before resuming sends.

Disabling cannot recall a committed send. If the runner returns an unused claim or the relay refuses the test with a retry time, the disable decision still stops another offer, even after re-enabling. A test the relay already refused shows **Failed** and explains why there will be no retry. The history retains any actual attempt and its result.

For a code return, hold new requests and dispatch at the service boundary, including console kicks, scheduled work and private polls. Agent Pause alone does not do this. Let outstanding claims finish or expire and reconcile uncertain results with receivers. Keep the current database, settings, owner decisions and receipts. Do not restore an older queue or replay jobs. Older code can send pending tests after disable, so keep dispatch closed there until the queue is reconciled.

`SESSION_SECRET` is an independent, randomly generated installation secret in
local `0600` credentials and an opaque Worker secret in hosted plans. Uptime
uses Base's maintained AES-GCM seal/unseal with a product-specific HMAC-derived
key (`uptime-notification-credentials`, `aes-gcm-v1`); the authenticated data
binds the format version, credential ID, destination ID and creation time.
This separates notification encryption from session and OIDC purposes. No new
provider binding is required. D1 stores encrypted endpoints (including Slack
capability URLs and email addresses) and webhook signing keys. Missing or
incorrect `SESSION_SECRET`, changed ciphertext or swapped records make the
individual destination unavailable for as long as that condition lasts. The owner sees which destination needs its
credentials entered again. Monitoring, sign-in, health, probe claims/results,
other destinations and destination deletion remain available. Slack has no
Uptime signing key or rotate action. Email addresses are visible and editable
only in the authenticated owner console; stored webhook and Slack URLs and
signing keys are never returned by destination lists.

Setup preserves identities and history. SQL cannot encrypt with a Worker
secret: the key-bearing setup step seals retained plaintext credentials and
scrubs retired versions before reporting ready.
Queued sends bound to obsolete versions are cancelled as `credential_rotated`;
unused and terminal versions are retired. A genuinely sending version remains
encrypted until its committed attempt finishes or expires, then is scrubbed.
These guarded updates are restart safe, send nothing and cannot resurrect a
retired row. Existing monitors, outbox and delivery history are preserved.
Health checks and scheduled runs never decrypt stored destination credentials;
SQL readiness alone does not establish credential availability.

A temporarily wrong, short or missing `SESSION_SECRET` (for example a secret
bound to the wrong environment on one deploy) is recoverable without re-entering
anything. While the key is missing or shorter than 32 characters, Uptime records
nothing against any destination: the console shows each destination as needing
its credentials, queued sends stay queued and nothing is rejected on that
account. A wrong key of valid length cannot be told from damaged data, so the
affected destinations are marked unavailable and queued sends bound to them are
rejected as `credential_unavailable`, but the stored encrypted credentials are
untouched. Restore the correct `SESSION_SECRET`: the next read, poll or claim
decrypts each credential, clears the mark and the destination works again with
its original address, URL and signing secret. Sends rejected while the wrong key
was in use are not replayed; use **Send test** to confirm the destination. Only
an installation that really lost its key needs the re-entry steps below.

Rotating `SESSION_SECRET` invalidates existing owner authentication state and
makes stored destination credentials unreadable. Sign in again using the
installation's configured sign-in method, open **Notifications**, and edit each
unavailable destination to re-enter its email address or webhook/Slack URL.
For a signed webhook, save and copy the new signing secret to the receiver.
The destination identity and historical deliveries remain; old queued work is
cancelled when its credential is replaced and is never replayed. Deletion also
remains available. Do not restore a compromised old key or use manual D1 SQL as
a recovery step. There is no plaintext or default-key recovery path.

Automatic local credential rotation is unavailable. Keep the settings file while D1
contains encrypted notification credentials. That operation would replace
multiple installation keys rather than perform a scoped session-secret
rotation. Hosted session-secret rotation is an explicit provider secret
operation; changing a deploy input alone does not replace an existing secret.
Back up installation settings separately from D1.

Webhook rotation and email/URL replacement create a new credential version and
cancel queued sends bound to the older version. Destination erasure removes the
destination, its credentials, dependent notification jobs, delivery attempts
and outcomes, replay entries, and matching archive-history copies. Its per-table
erasure receipt and opaque audit entry remain. Concurrent rotation/erasure uses guarded
atomic transactions. A send already committed with credentials in runner
memory cannot be recalled and retains the single-attempt/no-replay contract.
Destination comparison hashes are HMACs under the purpose-derived custody key,
including upgraded historical hashes; D1 retains no unsalted URL digest after
the key-bearing upgrade.

The private runner retains Base's durable claim recheck and 60-second claim
window. A runner at least 60 seconds ahead of the Worker skips claiming. If its
clock crosses the boundary during preparation, it returns only its own fresh,
provably unstarted claim to the queue. Reservation identity is retained for
audit; no network attempt is consumed and a correctly timed runner can send
once. A durable start marker prevents another reader, an already started claim
or an unknown legacy claim from being returned. Real Worker expiry, including
slow preparation, remains uncertain `claim_expired` and never replays.
Synchronize the runner clock. No tolerance or external transport behavior is
widened. Notification JSON, verification headers and Lamp HMAC bytes remain
unchanged.

## Assisted delivery and owner editor

See `scripts/delivery/README.md` for the pinned producer, immutable managed
workflow, exact setup-manifest digest, trusted signed-claim bindings and native
owner editor policy. `pnpm run test:identity` checks these public flows against
the emitted application; its management peer is only a test network edge.
Stage installation, live Cloudflare and the public release remain owner work.

## Independent watches and runner vantages

Since v0.1.2, Uptime uses per-runner keys, immutable probe assignments, stored-evidence state and independent-vantage failure agreement. Mail is selected through Base adapters. See [the monitoring setup and C3/C4 rules](docs/resilient-monitoring.md).

## Deliberately run without outbound email

Select `MAIL_PROVIDER=none` in the hosted setup or the deploying checkout's private environment file. Leave `MAIL_FROM`, provider keys, relay URL, account ID and DKIM inputs absent. An omitted selector uses the declared default `none`; `none` together with sending credentials is refused before upload. Existing enabled installations must retain or explicitly select their provider. The deployment binds `MAIL_PROVIDER=none` to the Worker. Local dev and demo keep their existing development mail behavior.

With mail off, use `rer signin` (or `rer signin --environment NAME`) from the checkout that deployed this environment, with that deploying account's Cloudflare credentials and its saved deployment record. Base checks the recorded Worker, account, project, environment and ownership receipt before issuing a short-lived owner grant. Keep the terminal link private; it is never an invitation or a hosted local-development entry. Losing the deploying checkout's receipt requires restoring that receipt, not bypassing ownership.

First-run setup, monitor checks, incident recovery and Settings remain available. Email-link and invitation requests return `503 mail_unavailable`, including for unknown addresses. Email alerts remain unavailable and are never recorded as sent; configure another supported destination for delivery. Webhook and Slack delivery keep their existing configuration requirements. Optional operations sign-in mail reports off; required delivery loops cannot claim readiness while off.

### Enable email later or switch back to none

This checkout declares public `MAIL_PROVIDER` with default `none` and optional secret transport on rer 0.2.121. On the existing deployment checkout, keep the same account credentials, environment, ownership receipt and private settings. Stop dev or preview first. Put the verified sender and SendGrid credential into an owned mode-0600 `deploy.env` file, with `MAIL_PROVIDER=sendgrid`, `MAIL_FROM` and `SENDGRID_API_KEY` entries. Keep that file out of Git. Enable email on the same Worker with:

```sh
rer deploy --set-secret MAIL_PROVIDER --set-secret MAIL_FROM --set-secret SENDGRID_API_KEY --env-file deploy.env
```

Add `--environment NAME` for a named environment. `--set-secret` takes names only, never `NAME=value`: every value, the public `MAIL_PROVIDER` selector included, comes from the environment or the private file. The grouped change copies the existing Worker code into one version and retains the admitted owner, database and installation keys. A plain `rer deploy` preserves the selected provider. For a fresh enabled deployment, select `MAIL_PROVIDER=sendgrid` explicitly with its sender and key; a key without a selector does not select SendGrid.

Switch that SendGrid installation back to the declared mail-off default and remove its sending inputs together:

```sh
rer deploy --unset-secret MAIL_PROVIDER,MAIL_FROM,SENDGRID_API_KEY
```

Run the unset command without the enabling `--env-file` and remove sending inputs from your shell. It removes the Worker overrides and restores public `MAIL_PROVIDER=none` in the same Worker version; a subsequent plain deploy stays off. The command does not rewrite Uptime's private input file: remove obsolete sender, key and selector entries from `.rer/deploy/<environment>.secrets.env` when retiring email, preserving owner and installation keys. Guarded `rer signin` remains available. To turn off another provider, also unset that provider's declared sending inputs; never leave a sending credential with `none`.

Inspect local deployment inputs, with the same default, using `node scripts/deployment/ops-config.mjs`. This calls Base's operations inspector after applying the public default from `deploy.json`; Base's generic descriptor does not accept `none` as a `whenUnset` entry. Explicit SendGrid, Resend and Cloudflare require their declared sender and credential inputs; explicit or default `none` reports optional mail off. Run `rer check --profile first-party` for the structural contract. Hosted verification uses declaration-only synthetic SendGrid and sender stand-ins because Base supplies managed mail test keys there. Those stand-ins never enter a deployment plan or replace the public `none` default. These checks do not contact a provider or prove delivery. Verify actual email sign-in and recipient delivery separately after an authorized deployment.

— Run Edit Run fleet, 2026-11-16

## Public routing for checks in the same Cloudflare account

Run Edit Run fleet, 2026-11-16: hosted HTTP and keyword checks explicitly enable `global_fetch_strictly_public` on compatibility date `2026-09-08`. This sends global fetch through Cloudflare's public front door, including mapped Workers and security rules on the Worker's own zone, rather than fetching that zone's origin directly. The flag also supports Worker-to-Worker fetch without a service binding. This corrects the missing routing opt-in; the previously reported 404 cannot be identified conclusively as error 1042 without its response body. See [the diagnosis and limits](docs/same-account-checks.md).

Failed status checks name the HTTP status and a returned numeric error label such as 1042. The ordinary failure-snapshot details retain the bounded, redacted body prefix under the existing retention, masks, encryption and erasure policy. No body text is copied into long-lived check reasons. Timeouts, manual validated redirects, DNS/private-address refusals, TLS and signed Node runner authority remain in force. The app's own origin still requires an independent private runner.

Later authorized account proof: deploy the landed candidate as a test Uptime, then check (1) a separate test Worker on workers.dev in the same account and (2) a hostname on a zone of that account. For each, compare the Uptime result's HTTP status and known safe body marker with the identical method/path/headers requested from outside Cloudflare; capture both successful and deliberately failing responses. Record deployed SHA, flags, UTC time, both responses and sanitized details. A local fake edge cannot establish Cloudflare account routing; this live proof remains pending.

## Retiring a Business access grant

Use the installation ID and token ID from `app.access` with `app.revoke_access`. A confirmed reply means Uptime stored the denial on the installation’s D1. A repeat for the same unexpired grant can confirm delivery again. If enforcement is unconfirmed, treat the grant as usable until its expiry or a later confirmed delivery. Installing an update does not replay an earlier retirement.

Before upgrading, identify the serving Worker and D1 and take a restore point. Apply migration 0113 on that D1 before serving v0.5.68. Keep the denial rows and migration ledger intact. The full installation archive carries grant denials for the original issuer, Business, installation and origin.

For put-back, v0.5.67 ignores the denial table. Close Business bearer access before routing traffic to that Worker. Serve it with all four owner-claim trust bindings absent (issuer, installation ID, app origin and public keys), Business trust absent and the import door off. Keep the migrated D1 attached. Defer archive operations and people erasure while the older Worker serves with the new table. Restore the supporting Worker and its original bindings together on that D1, or wait until all denied grants expire before reopening the older Worker.

When restoring a snapshot or archive that predates an acknowledgement, keep Business bearer access closed until the missing denials are restored or the affected grants expire. If the latest expiry is unknown, allow the full 24-hour bearer lifetime plus clock skew from closure before reopening. A restore point taken before upgrade cannot contain later acknowledgements.
