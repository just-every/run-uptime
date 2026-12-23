Uptime runs on your own computer first, which is the quickest way to try it. Open a terminal (on a Mac, Terminal in Applications → Utilities; on Windows, your WSL2 distribution), copy this line into it and press Enter:

```sh
{{runStart}}
```

{{runRequirements}} Already have Node 22 or later? `{{runAlternative}}` does the same.

The line installs `rer`, the Run Edit Run command, clones Uptime into a `run-uptime` folder, installs everything and starts the app, its private runner and a practice target, with you as the owner. A first local start usually takes about a minute. On a busy computer it can take longer: `rer dev` prints progress every 20 seconds, with the limit to allow. When it is ready, open the private `RER_OPEN` link on the same computer to sign in. Keep it private. The plain `RER_READY` address opens the public Lobby. This free copy runs only on your computer: it sends no email, and nobody else can open it.

If the installer prints a line that puts `rer` on your PATH, run that line too. To start Uptime again later, run the same line from the same folder, or `cd run-uptime && rer dev`. `rer dev --stop` stops it.

## Start with passkeys

The default local launch uses `http://127.0.0.1`, which offers an authenticator app. To start a new local installation for passkeys, run this from a folder without an Uptime checkout. Stop any other local Uptime copy with `rer dev --stop` in its checkout first to avoid a port conflict.

```sh
curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-uptime --host localhost
```

Open the resulting `RER_OPEN` link at `http://localhost` and [enroll a passkey](/docs/mfa#enroll-in-the-console).

## Explicit owner setup

To choose an owner or supply setup answers yourself, run `curl -fsSL https://runeditrun.com/install.sh | sh` and then `rer install just-every/run-uptime` (with Node 22 or later, `npx -y @runeditrun/rer install just-every/run-uptime` does the same), then from the checkout, before `rer dev`:

```sh
rer setup --owner-email EMAIL --owner-name "NAME" --non-interactive
```

Replace EMAIL and NAME with your own address and name. Setup builds Uptime, applies the local database migrations, saves your private settings in `data/local-secrets.json` and creates the first owner, then prints `RER_SETUP_READY` and stops its temporary processes. Running it again keeps your owner, data and settings, and refuses a different owner or address instead of replacing them.

### Company setup answers

Create a private JSON file named `answers.json` inside the checkout and set its permissions to 0600. Supply the owner's identity, the name to show in the console and the public HTTP(S) address to watch.

```json
{"OWNER_EMAIL":"nora@alder.example.test","displayName":"Nora Vale","BUSINESS_NAME":"Alder Instruments","UPTIME_START_URL":"https://www.example.com/health"}
```

Run `rer setup --answers answers.json --non-interactive`, then `rer dev`. Setup claims the named owner and adds the website as one monitor checked every minute if there are no monitors yet. A deleted first monitor stays deleted. The owner opens the private `RER_OPEN` link and arrives in the console. Scheduled results determine when the monitor becomes Healthy. Omit the URL to start with an empty monitor list, including when preparing to restore a backup.

If the company chooses to review first run itself, set `UPTIME_FIRST_RUN` to `review` in its answers. The owner can then edit the profile at `/setup`, supply a website if one was omitted, and choose **Continue**. Use **New monitor › Discover** with a private runner to find more endpoints.

The local app checks targets while Uptime and its runner are running. Development mail is suppressed. For passkeys, use a localhost installation. [Start with passkeys](/docs/getting-started#start-with-passkeys) · [Deploy to Cloudflare](/docs/deploy)

## Leave it watching from your own computer

A local copy checks and alerts only while the computer is on, awake and online. If that is not enough, [deploy it](/docs/deploy). To rely on it here:

- **Start it again by itself.** Nothing starts Uptime after the computer restarts. Have your scheduler run this line every few minutes, with your own checkout folder and port. While Uptime runs, the line changes nothing.

  ```sh
  cd "$HOME/run-uptime" && "$HOME/.local/bin/rer" dev --detach --port 8787
  ```

  A scheduler often searches fewer folders for programs than your terminal does. If the line answers `rer: Node is missing`, put the folder of the Node you use, which `dirname "$(command -v node)"` prints, on the scheduler's `PATH`.

- **Keep the port.** `--port` makes a start fail when another program holds the port. Without it Uptime can start on the next free one, and a [scheduled job's check-in address](/docs/heartbeat-jobs) names the old one.
- **Keep the credentials.** If a check uses [a private header or sign-in](/docs/runner), set `UPTIME_CREDENTIAL_DIR` on every start, in the scheduler's line too.
- **Choose who is told.** This copy sends no email. In **Settings › Alerts**, choose **Add destination** and give a Slack incoming webhook or your own webhook. Links in those messages open only on this computer.

Uptime's own checking counts as activity, so the 12-hour idle stop in [RUN-LOCALLY.md](https://github.com/just-every/run-uptime/blob/main/RUN-LOCALLY.md) does not end it.

## Stop it

```sh
rer dev --stop
```

This stops the app and its owned runner and practice target. Stop it before deployment (including a dry run) or reset. For command-line export or import, [verify your second factor before stopping dev](/docs/data).

## Look after the settings file

`data/local-secrets.json` is private and ignored by Git. Keep it with any local backup you want to resume from, and do not edit or share it. Your data lives in `.wrangler/state`. To start again, export first, then run `rer reset --yes`, which removes only local data and generated settings.

## What next

Dev starts a [private runner](/docs/runner) for local checks and website discovery. Hosted public website checks, heartbeats and notifications run in the Worker; discovery and private targets still need a private runner. To put Uptime on the internet, follow [Deploy to Cloudflare](/docs/deploy).
