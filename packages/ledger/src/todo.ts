/**
 * The day, week and month to-do list (SPEC-0025, draft, REQ-476). Composed only from checks that
 * already exist: `agendaFor`, the digest helpers `lateItems`, `stalledItems` and `reviewStatus`,
 * `checkLedger` (G6 and G7), `checkWarnings` (`fresh` and `clock`), the proposal lists, and dates
 * already on records. Pure: reads no file, writes nothing, calls no model.
 */
import { addDays, agendaFor } from './agenda.js';
import { lateItems, reviewStatus, stalledItems, type DigestReview } from './digest.js';
import { checkWarnings, factFreshLimit, lastConfirmed, surfaceFreshLimit } from './freshness.js';
import { checkLedger, daysBetween, isLive, resolveOwner } from './gates.js';
import { oneLine } from './operations.js';
import { listProposedInPlace, type ProposalEntry } from './proposals.js';
import type { Fact, Goal, RecordType, Surface, WorkItem } from './schemas.js';
import type { Issue, Ledger, LedgerRecord } from './store.js';

export const TODO_HORIZONS = ['day', 'week', 'month'] as const;
export type TodoHorizon = (typeof TODO_HORIZONS)[number];

/** Days in each horizon, counting today (REQ-476). */
export const HORIZON_DAYS: Readonly<Record<TodoHorizon, number>> = { day: 1, week: 7, month: 30 };

export function isTodoHorizon(value: unknown): value is TodoHorizon {
  return typeof value === 'string' && (TODO_HORIZONS as readonly string[]).includes(value);
}

/** The five sections, in order. */
export const TODO_SECTIONS = [
  { key: 'overdue', heading: 'Overdue and stalled' },
  { key: 'planned', heading: 'Planned' },
  { key: 'due', heading: 'Due' },
  { key: 'reviews', heading: 'Goals and project reviews' },
  { key: 'facts', heading: 'Facts and copies' },
] as const;
export type TodoSectionKey = (typeof TODO_SECTIONS)[number]['key'];

export interface TodoItem {
  id: string;
  type: RecordType;
  title: string;
  /** A short label in capitals, such as `OVERDUE 2d`, `PLANNED`, `G6 OUT OF SYNC` or `STALE 11d`. */
  tag: string;
  /** The date that puts the item in the list. */
  date?: string;
  detail?: string;
  /** The command that clears it, when there is one. */
  action?: string;
  /** For the month horizon: the week of the window the date falls in (1 to 5). */
  week?: number;
}

export interface TodoSection {
  key: TodoSectionKey;
  heading: string;
  items: TodoItem[];
}

export interface TodoInbox {
  /** The person's triage items that are not snoozed. */
  triage: string[];
  /** Proposals waiting, for every owner (a proposal carries no owner). */
  proposals: number;
  reviewOverdue: boolean;
  lastReview?: { id: string; date: string };
}

export interface Todo {
  horizon: TodoHorizon;
  person: string;
  today: string;
  from: string;
  to: string;
  capacity: { plannedMinutes: number; dayMinutes: number; overCapacity: boolean };
  sections: TodoSection[];
  inbox: TodoInbox;
}

export interface TodoAll {
  horizon: TodoHorizon;
  today: string;
  from: string;
  to: string;
  people: Todo[];
}

export interface TodoOptions {
  horizon: TodoHorizon;
  person: string;
}

/** What every person's list shares, computed once. */
interface Shared {
  issues: Issue[];
  warnings: Issue[];
  late: ReturnType<typeof lateItems>;
  stalled: ReturnType<typeof stalledItems>;
  review: DigestReview;
  proposals: number;
}

function shared(ledger: Ledger, proposals: readonly ProposalEntry[], today: string): Shared {
  return {
    issues: checkLedger(ledger, today),
    warnings: checkWarnings(ledger, today),
    late: lateItems(ledger, today),
    stalled: stalledItems(ledger, today),
    review: reviewStatus(ledger, today),
    proposals: proposals.length + listProposedInPlace(ledger, today).length,
  };
}

function isType<T extends RecordType>(
  record: LedgerRecord,
  type: T,
): record is LedgerRecord<Extract<LedgerRecord['data'], { type: T }>> {
  return record.data.type === type;
}

function days(n: number): string {
  return `${String(n)}d`;
}

/** Live work that is not in triage and not a project, as `agendaFor` counts open work. */
function isOpenWork(record: LedgerRecord): record is LedgerRecord<WorkItem> {
  return (
    isType(record, 'work_item') &&
    isLive(record) &&
    record.data.status !== 'triage' &&
    record.data.kind !== 'project'
  );
}

function expiryOf(ledger: Ledger, record: LedgerRecord): string | undefined {
  if (isType(record, 'fact')) {
    const fact: Fact = record.data;
    if (fact.status !== 'current') return undefined;
    return addDays(lastConfirmed(fact), factFreshLimit(fact));
  }
  if (isType(record, 'surface')) {
    const surface: Surface = record.data;
    if (surface.status !== 'active') return undefined;
    return addDays(surface.verified, surfaceFreshLimit(ledger, surface));
  }
  return undefined;
}

function build(ledger: Ledger, s: Shared, today: string, options: TodoOptions): Todo {
  const { horizon, person } = options;
  const to = addDays(today, HORIZON_DAYS[horizon] - 1);
  const inWindow = (date: string | undefined): date is string =>
    date !== undefined && date >= today && date <= to;
  const personOf = (r: LedgerRecord): string => resolveOwner(ledger, r.data.owner) ?? r.data.owner;
  const mine = (r: LedgerRecord): boolean => personOf(r) === person;
  const byId = new Map(ledger.records.map((r) => [r.id, r]));
  const title = (id: string): string => oneLine(byId.get(id)?.data.title ?? '');
  const typeOf = (id: string): RecordType => byId.get(id)?.type ?? 'work_item';
  const agenda = agendaFor(ledger, person, today);

  const seen = new Set<string>();
  const sections = new Map<TodoSectionKey, TodoItem[]>(TODO_SECTIONS.map((x) => [x.key, []]));
  const add = (key: TodoSectionKey, item: TodoItem): void => {
    if (seen.has(item.id)) return;
    seen.add(item.id);
    sections.get(key)?.push(item);
  };

  // 1. Overdue and stalled.
  for (const l of s.late) {
    if (l.owner !== person) continue;
    add('overdue', {
      id: l.id,
      type: typeOf(l.id),
      title: title(l.id),
      tag: `OVERDUE ${days(l.daysLate)}`,
      date: l.due,
      detail: `due ${l.due}`,
    });
  }
  for (const c of agenda.carriedOver) {
    add('overdue', {
      id: c.id,
      type: 'work_item',
      title: oneLine(c.title),
      tag: 'CARRIED OVER',
      ...(c.planned_for !== undefined
        ? { date: c.planned_for, detail: `planned for ${c.planned_for}` }
        : {}),
    });
  }
  if (horizon !== 'day') {
    // A project's review date is its stall check, so it is listed under reviews instead.
    const projects = new Set(
      ledger.records
        .filter((r) => isType(r, 'work_item') && r.data.kind === 'project')
        .map((r) => r.id),
    );
    for (const st of s.stalled) {
      if (st.owner !== person || projects.has(st.id)) continue;
      add('overdue', {
        id: st.id,
        type: typeOf(st.id),
        title: title(st.id),
        tag: `STALLED ${days(st.daysSince)}`,
        date: st.updated,
        detail: `${st.status}, last changed ${st.updated}`,
      });
    }
  }

  const work = ledger.records.filter(isOpenWork).filter(mine);

  // 2. Planned.
  for (const r of work) {
    if (!inWindow(r.data.planned_for)) continue;
    const bits = [
      ...(horizon !== 'day' ? [`for ${r.data.planned_for ?? ''}`] : []),
      ...(r.data.estimate_minutes !== undefined ? [`${String(r.data.estimate_minutes)} min`] : []),
      ...(r.data.when !== undefined ? [oneLine(r.data.when)] : []),
    ];
    add('planned', {
      id: r.id,
      type: 'work_item',
      title: oneLine(r.data.title),
      tag: 'PLANNED',
      date: r.data.planned_for,
      ...(bits.length > 0 ? { detail: bits.join(', ') } : {}),
    });
  }

  // 3. Due.
  for (const r of work) {
    if (!inWindow(r.data.due)) continue;
    const routine = r.data.kind === 'routine';
    add('due', {
      id: r.id,
      type: 'work_item',
      title: oneLine(r.data.title),
      tag: routine ? `ROUTINE ${r.data.every ?? ''}`.trim() : 'DUE',
      date: r.data.due,
      detail: `due ${r.data.due}`,
      ...(horizon === 'month' ? { week: Math.floor(daysBetween(today, r.data.due) / 7) + 1 } : {}),
    });
  }

  // 4. Goals and project reviews.
  for (const w of s.warnings) {
    if (w.gate !== 'clock' || w.id === undefined) continue;
    const record = byId.get(w.id);
    if (record === undefined || !isType(record, 'work_item') || !mine(record)) continue;
    const review = record.data.review_date ?? '';
    add('reviews', {
      id: record.id,
      type: 'work_item',
      title: oneLine(record.data.title),
      tag: `REVIEW OVERDUE ${days(daysBetween(review, today))}`,
      date: review,
      detail: `project review_date ${review}`,
    });
  }
  for (const r of ledger.records) {
    if (!mine(r) || !isLive(r)) continue;
    if (isType(r, 'work_item') && r.data.kind === 'project' && inWindow(r.data.review_date)) {
      add('reviews', {
        id: r.id,
        type: 'work_item',
        title: oneLine(r.data.title),
        tag: 'PROJECT REVIEW',
        date: r.data.review_date,
        detail: `review_date ${r.data.review_date ?? ''}`,
      });
    } else if (isType(r, 'goal') && r.data.status === 'active') {
      const goal: Goal = r.data;
      const dates = [
        { date: goal.review_date, tag: 'GOAL REVIEW', field: 'review_date' },
        { date: goal.target_date, tag: 'GOAL TARGET', field: 'target_date' },
      ]
        .filter((d) => inWindow(d.date))
        .sort((a, b) => a.date.localeCompare(b.date));
      const first = dates[0];
      if (first) {
        add('reviews', {
          id: r.id,
          type: 'goal',
          title: oneLine(goal.title),
          tag: first.tag,
          date: first.date,
          detail: dates.map((d) => `${d.field} ${d.date}`).join(', '),
        });
      }
    }
  }

  // 5. Facts and copies.
  for (const issue of s.issues) {
    if ((issue.gate !== 'G6' && issue.gate !== 'G7') || issue.id === undefined) continue;
    const record = byId.get(issue.id);
    if (record === undefined || !mine(record)) continue;
    const g6 = issue.gate === 'G6';
    const rendered = isType(record, 'surface') && record.data.template !== undefined;
    add('facts', {
      id: record.id,
      type: record.type,
      title: oneLine(record.data.title),
      tag: g6 ? 'G6 OUT OF SYNC' : 'G7 UPSTREAM CHANGED',
      detail: oneLine(issue.message),
      action: g6
        ? rendered
          ? `brain render ${record.id}`
          : `update it, then brain verify ${record.id}`
        : `brain change ${record.id} or brain verify ${record.id}`,
    });
  }
  for (const w of s.warnings) {
    if (w.gate !== 'fresh' || w.id === undefined) continue;
    const record = byId.get(w.id);
    if (record === undefined || !mine(record)) continue;
    const expiry = expiryOf(ledger, record);
    add('facts', {
      id: record.id,
      type: record.type,
      title: oneLine(record.data.title),
      tag: `STALE ${days(expiry === undefined ? 0 : daysBetween(expiry, today))}`,
      ...(expiry !== undefined ? { date: expiry, detail: `fresh until ${expiry}` } : {}),
      action: `brain verify ${record.id}`,
    });
  }
  for (const r of ledger.records) {
    if (!mine(r)) continue;
    const expiry = expiryOf(ledger, r);
    if (!inWindow(expiry)) continue;
    const left = daysBetween(today, expiry);
    add('facts', {
      id: r.id,
      type: r.type,
      title: oneLine(r.data.title),
      tag: left === 0 ? 'EXPIRES TODAY' : `EXPIRES ${days(left)}`,
      date: expiry,
      detail: `fresh until ${expiry}`,
      action: `brain verify ${r.id}`,
    });
  }

  const sorted = (items: TodoItem[]): TodoItem[] =>
    [...items].sort(
      (a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.id.localeCompare(b.id),
    );
  return {
    horizon,
    person,
    today,
    from: today,
    to,
    capacity: {
      plannedMinutes: agenda.plannedMinutes,
      dayMinutes: agenda.dayMinutes,
      overCapacity: agenda.overCapacity,
    },
    sections: TODO_SECTIONS.map((x) => ({
      key: x.key,
      heading: x.heading,
      items: sorted(sections.get(x.key) ?? []),
    })),
    inbox: {
      triage: agenda.triage.map((t) => t.id),
      proposals: s.proposals,
      reviewOverdue: s.review.overdue,
      ...(s.review.lastHeld ? { lastReview: s.review.lastHeld } : {}),
    },
  };
}

/**
 * One person's list for a day, a week (today and the next 6 days) or a month (today and the next
 * 29 days) (REQ-476). `proposals` is what `listProposals` returned for the same ledger and date.
 */
export function buildTodo(
  ledger: Ledger,
  proposals: readonly ProposalEntry[],
  today: string,
  options: TodoOptions,
): Todo {
  return build(ledger, shared(ledger, proposals, today), today, options);
}

/** The people a list is made for: current owners (no `left` date), in config order. */
export function todoPeople(ledger: Ledger): string[] {
  return (ledger.config?.owners ?? []).filter((o) => o.left === undefined).map((o) => o.handle);
}

/** One list per current owner, in `config.yaml` order (REQ-476). */
export function buildTodoAll(
  ledger: Ledger,
  proposals: readonly ProposalEntry[],
  today: string,
  horizon: TodoHorizon,
): TodoAll {
  const s = shared(ledger, proposals, today);
  return {
    horizon,
    today,
    from: today,
    to: addDays(today, HORIZON_DAYS[horizon] - 1),
    people: todoPeople(ledger).map((person) => build(ledger, s, today, { horizon, person })),
  };
}

function headline(todo: Todo): string {
  const span = todo.horizon === 'day' ? todo.from : `${todo.from} to ${todo.to}`;
  return `To do for ${todo.person}, ${todo.horizon}: ${span}`;
}

function capacityLine(todo: Todo): string {
  const c = todo.capacity;
  return `Planned today: ${String(c.plannedMinutes)} of ${String(c.dayMinutes)} min${c.overCapacity ? ' (over capacity)' : ''}`;
}

function itemText(item: TodoItem): string {
  const detail = item.detail !== undefined ? ` (${item.detail})` : '';
  const action = item.action !== undefined ? ` -> ${item.action}` : '';
  return `[${item.tag}] ${item.id} ${item.title}${detail}${action}`;
}

/** Month items grouped by the week of the window, as [label, items]. */
function weeks(todo: Todo, items: readonly TodoItem[]): [string, TodoItem[]][] {
  const out: [string, TodoItem[]][] = [];
  for (const item of items) {
    const week = item.week ?? 1;
    const start = addDays(todo.from, (week - 1) * 7);
    const end = addDays(start, 6) < todo.to ? addDays(start, 6) : todo.to;
    const label = `Week ${String(week)} (${start} to ${end})`;
    const last = out.at(-1);
    if (last?.[0] === label) last[1].push(item);
    else out.push([label, [item]]);
  }
  return out;
}

function inboxLines(todo: Todo): string[] {
  const i = todo.inbox;
  const review = i.lastReview
    ? `${i.reviewOverdue ? 'overdue; the latest was' : 'last held'} ${i.lastReview.id} on ${i.lastReview.date}`
    : 'none held yet';
  return [
    `Triage: ${String(i.triage.length)}${i.triage.length > 0 ? ` (${i.triage.join(', ')})` : ''}`,
    `Proposals waiting: ${String(i.proposals)} (all owners)`,
    `Weekly review: ${review}`,
  ];
}

/** The list as plain text: each section with its count, `None.` when empty (REQ-477). */
export function formatTodo(todo: Todo): string {
  const out = [headline(todo), capacityLine(todo)];
  for (const section of todo.sections) {
    out.push('', `${section.heading} (${String(section.items.length)})`);
    if (section.items.length === 0) out.push('  None.');
    else if (todo.horizon === 'month' && section.key === 'due') {
      for (const [label, items] of weeks(todo, section.items)) {
        out.push(`  ${label}`, ...items.map((item) => `    ${itemText(item)}`));
      }
    } else out.push(...section.items.map((item) => `  ${itemText(item)}`));
  }
  out.push('', 'Inbox', ...inboxLines(todo).map((l) => `  ${l}`));
  return `${out.join('\n')}\n`;
}

function checkbox(item: TodoItem): string {
  return `- [ ] ${itemText(item)}`;
}

/** The list as a Markdown checklist, one `- [ ]` per item (REQ-477, REQ-478). */
export function formatTodoMarkdown(todo: Todo): string {
  const out = [`# ${headline(todo)}`, '', `${capacityLine(todo)}.`];
  for (const section of todo.sections) {
    out.push('', `## ${section.heading}`, '');
    if (section.items.length === 0) out.push('Nothing here.');
    else if (todo.horizon === 'month' && section.key === 'due') {
      weeks(todo, section.items).forEach(([label, items], k) => {
        if (k > 0) out.push('');
        out.push(`### ${label}`, '', ...items.map(checkbox));
      });
    } else out.push(...section.items.map(checkbox));
  }
  const i = todo.inbox;
  const inbox = [
    ...(i.triage.length > 0
      ? [`- [ ] Triage ${String(i.triage.length)} item(s): ${i.triage.join(', ')}`]
      : []),
    ...(i.proposals > 0
      ? [`- [ ] Review ${String(i.proposals)} waiting proposal(s): brain proposals --in-place`]
      : []),
    ...(i.reviewOverdue
      ? [
          `- [ ] Hold the weekly review: ${i.lastReview ? `the latest was ${i.lastReview.id} on ${i.lastReview.date}` : 'none held yet'}`,
        ]
      : []),
  ];
  out.push('', '## Inbox', '', ...(inbox.length > 0 ? inbox : ['Nothing waiting.']));
  return `${out.join('\n')}\n`;
}
