A browser monitor checks a specific customer journey and every required outcome. Choose Chromium, Firefox or WebKit, then a desktop or mobile profile. Use separate monitors for each combination you need: a desktop success never clears a mobile checkout failure.

## Create a journey

Open **Settings › Backup and files** at `/app/settings/backup`, choose **Paste it instead**, paste a definition file, preview it and apply the reviewed plan. New monitors start paused. A flow contains fixed steps and required outcomes, not executable JavaScript. For example:

```json
{
  "format": "uptime.monitors",
  "version": 5,
  "monitors": [{
    "name": "Checkout — WebKit mobile",
    "type": "flow",
    "url": "https://shop.example.com/checkout",
    "intervalMs": 300000,
    "timeoutMs": 60000,
    "probes": ["local-a", "local-b"],
    "flow": {
      "browser": "webkit",
      "device": "mobile",
      "intent": "Confirm that sandbox checkout reaches its confirmation",
      "steps": [
        {"kind": "goto", "url": "https://shop.example.com/checkout"},
        {"kind": "click", "target": {"role": "button", "name": "Confirm sandbox order"}}
      ],
      "outcomes": [
        {"id": "order-confirmed", "what": "text", "value": "Sandbox order confirmed"}
      ]
    }
  }]
}
```

Add `"maxMs"` to a step for that step's time budget, and to the flow for the whole journey's (see [Time budgets and one alarm](#time-budgets-and-one-alarm)).

Use an authorized sandbox and synthetic accounts. Two independent runner networks, or one network with an independently passing external check, are required to confirm public failures. An imported file carries neither runner authority nor credentials. Review its local runner assignment and explicitly authorize and resume it.

`browser` accepts `chromium`, `firefox` or `webkit`. `device` accepts `desktop` (1280 × 800, scale 1) or `mobile` (390 × 844, scale 3, touch). Mobile uses the chosen browser engine, not a native iOS or Android device. Firefox uses its supported viewport and touch emulation; Chromium and WebKit additionally enable their mobile layout mode. The browser's native User-Agent is retained. Definitions written before profiles were introduced mean Chromium desktop.

The monitor’s **Browser flow** panel shows the current combination and lets you save another one as a new immutable revision. The earlier results keep their original combination. Changing it during an incident is labelled a changed definition: a pass on the replacement profile does not establish recovery of the original profile. To cover several combinations continuously, clone the monitor in the catalog and give each clone a distinct name and profile. You can save more than five flows. Up to five can be enabled per installation. A paused flow keeps its revisions, uses no active slot and cannot start a scheduled or manual check. A check already handed to a runner may finish. An enabled flow still occupies a slot during maintenance or when a location stops reporting.

The catalog preview shows saved and active flows after the proposed change. If all five slots are in use, save a paused copy or pause another flow before enabling one. The same limit applies when resuming, changing an enabled monitor into a flow or undoing a pause. Restoring an archive leaves all flows paused. You can edit a restored flow with its old location still listed. Choose a location configured on this installation before resuming it. Importing definitions keeps each existing monitor’s enabled setting.

The **Browser flow** panel counts attempts with recorded flow evidence for the current revision, for checks due in the last 24 hours. The duration adds those attempts across locations, retries and manual checks. Queued checks and missing evidence add nothing. Use history for earlier revisions. These measurements do not establish billing or browser availability.

## Install and supervise engines

From the installed checkout on every assigned runner machine:

```sh
rer run --script node_modules/playwright/cli.js install chromium firefox webkit
```

The [no-Node installer](/docs/install) supplies `rer` and its private Node runtime; neither `node` nor `pnpm` needs to be on your PATH. Run this inside an installed Uptime checkout. On another runner machine, follow that installation guide first.

Restart the private runner after installing or removing an engine. It tests each engine at enrollment and reports the available engines in `GET /api/runners`. A missing, disabled or failed selected engine produces Unknown with that engine’s name; it never substitutes another browser. `UPTIME_RUNNER_BROWSER=off` disables all flows. Set `UPTIME_RUNNER_BROWSERS=chromium,firefox` to permit only those engines on a particular runner. The default permits all three. Keep the runner’s ordinary signed-in operating-system HOME; browser profiles and temporary files remain separate per-run directories.

Credentials used by a `fill` step stay in protected runner-local files bound to the exact monitor ID and origin. A clone has a new ID and needs its own credential reference and file. See [runner credential custody](/docs/runner#request-secrets-stay-with-the-runner).

## Time budgets and one alarm

An ordered journey is a hosted check you can time. Give any step a budget with `"maxMs"` (100 to 60000 milliseconds), and the journey as a whole one with `"maxMs"` on the flow (1000 to 60000):

```json
{
  "intent": "Sign in and place the order",
  "maxMs": 12000,
  "steps": [
    {"kind": "goto", "url": "https://sandbox.example.com/login"},
    {"kind": "fill", "target": {"label": "Email"}, "credentialRef": "synthetic-email"},
    {"kind": "fill", "target": {"label": "Password"}, "credentialRef": "synthetic-password"},
    {"kind": "click", "target": {"role": "button", "name": "Sign in"}, "maxMs": 4000},
    {"kind": "waitFor", "what": "text", "value": "Welcome back"},
    {"kind": "click", "target": {"text": "Confirm order"}, "maxMs": 3000},
    {"kind": "expect", "what": "url", "value": "/confirm"}
  ],
  "outcomes": [{"id": "order-confirmed", "what": "text", "value": "Order confirmed"}]
}
```

In the console, **Time budgets** on the monitor's **Browser flow** panel sets the same values in seconds and saves a new revision; the check summary lists them.

- **A budget is a verdict, not an abort.** A step or journey that finishes past its budget fails that check with the time it took (for example "Step 6 took 2.8 s, over its 2.0 s budget"), whether or not every outcome was reached; the trace shows each step's time. The whole journey is the sum of its steps and outcome checks as the browser measured them, browser start excluded. The monitor's time limit (up to 60 s) still stops a run that hangs and is reported as `wall_time_exceeded`. A run that already failed a step or outcome reports that failure, not a budget. The Worker repeats the arithmetic from the stored trace and refuses a pass that broke a budget, so update every assigned runner before relying on budgets: an older runner cannot judge one, and its part reads Unknown.
- **One alarm.** A failed step, a missing control or outcome, and a breached budget are all the same kind of failed check. Two runners (or one with an independent external check) must agree, then the **confirmation slots** setting (default 2) sets how many consecutive failing scheduled checks open one incident and one alert, whichever way they failed. The **recovery slots** setting (default 2) sets how many consecutive fully passing checks close it, with one recovery notice. A pass at a different budget or with a loosened budget is a changed definition and never proves the original recovered. The separate **slow-response** policy sends its own slow notices; use time budgets when a slow journey should count as down.
- **Missing capacity is Unknown.** A runner that is not reporting, or has no browser or engine for the journey, gives no evidence for its part: the check reads Unknown, no incident recovers while any part is missing, and the monitor panel says which engine or runner is missing. Hosted capacity means at least two runners with the browser installed; the Cloudflare Worker cannot run a browser.
- **Safety is unchanged.** Budgets add no script, field or permission: the closed step vocabulary, filtering proxy, byte, page and wall limits, credential-origin binding, redaction and `Browser flow` permissions apply as before. Local proof with a controlled site and real runners is not a hosted qualification.

## Scheduled journeys: every two minutes, two pages, one session

A journey can run as often as every 2 minutes (`"intervalMs": 120000`; the floor was 5 minutes). A journey that runs more often than every 5 minutes has a **hard 45 second whole-run deadline** shared by every page it visits (`"timeoutMs"` is at most 45000, and is 45000 when left out). A page that states its `status` may use all of what is left of that deadline, so a page that answers after 15 seconds passes. Such a journey is one whole run and never retries (`retries` is 0), so one run can never overlap the next. Journeys that run every 5 minutes or less often keep their 60 second limit and one optional retry. A vantage only runs its newest scheduled run, so a runner that falls behind leaves the older run's part Unknown instead of running it late. The other ceilings are unchanged: five enabled flows per installation, two probes per flow, eight pages, 5 MiB of responses and one browser run at a time per runner.

A `goto` step can state the final response its page must answer, after redirects, as `"status": {"min": 200, "max": 299}` (200 to 599). With a status on every page, **no content outcome is required**; `outcomes` can be empty. The first failing page stops the run, so the pages after it are never visited. The pages are visited in order in one browser session (cookies from the first reach the second).

```json
{
  "name": "Account page journey",
  "type": "flow",
  "url": "https://app.example.com/",
  "intervalMs": 120000,
  "timeoutMs": 45000,
  "probes": ["local-a", "local-b"],
  "alarm": {"failures": 2, "periods": 3, "periodMs": 300000},
  "flow": {
    "intent": "The public page loads, then the account page answers",
    "steps": [
      {"kind": "goto", "url": "https://app.example.com/", "status": {"min": 200, "max": 299}},
      {"kind": "goto", "url": "https://app.example.com/account", "status": {"min": 200, "max": 499}}
    ],
    "outcomes": []
  }
}
```

Here the account page may answer 401 or 403 (a login wall is an answer), but a 500 or a timeout fails the run. The console's **Browser flow** panel lists the steps with the status each must answer.

### The combined alarm

`alarm` replaces "failed checks in a row" with **at least `failures` failed scheduled runs in each of `periods` consecutive periods of `periodMs`** (the example is two in each of three 300 second periods). Periods are clock-aligned, as a canary alarm counts them: period *k* covers `[k × periodMs, (k + 1) × periodMs)` of the Unix clock, and the alarm reads the `periods` periods ending at the newest scheduled run's period. Two failed runs in each of three aligned 300 second periods alarm; one, two and none do not. The newest period counts only what it holds so far, and once an incident is open a failing run in a fresh period keeps it failing until recovery. A period must be able to hold that many runs (3 failures in 300 s needs a run at least every 100 s), and the alarm keeps at most 96 runs, so `periods` × ⌈`periodMs` ÷ `intervalMs`⌉ must be 96 or less (three 300 second periods on a monitor checked every 5 seconds is 180, so it is refused). A rule that could never fire is refused when it is saved. On the monitor page, **Combined alarm** edits the three numbers.

- **One run, one outcome.** A scheduled run counts once however many probes, steps, attempts or time budgets it had, and only when it would be Failing under the monitor's ordinary failure agreement (two independent vantages, or one failing while its external check passes). A failed step, a missing control or outcome, a page outside its status range and a breached time budget are all the same failed run.
- **Never extra failures.** Manual checks never count. A slow run that passes is a pass (slow responses have their own policy). A run with missing or partial evidence is neither a failure nor a pass: it is not counted, it can leave a period short of its count, and it never opens or closes an incident. Reasons name the counts per period, newest first.
- **One incident, usual recovery.** The alarm opens one incident and one alert, however long the outage lasts. Recovery is unchanged: `recoverSlots` complete healthy scheduled runs from every vantage; a missing run in between starts the count again, and no manual check recovers it. A monitor with no alarm keeps `confirmSlots`.
- Set `alarm` or `confirmSlots`, not both (a saved alarm shows `confirmSlots` 1). Notification settings, including contacts, repeats and recovery notices, are the monitor's alert route and are not changed by the alarm.

## Evidence and safety

Every completed browser attempt records its selected browser, device and viewport with its immutable flow digest and sanitized step trace. Selected network vantages check the same combination; they are never used to mix several engines into one health verdict. Missing coverage remains Unknown.

All engines use the same authenticated filtering proxy for navigations, redirects, subresources and WebSockets. It validates destinations, pins connections and enforces byte and traffic limits. Service workers and downloads are disabled. Direct WebRTC and WebTransport page APIs are disabled, Firefox also disables peer connections and speculative networking, and Chromium disables direct UDP paths. Credentials remain restricted to their exact origin. Run each runner with the independent network isolation described in the runner instructions; a signed result identifies its key holder rather than proving an uncompromised host.

**Recent checks** and **Revision history** name the combination each attempt used. Period reports retain separate browser/device revision segments, each with its own coverage, Unknown time and latency. Whole-period totals are explicitly across revisions. JSON, CSV and PDF retain the segments. Product archives retain these definitions and traces and restore the monitors paused; they never carry browser profiles, session cookies or runner credentials.


## Login, signup and sandbox checkout

Use a dedicated synthetic account on an explicitly authorized test service. A login journey opens the sign-in page, fills runner-local credential references, submits the form and requires the signed-in outcome. A successful response from the login page alone is insufficient. For example, put this `flow` in a browser monitor definition whose URL is your sign-in page:

```json
{
  "intent": "Sign in and see the account dashboard",
  "steps": [
    {"kind": "goto", "url": "https://sandbox.example.com/login"},
    {"kind": "fill", "target": {"label": "Email"}, "credentialRef": "synthetic-email"},
    {"kind": "fill", "target": {"label": "Password"}, "credentialRef": "synthetic-password"},
    {"kind": "click", "target": {"role": "button", "name": "Sign in"}},
    {"kind": "waitFor", "what": "text", "value": "Welcome back"}
  ],
  "outcomes": [{"id": "signed-in", "what": "text", "value": "Welcome back"}]
}
```

For signup, use your sandbox's account-creation URL and submit button, and require the account-created confirmation. Repeated scheduled signup needs an authorized reusable sandbox identity or reset policy; Uptime does not generate disposable identities or clean up accounts automatically. Never point a signup monitor at an ordinary customer's account.

For checkout, continue the signed-in steps with the sandbox order button and require the final order confirmation, rather than merely the checkout form. Use test-mode payments and sandbox inventory only. Each required outcome is checked after the final step. A flow may add `fixtures`: `setup` steps that create a synthetic account or a Stripe test-mode order before the first page, and `teardown` steps that delete or cancel them afterwards, written as API transaction steps on the flow's origin. Teardown runs whatever happened to the browser, including a cancelled run; values it extracts stay on the runner. A teardown that cannot finish becomes cleanup debt; it never changes the browser's verdict. Live purchases need an exact, expiring grant with a spend limit.

## Read a failed journey

Open its monitor, open **All checks** under **Recent checks**, and read the failed step and every required outcome. Wrong credentials retain an unmet sign-in expectation. A removed button is an element failure; an HTTP error page records its status; missing confirmation is a required-outcome failure; a page that keeps loading records a navigation timeout instead of claiming that its clicked button was missing; the overall run deadline is a named time-limit failure. Private redirects, metadata subresources and an undeclared origin are blocked. Missing browser or credential capacity is a runner error and coverage is Unknown, never a successful transaction.

Fix the controlled application and wait for fresh scheduled passing evidence from the saved profile and assigned probes. **Run now** gives manual evidence without advancing scheduled recovery. Removing or changing a required outcome creates a new immutable revision and a changed-definition recovery label; it never proves that the original customer outcome recovered. The local qualification suite exercises login, signup and sandbox submission through two isolated runner processes; independent geographic placement and hosted execution require their own acceptance.


## Retained browser failure artifacts

Enable **Capture redacted failure screenshots and browser artifacts** under the monitor’s **Failure snapshots → Retention and redaction**. Failed attempts can retain a 1000 × 700 redacted screenshot, a WebM replay of redacted step frames, a sanitized native trace ZIP, up to 60 request timings and 20 console errors or warnings. The replay omits activity between frames. Native traces retain action and timing metadata; DOM snapshots, network bodies and headers, credentials and source files are omitted. Literal masks and known runner credentials are removed before capture; URL queries and fragments are excluded from the waterfall.

Open **Incident evidence → Load incident failure snapshots**, or the monitor’s **Failure snapshots**. The snapshot names its immutable observation, slot, revision and flow digest, and shows signed step durations alongside screenshot, video controls, trace download, waterfall and console messages. Each unavailable artifact has a separate capture reason. A failed capture never changes a failed check into a success or changes availability. Artifacts are available only to the owner and members explicitly granted this monitor’s evidence access; revoking access blocks subsequent reads.

Each snapshot is bounded to 384 KiB including encoded artifacts; decoded PNG, WebM and ZIP limits are 64, 128 and 64 KiB respectively. Exceeding a capture bound produces an explicit unavailable artifact. Opaque bytes use installation-bound authenticated encryption at rest. Existing snapshot retention, complete bounded incident reports, portable archives and monitor erasure apply to every artifact. Archive export decrypts safe artifacts for portability and independent-installation restore encrypts them under the receiving installation key; archives therefore require the same care as other retained evidence.

Changing literal masks or safe-value controls discards previously captured screenshots, videos and traces because those bytes cannot be safely masked again. Disabling capture removes retained opaque artifacts and fences in-flight captures. In-flight captures from an older policy cannot repopulate artifacts after a policy change. Existing textual evidence is scrubbed with current masks; longer retention never restores expired artifacts.

## Import a supported Playwright suite

`node scripts/definitions.mjs import-playwright --input suite.spec.ts --fixtures fixtures.json --lock package-lock.json --output uptime.monitors.json` reads a real TypeScript/JavaScript Playwright test file as syntax. It never imports or executes that file. Preview the resulting ordinary monitor file with `node scripts/definitions.mjs preview --input uptime.monitors.json --json`, review its outcomes, and deploy exactly that preview with `node scripts/definitions.mjs apply --input uptime.monitors.json --digest DIGEST`. `--base api-checks.json` includes existing API definitions in the same reviewed deployment. Imports arrive paused; review assignments, bind selected runner-local secrets to each new monitor ID, then resume explicitly.

The supported subset imports `{test, expect}` from `@playwright/test` and `fixtures` from `./fixtures.json`; each literal-named `test` has an `async ({page})` callback. It supports `page.goto`, `getByLabel`, `getByText`, `getByRole` with a name, CSS `locator`, `click`, and `fill(process.env.NAME!)`, where `fixtures.json` selects `credentialRefs: {"NAME": "runner-reference"}` without containing the secret value. Imported locators retain Playwright strict matching: ambiguous controls fail instead of selecting the first match. Awaited `expect(locator).toBeVisible()` and `expect(page).toHaveURL('/path')` remain required at their authored steps. Each test must start with a navigation and end with an expectation, which is also its final required outcome. No literal fill secret, custom fixture code, hooks, loops, expressions, arbitrary imports, direct network calls or browser evaluation is executed: unsupported syntax is refused with its file, line and reason. Nothing is emitted on refusal.

The JSON fixture may contain data fields, a `network` selection and `flowFixtures` containing the existing closed setup/teardown vocabulary described above. Each input file is limited to 64 KiB. The resulting definition file can contain up to 500 monitors and 2 MiB, including the source retained with each flow. The npm v3 dependency lock is retained as metadata; dependencies are never installed by this import. Fixture and lock URLs cannot carry userinfo, queries or fragments, and credential fields are refused. The three source files travel in ordinary immutable flow revisions and their signed content digest. Read `/api/monitors/ID/revisions` to review the exact source bytes and translated required outcomes; definition export retains them. Archive restore preserves source, fixture and lock bytes and digests while leaving the monitor inactive. Ordinary monitor erasure removes this source custody with the monitor and its dependent import history. No new durable category is introduced.

`.github/workflows/import-playwright.yml` supplies the same three CLI commands for an owner-controlled self-hosted runner labelled `uptime-installation`. Set `UPTIME_CHECKOUT`, `UPTIME_ORIGIN` and optionally `UPTIME_SUITE_DIR` as repository variables; supply an installation owner session through the private `UPTIME_SESSION_COOKIE` environment variable. The CLI accepts `--origin` for authenticated Worker preview, apply and export, requires HTTPS outside loopback and refuses redirects. Preview names the immutable flow digest; applying an unchanged reviewed file writes no revision. The fixture journey executes the complete checked-in workflow shell against its own Worker, using its own owner session. It makes no GitHub API or provider call. Least-scope CI credentials follow ACCESS-001 and CODE-001.

FLOW-002 remains partial. Executing arbitrary Playwright code needs an OS-level sandbox; a Node process alone cannot prevent direct sockets bypassing the filtering proxy. The console import-source preview/revision views are held UI gaps. A hosted GitHub run remains unproven; the complete workflow command journey is proven against the local Worker. The existing flow journey retains distinct broken setup, assertion and forbidden metadata outcomes, and ambiguous imported locators fail.
