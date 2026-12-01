import type { RunCosts } from './runs.js';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import {
  checkLedger,
  daysOutOfSync,
  isLive,
  resolveOwner,
  staleCites,
  upstreamLine,
  wipCapFor,
  type StaleCite,
} from './gates.js';
import { repeatReport } from './learning.js';
import { downstreamOf, type DependentRow, type DownstreamSurfaceRow } from './lineage.js';
import {
  GateError,
  gateChange,
  oneLine,
  requireBase,
  todayIso,
  type OperationOptions,
  type WriteResult,
} from './operations.js';
import {
  RECORD_TYPES,
  validateRecordData,
  type Fact,
  type RecordData,
  type RecordType,
  type Surface,
} from './schemas.js';
import {
  LedgerPathError,
  loadLedger,
  writeLedgerFile,
  writeRecord,
  type Ledger,
  type LedgerRecord,
} from './store.js';

export const METRICS_FILE = 'metrics.jsonl';

async function save(root: string, data: RecordData, body: string): Promise<string> {
  try {
    return await writeRecord(root, data, body);
  } catch (error) {
    if (error instanceof LedgerPathError) throw new GateError(error.message);
    throw error;
  }
}

/** Append a dated section to a record body, with one blank line before it. */
export function appendSection(body: string, section: string): string {
  return body.trim().length > 0 ? `${body.trimEnd()}\n\n${section}` : section;
}

/** One surface that repeats a fact, and whether it still matches. */
export interface ImpactRow {
  id: string;
  file: string;
  location: string;
  owner: string;
  /** The person behind the owner (the role holder for a role owner). */
  person: string;
  inSync: boolean;
  daysOutOfSync: number;
  stale: StaleCite[];
  /** The template of a rendered surface (SPEC-0020, REQ-347). */
  template?: string;
  /** Where a rendered surface is written, relative to the folder that holds the ledger. */
  output?: string;
}

export interface Impact {
  fact: string;
  surfaces: ImpactRow[];
  /**
   * Who to tell: out-of-sync surfaces citing the fact, and out-of-sync facts that depend on it
   * directly (SPEC-0024, REQ-457), grouped by the person who must update them. `facts` is set only
   * when that person has some.
   */
  notify: { person: string; surfaces: string[]; facts?: string[] }[];
  /** Current facts that depend on this one, directly or through other facts (REQ-457). */
  dependents: DependentRow[];
  /** Active surfaces citing a dependent fact and not this one. */
  downstreamSurfaces: DownstreamSurfaceRow[];
  /** True when the dependency walk stopped at its limit and the lists are incomplete. */
  truncated: boolean;
}

function isSurface(record: LedgerRecord): record is LedgerRecord<Surface> {
  return record.type === 'surface';
}

/** Every active surface citing a fact, in sync or not, and who to tell about the ones that are not. */
export function impactOf(ledger: Ledger, factId: string, today: string = todayIso()): Impact {
  const surfaces = ledger.records
    .filter(isSurface)
    .filter((r) => r.data.status === 'active' && r.data.cites.includes(factId))
    .map((r): ImpactRow => {
      const stale = staleCites(ledger, r);
      return {
        id: r.id,
        file: r.file,
        location: r.data.location,
        owner: r.data.owner,
        person: resolveOwner(ledger, r.data.owner) ?? r.data.owner,
        inSync: stale.length === 0,
        daysOutOfSync: daysOutOfSync(stale, today),
        stale,
        ...(r.data.template !== undefined ? { template: r.data.template } : {}),
        ...(r.data.output !== undefined ? { output: r.data.output } : {}),
      };
    })
    .sort((a, b) => a.person.localeCompare(b.person) || a.id.localeCompare(b.id));
  const byPerson = new Map<string, { surfaces: string[]; facts: string[] }>();
  const entry = (person: string): { surfaces: string[]; facts: string[] } => {
    const found = byPerson.get(person) ?? { surfaces: [], facts: [] };
    byPerson.set(person, found);
    return found;
  };
  for (const row of surfaces) {
    if (!row.inSync) entry(row.person).surfaces.push(row.id);
  }
  const { dependents, downstreamSurfaces, truncated } = downstreamOf(ledger, factId, today);
  for (const row of dependents) {
    if (row.direct && !row.inSync) entry(row.person).facts.push(row.id);
  }
  return {
    fact: factId,
    surfaces,
    notify: [...byPerson.entries()].map(([person, ids]) => ({
      person,
      surfaces: ids.surfaces,
      ...(ids.facts.length > 0 ? { facts: ids.facts } : {}),
    })),
    dependents,
    downstreamSurfaces,
    truncated,
  };
}

/** The `Upstream:` lines for a fact's `depends_on`, one per upstream fact found (REQ-455). */
function upstreamLines(ledger: Ledger, deps: readonly string[] | undefined): string {
  const lines = (deps ?? []).flatMap((dep) => {
    const up = ledger.records.find((r) => r.id === dep);
    return up?.data.type === 'fact' ? [upstreamLine(up.data)] : [];
  });
  return lines.length > 0 ? `\n${lines.join('\n')}` : '';
}

export interface ChangeInput {
  /** The new claim, written as the fact's title. */
  title: string;
  reason: string;
  /** Other fact fields to change, such as source, source_date or grade. */
  fields?: Record<string, unknown>;
  /**
   * The `recordDigest` of the fact when the form was opened (SPEC-0019, REQ-310). When given, a
   * fact that changed since is refused with a `StaleError`; without it nothing is compared.
   */
  base?: string;
}

/** Change a current fact's claim, keep the old claim in its body, and report who must update what. */
export async function changeFact(
  root: string,
  id: string,
  input: ChangeInput,
  options: OperationOptions = {},
): Promise<{ result: WriteResult; impact: Impact }> {
  const today = options.today ?? todayIso();
  // One line each, control characters removed, so neither can forge a body section or put
  // terminal escapes into what `brain` prints (REQ-310).
  const title = oneLine(input.title);
  const reason = oneLine(input.reason);
  if (reason.length === 0) throw new GateError('change needs a reason');
  if (title.length === 0) throw new GateError('change needs the new claim as --title');
  const ledger = await loadLedger(root);
  const record = ledger.records.find((r) => r.id === id);
  if (record?.data.type !== 'fact') {
    throw new GateError(record ? `${id} is a ${record.type}, not a fact` : `${id} not found`);
  }
  const fact = record as LedgerRecord<Fact>;
  if (fact.data.status !== 'current')
    throw new GateError(`${id} is retired; change a current fact`);
  if (input.base !== undefined) await requireBase(root, id, input.base);
  const forbidden = ['id', 'type', 'status', 'owner', 'created', 'updated', 'title'];
  const extra = Object.fromEntries(
    Object.entries(input.fields ?? {}).filter(([k]) => !forbidden.includes(k)),
  );
  const merged: Record<string, unknown> = { ...fact.data, ...extra, title, updated: today };
  // REQ-329: the value is one line of text, kept as given; an empty value removes it. Anything
  // but text is refused, so a number such as 8.50 is never rewritten as "8.5".
  if (Object.hasOwn(extra, 'value')) {
    const raw = extra.value;
    if (typeof raw !== 'string') {
      throw new GateError(
        `${id}: value must be one line of text, such as "$1,200"; pass an empty value to remove it`,
      );
    }
    const value = oneLine(raw);
    if (value.length === 0) Reflect.deleteProperty(merged, 'value');
    else merged.value = value;
  }
  const checked = validateRecordData(merged);
  if (!checked.ok) {
    throw new GateError(
      `${id} would not be a valid fact`,
      checked.issues.map((i) => ({
        gate: 'schema' as const,
        id,
        file: fact.file,
        message: i.path ? `${i.path}: ${i.message}` : i.message,
      })),
    );
  }
  // REQ-329: an altered or removed value is kept beside the old claim, so `brain scan` can find it.
  const oldValue = fact.data.value;
  const newValue = (checked.data as Fact).value;
  const valueLines =
    oldValue !== undefined && oldValue !== newValue
      ? `\nWas value: ${oldValue}\nNow value: ${newValue ?? '(none)'}`
      : '';
  // REQ-456: a fact with depends_on records the version of each upstream fact it was changed against.
  const upstream = upstreamLines(ledger, (checked.data as Fact).depends_on);
  const section = `## Changed ${today}\n\nWas: ${fact.data.title}\nNow: ${title}${valueLines}\nReason: ${reason}${upstream}`;
  const body = appendSection(fact.body, section);
  // REQ-456: a change that adds a link or G7 problem to the fact itself (a missing or retired
  // upstream fact, a cycle) is refused. Problems it causes on dependents never block it (REQ-454).
  const blocking = gateChange(ledger, checked.data, body);
  if (blocking.length > 0) throw new GateError(`refused to change ${id}`, blocking);
  const file = await save(root, checked.data, body);
  const after = await loadLedger(root);
  return {
    result: { id, file, path: join(root, file), data: checked.data },
    impact: impactOf(after, id, today),
  };
}

/** Record that a person checked a surface against the facts it cites today. */
export async function verifySurface(
  root: string,
  id: string,
  note = '',
  options: OperationOptions = {},
): Promise<WriteResult> {
  const today = options.today ?? todayIso();
  const ledger = await loadLedger(root);
  const record = ledger.records.find((r) => r.id === id);
  if (!record || !isSurface(record)) {
    throw new GateError(record ? `${id} is a ${record.type}, not a surface` : `${id} not found`);
  }
  if (record.data.status !== 'active')
    throw new GateError(`${id} is retired; only an active surface can be verified`);
  const cited = record.data.cites
    .map((c) => {
      const f = ledger.records.find((r) => r.id === c);
      return f ? `${c} (${f.data.title}, updated ${f.data.updated})` : c;
    })
    .join('; ');
  const section = `## Verified ${today}\n\nMatches ${cited}.${oneLine(note) ? `\nNote: ${oneLine(note)}` : ''}`;
  const data = { ...record.data, verified: today, updated: today };
  const file = await save(root, data, appendSection(record.body, section));
  return { id, file, path: join(root, file), data };
}

/**
 * Record that a person confirmed a current fact still holds today (SPEC-0016, REQ-256). Sets
 * `verified` and leaves `updated` as it was, so no surface citing the fact goes out of sync (G6).
 */
export async function verifyFact(
  root: string,
  id: string,
  note = '',
  options: OperationOptions = {},
): Promise<WriteResult> {
  const today = options.today ?? todayIso();
  const ledger = await loadLedger(root);
  const record = ledger.records.find((r) => r.id === id);
  if (record?.data.type !== 'fact') {
    throw new GateError(record ? `${id} is a ${record.type}, not a fact` : `${id} not found`);
  }
  const fact = record as LedgerRecord<Fact>;
  if (fact.data.status !== 'current')
    throw new GateError(`${id} is retired; only a current fact can be verified`);
  // SPEC-0024, REQ-455: a fact cannot be confirmed against an upstream fact that is gone.
  for (const dep of fact.data.depends_on ?? []) {
    const up = ledger.records.find((r) => r.id === dep);
    if (up?.data.type !== 'fact') {
      throw new GateError(
        `${id} depends on ${dep}, which ${up ? `is a ${up.type}, not a fact` : 'does not exist'}; fix depends_on before verifying it`,
      );
    }
    if (up.data.status === 'retired') {
      throw new GateError(
        `${id} depends on ${dep}, which is retired; remove or replace it in depends_on, or retire ${id}`,
      );
    }
  }
  const upstream = upstreamLines(ledger, fact.data.depends_on);
  const section = `## Verified ${today}\n\nStill holds: ${fact.data.title}${oneLine(note) ? `\nNote: ${oneLine(note)}` : ''}${upstream}`;
  const data: Fact = { ...fact.data, verified: today };
  const file = await save(root, data, appendSection(fact.body, section));
  return { id, file, path: join(root, file), data };
}

/** `brain verify`: a fact id confirms the fact, a surface id verifies the surface. */
export async function verifyRecord(
  root: string,
  id: string,
  note = '',
  options: OperationOptions = {},
): Promise<WriteResult> {
  return id.startsWith('FACT-')
    ? verifyFact(root, id, note, options)
    : verifySurface(root, id, note, options);
}

export interface TimelineEvent {
  date: string;
  id: string;
  kind:
    | 'created'
    | 'changed'
    | 'verified'
    | 'stopped'
    | 'handed off'
    | 'triaged'
    | 'done'
    | 'rendered'
    | 'retro';
  text: string;
}

const SECTION_RE =
  /^## (Changed|Verified|Stopped|Handed off|Triaged|Done|Rendered|Retro) (\d{4}-\d{2}-\d{2})[ \t]*\n\n?([^\n]*)/gm;

/**
 * The title a record had when it was created. `brain change` appends sections in order, so the
 * first "Changed" section's "Was:" line holds the original claim; with none, the title never changed.
 */
function titleAtCreation(r: Ledger['records'][number]): string {
  const first = /^## Changed \d{4}-\d{2}-\d{2}[ \t]*\n[\s\S]*?^Was: (.*)$/m.exec(r.body);
  return first?.[1]?.trim() ?? r.data.title;
}

/** Dated events from the ledger, oldest first: what changed, when, and on which record. */
export function timeline(
  ledger: Ledger,
  filter: { since?: string; id?: string } = {},
): TimelineEvent[] {
  const events: TimelineEvent[] = [];
  for (const r of ledger.records) {
    if (filter.id !== undefined && r.id !== filter.id) continue;
    events.push({ date: r.data.created, id: r.id, kind: 'created', text: titleAtCreation(r) });
    for (const m of r.body.matchAll(SECTION_RE)) {
      const kind = (m[1] ?? '').toLowerCase() as TimelineEvent['kind'];
      const date = m[2] ?? '';
      let text = (m[3] ?? '').trim();
      if (kind === 'changed') {
        const now = /^Now: (.*)$/m.exec(r.body.slice(m.index))?.[1];
        if (now) text = `now: ${now}`;
      }
      events.push({ date, id: r.id, kind, text });
    }
  }
  const order = [
    'created',
    'retro',
    'triaged',
    'changed',
    'rendered',
    'handed off',
    'verified',
    'done',
    'stopped',
  ];
  return events
    .filter((e) => filter.since === undefined || e.date >= filter.since)
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        order.indexOf(a.kind) - order.indexOf(b.kind) ||
        a.id.localeCompare(b.id),
    );
}

export interface MetricsSnapshot {
  date: string;
  records: Partial<Record<RecordType, number>>;
  work: { open: number; active: number; overdue: number; overdueIds: string[] };
  wip: { person: string; active: number; cap: number }[];
  surfaces: { active: number; outOfSync: number; oldestDaysOutOfSync: number };
  misses: { open: number; repeatRate: number };
  issues: Partial<Record<string, number>>;
  /**
   * Cost per closed step from runs.jsonl (SPEC-0022, REQ-413). `metricsSnapshot` never sets it;
   * `brain metrics` adds it only when the run record has an ended run.
   */
  runs?: RunCosts;
}

/** A snapshot of the ledger's health, for the weekly review and for tracking over time. */
export function metricsSnapshot(ledger: Ledger, today: string = todayIso()): MetricsSnapshot {
  const records: Partial<Record<RecordType, number>> = {};
  for (const t of RECORD_TYPES) {
    const n = ledger.records.filter((r) => r.type === t).length;
    if (n > 0) records[t] = n;
  }
  const work = ledger.records.filter((r) => r.data.type === 'work_item');
  const open = work.filter((r) => isLive(r));
  const overdue = open.filter((r) => r.data.type === 'work_item' && r.data.due < today);
  const activeBy = new Map<string, number>();
  for (const r of work) {
    if (r.data.status !== 'active') continue;
    const person = resolveOwner(ledger, r.data.owner) ?? r.data.owner;
    activeBy.set(person, (activeBy.get(person) ?? 0) + 1);
  }
  const surfaces = ledger.records.filter(isSurface).filter((r) => r.data.status === 'active');
  const days = surfaces.map((s) => {
    const stale = staleCites(ledger, s);
    return stale.length === 0 ? -1 : daysOutOfSync(stale, today);
  });
  const issues: Partial<Record<string, number>> = {};
  for (const issue of checkLedger(ledger, today))
    issues[issue.gate] = (issues[issue.gate] ?? 0) + 1;
  const repeats = repeatReport(ledger);
  return {
    date: today,
    records,
    work: {
      open: open.length,
      active: work.filter((r) => r.data.status === 'active').length,
      overdue: overdue.length,
      overdueIds: overdue.map((r) => r.id),
    },
    wip: [...activeBy.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([person, active]) => ({ person, active, cap: wipCapFor(ledger, person) })),
    surfaces: {
      active: surfaces.length,
      outOfSync: days.filter((d) => d >= 0).length,
      oldestDaysOutOfSync: Math.max(0, ...days),
    },
    misses: {
      open: ledger.records.filter((r) => r.data.type === 'miss' && r.data.status === 'open').length,
      repeatRate: Math.round(repeats.rate * 1000) / 1000,
    },
    issues,
  };
}

/** Append one snapshot to the ledger's metrics file. */
export async function recordMetrics(root: string, snapshot: MetricsSnapshot): Promise<string> {
  let existing = '';
  try {
    existing = await readFile(join(root, METRICS_FILE), 'utf8');
  } catch {
    existing = '';
  }
  const line = `${JSON.stringify(snapshot)}\n`;
  const content =
    existing.length === 0 || existing.endsWith('\n') ? existing + line : `${existing}\n${line}`;
  try {
    await writeLedgerFile(root, METRICS_FILE, content, 'replace');
  } catch (error) {
    if (error instanceof LedgerPathError) throw new GateError(error.message);
    throw error;
  }
  return METRICS_FILE;
}

/**
 * Every recorded snapshot, oldest first. Lines that do not parse, and lines that parse to
 * something other than a plain object (`null`, a number, an array), are skipped.
 */
export async function metricsHistory(root: string): Promise<MetricsSnapshot[]> {
  let text = '';
  try {
    text = await readFile(join(root, METRICS_FILE), 'utf8');
  } catch {
    return [];
  }
  const out: MetricsSnapshot[] = [];
  for (const line of text.split('\n')) {
    if (line.trim().length === 0) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        out.push(parsed as MetricsSnapshot);
      }
    } catch {
      // A damaged line is skipped, not fatal: the file is append-only history.
    }
  }
  return out;
}
