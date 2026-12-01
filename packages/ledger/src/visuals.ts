// The numbers behind the workspace charts and the status page (SPEC-0026, REQ-483 to REQ-485):
// a goal and milestone timeline, project progress, fact freshness and a fact's dependency graph.
// Pure functions over loaded records: no file, no network, no write.
import { addDays } from './agenda.js';
import { checkLedger, daysBetween, resolveOwner } from './gates.js';
import { factFreshLimit, lastConfirmed, surfaceFreshLimit } from './freshness.js';
import { dependentsIndex, LINEAGE_MAX_NODES } from './lineage.js';
import { projectProgress, type StepRow } from './project.js';
import type { Fact, Goal, Surface, WorkItem } from './schemas.js';
import type { Issue, Ledger, LedgerRecord } from './store.js';

function isGoal(r: LedgerRecord): r is LedgerRecord<Goal> {
  return r.data.type === 'goal';
}
function isWorkItem(r: LedgerRecord): r is LedgerRecord<WorkItem> {
  return r.data.type === 'work_item';
}
function isFact(r: LedgerRecord): r is LedgerRecord<Fact> {
  return r.data.type === 'fact';
}
function isSurface(r: LedgerRecord): r is LedgerRecord<Surface> {
  return r.data.type === 'surface';
}
const byId = (a: { id: string }, b: { id: string }): number => a.id.localeCompare(b.id);

// ---------- goals and milestones (REQ-483) ----------

export type MilestoneState = 'done' | 'late' | 'open' | 'proposed' | 'stopped';

export interface TimelineMilestone {
  id: string;
  title: string;
  due: string;
  status: string;
  state: MilestoneState;
  owner: string;
}

export interface TimelineGoal {
  id: string;
  title: string;
  owner: string;
  metric: string;
  created: string;
  target_date: string;
  review_date: string;
  /** Days from today to the target date; negative when it has passed. */
  daysLeft: number;
  milestones: TimelineMilestone[];
}

export interface GoalTimeline {
  today: string;
  start: string;
  end: string;
  goals: TimelineGoal[];
}

/** How a milestone stands on a date. */
export function milestoneState(item: WorkItem, today: string): MilestoneState {
  if (item.status === 'done') return 'done';
  if (item.status === 'stopped') return 'stopped';
  if (item.due < today) return 'late';
  if (item.status === 'proposed' || item.status === 'triage') return 'proposed';
  return 'open';
}

/** The milestones of one goal, by due date then id. */
export function milestonesOf(ledger: Ledger, goalId: string): LedgerRecord<WorkItem>[] {
  return ledger.records
    .filter(isWorkItem)
    .filter((r) => r.data.kind === 'milestone' && r.data.goal === goalId)
    .sort((a, b) => a.data.due.localeCompare(b.data.due) || a.id.localeCompare(b.id));
}

/** Active goals with their milestones, and the date range a timeline needs (REQ-483). */
export function goalTimeline(ledger: Ledger, today: string): GoalTimeline {
  const goals = ledger.records
    .filter(isGoal)
    .filter((r) => r.data.status === 'active')
    .sort(byId)
    .map((g): TimelineGoal => ({
      id: g.id,
      title: g.data.title,
      owner: g.data.owner,
      metric: g.data.metric,
      created: g.data.created,
      target_date: g.data.target_date,
      review_date: g.data.review_date,
      daysLeft: daysBetween(today, g.data.target_date),
      milestones: milestonesOf(ledger, g.id).map((m) => ({
        id: m.id,
        title: m.data.title,
        due: m.data.due,
        status: m.data.status,
        state: milestoneState(m.data, today),
        owner: m.data.owner,
      })),
    }));
  const floor = addDays(today, -30);
  const created = goals.map((g) => g.created).sort()[0];
  const start = created !== undefined && created > floor ? created : floor;
  const dates = [
    today,
    ...goals.flatMap((g) => [g.target_date, g.review_date, ...g.milestones.map((m) => m.due)]),
  ].sort();
  const latest = dates.at(-1) ?? today;
  const earliest = dates[0] ?? today;
  return {
    today,
    start: earliest < start ? earliest : start,
    end: latest > today ? latest : addDays(today, 30),
    goals,
  };
}

// ---------- projects (REQ-484) ----------

export type StepState = 'done' | 'waiting' | 'open' | 'blocked' | 'stopped';
export type StepVerdict = 'pass' | 'fail' | 'none';

export interface ExitClock {
  state: 'on_track' | 'due_soon' | 'overdue' | 'none';
  /** Days to the review date, or days past it when overdue. */
  days: number;
  text: string;
}

export interface SummaryStep {
  id: string;
  step?: number;
  title: string;
  status: string;
  owner: string;
  state: StepState;
  verdict: StepVerdict;
  reported: boolean;
}

export interface ProjectSummary {
  id: string;
  title: string;
  owner: string;
  person: string;
  status: string;
  due: string;
  review_date?: string;
  exit?: string;
  goal?: string;
  clock: ExitClock;
  counts: Record<StepState, number>;
  total: number;
  steps: SummaryStep[];
}

/** Days within which a review date counts as due soon. */
export const EXIT_DUE_SOON_DAYS = 7;

/** The exit clock in words: On track, Due in N days, or OVERDUE by N days (REQ-484). */
export function exitClock(reviewDate: string | undefined, today: string): ExitClock {
  if (reviewDate === undefined) return { state: 'none', days: 0, text: 'No review date' };
  const days = daysBetween(today, reviewDate);
  if (days < 0) return { state: 'overdue', days: -days, text: `OVERDUE by ${String(-days)} days` };
  if (days <= EXIT_DUE_SOON_DAYS) {
    return {
      state: 'due_soon',
      days,
      text: days === 0 ? 'Due today' : `Due in ${String(days)} days`,
    };
  }
  return { state: 'on_track', days, text: 'On track' };
}

/** One step's state, in this order: done, stopped, waiting, blocked or sent back, open. */
export function stepState(row: StepRow): StepState {
  if (row.status === 'done') return 'done';
  if (row.status === 'stopped') return 'stopped';
  if (row.waiting) return 'waiting';
  if (row.status === 'blocked' || row.sentBack) return 'blocked';
  return 'open';
}

/** Open projects (not done or stopped) with step counts and the exit clock (REQ-484). */
export function projectSummaries(ledger: Ledger, today: string): ProjectSummary[] {
  return ledger.records
    .filter(isWorkItem)
    .filter((r) => r.data.kind === 'project' && !['done', 'stopped'].includes(r.data.status))
    .sort(byId)
    .map((r) => projectSummary(ledger, r, today));
}

export function projectSummary(
  ledger: Ledger,
  record: LedgerRecord<WorkItem>,
  today: string,
): ProjectSummary {
  const progress = projectProgress(ledger, record.id);
  const steps = progress.steps.map((s): SummaryStep => ({
    id: s.id,
    ...(s.step !== undefined ? { step: s.step } : {}),
    title: s.title,
    status: s.status,
    owner: s.owner,
    state: stepState(s),
    verdict: s.verified ? 'pass' : s.sentBack ? 'fail' : 'none',
    reported: s.waiting || s.verified || s.sentBack,
  }));
  const counts: Record<StepState, number> = {
    done: 0,
    waiting: 0,
    open: 0,
    blocked: 0,
    stopped: 0,
  };
  for (const s of steps) counts[s.state] += 1;
  const d = record.data;
  return {
    id: record.id,
    title: d.title,
    owner: d.owner,
    person: resolveOwner(ledger, d.owner) ?? d.owner,
    status: d.status,
    due: d.due,
    ...(d.review_date !== undefined ? { review_date: d.review_date } : {}),
    ...(d.exit !== undefined ? { exit: d.exit } : {}),
    ...(d.goal !== undefined ? { goal: d.goal } : {}),
    clock: exitClock(d.review_date, today),
    counts,
    total: steps.length,
    steps,
  };
}

// ---------- freshness (REQ-485) ----------

export type FreshBucket = 'out_of_sync' | 'stale' | 'due_soon' | 'fresh';
export const FRESH_BUCKETS: readonly FreshBucket[] = ['out_of_sync', 'stale', 'due_soon', 'fresh'];
export const FRESH_BUCKET_LABELS: Readonly<Record<FreshBucket, string>> = {
  out_of_sync: 'Out of sync',
  stale: 'Stale',
  due_soon: 'Due within 7 days',
  fresh: 'Fresh',
};

/** Days left under which a fresh record counts as due soon. */
export const FRESH_DUE_SOON_DAYS = 7;

export interface FreshTile {
  id: string;
  type: 'fact' | 'surface';
  title: string;
  /** The fact's subject, or `surface`. */
  group: string;
  owner: string;
  updated: string;
  verified?: string;
  lastConfirmed: string;
  ageDays: number;
  limitDays: number;
  /** Days until it goes stale; negative when it already is. */
  daysLeft: number;
  bucket: FreshBucket;
  /** G6 or G7 when the record fails that gate. */
  gates: string[];
  /** The badge word: G6, G7, Stale, Due or OK. */
  badge: string;
}

export interface FreshnessMap {
  today: string;
  counts: Record<FreshBucket, number>;
  tiles: FreshTile[];
}

function syncGates(issues: readonly Issue[], id: string): string[] {
  return [
    ...new Set(
      issues.filter((i) => i.id === id && (i.gate === 'G6' || i.gate === 'G7')).map((i) => i.gate),
    ),
  ].sort();
}

/** Every current fact and active surface in one of four buckets (REQ-485). */
export function freshnessMap(ledger: Ledger, today: string): FreshnessMap {
  const issues = checkLedger(ledger, today);
  const tiles: FreshTile[] = [];
  const tile = (
    record: LedgerRecord,
    base: Omit<FreshTile, 'bucket' | 'badge' | 'gates' | 'ageDays' | 'daysLeft'>,
  ): FreshTile => {
    const gates = syncGates(issues, record.id);
    const ageDays = daysBetween(base.lastConfirmed, today);
    const daysLeft = base.limitDays - ageDays;
    const bucket: FreshBucket =
      gates.length > 0
        ? 'out_of_sync'
        : daysLeft < 0
          ? 'stale'
          : daysLeft <= FRESH_DUE_SOON_DAYS
            ? 'due_soon'
            : 'fresh';
    const badge =
      bucket === 'out_of_sync'
        ? gates.join(' ')
        : bucket === 'stale'
          ? 'Stale'
          : bucket === 'due_soon'
            ? 'Due'
            : 'OK';
    return { ...base, gates, ageDays, daysLeft, bucket, badge };
  };
  for (const r of ledger.records) {
    if (isFact(r) && r.data.status === 'current') {
      tiles.push(
        tile(r, {
          id: r.id,
          type: 'fact',
          title: r.data.title,
          group: r.data.subject ?? 'other',
          owner: r.data.owner,
          updated: r.data.updated,
          ...(r.data.verified !== undefined ? { verified: r.data.verified } : {}),
          lastConfirmed: lastConfirmed(r.data),
          limitDays: factFreshLimit(r.data),
        }),
      );
    } else if (isSurface(r) && r.data.status === 'active') {
      tiles.push(
        tile(r, {
          id: r.id,
          type: 'surface',
          title: r.data.title,
          group: 'surface',
          owner: r.data.owner,
          updated: r.data.updated,
          verified: r.data.verified,
          lastConfirmed: r.data.verified,
          limitDays: surfaceFreshLimit(ledger, r.data),
        }),
      );
    }
  }
  tiles.sort(
    (a, b) =>
      FRESH_BUCKETS.indexOf(a.bucket) - FRESH_BUCKETS.indexOf(b.bucket) ||
      a.daysLeft - b.daysLeft ||
      a.id.localeCompare(b.id),
  );
  const counts: Record<FreshBucket, number> = { out_of_sync: 0, stale: 0, due_soon: 0, fresh: 0 };
  for (const t of tiles) counts[t.bucket] += 1;
  return { today, counts, tiles };
}

// ---------- a fact's dependency graph (REQ-485) ----------

/** How many links up and down the graph follows, and how many nodes it draws. */
export const GRAPH_MAX_DEPTH = 3;
export const GRAPH_MAX_NODES = 30;

export interface GraphNode {
  id: string;
  type: 'fact' | 'surface' | 'missing';
  title: string;
  status: string;
  /** Column: negative upstream, 0 the fact, positive downstream; surfaces after the last fact. */
  layer: number;
  /** OK, G6, G7, Stale, Retired or Missing. */
  badge: string;
}

export interface GraphEdge {
  from: string;
  to: string;
  kind: 'depends_on' | 'cites';
}

export interface FactGraph {
  id: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** Records reachable within the depth limit that were left out by the node cap. */
  overflow: number;
  /** The walk went deeper than GRAPH_MAX_DEPTH, so more records exist beyond it. */
  deeper: boolean;
}

/** A fact's upstream facts, downstream facts and citing surfaces, laid out in columns. */
export function factGraph(ledger: Ledger, id: string, today: string): FactGraph | undefined {
  const root = ledger.records.find((r) => r.id === id);
  if (root === undefined || !isFact(root)) return undefined;
  const issues = checkLedger(ledger, today);
  const records = new Map(ledger.records.map((r) => [r.id, r]));
  const dependents = dependentsIndex(ledger);
  const badgeOf = (r: LedgerRecord | undefined): string => {
    if (r === undefined) return 'Missing';
    if (r.data.status === 'retired') return 'Retired';
    const gates = syncGates(issues, r.id);
    if (gates.length > 0) return gates.join(' ');
    if (isFact(r)) {
      return daysBetween(lastConfirmed(r.data), today) > factFreshLimit(r.data) ? 'Stale' : 'OK';
    }
    if (isSurface(r)) {
      return daysBetween(r.data.verified, today) > surfaceFreshLimit(ledger, r.data)
        ? 'Stale'
        : 'OK';
    }
    return 'OK';
  };
  const candidates: GraphNode[] = [];
  const layerOf = new Map<string, number>([[id, 0]]);
  const add = (nodeId: string, layer: number): void => {
    const r = records.get(nodeId);
    candidates.push({
      id: nodeId,
      type: r === undefined ? 'missing' : isSurface(r) ? 'surface' : isFact(r) ? 'fact' : 'missing',
      title: r?.data.title ?? 'not found',
      status: r?.data.status ?? 'missing',
      layer,
      badge: badgeOf(r),
    });
  };
  add(id, 0);
  let deeper = false;
  // Upstream: breadth first along depends_on.
  let frontier = [id];
  for (let depth = 1; frontier.length > 0; depth += 1) {
    const next: string[] = [];
    for (const f of frontier) {
      const r = records.get(f);
      for (const dep of r !== undefined && isFact(r) ? (r.data.depends_on ?? []) : []) {
        if (layerOf.has(dep)) continue;
        if (depth > GRAPH_MAX_DEPTH) {
          deeper = true;
          continue;
        }
        layerOf.set(dep, -depth);
        add(dep, -depth);
        next.push(dep);
      }
    }
    if (layerOf.size > LINEAGE_MAX_NODES) break;
    frontier = next;
  }
  // Downstream: breadth first along the dependents index.
  const downstream: string[] = [id];
  frontier = [id];
  let lastLayer = 0;
  for (let depth = 1; frontier.length > 0; depth += 1) {
    const next: string[] = [];
    for (const f of frontier) {
      for (const dep of dependents.get(f) ?? []) {
        if (layerOf.has(dep.id)) continue;
        if (depth > GRAPH_MAX_DEPTH) {
          deeper = true;
          continue;
        }
        layerOf.set(dep.id, depth);
        add(dep.id, depth);
        lastLayer = Math.max(lastLayer, depth);
        next.push(dep.id);
        downstream.push(dep.id);
      }
    }
    if (layerOf.size > LINEAGE_MAX_NODES) break;
    frontier = next;
  }
  // Surfaces that cite the fact or a downstream fact, in one column after the last fact.
  const surfaces = ledger.records
    .filter(isSurface)
    .filter((s) => s.data.status === 'active' && s.data.cites.some((c) => downstream.includes(c)))
    .sort(byId);
  for (const s of surfaces) add(s.id, lastLayer + 1);

  // The node cap keeps the fact and the nearest records first.
  const order = [...candidates].sort(
    (a, b) =>
      (a.id === id ? -1 : 0) - (b.id === id ? -1 : 0) ||
      (a.type === 'surface' ? 1 : 0) - (b.type === 'surface' ? 1 : 0) ||
      Math.abs(a.layer) - Math.abs(b.layer) ||
      a.id.localeCompare(b.id),
  );
  const shown = order.slice(0, GRAPH_MAX_NODES);
  const ids = new Set(shown.map((n) => n.id));
  const edges: GraphEdge[] = [];
  for (const n of shown) {
    const r = records.get(n.id);
    if (r !== undefined && isFact(r)) {
      for (const dep of r.data.depends_on ?? []) {
        if (ids.has(dep)) edges.push({ from: dep, to: n.id, kind: 'depends_on' });
      }
    }
    if (r !== undefined && isSurface(r)) {
      for (const c of r.data.cites) {
        if (ids.has(c)) edges.push({ from: c, to: n.id, kind: 'cites' });
      }
    }
  }
  const nodes = shown.sort((a, b) => a.layer - b.layer || a.id.localeCompare(b.id));
  return { id, nodes, edges, overflow: candidates.length - shown.length, deeper };
}
