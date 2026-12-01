// Fact lineage (SPEC-0024): the facts and surfaces downstream of a fact, and the read-only trace
// of one fact's sources, upstream facts and downstream records. Every walk visits a record once,
// ends on a hand-written cycle and stops after LINEAGE_MAX_NODES records with `truncated`. This
// module reads loaded records only: no file, no network (REQ-460).
import {
  checkedOn,
  daysOutOfSync,
  resolveOwner,
  staleCites,
  staleDeps,
  type StaleCite,
  type StaleDep,
} from './gates.js';
import type { Fact, SourceHop, Surface } from './schemas.js';
import type { Ledger, LedgerRecord } from './store.js';

/** The most records one walk visits before it stops and reports `truncated` (REQ-457, REQ-458). */
export const LINEAGE_MAX_NODES = 500;

function isFact(record: LedgerRecord): record is LedgerRecord<Fact> {
  return record.data.type === 'fact';
}

function isSurface(record: LedgerRecord): record is LedgerRecord<Surface> {
  return record.data.type === 'surface';
}

/** Current facts by the id of each fact they depend on, each list in id order. */
export function dependentsIndex(ledger: Ledger): Map<string, LedgerRecord<Fact>[]> {
  const out = new Map<string, LedgerRecord<Fact>[]>();
  const facts = ledger.records
    .filter(isFact)
    .filter((r) => r.data.status === 'current')
    .sort((a, b) => a.id.localeCompare(b.id));
  for (const fact of facts) {
    for (const dep of new Set(fact.data.depends_on ?? [])) {
      out.set(dep, [...(out.get(dep) ?? []), fact]);
    }
  }
  return out;
}

/** Active surfaces by the id of each fact they cite, each list in id order. */
function citersIndex(ledger: Ledger): Map<string, LedgerRecord<Surface>[]> {
  const out = new Map<string, LedgerRecord<Surface>[]>();
  const surfaces = ledger.records
    .filter(isSurface)
    .filter((r) => r.data.status === 'active')
    .sort((a, b) => a.id.localeCompare(b.id));
  for (const surface of surfaces) {
    for (const id of new Set(surface.data.cites)) out.set(id, [...(out.get(id) ?? []), surface]);
  }
  return out;
}

/** One current fact that depends on the changed fact, directly or through other facts. */
export interface DependentRow {
  id: string;
  file: string;
  title: string;
  value?: string;
  owner: string;
  /** The person behind the owner (the role holder for a role owner). */
  person: string;
  /** True when the fact lists the changed fact in its own `depends_on`. */
  direct: boolean;
  /** The facts between the changed fact and this one, nearest first; empty when direct. */
  via: string[];
  /** Whether the fact passes G7 against all of its own upstream facts. */
  inSync: boolean;
  daysOutOfSync: number;
  stale: StaleDep[];
}

/** One active surface citing a dependent fact (and not the changed fact itself). */
export interface DownstreamSurfaceRow {
  id: string;
  file: string;
  location: string;
  owner: string;
  person: string;
  /** The dependent facts between the changed fact and this surface, nearest first. */
  via: string[];
  /** Whether the surface passes G6. */
  inSync: boolean;
  daysOutOfSync: number;
  stale: StaleCite[];
  template?: string;
  output?: string;
}

export interface Downstream {
  dependents: DependentRow[];
  downstreamSurfaces: DownstreamSurfaceRow[];
  /** True when the walk stopped at LINEAGE_MAX_NODES facts. */
  truncated: boolean;
}

/**
 * Every current fact downstream of `factId` through `depends_on`, nearest first (breadth first, so
 * a diamond lists each fact once by its shortest path), and every active surface citing one of
 * them that does not cite `factId` itself (REQ-457). Retired facts are skipped, not walked through.
 */
export function downstreamOf(ledger: Ledger, factId: string, today: string): Downstream {
  const dependents = dependentsIndex(ledger);
  const citers = citersIndex(ledger);
  const rows: DependentRow[] = [];
  const seen = new Set<string>([factId]);
  const queue: { id: string; via: string[] }[] = [{ id: factId, via: [] }];
  let truncated = false;
  // A for-of over an array also visits what is pushed to it during the loop.
  walk: for (const at of queue) {
    for (const fact of dependents.get(at.id) ?? []) {
      if (seen.has(fact.id)) continue;
      if (rows.length >= LINEAGE_MAX_NODES) {
        truncated = true;
        break walk;
      }
      seen.add(fact.id);
      const via = at.id === factId ? [] : [...at.via, at.id];
      const stale = staleDeps(ledger, fact);
      rows.push({
        id: fact.id,
        file: fact.file,
        title: fact.data.title,
        ...(fact.data.value !== undefined ? { value: fact.data.value } : {}),
        owner: fact.data.owner,
        person: resolveOwner(ledger, fact.data.owner) ?? fact.data.owner,
        direct: at.id === factId,
        via,
        inSync: stale.length === 0,
        daysOutOfSync: daysOutOfSync(stale, today),
        stale,
      });
      queue.push({ id: fact.id, via });
    }
  }
  const direct = new Set((citers.get(factId) ?? []).map((s) => s.id));
  const surfaceSeen = new Set<string>();
  const downstreamSurfaces: DownstreamSurfaceRow[] = [];
  for (const row of rows) {
    for (const surface of citers.get(row.id) ?? []) {
      if (direct.has(surface.id) || surfaceSeen.has(surface.id)) continue;
      surfaceSeen.add(surface.id);
      const stale = staleCites(ledger, surface);
      downstreamSurfaces.push({
        id: surface.id,
        file: surface.file,
        location: surface.data.location,
        owner: surface.data.owner,
        person: resolveOwner(ledger, surface.data.owner) ?? surface.data.owner,
        via: [...row.via, row.id],
        inSync: stale.length === 0,
        daysOutOfSync: daysOutOfSync(stale, today),
        stale,
        ...(surface.data.template !== undefined ? { template: surface.data.template } : {}),
        ...(surface.data.output !== undefined ? { output: surface.data.output } : {}),
      });
    }
  }
  return { dependents: rows, downstreamSurfaces, truncated };
}

/** One upstream link in a trace: the fact a parent depends on, and whether the link is in sync. */
export interface TraceUpNode {
  id: string;
  /** False when the id names no record or a record that is not a fact (a `link` problem). */
  exists: boolean;
  title?: string;
  value?: string;
  status?: string;
  owner?: string;
  updated?: string;
  /** Whether the parent passes G7 for this link. */
  inSync: boolean;
  /** `shown`: already listed higher in the tree; `cycle`: the link loops back. Not expanded. */
  repeat?: 'shown' | 'cycle';
  upstream: TraceUpNode[];
}

export interface TraceSurface {
  id: string;
  location: string;
  owner: string;
  verified: string;
  rendered?: string;
  /** Whether the surface passes G6. */
  inSync: boolean;
}

export interface TraceDownNode {
  id: string;
  title: string;
  value?: string;
  owner: string;
  status: string;
  /** Whether this fact passes G7. */
  inSync: boolean;
  /** `shown`: already listed higher in the tree. Not expanded. */
  repeat?: 'shown';
  surfaces: TraceSurface[];
  downstream: TraceDownNode[];
}

export interface Trace {
  fact: {
    id: string;
    file: string;
    title: string;
    value?: string;
    grade: string;
    status: string;
    owner: string;
    updated: string;
    verified?: string;
    /** The later of `updated` and `verified`, the date G7 compares against. */
    checked: string;
    source: string;
    source_date: string;
    sources?: SourceHop[];
  };
  /** Whether the fact passes G7 (always true for a retired fact, which G7 skips). */
  inSync: boolean;
  stale: StaleDep[];
  upstream: TraceUpNode[];
  /** Active surfaces citing the fact itself. */
  surfaces: TraceSurface[];
  downstream: TraceDownNode[];
  truncated: boolean;
}

function traceSurface(ledger: Ledger, surface: LedgerRecord<Surface>): TraceSurface {
  return {
    id: surface.id,
    location: surface.data.location,
    owner: surface.data.owner,
    verified: surface.data.verified,
    ...(surface.data.rendered !== undefined ? { rendered: surface.data.rendered } : {}),
    inSync: staleCites(ledger, surface).length === 0,
  };
}

/**
 * The lineage of one fact (SPEC-0024, REQ-458): its summary and sources, the tree of facts it
 * depends on with the sync state of each link, and the tree of current facts that depend on it
 * with the active surfaces citing each. Returns undefined when `id` is not a loaded fact.
 */
export function traceFact(ledger: Ledger, id: string): Trace | undefined {
  const byId = new Map(ledger.records.map((r) => [r.id, r]));
  const record = byId.get(id);
  if (record === undefined || !isFact(record)) return undefined;
  let count = 0;
  let truncated = false;
  const budget = (): boolean => {
    if (count >= LINEAGE_MAX_NODES) {
      truncated = true;
      return false;
    }
    count++;
    return true;
  };

  const upShown = new Set<string>([id]);
  const up = (fact: LedgerRecord<Fact>, ancestors: ReadonlySet<string>): TraceUpNode[] => {
    const stale = new Set(staleDeps(ledger, fact).map((s) => s.fact));
    const out: TraceUpNode[] = [];
    for (const dep of fact.data.depends_on ?? []) {
      if (!budget()) break;
      const target = byId.get(dep);
      if (target === undefined || !isFact(target)) {
        out.push({ id: dep, exists: false, inSync: false, upstream: [] });
        continue;
      }
      const node: TraceUpNode = {
        id: dep,
        exists: true,
        title: target.data.title,
        ...(target.data.value !== undefined ? { value: target.data.value } : {}),
        status: target.data.status,
        owner: target.data.owner,
        updated: target.data.updated,
        inSync: fact.data.status === 'retired' || !stale.has(dep),
        upstream: [],
      };
      if (ancestors.has(dep)) node.repeat = 'cycle';
      else if (upShown.has(dep)) node.repeat = 'shown';
      else {
        upShown.add(dep);
        node.upstream = up(target, new Set([...ancestors, dep]));
      }
      out.push(node);
    }
    return out;
  };

  const dependents = dependentsIndex(ledger);
  const citers = citersIndex(ledger);
  const downShown = new Set<string>([id]);
  const down = (factId: string): TraceDownNode[] => {
    const out: TraceDownNode[] = [];
    for (const fact of dependents.get(factId) ?? []) {
      if (!budget()) break;
      const node: TraceDownNode = {
        id: fact.id,
        title: fact.data.title,
        ...(fact.data.value !== undefined ? { value: fact.data.value } : {}),
        owner: fact.data.owner,
        status: fact.data.status,
        inSync: staleDeps(ledger, fact).length === 0,
        surfaces: [],
        downstream: [],
      };
      if (downShown.has(fact.id)) node.repeat = 'shown';
      else {
        downShown.add(fact.id);
        node.surfaces = (citers.get(fact.id) ?? []).map((s) => traceSurface(ledger, s));
        node.downstream = down(fact.id);
      }
      out.push(node);
    }
    return out;
  };

  const data = record.data;
  const stale = data.status === 'current' ? staleDeps(ledger, record) : [];
  return {
    fact: {
      id: record.id,
      file: record.file,
      title: data.title,
      ...(data.value !== undefined ? { value: data.value } : {}),
      grade: data.grade,
      status: data.status,
      owner: data.owner,
      updated: data.updated,
      ...(data.verified !== undefined ? { verified: data.verified } : {}),
      checked: checkedOn(data),
      source: data.source,
      source_date: data.source_date,
      ...(data.sources !== undefined ? { sources: data.sources } : {}),
    },
    inSync: stale.length === 0,
    stale,
    upstream: up(record, new Set([id])),
    surfaces: (citers.get(id) ?? []).map((s) => traceSurface(ledger, s)),
    downstream: down(id),
    truncated,
  };
}
