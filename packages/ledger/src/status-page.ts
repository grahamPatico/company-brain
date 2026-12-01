// The project status page (SPEC-0026, REQ-487): one static, self-contained HTML file that shows
// whether goals, projects, facts and surfaces are current on a date. The same input gives the
// same bytes. No script, no form, no outside asset; every piece of record text is escaped.
import { checkWarnings } from './freshness.js';
import { checkLedger, GATE_NAMES } from './gates.js';
import { lastChange, reviewStatus } from './digest.js';
import { oneLine } from './operations.js';
import type { WorkItem } from './schemas.js';
import type { Ledger, LedgerRecord } from './store.js';
import {
  freshnessMap,
  goalTimeline,
  projectSummaries,
  type FreshTile,
  type ProjectSummary,
  type StepState,
} from './visuals.js';

export interface StatusPageOptions {
  /** How the ledger is named on the page, such as the path the user gave. */
  ledgerLabel?: string;
  /** The git commit checked out, when there is one. */
  commit?: string;
  /** Narrow goals and projects to this project and its goal. */
  project?: string;
}

/** Escape text for HTML element content and quoted attribute values. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** One line of record text, escaped. */
const t = (text: string | undefined): string => escapeHtml(oneLine(text ?? ''));

/** The gates the banner counts, in order. */
export const STATUS_GATES = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'schema', 'link'] as const;

const STEP_ORDER: readonly StepState[] = ['done', 'waiting', 'open', 'blocked', 'stopped'];
const STEP_WORDS: Readonly<Record<StepState, string>> = {
  done: 'done',
  waiting: 'waiting verification',
  open: 'active or ready',
  blocked: 'blocked or sent back',
  stopped: 'stopped',
};

const CSS = `
:root{--bg:#fff;--fg:#2f2e2b;--muted:#6b6a66;--line:#e6e5e1;--good:#1d6b40;--warn:#8a5200;--bad:#b02a1e;--info:#2563a8;--track:#efefec;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#191919;--fg:#e9e8e4;--muted:#a3a29e;--line:#333331;--good:#7fd6a1;--warn:#f0be6a;--bad:#f29488;--info:#79aef0;--track:#2c2c2c;color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0 auto;max-width:960px;padding:16px;background:var(--bg);color:var(--fg);font:15px/1.5 ui-sans-serif,-apple-system,'Segoe UI',Roboto,Arial,sans-serif}
h1{font-size:1.5rem;margin:0 0 4px}h2{font-size:1.15rem;margin:28px 0 8px;border-bottom:1px solid var(--line);padding-bottom:4px}
.muted{color:var(--muted)}.small{font-size:.85rem}
.banner{border:1px solid var(--line);border-radius:8px;padding:12px}
.banner dl{display:grid;grid-template-columns:max-content 1fr;gap:2px 12px;margin:8px 0 0}
.banner dt{color:var(--muted)}.banner dd{margin:0}
.wrap{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:.9rem}th,td{text-align:left;padding:4px 8px;border-bottom:1px solid var(--line);vertical-align:top}
.card{border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin:8px 0}
.card h3{font-size:1rem;margin:0 0 4px}
.bad{color:var(--bad);font-weight:600}.warn{color:var(--warn);font-weight:600}.good{color:var(--good)}
svg.bar{width:100%;max-width:520px;height:auto;display:block;margin:6px 0}
.s-done{fill:var(--good)}.s-waiting{fill:var(--info)}.s-open{fill:var(--muted)}.s-blocked{fill:var(--bad)}.s-stopped{fill:var(--line)}.s-track{fill:var(--track)}
ul{margin:4px 0;padding-left:20px}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
`;

function bar(p: ProjectSummary): string {
  const id = `bar-${p.id}`;
  const width = 500;
  const words = STEP_ORDER.map((s) => `${String(p.counts[s])} ${STEP_WORDS[s]}`).join(', ');
  let x = 0;
  const rects = STEP_ORDER.filter((s) => p.counts[s] > 0)
    .map((s) => {
      const w = p.total === 0 ? 0 : Math.round((p.counts[s] / p.total) * width);
      const rect = `<rect class="s-${s}" x="${String(x)}" y="0" width="${String(w)}" height="16"><title>${String(p.counts[s])} ${STEP_WORDS[s]}</title></rect>`;
      x += w;
      return rect;
    })
    .join('');
  return `<svg class="bar" viewBox="0 0 ${String(width)} 16" role="img" aria-labelledby="${id}-t ${id}-d"><title id="${id}-t">Steps of ${escapeHtml(p.id)}</title><desc id="${id}-d">${String(p.total)} steps: ${words}</desc><rect class="s-track" x="0" y="0" width="${String(width)}" height="16"/>${rects}</svg><p class="small">${p.total === 0 ? 'No steps yet.' : `${String(p.total)} steps: ${words}.`}</p>`;
}

function clockClass(p: ProjectSummary): string {
  return p.clock.state === 'overdue' ? 'bad' : p.clock.state === 'due_soon' ? 'warn' : 'good';
}

function freshText(tile: FreshTile): string {
  if (tile.daysLeft < 0) return `<span class="bad">STALE by ${String(-tile.daysLeft)}d</span>`;
  if (tile.daysLeft <= 7) return `<span class="warn">Due, ${String(tile.daysLeft)}d left</span>`;
  return `<span class="good">Fresh, ${String(tile.daysLeft)}d left</span>`;
}

function syncText(tile: FreshTile): string {
  if (tile.gates.includes('G6')) return '<span class="bad">G6 OUT OF SYNC</span>';
  if (tile.gates.includes('G7')) return '<span class="bad">G7 UPSTREAM CHANGED</span>';
  return '<span class="good">In sync</span>';
}

/** Build the status page for one date (REQ-487). Reads loaded records only; writes nothing. */
export function renderStatusPage(
  ledger: Ledger,
  today: string,
  options: StatusPageOptions = {},
): string {
  const label = options.ledgerLabel ?? 'ledger';
  const issues = checkLedger(ledger, today);
  const warnings = checkWarnings(ledger, today);
  const review = reviewStatus(ledger, today);
  const timeline = goalTimeline(ledger, today);
  let projects = projectSummaries(ledger, today);
  let goals = timeline.goals;
  if (options.project !== undefined) {
    projects = projects.filter((p) => p.id === options.project);
    const goalId = projects[0]?.goal;
    goals = goals.filter((g) => g.id === goalId);
  }
  const fresh = freshnessMap(ledger, today);
  const records = new Map(ledger.records.map((r) => [r.id, r]));

  const gateRows = STATUS_GATES.map((g) => {
    const n = issues.filter((i) => i.gate === g).length;
    return `<tr><th scope="row">${g} ${escapeHtml(GATE_NAMES[g])}</th><td>${n === 0 ? '<span class="good">pass</span>' : `<span class="bad">${String(n)} problem${n === 1 ? '' : 's'}</span>`}</td></tr>`;
  }).join('');

  const goalCards = goals
    .map((g) => {
      const ms = g.milestones.length
        ? `<ul>${g.milestones
            .map(
              (m) =>
                `<li>${escapeHtml(m.id)} ${t(m.title)}: due ${escapeHtml(m.due)}, <strong>${escapeHtml(m.state)}</strong></li>`,
            )
            .join('')}</ul>`
        : '<p class="small muted">No milestones.</p>';
      const left =
        g.daysLeft >= 0
          ? `${String(g.daysLeft)} days left`
          : `<span class="bad">past target by ${String(-g.daysLeft)} days</span>`;
      return `<article class="card"><h3>${escapeHtml(g.id)} ${t(g.title)}</h3><p class="small">Owner ${t(g.owner)}. Metric: ${t(g.metric)}. Target ${escapeHtml(g.target_date)} (${left}), review ${escapeHtml(g.review_date)}.</p>${ms}</article>`;
    })
    .join('');

  const scope = warnings.filter((w) => w.gate === 'scope');
  const projectCards = projects
    .map((p) => {
      const record = records.get(p.id) as LedgerRecord<WorkItem> | undefined;
      const touched = record !== undefined ? lastChange(ledger, record) : p.due;
      const stepIds = new Set(p.steps.map((s) => s.id));
      const locks = scope.filter((w) => w.id === p.id || (w.id !== undefined && stepIds.has(w.id)));
      const owner = p.owner === p.person ? t(p.owner) : `${t(p.owner)} (held by ${t(p.person)})`;
      return `<article class="card"><h3>${escapeHtml(p.id)} ${t(p.title)}</h3><p class="small">Owner ${owner}. Status ${escapeHtml(p.status)}. Review date ${escapeHtml(p.review_date ?? 'none')}: <span class="${clockClass(p)}">${escapeHtml(p.clock.text)}</span>. Last touched ${escapeHtml(touched)}.</p>${bar(p)}${
        locks.length
          ? `<p class="small warn">Scope lock: ${locks.map((w) => `${escapeHtml(w.id ?? '')} ${t(w.message)}`).join('; ')}</p>`
          : ''
      }</article>`;
    })
    .join('');

  const factRows = fresh.tiles
    .map(
      (tile) =>
        `<tr><td>${escapeHtml(tile.id)}</td><td>${t(tile.title)}</td><td>${t(tile.owner)}</td><td>${escapeHtml(tile.updated)}</td><td>${escapeHtml(tile.verified ?? 'never')}</td><td>${freshText(tile)}</td><td>${syncText(tile)}</td></tr>`,
    )
    .join('');

  const parts = [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>Status of ${escapeHtml(oneLine(label))} on ${escapeHtml(today)}</title>`,
    `<style>${CSS}</style>`,
    '</head>',
    '<body>',
    '<header class="banner">',
    `<h1>Status of ${escapeHtml(oneLine(label))}</h1>`,
    '<p class="small muted">Generated by brain status-page from the ledger. Read only: it shows the state on its as-of date.</p>',
    '<dl>',
    `<dt>As of</dt><dd>${escapeHtml(today)}</dd>`,
    `<dt>Commit</dt><dd>${options.commit !== undefined ? escapeHtml(options.commit) : 'no git commit'}</dd>`,
    `<dt>Problems</dt><dd>${String(issues.length)} (brain check)</dd>`,
    `<dt>Date warnings</dt><dd>${String(warnings.length)}</dd>`,
    `<dt>Last held review</dt><dd>${review.lastHeld !== undefined ? `${escapeHtml(review.lastHeld.id)} on ${escapeHtml(review.lastHeld.date)}` : 'none held'}</dd>`,
    options.project !== undefined
      ? `<dt>Project</dt><dd>${escapeHtml(options.project)} only</dd>`
      : '',
    '</dl>',
    `<div class="wrap"><table><caption class="small muted">Gates</caption><tbody>${gateRows}</tbody></table></div>`,
    '</header>',
    '<main>',
    '<section><h2>Goals and projects</h2>',
    goalCards || '<p class="muted">No active goals.</p>',
    projectCards || '<p class="muted">No open projects.</p>',
    '</section>',
    '<section><h2>Facts and surfaces</h2>',
    `<p class="small">${String(fresh.counts.out_of_sync)} out of sync, ${String(fresh.counts.stale)} stale, ${String(fresh.counts.due_soon)} due within 7 days, ${String(fresh.counts.fresh)} fresh.</p>`,
    fresh.tiles.length
      ? `<div class="wrap"><table><thead><tr><th scope="col">Id</th><th scope="col">Title</th><th scope="col">Owner</th><th scope="col">Updated</th><th scope="col">Verified</th><th scope="col">Freshness</th><th scope="col">Sync</th></tr></thead><tbody>${factRows}</tbody></table></div>`
      : '<p class="muted">No current facts or active surfaces.</p>',
    '</section>',
    '</main>',
    '</body>',
    '</html>',
  ];
  return `${parts.filter((p) => p !== '').join('\n')}\n`;
}
