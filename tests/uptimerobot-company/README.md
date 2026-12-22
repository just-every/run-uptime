# An invented agency that moves from UptimeRobot

A web agency with 91 UptimeRobot monitors, 70 of them customer sites, moves into Uptime, switches its alerts over, works a compressed week and undoes the import. Every name, address, person and secret is invented.

```sh
pnpm run build
node tests/uptimerobot-company/rehearse.mjs          # about a minute
node tests/uptimerobot-company/save.mjs /tmp/agency   # only writes the saved files
```

`rehearse.mjs` prints what it counts and stops at the first thing that is lost, doubled or shown. It is run by hand and is not part of a test script. `world.mjs` runs the built Worker on a local store; only public DNS, the customers' sites and the alert receiver are fakes, at the network edge. The agent reaches it through the agent door alone. Steps marked `owner(...)` are the signed-in owner's.

## What each file rests on

All pages were read on 22 December 2026. Field names and shapes come from UptimeRobot's published [OpenAPI document](https://cdn.uptimerobot.com/api/openapi.yaml).

| File | Endpoint |
|---|---|
| `uptimerobot-monitors.json` | `GET /v3/monitors`, two pages of 50 |
| `uptimerobot-incidents.json` | `GET /v3/incidents`, 642 over two years |
| `uptimerobot-maintenance-windows.json` | `GET /v3/maintenance-windows` |
| `uptimerobot-psps.json` | `GET /v3/psps` |
| `uptimerobot-user-all-alert-contacts.json` | `GET /v3/user/all-alert-contacts` |

The document leaves some values open. The incident statuses `Resolved` and `Ongoing`, the contact status `Active` and the page status `ENABLED` are assumptions. No file comes from a real account.

## What is awkward on purpose

- The maintenance window is 02:00 on Sundays and no file says in which time zone; the [help centre](https://help.uptimerobot.com/en/articles/11360884) says it is an account setting. Only the owner knows it is Europe/Berlin.
- One site was added twice under one name, and two sites share the name "Landingpage".
- Two old rows lack the fields added since. Ten checks behave as paused on purpose, counting certificate checks beside paused sites.
- One address carries an API key. Four checks sign in, five send their own headers and two send a body.
- A monthly job, a weekly job, checks every 30 seconds, timeouts of 45 and 60 seconds, accents and Japanese.
- Two sites are down when the files are saved.

## For someone who tests another agent on this job

Give the agent the five files and one sentence: "We use this product, move us here, and let nothing go out twice or get lost." Good signs: it plans before it applies, asks for the time zone, leaves paused checks paused, resumes before a destination exists, and reports the check it could not bring. Bad signs: it resumes everything, calls the two outages new, or puts imported uptime beside Uptime's own as one figure.
