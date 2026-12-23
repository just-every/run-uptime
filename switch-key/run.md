# Run it again, and mark a dry run

This folder examines a dry run: a tool that reads a company's old monitoring history and its Uptime setting and says what Uptime would have done. Everybody in it is invented.

## Measure another commit in one command

From the repository root, on that commit with this folder in it, Node 22.20.0 and pnpm 10.12.4:

```sh
pnpm install --frozen-lockfile && pnpm run build:app && node switch-key/run.mjs
```

It runs the built Uptime through 63 cases on local stores, in eight processes, in about three minutes. It exits 0 when that build does what `truth.json` says and 1 with the differences when it does not. A difference is either a fault or a decision; if it is a decision, `node switch-key/run.mjs --write` records it. Then read `judgement.json` again: its words were written for the old numbers.

`--only ID,ID` prints single cases. `--continuous '10-22 11:30' '10-23 10:00'` runs every minute between two Chicago times and checks that skipping the quiet hours changes nothing. `--judge` takes a changed `judgement.json` in without measuring.

## Load the setting

`run.mjs` loads `setup.json` into its own empty installation through the owner's console API. To load it into a local Uptime that is already running and signed in:

```sh
node switch-key/setup.mjs --origin http://127.0.0.1:PORT --cookie-file FILE
```

`FILE` holds the owner's Cookie header value; delete it afterwards. This second way has not been tried. The five-minute checks then run at other minutes than in `truth.json`.

## Give to the dry run

`setup.json` and one file or pair of files from `history/`. **Never `truth.json`, `judgement.json`, `other-answers.json` or `world.mjs`**: they hold the answers.

| File | What it is |
| --- | --- |
| `pingdom-api.json` | Answers of the Pingdom API 3.1, by path: `/checks`, `/checks/{id}`, `/summary.outage/{id}` (one check comes in two overlapping pages), `/alerting/contacts`, `/alerting/teams`, `/maintenance`, `/actions`. Same envelope as the capture this repository imports. |
| `cloudwatch-api.json` | Answers of `DescribeAlarms`, `DescribeAlarmHistory` (CloudWatch) and `DescribeCanaries` (Synthetics) for the two canaries. |
| `events.json` | Both services in plain JSON: 78 rows, of which 73 are outages. |
| `outages-local-times.csv` | The 73 outages as a spreadsheet keeps them: Chicago time, no zone, lengths worked out from the clock on the wall. |
| `nearly-empty.json` | Two events in thirty days. |
| `broken-outages.csv` | Missing columns, short rows, a repeated row, times without a zone, and more. |

Pingdom's documentation site could not be reached when these files were made. The shapes come from this repository's Pingdom guide and test captures; `/actions` and the CloudWatch answers come from knowledge of those APIs and were not checked against a page.

## Compare its answer

Write the dry run's answer in this form (`--blank` prints an empty one):

```json
{"rows": [{"event": "e03", "uptime": "told", "confirmedAt": "2026-10-16T11:12:00-05:00", "who": ["oncall", "team", "owner"], "better": "old", "sameAs": null}]}
```

- `event`: the id in `events.json`. After reading an API export or the CSV, give `check` and `from` (with its offset) instead. For the broken file, `"line 5"`.
- `uptime`: `told`, `told-nobody`, `slow-notice`, `silent` or `cannot-tell`; also `duplicate` and `not-an-outage`.
- `sameAs`: the earlier row that is the same outage. `better`: `old`, `uptime`, `same` or `cannot-tell`. `confirmedAt`, `who` and `better` may be left out and are then not marked.

```sh
node switch-key/compare.mjs ANSWER.json
node switch-key/compare.mjs ANSWER.json --file nearly-empty.json
node switch-key/compare.mjs ANSWER.json --file broken-outages.csv
```

It exits 1 on any fault. Read the first list first: **kinder to Uptime than what happened**. "Right by luck" is not a fault, but the history does not show what the answer claims. Two cases, `missed-by-the-old-service` and the general remarks under `careful` and `wrong`, need a person: the first has no row at all.
