# AGENTS.md

## Launch for review

When asked to launch, run or review this app as it is (a local look; nothing is
being set up for a company), run this from the checkout root first:

```sh
rer dev
```

- It installs and sets up a fresh checkout by itself. A first local start usually takes about a minute.
  On a busy computer it can take longer: `rer dev` prints progress every 20 seconds, with the limit to allow.
  If the tool times out, run the same `rer dev` again: it resumes.
- Never run install, setup, reset or deploy for a review launch, and never ask
  for an email, port, password or answers file. These rules cover review
  launches only, not setting Uptime up for a company (next section).
- Give the owner the `RER_READY` address and complete dev’s browser sign-in
  handoff. Never print or share a sign-in credential.
- Stop the app with `rer dev --stop`. If a start is refused, the message names
  the cause and the next command: run that command.

Without `rer` on PATH, install it once with `npx -y @runeditrun/rer cli install`
or the installer script: `curl -fsSL https://runeditrun.com/install.sh | sh`.

## Set up for a company

To deploy Uptime for a company or pair it with the company's Business, follow
the [agent harness README](https://github.com/runeditrun/agent-harness) and its
[set-up skill](https://github.com/runeditrun/agent-harness/tree/main/skills/set-up).
Use the [Uptime company deploy commands](docs/deploy.md#first-deploy-for-a-company)
from the deployment checkout.

## Run it locally

Use Node 22 or later and pnpm 10.12.4. Run commands from the repository root; rer selects the pinned Node 22.20.0 runtime. `rer` runs each verb with the `@runeditrun/rer` version this checkout pins in `package.json`:

```sh
rer install
rer setup --owner-email owner@example.test --owner-name "Local Owner" --non-interactive
rer dev
```

Replace the example email with the owner's address. To supply answers for a local installation, put `OWNER_EMAIL`, `displayName`, `BUSINESS_NAME` and the optional public `UPTIME_START_URL` in a mode-0600 JSON file inside the checkout. Run `rer setup --answers answers.json --non-interactive`. The verified claim completes first run, and the first website becomes one monitor checked every minute. Dev prints `RER_READY`. Complete dev’s browser sign-in handoff and keep local access credentials private. The product name reads **Uptime Dev**. `rer demo` opens a throwaway installation with sample data as **Uptime Demo**. Public checks run for real; demo notifications return success without sending. Development and demo email completes successfully without sending. `--as member` and `--as signed-out` select other local personas. Stop with `rer dev --stop` or `rer demo --stop`. The owner lands in the console. A company can request the first-run form with `UPTIME_FIRST_RUN=review`.

For local setup, `rer dev` prints the private first-owner sign-in link on its own `RER_OPEN` line.

After stopping dev, run `rer verify`. `rer reset --yes` removes local data and generated settings; export first if you need the data.

On the app origin, `/` is the Lobby, `/setup` is first-run setup, `/docs` is public documentation, and `/app` is the private operator console. The separate marketing site is `https://run-uptime.com/`, with its `/run` page; that site is not the app Lobby.

```sh
rer export --output exports/uptime.rer
rer import --input exports/uptime.rer --yes
```

Import requires an empty product-data destination whose receiving owner and private settings have already been established. On the receiving checkout, run `rer setup --owner-email EMAIL --non-interactive` before `rer import --input exports/uptime.rer --yes`; monitors stay paused and destinations disabled. An archive exported by Uptime 0.1.2 or earlier is refused (exit 4) with a plain message: re-export it from the upgraded installation first. Use the [archive readback commands](docs/data.md#check-your-backup) to check the exported monitor names.

Stop dev or preview before any deployment command, including a dry run. An authorized owner-account deployment requires `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `OWNER_EMAIL` and the owner's name. On a fresh checkout supply the owner in `--answers`, or supply the email as `OWNER_EMAIL` and the name with `--owner-name`. Add `--dry-run` to inspect the plan without provider requests; it exits 0 without credentials and lists what the real deployment still needs. See the [deployment guide](docs/deploy.md) for mail inputs and saved environments. Use `rer describe` for the other commands and `rer check --profile first-party` for the structural contract.

## Set up Uptime for a business

After hosted setup with mail off, `rer signin` prints the one-time HTTPS owner sign-in link on its own line. Pass the hosted link to the business harness as `sign_in` in Uptime’s `tools[i]` entry in `session.report`. Keep the link out of chat and files.

To send alerts to the owner's inbox and no one else, deploy with `MAIL_PROVIDER`, a verified `MAIL_FROM` outside any zone you cannot change DNS for, its key and `MAIL_RECIPIENTS=owner` through `rer deploy` (see [Send alerts to the owner only](docs/deploy.md#send-alerts-to-the-owner-only)); never `wrangler secret put`. First check: add the owner address under **Settings › Alerts** and **Send test**.

To send Uptime's alerts to the company's own Lamp, deploy Uptime with `LAMP_INTAKE_ORIGIN` set to the exact origin of Lamp's public page host (`https://<lamp page host>`, nothing after it). In Lamp, **Alerts › Connect Uptime** makes the address; add it under Uptime's **Settings › Alerts** as a **Webhook** in the default format. While the owner has no second factor enrolled this needs none; any other URL still asks for one (see [Second factors](docs/mfa.md)). The owner's Business agent does both steps itself: `lamp.alerts.connect_uptime` in Lamp returns the address, and `uptime.destinations.connect_lamp` with `{"url": <that address>}` adds it here with no second factor; any other address is refused there.

Set Uptime up first, before the tools it will watch: it needs none of them. Use the owner's email from the company answers for setup (`--owner-email`; a hosted deploy needs the same address as `OWNER_EMAIL`): setup refuses a different owner address afterwards instead of replacing it. A Pingdom company move can land in a running installation: checks a local monitor already watches arrive paused and are named in the preview. Follow the [company move guide](docs/migrating-pingdom.md#move-a-company-into-a-fresh-installation). For ordinary setup, supply the company's public website as `UPTIME_START_URL` in setup answers or the deploy's `--env-file`. The deploy reports whether it is watching the website. For other targets use **New monitor › Paste many URLs or a CSV**, or a file from the old service under **Settings › Backup and files**: an `uptime.monitors.json` definition file, or saved UptimeRobot, Pingdom, Better Stack or Site24x7 responses (imported monitors arrive paused until someone starts them).

Its first check after a new install: a monitor on the company's own domain reads **Healthy** once its first scheduled check passes; until a scheduled result arrives it reads Unknown. The console's state words are Healthy, Degraded, Failing and Unknown, and Healthy needs a passing check, never a missing one. A hosted installation cannot watch its own address from the Worker, but the company's domain is not that address. For the hosted Cron schedule, see [Pick the Cron schedule](docs/deploy.md#pick-the-cron-schedule). In short: keep the one-minute Cron, which costs about 2 D1 rows written for each healthy check and about 10 for each failing one against Workers Free's 100,000 a day, and set monitor intervals to fit (eight one-minute monitors, or forty at five minutes); the schedule itself is the company manager's choice.

# Uptime contributor guidance

Read README.md, CONTRACT.md, BASELINE.md, ACCEPTANCE.md, OPERATIONS.md and HANDOVER.md before changing the application. The console uses TanStack Start documents, Hono private APIs, additive D1 migrations and a separately scoped signed Node runner.

Preserve immutable revisions, scheduled slot and attempt identity, fixed configured-probe coverage, scheduled-only incident thresholds, explicit Unknown state, network pinning, installation-local credential authority and inactive archive restore. Destination definitions, including available email addresses, and delivery histories that remain after erasure travel in archives; webhook and Slack URLs, signing keys, sessions and runner authority stay local. Destination erasure removes dependent notification history and archive-history copies, while its receipt and opaque audit entry remain. Missing evidence must never become Healthy; imported alerts must never replay. Every private document and operation must check server-side operator or scoped runner authority. Loopback binding and browser guards do not authenticate requests.

The rer adapter uses the shared Base lifecycle and generated rer-local-setup.json manifest. Hosted Managed setup uses root rer-setup.json. Run pnpm spec:generate after rer build to refresh the local manifest, deployment spec and descriptor digest; Verify rejects drift. Keep product policy in the edition and authentication in Base. Preserve owner identity, exact private settings and permanent migration history. Dev must provide real Vite assets and HMR. Keep owner-account deployment separate from the credential-free artifact controller. A command exit does not establish hosted operation or recipient acceptance.

Keep tests small and prove user flows through public routes or commands, with fakes only at network/provider edges. Never weaken assertions, special-case inputs or conceal failures with mock application code. Never commit secrets, private settings, owner archives or machine paths. Refresh source locks through the edition-authoring tool after intentional source changes.

## Contract documents

CONTRACT.md is the only acceptance text and status source. ACCEPTANCE.md and docs/CLAIMS.md are generated from it; after a contract change, run these from the repository root, then commit the generated files with the contract:

Lander-Regenerate: node src/base/contract-docs.mjs write
Lander-Regenerate: node scripts/edition-authoring/cli.mjs lock
