# Missing checks and the cost of retained history

Prepared 2026-12-29 18:55:10 UTC. Uptime 0.5.117, starting revision
`24e339f284d4625323cec8c69524efafd19cb5fa`. The measurements below use the
unchanged Worker at that revision. I repeated the workload on the correction
with the same scripts and fresh local databases. All names, targets, times,
receipts and agent activity are fictional.

**Decision for a manager.** Leave an unobserved outage unscored. Keep the
old service's receipt and compare a fresh run with the original. Allow for
continued growth even on a quiet site. **65 MB/day is unsafe as a budget or a
ceiling.** The two short samples below give 66.87 and 65.58 decimal MB/day of
logical values for eight agent-created monitors. Both the database size and
the mix of records that survive maintenance follow different curves.

## What a dry run can establish

In `tests/dry-run-gaps.mjs`, a one-minute HTTP monitor passed at 09:00
and next at 09:07 on 2026-11-05 UTC. For [09:03, 09:04),
`uptime.monitors.history` returned zero checks, zero observed milliseconds,
60,000 unknown milliseconds and zero overlapping incidents. Holding that
record fixed and varying only the old service's `alertedAt` gave these results.

| Old evidence | Earlier case score | Corrected case score | Old alerts still counted | Exclusive old alerts, before → after |
| --- | --- | --- | --- | --- |
| Omitted | Unjudged | Unjudged | Not given | 0 → 0 |
| Explicit null | Neither | Unjudged | 0 | 0 → 0 |
| 09:03:20 | Old service | Unjudged | 1 | 1 → 0 |

The earlier report called all three “No alert” and awarded the old service
the check comparison. The correction shows one unknown in both the check
and alert totals, with `better: null` for the case and those totals. It adds
no timing pair or projection. Correcting the receipt to 09:03:45 made a
separate link. The earlier time stayed on its own page. A second gap with
different receipt information kept its own example. In a separate 120-gap
trial, 12 examples linked into 120 saved cases with 120 receipts and zero
exclusive old alerts, before packing and again after restart.

A pass at 09:07 and a 503 at 09:08 below the two-check threshold remained
two real misses against known receipts. A full planned suppression explained
silence. A minute of suppression could not explain a further missing minute.
An overlapping incident still counts even in a minute without checks.
Its opening counts once. A new outage at
the exact recovery boundary cannot borrow that opening or the later recovery
acknowledgement. A 59-second difference ties, a 60-second difference wins
in either direction. Projections stay separate from recorded acceptances.
Provider acceptance alone cannot prove a person received an alert.

Older saved reports contain formatted answers. In a separate upgrade check,
I saved two fictional reports on .117, one before packing and one after.
I restarted the corrected Worker on the same store, compared both receipt
times again, and restarted once more. All four links worked. Both earlier
records were byte-for-byte unchanged, with a warning and original score
labels on their pages. Use the original events and a fresh request for a
corrected comparison. Keep a separate record if needed. The installation
keeps the newest 20 reports, subject to monitor and contact erasure. Reports
are outside the product backup.

**Run now.** A completed manual HTTP 200 pass with an external
`runner_error` used to say “Couldn’t run from Practice”. It now says
“Unknown · Target passed from Practice · External check could not run”.
Run now and Recent checks use the same summary. A real target failure,
a runner-only failure, an all-pass result and a successful target retry
retain their meanings. A failed external check on an earlier attempt still
matters. Chromium exercised the button, history poll and updated rows at
1440, 390 and 320 CSS pixels. No change to health, thresholds or routing.

## How to repeat the measurement

Use Node 22.20.0, pnpm 10.12.4 and a frozen install. From the checkout root,
run `corepack pnpm@10.12.4 run build:app` and `node tests/retained-growth.mjs`.
To measure the original revision, use just the same test and its
`shop-week-support.mjs` harness with that revision's build. The test accepts
no installation or target. It runs the emitted Worker, migrations, scheduled
handler, local D1 and agent tools in Miniflare. The clock and network edges
are controlled. It closes the Workers and removes their temporary state.

- Start at 2026-11-02 09:00 UTC. Use eight enabled monitors, one location
  each, separate paths on a fictional host, one GET per minute, 10 s timeout,
  zero retries, HTTP 200 and zero simulated elapsed time. Repeat in a fresh
  store with console-created monitors. Both stores have the same agent
  policy renewals. No destinations are configured.
- Warm up once per monitor, including any immediate console check. Interval A
  runs 09:01–09:30 inclusive. Make eight `monitors.list` calls without
  advancing the clock. Jump to the scheduled turns in the table. Restart on
  the same state after packing. Interval B runs D+4 09:05–09:34 inclusive.
  Each measured interval has 240 checks. Each isolated turn adds eight,
  including maintenance turns. The gaps between visits are real gaps in the
  fixture. Each store executed 568 checks. No continuous 36-day rate was measured.
- Sample `uptime.storage.read` just after B. After D+36 restart again, read
  the first 32 minutes for every monitor, then save one comparison.
  These calls are outside both intervals.

`GROWTH` records counts and logical bytes per table. `RATE` records net rows,
net logical bytes and bytes per check or call for every changed table.
The test scans 250 application tables **only in the disposable fixture**.
Logical bytes sum the lengths of column values cast to blobs, counting
UTF-8 text, decimal representations of numbers, raw blob bytes and zero
for nulls. Indexes, implicit rowids and page overhead are excluded.

D1 size is the local engine's allocation measure, `meta.size_after`
from Miniflare's `sql.databaseSize`, in bytes. The SQLite and
write-ahead log columns are separate sums of local file lengths, also in
bytes. Reuse, checkpointing, indexes and page layout affect these readings.
Do not add them together or treat them as a hosted bill. The owner's storage
tool takes its size from D1 metadata. Its `rowsAtMost` is the span between
row numbers, including holes. After B it estimated up to 1,070 agent audit
rows where the test counted 536. An earlier repetition gave 1,071 for
the same count.

## What the store held

Agent-created monitors on the starting revision. “Packed” counts individual
checks stored in `availability_buckets.checks`. The remaining checks have
slot rows. All four size columns are bytes.

| UTC point | Checks so far | Logical | D1 size | SQLite files | Write-ahead logs | Packed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Before monitors | 0 | 3,212 | 2,732,032 | 2,445,312 | 4,157,176 | 0 |
| Warm | 8 | 113,308 | 2,879,488 | 2,887,680 | 4,157,176 | 0 |
| A | 248 | 1,506,456 | 4,915,200 | 4,907,008 | 4,173,656 | 0 |
| Eight list calls | 248 | 1,518,481 | 4,927,488 | 4,931,584 | 4,173,656 | 0 |
| D+2 09:08 | 256 | 1,565,764 | 5,001,216 | 5,001,216 | 4,173,656 | 0 |
| D+2 09:09 | 264 | 1,381,714 | 5,062,656 | 5,070,848 | 4,173,656 | 0 |
| D+4 09:03 | 272 | 1,429,046 | 5,136,384 | 5,144,576 | 4,173,656 | 0 |
| D+4 09:04 | 280 | 1,331,818 | 4,927,488 | 5,468,160 | 4,701,016 | 248 |
| Restart | 280 | 1,331,818 | 4,927,488 | 5,468,160 | 4,701,016 | 248 |
| B | 520 | 2,697,984 | 6,975,488 | 6,963,200 | 4,701,016 | 248 |
| D+8 09:04 | 528 | 2,352,619 | 6,688,768 | 7,032,832 | 4,701,016 | 520 |
| D+30 09:37 | 536 | 2,248,789 | 6,529,024 | 7,303,168 | 4,701,016 | 520 |
| D+32 09:37 | 544 | 2,247,248 | 6,537,216 | 7,303,168 | 4,701,016 | 520 |
| D+32 09:39 | 552 | 2,210,519 | 6,197,248 | 7,303,168 | 4,701,016 | 536 |
| D+36 09:37 | 560 | 2,082,695 | 5,939,200 | 7,303,168 | 4,701,016 | 536 |
| D+36 09:39 | 568 | 2,040,278 | 5,480,448 | 7,303,168 | 4,701,016 | 552 |
| Second restart | 568 | 2,040,278 | 5,480,448 | 7,303,168 | 4,701,016 | 552 |

- D+2 cleared the duplicate instructions on 248 delivered handovers. Each
  went from 1,163 to 236 logical bytes. With eight new checks, the handover
  table fell from 297,728 to 77,136 bytes. The store lost 184,050 logical
  bytes while its reported size **rose** 61,440 bytes.
- D+4 packed 248 initial checks. Slots, assignments and observations each
  went from 272 rows to 32 after eight new checks. Availability stayed at
  24 rows but grew from 72,000 to 310,184 bytes. The first cohort's rollup
  stayed exactly 64,008 bytes and 236,120 bytes of check detail joined it.
  This is about 1,210 bytes per original check including the rollup.
  The console's history, availability and latency for the sampled monitor
  matched across packing and restart. The second interval packed by D+8.
- D+30 expired the original 256 replay rows, including eight creation calls.
  The count fell from 536 at D+8 to 288, allowing for eight new checks.
  At D+32 the original 248 delivered handovers disappeared on the 09:39
  turn. The table went from 544 rows at 09:37 to 304. At D+36 the store
  still held 48 calls, 48 usage rows and 48 handovers from later turns.
- After the second restart all 31 original checks and attempts per monitor
  were readable through the agent in both stores. The 32nd minute was
  still 60 seconds unknown. The agent-created store retained 2,280 Uptime
  audit rows (344,312 bytes) and 585 agent decisions (883,241 bytes).
  The earlier audit counts and lengths held across expiry. The separate
  cadence test also compares actual prior audit evidence and restores a
  backup containing checks that moved while it was being read.

## Rates and what drives them

Each row below compares two snapshots 30 turns apart. Multiplying a delta
by 48 and dividing by 1,000,000 gives a **hypothetical** decimal MB/day
at 11,520 checks/day. This extrapolates short intervals across page
boundaries and cleanup, so it cannot predict a full day or a steady state.

| Creator and interval | Logical delta (B) | Logical B/check | D1 delta (B) | Logical MB/day | D1 MB/day |
| --- | ---: | ---: | ---: | ---: | ---: |
| Agent A | 1,393,148 | 5,804.78 | 2,035,712 | 66.87 | 97.71 |
| Agent B | 1,366,166 | 5,692.36 | 2,048,000 | 65.58 | 98.30 |
| Console A | 300,307 | 1,251.28 | 335,872 | 14.41 | 16.12 |
| Console B | 299,522 | 1,248.01 | 303,104 | 14.38 | 14.55 |

Main tables, shown as **net rows / logical bytes per check**. A row can
grow in place. Overwriting or emptying old records affects these net rates.

| Table | Agent A | Agent B | Console A | Console B |
| --- | ---: | ---: | ---: | ---: |
| `uptime_audit` | 960 / 604 | 960 / 604 | 0 / 0 | 0 / 0 |
| `agent_door_audit` | 240 / 1,509.85 | 240 / 1,510.15 | 0 / 0 | 0 / 0 |
| `agent_door_calls` | 240 / 522 | 240 / 522 | 0 / 0 | 0 / 0 |
| `agent_door_usage` | 240 / 152 | 240 / 152 | 0 / 0 | 0 / 0 |
| `uptime_agent_handoffs` | 240 / 1,163 | 240 / 1,101.2 | 0 / 0 | 0 / 0 |
| `slots` | 240 / 621 | 240 / 621 | 0 / 0 | 0 / 0 |
| `runner_assignments` | 240 / 154 | 240 / 154 | 0 / 0 | 0 / 0 |
| `observations` | 240 / 754 | 240 / 754 | 0 / 0 | 0 / 0 |
| `availability_buckets` | 0 / 258 | 0 / 258 | 8 / 1,202.17 | 0 / 1,232 |
| `monitors` | 0 / 0.03 | 0 / 0 | 0 / 33.9 | 0 / 0.03 |
| `attempt_checkpoints` | 8 / 51.63 | 0 / 0 | 0 / 0 | 0 / 0 |
| `agent_door_events` | 6 / 15.97 | 6 / 15.97 | 6 / 15.95 | 6 / 15.97 |

The eight agent creations added 58,106 bytes before the first probe,
including eight revision bindings. For each scheduled dispatch here,
`uptime.checks.dispatch` went through the agent door once. The native
access layer also recorded four `access_respond` writes per check. After B,
that was 2,080 such receipts plus eight `access_check_write` receipts.
The console run had only its eight creation receipts. Its ordinary quiet
checks accumulate in the monitor tail and flush into availability. After
A it held eight slots, eight waiting checks and 232 packed checks. Both
stores recorded six policy renewal events per interval. In B, 16 older
handovers also lost their duplicate instructions.

**Calls without checks** were measured separately in the agent-created store.

| Work | Total logical growth | Main contributions per call in bytes |
| --- | ---: | --- |
| Eight `monitors.list` | 12,025 B | 1,301 audit, 74 relay, 128 usage |
| Eight `monitors.history` | 12,618 B | 1,363 audit, 74 relay, 128 usage, plus shared rate counters |
| One `dry_runs.run` | 7,345 B | 1,452 audit, 74 relay, 128 usage, 2,742 replay, 158 Uptime audit, 2,791 saved report |

The read calls added no replay, handover or check rows. A saved comparison
has a replay answer and an installation-local report as well as its audit.
Payload size, policy detail and the number of cases matter.

**Repeat on the correction.** Both stores reproduced the same A and B
logical deltas. D1 size after B was 6,959,104 bytes for the agent store
versus 6,975,488 originally. The console store had one extra byte in
runner setup. For the one post-restart outage [09:31, 09:32) with an old
receipt at 09:31:20, the original agent store answered `replay / old` and the
console store `side_by_side / old`. Both corrected stores returned
`side_by_side` and an unjudged case. The agent store added 6,200 logical bytes
for that request, including 2,140 for replay and 2,248 for the report.
This difference reflects the changed answer. No retention policy changed.

## One Uptime receipt for each scheduled check

The figures above are from before this change. Each passing agent check then
left five permanent audit rows. They do not prove five different things.

| Rows per check | What they prove |
| --- | --- |
| One `agent_door_audit` decision | The sponsor, the agent and its consent, the monitor, the tool, the policy revision and the rules that decided it, the time and the outcome |
| Four `access_respond` receipts in `uptime_audit` | That this person's authority admitted a write at that minute. A claim takes four transactions and each left the same receipt, apart from its random id. None names a monitor or a check. |

The check's own evidence holds its result. A dispatch now leaves its receipt
with the first write it commits, and none with the rest. Every write still
passes the same authority guard. One receipt stays because `uptime_audit`
travels in the product backup and the door's decisions do not. This holds for
every scheduled dispatch, since its result is not known when it is admitted.
Saved rows are never changed or removed.

The same test on the same fixture, agent-created monitors:

| | Before | After |
| --- | ---: | ---: |
| `uptime_audit` rows / logical bytes per check | 4 / 604 | 1 / 151 |
| All logical bytes per check, A | 5,804.78 | 5,351.78 |
| All logical bytes per check, B | 5,692.36 | 5,239.36 |
| Logical MB/day, A / B | 66.87 / 65.58 | 61.65 / 60.36 |
| Two audit tables, MB/day | 24.35 | 19.13 |
| `uptime_audit` rows at D+36, 568 checks | 2,280 | 576 |
| Logical bytes at D+36 | 2,040,279 | 1,782,974 |
| D1 size at D+36 | 5,480,448 | 5,091,328 |

No other table's rate differs, and console-created monitors are unchanged.
After D+36 the test finds, for each of the 568 checks, one decision with its
person, agent, policy and time, one Uptime receipt, and for the first 31
minutes of every monitor the matching result.

## Custody and limits

These are existing eligibility rules. Late or stopped schedules, work still
in progress, backlogs and failed maintenance can extend residence time.

| Owner and records | What happens |
| --- | --- |
| Uptime `uptime_audit` and `uptime_erasure_receipts` | Permanent. The portable product archive includes both. Erasure is a separate, explicit operation. |
| Shared agent door inside this installation | `agent_door_audit` retains the decision and policy evidence. No scheduled age or count cap was found for this audit, event history or relay references. Erasure can remove identifying content while preserving accountability. These tables and agent authority stay local. |
| Shared replay and usage | Completed `agent_door_calls` have a 30-day replay window. An expired request can execute again even before cleanup reclaims its row. Calls without a horizon are eligible at 60 days and `agent_door_usage` at 31 days. Cleanup handles up to 500 rows per statement. Admission also handles expired replay entries. The periodic sweep runs at minute 7 modulo 15. |
| Uptime runner handovers | Once delivered, the replay no longer carries the task. The separate `uptime_agent_handoffs` row can lose its principal and arguments at one day and the remaining row at 31 days. The sweep excludes undelivered work. These records stay local. |
| Uptime scheduled evidence | Eligible Worker passes can move into availability at two days. The newest day relative to that monitor's latest scheduled slot stays separate for this pass. A completed, checkpointed, first-attempt pass at every probe must fit the 3,000-byte content limit and have no conflicting references. Manual checks, failures, retries, referenced checks and oversized evidence keep their rows. The archive carries check evidence and restore rebuilds availability. |
| Uptime housekeeping | Stored-history steps run after checks and alerts at minute 4 modulo 5. They wait for an additional day of work to collect before scanning up to 500 handovers or 300 slots per step. Failure snapshot content has its own 1–365 day setting, default 90. Expiring sessions and transient counters have separate cleanup. |

See `src/domain/{worker-background.server,stored-history.server,quiet-checks,storage-size.server}.ts`,
`src/domain/{archive-schema,archive-inventory}.ts`, `src/agent-door/work.server.ts`
and `src/base/modules/agent-door/{execution,erasure,index,pipeline}.ts`.
The shared code was inspected only. The 60-day unanswered path and retention
of failed captures were read from source, outside the measured workload.

The local relay holds references for Business to pull. Business and other
services own the copies they receive. Operators own their downloads and
runner logs. Provider logs, snapshots and backups follow their respective
accounts and policies. Their sizes, lifetimes, erasure and restoration were
not measured here. A product archive cannot establish what those systems
retain. Ask each owner for a separate inventory and restore commitment.

## Capacity planning

There is **no finite history budget** implied by a fixed monitor count.
The two audit tables alone add about 1,661 bytes per agent check, or
19.13 MB/day under this mix. Including just the packed checks and their
rollups gives about 33.07 MB/day of continuing logical additions at this
pace, before calls, handovers, other records and indexes. This is an
illustration for this fixture. Even time-limited tables can grow with the
call rate and a maintenance backlog. More probes, retries, larger evidence,
edits, incidents, agent activity or a different policy change the rates.
The test used the local scheduled path without a hosted queue. It cannot
establish hosted throughput, billing, a steady-state slope or a maximum.

1. Have an authorized owner agent sample `uptime.storage.read` daily at
   first and around maintenance. Record `databaseBytes`, checks, agent
   activity, errors and the time of the last completed maintenance. Avoid
   whole-table scans on an active installation.
2. Check the actual plan limit. This revision documents 500 MB free and
   10 GB per hosted database. Use remaining bytes less a safety reserve,
   divided by a conservative observed growth rate, to estimate time to act.
   Leave room for bursts and a delayed sweep. Space can run out before
   the first 30-day replay window ends.
3. Verify a paged backup and inactive restore early. Keep private settings
   separately. Review unnecessary repeated calls and check intervals with
   the owner. Longer intervals slow detection. Escalate capacity pressure
   to the storage and agent-door owners. Preserve the audit and receipts.

To check a disputed interval, ask `uptime.monitors.history` for an inclusive
start and exclusive end in UTC, at most 24 hours at a time. Follow
`nextOffset` for further pages. Read the coverage, unknown time, exclusions
and overlapping incidents together. With no time range, the tool uses
`nextCursor` and includes manual attempts. A page limit says nothing about
how long the observations are kept.

## Checks, separate finding and undo

The focused checks passed on the correction. After the build, run the
following from the checkout root with Chromium available for the browser
journeys.

```sh
node tests/dry-run-gaps.mjs
node tests/dry-run-overlap.mjs
node tests/imported-history-cutover.mjs
node tests/agent-history-window.mjs
node tests/monitor-status.mjs
node tests/recent-checks-browser.mjs
node tests/retained-growth.mjs
node -e "import('./tests/cron-agent-cadence.mjs').then(m=>m.proveAgentCadence())"
corepack pnpm@10.12.4 run typecheck
corepack pnpm@10.12.4 run source:check
```

The imported-history reader had the same fault: it took the first scheduled
check from standalone slots, so the default cutover moved forward once old
passes were packed. It now shares one definition of the first check with the
dry run, in `src/domain/quiet-checks.ts`. `tests/imported-history-cutover.mjs`
compares the source, Uptime and blended figures before maintenance, after it
twice and after a restart.

To undo, revert the correction commit as a unit, including its source
inventory, and rebuild. There is no data rollback or backfill. Keep the
saved links, audits and receipts. The earlier code can misjudge gaps again
and omits the warning. Local fixtures dispose their Workers, browsers and
temporary databases. No hosted operation is needed for these checks.

## What remains after the handoffs expire

A separate comparison with 0.5.120 used the same fictional workload and
commands above on both built Workers. The two fresh 240-check intervals
added the same 1,284,428 and 1,257,446 logical bytes on each build. The
difference comes later, during scheduled maintenance.

| Agent fixture | 0.5.120 | With page reuse and smaller claims |
| --- | ---: | ---: |
| First 248 packed checks, bytes in `checks` | 236,120 | 193,712 |
| Same checks, bytes in `slots` in those buckets | 64,008 | 64,008 |
| D1 size after packing and restart | 4,743,168 | 4,587,520 |
| D1 size at the end of day 36 maintenance | 5,083,136 | 4,972,544 |

Emptying the delivered arguments can leave the rest of a SQLite page
unused. Behind the cleanup cursor a separate step lets SQLite rebalance
those pages, preserving row numbers, unique keys and every column.
It skips undelivered, untrimmed and expiry-eligible rows. For each new
handoff position it can cover three older positions, rounded up to groups
of five. The first pass counts positions beyond the cleanup cursor. With
no new arrivals it takes one group. It targets one row per group, up to
30 groups in five minutes. Progress and row updates commit together.
Overlapping runs that read the same position can spend it only once.

A full local pass cost 120 row and index writes, plus one for progress
(two on creation). At 288 full passes that is up to 34,849 extra writes
in a day. Count checks, expiry, other work and other databases separately.
A quiet installation with a large backlog can take longer to see savings.
Page layout and reuse vary. A smaller allocation can leave the file just
as large.

Only the space saved on check history accumulates after the handoff
window fills. For an eligible pass stored from individual rows, the
immutable revision supplies the runner and assignment settings. Each
probe keeps its actual external check URL and receipt time. The check
keeps its delivery time and complete attempts. The original size test
still applies. Old buckets stay in their existing format. The audit and
history continue to grow, even with every check healthy.
