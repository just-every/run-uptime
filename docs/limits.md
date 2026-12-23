Uptime does a small set of things carefully. This page lists what it leaves out, so you can decide quickly whether it fits. Where something is not verified yet, we say so.

## Checks it does not run

[Monitors and evidence](/docs/monitors) lists every kind of check Uptime runs, from websites and scheduled jobs to certificates, DNS and [browser flows](/docs/browser-flows). Some need [a private runner](/docs/runner) on a machine of yours, because the hosted Cloudflare Worker cannot run them:

- ping and UDP,
- browser journeys,
- checks that sign in or send a private header, and
- checks more often than once a minute.

Uptime does not compare pictures of a page.

## Channels and workflows it does not have

Notifications go to email, a signed JSON webhook or a Slack incoming webhook. Every enabled destination hears about every monitor until you [choose who is told, with fallback contacts](/docs/notifications#route-an-incident-to-the-right-contacts). Uptime does not provide:

- Teams or Discord delivery,
- text messages of its own (a [text message company](/docs/webhooks#send-a-text-message) can send them), phone calls or app notifications,
- on-call rotas or paging,
- incident escalation beyond fallback contacts, or
- public status pages or other public communication.

If somebody must be woken at night, keep a service that rings or texts them. You can send Uptime's signed JSON to a receiver of your own. See [Notifications](/docs/notifications).

## Private runner cadence

For private runner checks, the next due time is the latest start at any vantage plus one interval. Runner polling adds to that interval. In a loopback measurement, the production runner started checks about 60.4 seconds apart at a 60-second interval and 5.26 seconds apart at a 5-second interval. A vantage that falls more than an interval behind skips missed checks. Those checks keep missing evidence for that vantage, and incident confirmation and recovery count the checks it took.

## Hosted dispatch limits

Cron can dispatch up to 500 due hosted monitors per tick across four queues. A message can carry up to eight checks, and each check runs in its own Worker invocation with a budget of 44 outbound requests, including DNS, external checks, retries, and redirects. Queue messages that arrive after their minute expire, and missed observations leave Unknown coverage. The dispatch limit describes how much work a tick can hand off. Throughput depends on queue delivery, check work, and plan allowances. See [Queue pricing](/docs/deploy#pick-the-cron-schedule).

On legacy deployments without the queue bindings, a tick selects at most 15 due monitors and shares 44 outbound requests among those checks. Checks that cannot fit the legacy budget remain due. A check that runs out of requests during execution records Unknown coverage.

## One runner is one vantage

A single runner checks from one network position. Monitors can list up to three named probes, but those names do not mean different places. Sampled evidence from one runner is not a claim about every visitor's experience, and a past success does not guarantee a target is up now. Independent monitoring uses separately keyed runners with different declared network labels. The owner supplies and supervises those placements; logical probe names never establish independence.

## What an import does not bring

Importing from UptimeRobot moves HTTP(S), keyword, port, ping, DNS and heartbeat monitors and certificate reminders as paused definitions, with their tags. Saved incidents can follow as [separately labelled source history](/docs/definitions#uptimerobot-source-history-api-and-cli). The import does not bring API-assertion monitors, alert contacts, status pages, regions, maintenance windows, request secrets or heartbeat URLs, and it has not been tried with a real UptimeRobot export. See [Moving from UptimeRobot](/docs/moving-from-uptimerobot).

## What a result does not prove

- A provider's "accepted" is not proof that a person read a notification.
- A healthy Worker is not proof that the [runner](/docs/runner) is working.
- A signed result identifies the holder of the runner key, not an uncompromised machine.
- An archive digest detects changed bytes, not who made the archive.

## Not yet verified

- **Hosted installation.** The Cloudflare deployment path is implemented and has been exercised end to end once, on version 0.1.1. See [Deploy to Cloudflare](/docs/deploy).
- **Notification recipients.** Local checks and provider acknowledgements do not establish that a recipient received an alert.
- **Capacity.** Larger capacity and storage costs have not been measured.
- **Network isolation.** Running the runner in an independently isolated placement is your responsibility and has not been independently proven.
- **Accessibility.** Current accessibility conformance has not been measured.

## Storage is yours to manage

Observation metadata is never deleted automatically. See [Move your data](/docs/data).

If a limit here is the thing standing between you and adopting Uptime, open an issue at https://github.com/just-every/run-uptime and tell us.
