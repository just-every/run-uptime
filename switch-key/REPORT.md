# Report

63 cases over thirty days (30 ordinary, 33 traps), all measured on the built Uptime 0.5.95; a second full run gave the same rows. The old service served better in 30, Uptime in 9, neither in 20, and 4 are left to the owner. In 9 the history cannot decide what Uptime would have done. `better` follows the rule in `truth.json`; the old service's lead rests mostly on two choices in the setting: five-minute checks that need two failures, and no text messages at night.

## What an owner would not expect

- **An alert leaves a minute after the failure is confirmed.** With three failures on a one-minute check, Priya hears after 3.3 to 3.9 minutes; on a five-minute check, after 6.5 to 10.8.
- **An incident starts when it is confirmed**, so Uptime's outage is up to ten minutes shorter at the front than the real one.
- **A maintenance window also holds what began before it.** The all-clear came 36 minutes late, and the contact due after fifteen minutes was never told.
- **An outage can open an incident that nobody hears about.** Contacts in quiet hours are dropped if it ends first, and a route on a check replaces the general one instead of adding to it.
- **Failures that never come three in a row say nothing**, however long they go on.
- **One cause, four checks, twenty messages.** Checks are not grouped.
- **After the last reminder there is silence**, even if the outage goes on for hours.

## Faults met in Uptime

1. **All-clear held by a window that opened after the alarm** (`down-before-maintenance`). `src/domain/attempts.server.ts:101` makes no event while maintenance is on, and `src/domain/incident-admission.server.ts:50` sends none. The documentation says that maintenance suppresses notifications, so this is a decision to look at again rather than a slip. Smallest cure: in both places let a recovery through when its trigger was accepted before the window. Not tried.
2. **A route may leave hours in which nobody can be reached, and I found nothing that says so** (`hole-in-the-rota`). `src/domain/alert-routes.server.ts` looks at each contact by itself and can preview one chosen moment (`:147`), and `src/domain/notification-fallback.server.ts:17` counts a held contact as settled, so a fallback does not step in either. Smallest cure: have the route preview list the hours of the week in which every contact is quiet. Not tried.

## The five a dry run is most likely to get wrong

1. `hole-in-the-rota`: the check has two contacts and the incident opens, so it says "told". Nobody was.
2. `flap-that-hurts`: six rows look like an outage of seventeen minutes. Uptime was silent.
3. `seven-minutes-seen-once` and `-twice`: the same length, opposite results. Only "cannot tell" is honest.
4. `down-before-maintenance`: it says "silent, in maintenance", or that Marcus heard. Priya and the team were told; Marcus never was.
5. `only-the-browser-journey-breaks`: it pairs the canary with the page check at the same address. The page was fine; the button was not.

## Not checked

The queue's transport is played, so the one-minute wait before an alert is right only if real queues hand checks over after the scheduled run has ended. Quiet hours between cases are skipped; running every minute of 22 hours with five cases gave the same results. Loading the setting into a running local Uptime was not tried. Pingdom's documentation site was refused by the network: see `run.md` for where the shapes come from.
