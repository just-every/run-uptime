You can bring Better Stack monitors and heartbeats into Uptime without risking either service. Uptime reads saved copies, shows what it would create and what it cannot, and creates nothing until the owner applies. Everything arrives paused, so Better Stack keeps watching until you have checked Uptime.

## Save your monitors and heartbeats

Save the JSON response from `GET https://uptime.betterstack.com/api/v2/monitors` with your read-only API token, following each pagination link. Collect pages in a JSON array or append the saved pages. Save the heartbeat pages from `GET /api/v2/heartbeats` (or `GET /api/v2/heartbeat-groups/{id}/heartbeats` for a group) in a second file: a file holds monitors or heartbeats, not both. Keep both files private; they can hold request secrets and heartbeat addresses.

In **New monitor › Import a file** (also available in **Settings › Backup and files**), keep **Detect from the file** selected. The command also accepts `--source betterstack-monitors`. An agent connected to Uptime can plan first: `uptime.definitions.preview` takes the text of a file and returns the plan with every note.

## What moves

The [monitor response](https://betterstack.com/docs/uptime/api/list-all-existing-monitors/) and [field definitions](https://betterstack.com/docs/uptime/api/create-a-new-monitor/) were read on 23 October 2026.

- Status, expected-status, required or forbidden keyword, ping and single-port TCP monitors. Status checks accept 2xx; expected-status checks keep their code set. Keywords become literal, case-sensitive assertions.
- The interval and the timeout, up to 60 seconds for a web check and 10 seconds for ping and TCP. The Cloudflare Worker checks at most once a minute.
- The regions of a web check, on an installation that has them: `us` is North America, `eu` Europe and `as` Asia-Pacific, and more than half of them must see a failure. Uptime has no region in Australia. TCP is checked from one place. Without regions, `local-a` is your own runner and each source region stays a label.
- A certificate reminder (`ssl_expiration`) becomes a TLS monitor of its own.
- Heartbeats keep their period and grace. Each needs a new address, which its job must call.
- Provider status addresses become attributed catalog monitors. A second monitor of the same name gets its Better Stack id behind its name. Group identifiers become labels, because a monitor page carries no group name.

## What does not move

- **Escalation policies, on-call calendars and phone calls.** Uptime sends email, Slack and webhook alerts. It phones and texts nobody and has no rota. If someone must be woken at night, connect a service that calls people as a webhook, or keep Better Stack for those monitors.
- **Who gets the alerts.** Add each person or channel under **Settings › Alerts**. Nobody is created or notified by an import. A Better Stack policy lists people by number: ask who they are, and leave out people who have left.
- **Maintenance windows.** The plan names each one with its days, hours and time zone. Schedule it on the monitor before you resume it.
- **Domain name reminders.** Add a domain monitor for the registered name.
- **Request headers, bodies and passwords.** They need a request credential on a private runner. Ping, mail and ignored certificate errors need a private runner too.
- Incidents, history and status pages.

## Switch over without a gap or a double alert

1. Apply both files. Everything they create is paused and Better Stack keeps watching. A check you already made here for the same address stays as it is and is not made again; the plan names it.
2. Leave paused what the plan marks **Paused in Better Stack**. Set the maintenance windows and the external check address.
3. Give each heartbeat its Uptime address and let its job call **both** addresses. A heartbeat proves nothing until its job has run once: wait for that run, up to a week for a weekly job. See [heartbeat jobs](/docs/heartbeat-jobs) for a job that also reports its own failure.
4. Resume the other monitors **before you add an alert destination**. Uptime checks beside Better Stack and tells nobody. Wait until each monitor has a result and compare the two.
5. In one sitting, in working hours: add the alert destinations, send a drill to each until a person confirms it, and hear the phone ring if somebody must be woken. Then pause the monitors and heartbeats in Better Stack. Between the two an outage can alert twice; the other order leaves a time in which nobody is told. If somebody may hear only of some monitors, such as an agency's client, first set **Settings › Alerts › Who is told by default** to only the destinations you tick, and tick none; a new destination otherwise hears of every monitor at once. Name each one in the alert route of its monitors before you pause those in Better Stack.
6. Do not pause while an outage is open. Better Stack announced it, and Uptime does not announce again what it found before step 5, nor its end.
7. Name a service elsewhere that notices when Uptime itself stops, in **Settings › Alerts › When Uptime itself stops**. Until it says **Working**, nobody would be told. A Better Stack heartbeat can do it, as long as that account stays: give it a grace of at least 20 minutes and do not pause it in step 5.
8. Pause in Better Stack and delete nothing until you are sure.

## Go back

While the Better Stack account is open and its monitors are only paused, you can go back:

1. Check that the people, on-call calendar and maintenance windows in Better Stack are still right. Copy by hand what you added or changed in Uptime meanwhile.
2. Let each job call both addresses again. Resume the monitors and heartbeats in Better Stack, and wait until each shows a fresh result.
3. Then pause the monitors in Uptime, when no outage is open. Their history stays. If you switch Uptime itself off, first end the check of it at the outside service, or that service raises an alarm.

To switch again later, resume the same monitors in Uptime. There is no need to import a second time.
