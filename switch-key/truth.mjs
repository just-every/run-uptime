// Turns what was measured into the rows of truth.json, and compares two sets of rows.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {oldSide} from './history.mjs';
import {setup} from './setup.mjs';
import {canaries, cases, iso, minute, pingdomChecks} from './world.mjs';

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const minutes = ms => Math.round(ms / 6000) / 10;

/** What Uptime did in one case. Every value was read from its database or caught at its network edge. */
export function newSide(c, {events, failed, sites}) {
  const triggers = events.filter(e => e.kind === 'trigger'), began = Math.min(...c.down.map(d => d.from));
  const sent = events.flatMap(e => e.deliveries.filter(d => d.at).map(d => ({at: iso(d.at), to: d.to, channel: d.channel, what: e.kind, check: e.check}))).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)); // by instant: on the night the clocks change, text order is wrong
  const unsent = events.flatMap(e => e.deliveries.filter(d => !d.at).map(d => ({to: d.to, what: e.kind, check: e.check, state: d.state, code: d.code})));
  const first = sent.find(s => s.what === 'trigger');
  return {
    failedChecks: failed.length,
    ...(failed.length ? {firstFailedCheck: iso(failed[0].at), reason: failed[0].why} : {}),
    incidents: triggers.map(t => { const r = events.find(e => e.kind === 'recovery' && e.incident === t.incident); return {check: t.check, confirmed: iso(t.at), recovered: r ? iso(r.at) : null, minutes: r ? minutes(r.at - t.at) : null} }),
    slowEvents: events.filter(e => e.kind === 'slow').map(t => { const r = events.find(e => e.kind === 'slow_recovery' && e.incident === t.incident); return {check: t.check, from: iso(t.at), to: r ? iso(r.at) : null} }),
    firstTold: first ? {at: first.at, to: first.to, channel: first.channel, minutesAfterStart: minutes(Date.parse(first.at) - began)} : null,
    reached: [...new Set(sent.filter(s => s.what === 'trigger').map(s => s.to))],
    sent, unsent,
    inWords: words({failed, triggers, events, sent, unsent, sites}),
  };
}
function words({failed, triggers, events, sent, unsent, sites}) {
  const slow = events.filter(e => e.kind === 'slow'), told = sent.filter(s => s.what === 'trigger'), reminders = sent.filter(s => s.what === 'reminder').length;
  const parts = [failed.length ? `${count(failed.length, 'check')} failed` : 'No check failed'];
  parts.push(triggers.length ? `${count(triggers.length, 'incident')} opened` : 'no incident');
  if (slow.length) parts.push(`${count(slow.length, 'slow notice')} sent, which is not an outage`);
  if (triggers.length) parts.push(told.length ? `told ${[...new Set(told.map(s => `${s.to} by ${s.channel}`))].join(', ')}` : 'nobody was told');
  if (reminders) parts.push(count(reminders, 'reminder'));
  const dropped = [...new Set(unsent.filter(u => u.what === 'trigger').map(u => u.to))];
  if (dropped.length) parts.push(`never sent to ${dropped.join(', ')}`);
  return parts.join('; ') + '.';
}

/** The rule for "which served better" where judgement.json does not decide a case by hand. It is written out in truth.json under about.better. */
function byRule(old, now) {
  const before = old.firstTold, after = now.firstTold;
  if (!before && !after) return ['same', 'Neither told anybody.'];
  if (!after) return ['old', `The old service told ${before.to} after ${before.minutesAfterStart} minutes; Uptime told nobody.`];
  if (!before) return ['uptime', `The old service told nobody; Uptime told ${after.to} after ${after.minutesAfterStart} minutes.`];
  const hour = +after.at.slice(11, 13), pace = `The old service told ${before.to} by ${before.channel} after ${before.minutesAfterStart} minutes, Uptime told ${after.to} by ${after.channel} after ${after.minutesAfterStart}`;
  if ((hour >= 22 || hour < 7) && before.channel === 'sms') return ['old', `${pace}. At ${after.at.slice(11, 16)} a text message can wake somebody; an email and a Slack message wait for the morning.`];
  if (after.minutesAfterStart - before.minutesAfterStart >= 5) return ['old', `${pace}. ${now.incidents[0].check} is checked every five minutes and needs two failures in a row, so Uptime is late by its settings.`];
  if (before.minutesAfterStart - after.minutesAfterStart >= 5) return ['uptime', pace + '.'];
  return ['same', `${pace}. By day that is too close to matter.`];
}
const outcome = now => now.incidents.length ? now.reached.length ? 'told' : 'told-nobody' : now.slowEvents.length ? 'slow-notice' : 'silent';
/** How far a careful answer may be from the measured minute: one round of the Uptime check plus one round of the old one, which hide when it really began. */
const slack = c => Math.max(...c.down.map(({site}) => (setup.checks.find(k => k.key === site)?.definition.intervalMs ?? 0) / minute + (canaries[site] ? 10 : pingdomChecks[site].resolution)));

/** `now(c)` gives the Uptime half of a case: freshly measured, or the one already in truth.json. */
export async function buildTruth(list, now) {
  const judged = JSON.parse(await readFile(new URL('./judgement.json', import.meta.url), 'utf8')), ids = new Set(cases.map(c => c.id));
  for (const id of Object.keys(judged.cases)) assert.ok(ids.has(id), 'judgement.json names no case: ' + id);
  return {
    about: judged.about,
    cases: [...list].sort((a, b) => a.down[0].from - b.down[0].from).map(c => {
      const before = oldSide(c), after = now(c), {better, why, knowable = 'yes', ...rest} = judged.cases[c.id] ?? {}, ruled = byRule(before.old, after);
      return {id: c.id, kind: c.kind, ...before, new: after, expect: outcome(after), minutesOfPlay: slack(c), better: better ?? ruled[0], why: why ?? ruled[1], knowable, basis: 'measured', ...rest, ...(c.note ? {trap: c.note} : {})};
    }),
  };
}

/** What changed on the Uptime side between two runs, one line each. */
export function differences(before, after) {
  const lines = [], now = new Map(after.cases.map(c => [c.id, c]));
  for (const c of before.cases) {
    const other = now.get(c.id); if (!other) { lines.push(c.id + ': case is gone'); continue }
    for (const field of Object.keys({...c.new, ...other.new})) if (JSON.stringify(c.new[field]) !== JSON.stringify(other.new[field])) lines.push(`${c.id}: ${field}\n  was ${JSON.stringify(c.new[field])}\n  is  ${JSON.stringify(other.new[field])}`);
  }
  return lines;
}
