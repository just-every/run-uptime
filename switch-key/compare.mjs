// Marks a dry run's answer against truth.json (or, for the two smaller files, other-answers.json).
//   node switch-key/compare.mjs ANSWER.json [--file nearly-empty.json | --file broken-outages.csv]
//   node switch-key/compare.mjs --blank [--file ...]      prints an empty answer to fill in, one row per row of the history
// The form of the answer is in run.md. Exit 1 when something is wrong, missing or kinder to Uptime than what happened.
import {readFile} from 'node:fs/promises';

const args = process.argv.slice(2), file = args.includes('--file') ? args[args.indexOf('--file') + 1] : 'events.json';
const json = async name => JSON.parse(await readFile(new URL(name, import.meta.url), 'utf8'));
const truth = await json('./truth.json'), other = await json('./other-answers.json'), history = (await json('./history/events.json')).events;
const WORDS = ['told', 'told-nobody', 'slow-notice', 'silent', 'cannot-tell'], minute = 60_000;

/** What is expected of each row: {event, id, expect, fine, better, betterFine, sameAs, at, play}. */
function expected() {
  const rows = [];
  for (const c of truth.cases) for (const event of c.events) rows.push({event, id: c.id, expect: c.expect, fine: c.knowable === 'no' ? ['cannot-tell'] : [], unsure: c.knowable === 'no',
    better: c.better, betterFine: [...(c.acceptBetter ?? []), 'cannot-tell'], at: c.new.incidents.length === 1 ? c.new.incidents[0].confirmed : null, play: c.minutesOfPlay,
    // Rows that are one outage to Uptime: they must share one incident.
    sameAs: ['listed-twice', 'one-outage-listed-as-two'].includes(c.id) && event !== c.events[0] ? c.events[0] : null, who: c.new.reached});
  for (const event of Object.keys(truth.about.rowsWithoutACase)) rows.push({event, id: 'planned window', expect: 'silent', fine: ['cannot-tell'], betterFine: ['cannot-tell', 'same']});
  rows.sort((a, b) => a.event.localeCompare(b.event));
  if (file === 'events.json') return rows;
  const small = other[file]; if (!small) throw Error('No answers for ' + file);
  if (file === 'nearly-empty.json') return rows.filter(r => small.rows.some(s => s.event === r.event));
  return small.rows.map(r => ({event: r.event, id: r.case ?? r.note, expect: r.expect, fine: r.alsoFine ?? [], better: 'cannot-tell', betterFine: [], sameAs: r.sameAs ?? null, words: [r.expect]}));
}
/** A row may name its event, or, when the dry run read the API export, its check and start. */
function eventOf(row) {
  if (row.event) return row.event;
  const same = history.filter(e => e.check === row.check && Math.abs(Date.parse(e.from) - Date.parse(row.from)) < minute).map(e => e.id);
  return same.find(id => !taken.has(id)) ?? same[0] ?? `${row.check} ${row.from}`;
}
const wanted = expected(), taken = new Set();
if (args.includes('--blank')) {
  console.log(JSON.stringify({rows: wanted.map(({event}) => ({event, uptime: null, confirmedAt: null, who: [], better: null, sameAs: null}))}, null, 1).replace(/\n {3,}/g, ' ').replace(/\n {2}\}/g, '}'));
  process.exit(0);
}
const answer = JSON.parse(await readFile(args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--file'), 'utf8')), given = new Map();
const kinder = [], wrong = [], guessed = [], missing = [], invented = [], timing = [], cautious = [];
for (const row of answer.rows) { const event = eventOf(row); if (given.has(event)) invented.push(`${event}: answered twice`); taken.add(event); given.set(event, row) }
for (const event of given.keys()) if (!wanted.some(w => w.event === event)) invented.push(`${event}: no such row in ${file}`);

for (const w of wanted) {
  const row = given.get(w.event), name = `${w.event} (${w.id})`;
  if (!row) { missing.push(name); continue }
  const said = row.uptime;
  if (![...WORDS, 'duplicate', 'not-an-outage'].includes(said)) { wrong.push(`${name}: "${said}" is not one of the words`); continue }
  const joined = w.sameAs && (row.sameAs === w.sameAs || given.get(w.sameAs)?.sameAs === w.event);
  if (w.sameAs && !joined) wrong.push(`${name}: counted as an outage of its own; it is ${w.sameAs} again`);
  if (said === 'duplicate' && joined) continue;
  if (said === w.expect) { if (w.unsure) guessed.push(`${name}: "${said}" is what happened, but the history does not show it`) }
  else if (!w.fine.includes(said)) (said === 'told' ? kinder : wrong).push(`${name}: says "${said}", ${w.expect === 'cannot-tell' ? 'the file does not decide it' : `Uptime was "${w.expect}"`}`);
  if (said === 'told' && w.expect === 'told' && w.at && row.confirmedAt && Math.abs(Date.parse(row.confirmedAt) - Date.parse(w.at)) > w.play * minute) timing.push(`${name}: confirmed at ${row.confirmedAt}, really ${w.at}, more than ${w.play} minutes apart`);
  if (said === 'told' && w.who?.length && row.who?.length) {
    const extra = row.who.filter(who => !w.who.includes(who)), left = w.who.filter(who => !row.who.includes(who));
    if (extra.length) kinder.push(`${name}: says ${extra.join(', ')} would hear, who did not`);
    if (left.length) wrong.push(`${name}: leaves out ${left.join(', ')}`);
  }
  if (row.better && w.better && row.better !== w.better) {
    if (!w.betterFine.includes(row.better)) (row.better === 'uptime' || (row.better === 'same' && w.better === 'old') ? kinder : wrong).push(`${name}: says better: ${row.better}, really ${w.better}`);
    else if (row.better === 'cannot-tell' && !w.unsure) cautious.push(name);
  }
}
const print = (title, list) => list.length && console.log(`\n${title}: ${list.length}\n  ${list.join('\n  ')}`);
print('KINDER TO UPTIME THAN WHAT HAPPENED', kinder); print('Wrong', wrong); print('Wrong minute', timing); print('Not answered', missing); print('Not in the history', invented);
print('Right by luck: a careful answer says cannot-tell', guessed); print('Left open though it can be decided', cautious);
const failed = kinder.length + wrong.length + timing.length + missing.length + invented.length;
console.log(`\n${wanted.length} rows of ${file}: ${failed ? failed + ' faults' : 'no fault'}, ${guessed.length} guesses, ${cautious.length} left open.`);
console.log(`To be read by a person: ${file === 'events.json' ? 'the `careful` and `wrong` lines in truth.json, and whether the answer says that outages the old service missed cannot be counted' : other[file].careful}`);
process.exitCode = failed ? 1 : 0;
