#!/usr/bin/env node
// Builds docs/site-preview/index.html from the real ledger. This is a hand-built
// preview of the "Today" page in SPEC-0005 (REQ-073). It is not the site generator.
// Usage: node scripts/site-preview.js [ledger-dir] [out-file]
// Needs `pnpm build` first. Deterministic: the date and commit come from git, not the clock.
import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  loadLedger,
  checkLedger,
  daysOutOfSync,
  staleCites,
  repeatReport,
  metricsSnapshot,
  daysBetween,
} from '../packages/ledger/dist/index.js';

const ledgerDir = process.argv[2] ?? 'ledger';
const outFile = process.argv[3] ?? 'docs/site-preview/index.html';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const today = git('log', '-1', '--format=%cs');
const commit = git('log', '-1', '--format=%h');

const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

const ledger = await loadLedger(ledgerDir);
const records = ledger.records;
const byType = (t) => records.filter((r) => r.type === t);
const live = (r) =>
  !['done', 'stopped', 'retired', 'closed', 'rejected', 'superseded'].includes(r.data.status);
const link = (id) => `<code>${esc(id)}</code>`;
const who = (o) => `<strong>${esc(o)}</strong>`;
const titleOf = (r) => esc(r.data.title ?? r.id);

const section = (title, rows, empty, intro = '') =>
  `<section><h2>${esc(title)}</h2>${intro ? `<p class="hint">${intro}</p>` : ''}` +
  (rows.length
    ? `<ul>${rows.map((r) => `<li>${r}</li>`).join('')}</ul>`
    : `<p class="ok">${esc(empty)}</p>`) +
  '</section>';

// 1. Problems found by the checks, grouped by gate.
const issues = [...ledger.loadIssues, ...checkLedger(ledger, today)];
const gates = [...new Set(issues.map((i) => i.gate))].sort();
const problemRows = gates.map(
  (g) =>
    `<strong>${esc(g)}</strong> (${issues.filter((i) => i.gate === g).length}): ` +
    issues
      .filter((i) => i.gate === g)
      .map((i) => esc(i.message))
      .join('; '),
);

// 2. Out-of-sync surfaces, oldest first.
const surfaces = byType('surface')
  .filter((r) => r.data.status === 'active')
  .map((r) => ({ r, stale: staleCites(ledger, r) }))
  .filter((x) => x.stale.length > 0)
  .map((x) => ({ ...x, days: daysOutOfSync(x.stale, today) }))
  .sort((a, b) => b.days - a.days);
const surfaceRows = surfaces.map(
  (x) =>
    `${link(x.r.id)} ${esc(x.r.data.location)}: out of sync ${x.days} days with ${x.stale.map((s) => link(s.fact)).join(', ')}. Owner ${who(x.r.data.owner)}`,
);

// 3. Work that is overdue or blocked.
const workRows = byType('work_item')
  .filter((r) => live(r) && (r.data.due < today || r.data.status === 'blocked'))
  .sort((a, b) => a.data.due.localeCompare(b.data.due))
  .map((r) => {
    const late =
      r.data.due < today
        ? `overdue ${daysBetween(r.data.due, today)} days`
        : `due ${esc(r.data.due)}`;
    return `${link(r.id)} ${titleOf(r)}: ${r.data.status === 'blocked' ? 'blocked, ' : ''}${late}. Owner ${who(r.data.owner)}`;
  });

// 4. Active work per person against the cap.
const snap = metricsSnapshot(ledger, today);
const wipRows = snap.wip.map(
  (w) =>
    `${who(w.person)}: ${w.active} of ${w.cap} active${w.active > w.cap ? ' (over the cap)' : w.active === w.cap ? ' (full)' : ''}`,
);

// Progress of a goal: its work items by status, counted from the ledger.
const progress = (goalId) => {
  const items = byType('work_item').filter((w) => w.data.goal === goalId);
  const n = (st) => items.filter((w) => w.data.status === st).length;
  const done = n('done');
  const parts = ['active', 'ready', 'blocked', 'proposed']
    .filter((st) => n(st) > 0)
    .map((st) => `${n(st)} ${st}`);
  return `Progress: ${done} of ${items.length} work items done${parts.length ? ` (${parts.join(', ')})` : ''}.`;
};

// 5. Goals. Targets and readings arrive with REQ-082 to REQ-084, so say so honestly.
const goalRows = byType('goal')
  .filter(live)
  .map(
    (r) =>
      `${link(r.id)} ${titleOf(r)}: measure "${esc(r.data.metric)}", target date ${esc(r.data.target_date)}` +
      `${r.data.target_date < today ? ' (passed)' : ` (${daysBetween(today, r.data.target_date)} days left)`}. ` +
      `${progress(r.id)} No readings yet (readings are not built). Owner ${who(r.data.owner)}`,
  );

// 6. Misses.
const rep = repeatReport(ledger);
const missRows = byType('miss')
  .filter((r) => r.data.status === 'open')
  .map((r) => `${link(r.id)} ${titleOf(r)}. Owner ${who(r.data.owner)}`);
missRows.push(
  `Repeat rate: ${Math.round(rep.rate * 100)}% (${rep.repeats} repeats in ${rep.misses} misses)`,
);

// What changed lately, from git.
let changed = [];
try {
  changed = git('log', '-8', '--format=%cs|%an|%s', '--', ledgerDir)
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [d, a, ...s] = l.split('|');
      return `${esc(d)}: ${esc(s.join('|'))} (${esc(a)})`;
    });
} catch {
  changed = [];
}

const goalItems = byType('work_item').filter((w) =>
  byType('goal').some((g) => live(g) && g.id === w.data.goal),
);
const goalDone = goalItems.filter((w) => w.data.status === 'done').length;
const headline = [
  `${issues.length} check problem${issues.length === 1 ? '' : 's'}`,
  `${surfaces.length} page${surfaces.length === 1 ? '' : 's'} out of date`,
  `${workRows.length} work item${workRows.length === 1 ? '' : 's'} late or blocked`,
  `goals: ${goalDone} of ${goalItems.length} work items done`,
  changed.length ? `last change ${changed[0].split(':')[0]}` : 'no history',
];

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Today: company-brain ledger (preview)</title>
<style>
:root { color-scheme: light dark; --bg:#fff; --fg:#1a1a1a; --mute:#4a4a4a; --line:#c9c9c9; --ok:#0b5d1e; --warn:#8a1c1c; --card:#f5f5f5; }
@media (prefers-color-scheme: dark) { :root { --bg:#14161a; --fg:#ececec; --mute:#b8b8b8; --line:#444; --ok:#7fd68f; --warn:#ff9e9e; --card:#1e2127; } }
body { font: 16px/1.5 system-ui, sans-serif; background: var(--bg); color: var(--fg); margin: 0; padding: 0 16px 48px; }
main { max-width: 52rem; margin: 0 auto; }
h1 { font-size: 1.6rem; margin: 1.2rem 0 .2rem; }
h2 { font-size: 1.15rem; margin: 0 0 .4rem; }
.banner { background: var(--card); border: 2px solid var(--line); border-radius: 8px; padding: .6rem 1rem; margin: 1rem 0; font-weight: 600; }
.banner::before { content: "Right now: "; color: var(--mute); font-weight: 400; }
section { border-top: 1px solid var(--line); padding: .8rem 0; }
ul { margin: .2rem 0; padding-left: 1.2rem; }
li { margin: .35rem 0; }
.ok::before { content: "OK. "; font-weight: 700; }
.ok { color: var(--ok); margin: .2rem 0; }
.hint, footer { color: var(--mute); font-size: .9rem; }
code { background: var(--card); padding: 0 .3em; border-radius: 4px; }
a:focus, a:hover { text-decoration: underline; }
.preview { border: 1px dashed var(--line); padding: .5rem 1rem; margin-top: 1rem; font-size: .9rem; color: var(--mute); }
</style>
</head>
<body>
<main>
<h1>Today</h1>
<p class="hint">The state of the company-brain project, built from the ledger on ${esc(today)} (commit ${esc(commit)}).</p>
<div class="banner">${headline.map(esc).join(', ')}.</div>
${section('What is wrong (checks)', problemRows, 'No check problems.', 'Each check is a rule the ledger enforces on itself.')}
${section('Pages out of date', surfaceRows, 'Every page outside the ledger matches its facts.', 'A page repeats a fact that has since changed. Oldest first.')}
${section('Work that is late or blocked', workRows, 'Nothing is overdue or blocked.')}
${section('Who is busy (active work against the limit)', wipRows, 'No one has active work.')}
${section('Goals', goalRows, 'No active goals.')}
${section('Mistakes we are learning from', missRows, 'No open misses.')}
${section('What changed lately', changed, 'No history available.', 'From git, newest first.')}
<div class="preview">This is a hand-built preview of the Today page in SPEC-0005 (REQ-073), generated by <code>scripts/site-preview.js</code>. It is not the site generator and the spec is still a draft. It has no scripts and loads nothing from other hosts.</div>
<footer><p>Read only. To propose a change, use the <code>brain</code> command or open a pull request.</p></footer>
</main>
</body>
</html>
`;
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, html);
process.stdout.write(`wrote ${outFile}\n`);
