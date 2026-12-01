import { createHash } from 'node:crypto';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import {
  PROOF_CHECKER,
  ROLE_PREFIX,
  TERMINAL_STATUSES,
  type Fact,
  type RecordType,
  type Surface,
  type WorkItem,
} from './schemas.js';
import { checkerProof, checkSteps, hasProofChecker, STARTED_STATUSES } from './steps.js';
import { CONFIG_FILE, type Issue, type Ledger, type LedgerRecord } from './store.js';

export const GATE_NAMES = {
  G1: 'one owner',
  G2: 'spec first',
  G3: 'WIP cap',
  G4: 'fix in place',
  G5: 'no orphans',
  G6: 'in sync',
  G7: 'upstream in sync',
  schema: 'schema',
  link: 'broken link',
  config: 'config',
  step: 'project step',
  proof: 'checker proof',
  fresh: 'freshness',
  clock: 'exit clock',
  scope: 'scope lock',
  render: 'render',
} as const;

function isWorkItem(record: LedgerRecord): record is LedgerRecord<WorkItem> {
  return record.type === 'work_item';
}

/**
 * The person behind an owner or checker: the handle itself, or the holder of a `role:<name>`.
 * Undefined when the role is not in config.
 */
export function resolveOwner(ledger: Ledger, ref: string): string | undefined {
  if (!ref.startsWith(ROLE_PREFIX)) return ref;
  const name = ref.slice(ROLE_PREFIX.length);
  return ledger.config?.roles?.find((r) => r.name === name)?.holder;
}

/** True when a record's status means it is still live and needs a present owner. */
export function isLive(record: LedgerRecord): boolean {
  return !TERMINAL_STATUSES.has(record.data.status);
}

/** The WIP cap for an owner: their own cap from config, else the default cap. */
export function wipCapFor(ledger: Ledger, owner: string): number {
  const entry = ledger.config?.owners.find((o) => o.handle === owner);
  return entry?.wip_cap ?? ledger.config?.default_wip_cap ?? 3;
}

/** Checker mode is for a team of one or two: at most this many owners with no `left` date (REQ-289). */
export const PROOF_MAX_PEOPLE = 2;

/** Whether checker mode is on, the decision it names, and why it is not (SPEC-0018, REQ-289). */
export interface CheckerModeState {
  on: boolean;
  /** The decision id `checker_mode.decision` names, when the key is present. */
  decision?: string;
  /** One `config` problem per failed condition. Empty when the key is absent or the mode is on. */
  problems: Issue[];
}

/**
 * Checker mode (SPEC-0018, REQ-289). It is on only when `checker_mode.decision` in config names a
 * decision record with status `accepted` and `gate_change: checker_mode`, at most two owners have
 * no `left` date, and no owner's handle is `proof`. Each failed condition is one `config` problem
 * and the mode counts as off. Nothing but config and that decision turns it on.
 */
export function checkerMode(ledger: Ledger): CheckerModeState {
  const setting = ledger.config?.checker_mode;
  if (!ledger.config || setting === undefined) return { on: false, problems: [] };
  const { decision } = setting;
  const problems: string[] = [];
  const record = ledger.records.find((r) => r.id === decision);
  if (record === undefined) {
    problems.push(`checker_mode names ${decision}, which does not exist`);
  } else if (record.data.type !== 'decision') {
    problems.push(`checker_mode names ${decision}, which is a ${record.type}, not a decision`);
  } else {
    if (record.data.status !== 'accepted') {
      problems.push(
        `checker_mode names ${decision}, which is ${record.data.status}; a person accepts it first`,
      );
    }
    if (record.data.gate_change !== 'checker_mode') {
      problems.push(
        `checker_mode names ${decision}, which does not carry gate_change: checker_mode`,
      );
    }
  }
  const present = ledger.config.owners.filter((o) => o.left === undefined);
  if (present.length > PROOF_MAX_PEOPLE) {
    problems.push(
      `checker mode is for a team of at most ${String(PROOF_MAX_PEOPLE)} people, and ${String(present.length)} owners have no left date; name a second person as checker instead`,
    );
  }
  if (ledger.config.owners.some((o) => o.handle === PROOF_CHECKER)) {
    problems.push(`an owner's handle is ${PROOF_CHECKER}, which is reserved for checker mode`);
  }
  return {
    on: problems.length === 0,
    decision,
    problems: problems.map((message) => ({
      gate: 'config',
      file: CONFIG_FILE,
      message: `${message}; checker mode is off`,
    })),
  };
}

/** G1 one owner: every record has an owner listed in config; checkers are known and not the owner. */
export function checkOneOwner(ledger: Ledger): Issue[] {
  if (!ledger.config) return [];
  const known = new Set(ledger.config.owners.map((o) => o.handle));
  const modeOn = checkerMode(ledger).on;
  const issues: Issue[] = [];
  for (const role of ledger.config.roles ?? []) {
    if (!known.has(role.holder)) {
      issues.push({
        gate: 'G1',
        file: CONFIG_FILE,
        message: `role ${role.name} is held by ${role.holder}, who is not listed in owners`,
      });
    }
  }
  const unknown = (ref: string): string | undefined => {
    if (ref.startsWith(ROLE_PREFIX)) {
      return resolveOwner(ledger, ref) === undefined
        ? `${ref} is not a role listed in ${CONFIG_FILE} roles`
        : undefined;
    }
    return known.has(ref) ? undefined : `${ref} is not listed in ${CONFIG_FILE} owners`;
  };
  for (const record of ledger.records) {
    const { owner } = record.data;
    const ownerProblem =
      modeOn && owner === PROOF_CHECKER
        ? `${PROOF_CHECKER} is the reserved checker value of checker mode; an owner is a person`
        : unknown(owner);
    if (ownerProblem) {
      issues.push({
        gate: 'G1',
        id: record.id,
        file: record.file,
        message: `owner ${ownerProblem}`,
      });
    }
    if (record.data.type === 'review' && record.data.successor !== undefined) {
      // REQ-275: a successor is a person listed in config, and not the review owner.
      const { successor } = record.data;
      if (!known.has(successor)) {
        issues.push({
          gate: 'G1',
          id: record.id,
          file: record.file,
          message: `successor ${successor} is not listed in ${CONFIG_FILE} owners`,
        });
      } else if (successor === (resolveOwner(ledger, owner) ?? owner)) {
        issues.push({
          gate: 'G1',
          id: record.id,
          file: record.file,
          message: `successor ${successor} is the owner; name someone else`,
        });
      }
    }
    if (isWorkItem(record)) {
      const { checker, risk_class: riskClass } = record.data;
      if (checker === PROOF_CHECKER && !known.has(PROOF_CHECKER)) {
        // SPEC-0018, REQ-290: proof stands in for the checker only with the mode on, and never on
        // outward work. One problem per item, never two.
        if (!modeOn) {
          issues.push({
            gate: 'G1',
            id: record.id,
            file: record.file,
            message: `checker ${PROOF_CHECKER} is not listed in ${CONFIG_FILE} owners (checker mode is off)`,
          });
        } else if (riskClass === 'outward') {
          issues.push({
            gate: 'G1',
            id: record.id,
            file: record.file,
            message: `risk_class outward needs a second named person as checker; proof never stands in for outward work`,
          });
        }
        continue;
      }
      const checkerProblem = unknown(checker);
      if (checkerProblem) {
        issues.push({
          gate: 'G1',
          id: record.id,
          file: record.file,
          message: `checker ${checkerProblem}`,
        });
      }
      const ownerPerson = resolveOwner(ledger, owner);
      if (
        riskClass !== 'low' &&
        ownerPerson !== undefined &&
        resolveOwner(ledger, checker) === ownerPerson
      ) {
        issues.push({
          gate: 'G1',
          id: record.id,
          file: record.file,
          message: `risk_class ${riskClass} needs a checker who is not the owner (${ownerPerson})`,
        });
      }
    }
  }
  return issues;
}

/** G2 spec first: an active or done task or project links an approved spec. */
export function checkSpecFirst(ledger: Ledger): Issue[] {
  const issues: Issue[] = [];
  for (const record of ledger.records) {
    if (!isWorkItem(record)) continue;
    const item = record.data;
    if (item.status !== 'active' && item.status !== 'done') continue;
    if (item.kind !== 'task' && item.kind !== 'project') continue;
    if (item.spec === undefined) {
      issues.push({
        gate: 'G2',
        id: record.id,
        file: record.file,
        message: `a ${item.kind} that is ${item.status} must link an approved spec (no spec field)`,
      });
      continue;
    }
    const spec = ledger.records.find((r) => r.id === item.spec);
    if (spec?.type !== 'spec') {
      // A missing spec is reported by the link check; it still fails spec first.
      issues.push({
        gate: 'G2',
        id: record.id,
        file: record.file,
        message: `spec ${item.spec} does not exist, so it cannot be approved`,
      });
      continue;
    }
    if (spec.data.status !== 'approved') {
      issues.push({
        gate: 'G2',
        id: record.id,
        file: record.file,
        message: `spec ${item.spec} is ${spec.data.status}; it must be approved before this ${item.kind} is ${item.status}`,
      });
    }
  }
  return issues;
}

/** G3 WIP cap: active work items per owner stay at or under that owner's cap. */
export function checkWipCap(ledger: Ledger): Issue[] {
  const active = new Map<string, LedgerRecord<WorkItem>[]>();
  for (const record of ledger.records) {
    if (isWorkItem(record) && record.data.status === 'active') {
      const person = resolveOwner(ledger, record.data.owner) ?? record.data.owner;
      const list = active.get(person) ?? [];
      list.push(record);
      active.set(person, list);
    }
  }
  const issues: Issue[] = [];
  for (const [owner, items] of [...active.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const cap = wipCapFor(ledger, owner);
    if (items.length > cap) {
      issues.push({
        gate: 'G3',
        file: CONFIG_FILE,
        message: `${owner} has ${items.length} active work items, over the WIP cap of ${cap}: ${items
          .map((i) => i.id)
          .join(', ')}`,
      });
    }
  }
  return issues;
}

const LINK_FIELDS: readonly { type: RecordType; field: string; target: RecordType }[] = [
  { type: 'work_item', field: 'goal', target: 'goal' },
  { type: 'work_item', field: 'parent', target: 'work_item' },
  { type: 'work_item', field: 'spec', target: 'spec' },
  { type: 'work_item', field: 'scope_decision', target: 'decision' },
  { type: 'spec', field: 'work_item', target: 'work_item' },
  { type: 'decision', field: 'supersedes', target: 'decision' },
  { type: 'miss', field: 'repeat_of', target: 'miss' },
];

/** Every id a record points at must exist and be of the right type. */
export function checkLinks(ledger: Ledger): Issue[] {
  const byId = new Map(ledger.records.map((r) => [r.id, r]));
  const issues: Issue[] = [];
  for (const record of ledger.records) {
    const data = record.data as unknown as Record<string, unknown>;
    for (const link of LINK_FIELDS) {
      if (link.type !== record.type) continue;
      const target = data[link.field];
      if (typeof target !== 'string') continue;
      const found = byId.get(target);
      if (!found) {
        issues.push({
          gate: 'link',
          id: record.id,
          file: record.file,
          message: `${link.field} points at ${target}, which does not exist`,
        });
      } else if (found.type !== link.target) {
        issues.push({
          gate: 'link',
          id: record.id,
          file: record.file,
          message: `${link.field} points at ${target}, which is a ${found.type}, not a ${link.target}`,
        });
      } else if (target === record.id) {
        issues.push({
          gate: 'link',
          id: record.id,
          file: record.file,
          message: `${link.field} points at the record itself`,
        });
      }
    }
    if (record.data.type === 'surface') {
      for (const target of record.data.cites) {
        const found = byId.get(target);
        if (found?.type !== 'fact') {
          issues.push({
            gate: 'link',
            id: record.id,
            file: record.file,
            message: found
              ? `cites ${target}, which is a ${found.type}, not a fact`
              : `cites ${target}, which does not exist`,
          });
        }
      }
    }
    if (record.data.type === 'review') {
      for (const target of record.data.closed) {
        if (!byId.has(target)) {
          issues.push({
            gate: 'link',
            id: record.id,
            file: record.file,
            message: `closed lists ${target}, which does not exist`,
          });
        }
      }
    }
  }
  issues.push(...checkRenderOutputs(ledger));
  issues.push(...checkDependsOn(ledger));
  return issues;
}

/** The longest chain of `depends_on` links allowed, counted in links (SPEC-0024, REQ-452). */
export const MAX_DEPENDS_ON_LINKS = 10;

function isFactRecord(record: LedgerRecord): record is LedgerRecord<Fact> {
  return record.data.type === 'fact';
}

interface Longest {
  len: number;
  next?: string;
}

/**
 * REQ-452: every `depends_on` target exists and is a fact; no cycle of `depends_on` links; no
 * chain longer than 10 links. A cycle or an over-long chain is reported on every fact on it, so
 * `gateChange` refuses whichever write makes it.
 */
function checkDependsOn(ledger: Ledger): Issue[] {
  const byId = new Map(ledger.records.map((r) => [r.id, r]));
  const facts = ledger.records.filter(isFactRecord);
  const issues: Issue[] = [];
  const edges = new Map<string, string[]>();
  for (const record of facts) {
    const good: string[] = [];
    for (const target of record.data.depends_on ?? []) {
      const found = byId.get(target);
      if (found?.type === 'fact') {
        good.push(target);
        continue;
      }
      issues.push({
        gate: 'link',
        id: record.id,
        file: record.file,
        message: found
          ? `depends_on lists ${target}, which is a ${found.type}, not a fact`
          : `depends_on lists ${target}, which does not exist`,
      });
    }
    edges.set(record.id, good.sort());
  }
  const inCycle = cycleMembers(edges);
  for (const record of facts) {
    if (!inCycle.has(record.id)) continue;
    issues.push({
      gate: 'link',
      id: record.id,
      file: record.file,
      message: `depends_on makes a cycle: ${cyclePath(edges, record.id, inCycle).join(' -> ')}; a fact cannot rely on itself`,
    });
  }
  // The longest chain through each fact, counted in links, on the part of the graph with no cycle.
  const dependents = new Map<string, string[]>();
  for (const [id, deps] of edges) {
    if (inCycle.has(id)) continue;
    for (const dep of deps) {
      if (!inCycle.has(dep)) dependents.set(dep, [...(dependents.get(dep) ?? []), id]);
    }
  }
  const down = new Map<string, Longest>();
  const up = new Map<string, Longest>();
  const longest = (
    start: string,
    next: (id: string) => readonly string[],
    memo: Map<string, Longest>,
  ): number => {
    // Iterative post-order walk, so a long hand-written chain cannot overflow the stack.
    const work: { id: string; done: boolean }[] = [{ id: start, done: false }];
    while (work.length > 0) {
      const frame = work.pop();
      if (frame === undefined) break;
      if (memo.has(frame.id) && !frame.done) continue;
      if (!frame.done) {
        memo.set(frame.id, { len: 0 }); // a placeholder; also guards a cycle the check missed
        work.push({ id: frame.id, done: true });
        for (const n of next(frame.id)) if (!memo.has(n)) work.push({ id: n, done: false });
        continue;
      }
      let best: Longest = { len: 0 };
      for (const n of next(frame.id)) {
        const len = (memo.get(n)?.len ?? 0) + 1;
        if (len > best.len) best = { len, next: n };
      }
      memo.set(frame.id, best);
    }
    return memo.get(start)?.len ?? 0;
  };
  const upstream = (id: string): readonly string[] => edges.get(id) ?? [];
  const downstream = (id: string): readonly string[] => dependents.get(id) ?? [];
  for (const record of facts) {
    if (inCycle.has(record.id)) continue;
    const total = longest(record.id, upstream, down) + longest(record.id, downstream, up);
    if (total <= MAX_DEPENDS_ON_LINKS) continue;
    const walk = (memo: Map<string, Longest>): string[] => {
      const out: string[] = [];
      let at = memo.get(record.id)?.next;
      while (at !== undefined && out.length <= total) {
        out.push(at);
        at = memo.get(at)?.next;
      }
      return out;
    };
    const chain = [...walk(up).reverse(), record.id, ...walk(down)];
    issues.push({
      gate: 'link',
      id: record.id,
      file: record.file,
      message: `is on a depends_on chain of ${String(total)} links, over the limit of ${String(MAX_DEPENDS_ON_LINKS)}: ${chain.join(' -> ')}`,
    });
  }
  return issues;
}

/** The ids that sit on a cycle of the graph (Tarjan's strongly connected components). */
function cycleMembers(edges: ReadonlyMap<string, readonly string[]>): Set<string> {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out = new Set<string>();
  let counter = 0;
  const enter = (id: string): void => {
    index.set(id, counter);
    low.set(id, counter++);
    stack.push(id);
    onStack.add(id);
  };
  for (const start of [...edges.keys()].sort()) {
    if (index.has(start)) continue;
    // Iterative depth-first search, so a long hand-written chain cannot overflow the stack.
    const work: { id: string; i: number }[] = [{ id: start, i: 0 }];
    enter(start);
    while (work.length > 0) {
      const frame = work[work.length - 1];
      if (frame === undefined) break;
      const next = edges.get(frame.id) ?? [];
      if (frame.i < next.length) {
        const n = next[frame.i++] ?? '';
        if (!index.has(n)) {
          enter(n);
          work.push({ id: n, i: 0 });
        } else if (onStack.has(n)) {
          low.set(frame.id, Math.min(low.get(frame.id) ?? 0, index.get(n) ?? 0));
        }
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent) low.set(parent.id, Math.min(low.get(parent.id) ?? 0, low.get(frame.id) ?? 0));
      if (low.get(frame.id) === index.get(frame.id)) {
        const component: string[] = [];
        for (;;) {
          const id = stack.pop();
          if (id === undefined) break;
          onStack.delete(id);
          component.push(id);
          if (id === frame.id) break;
        }
        if (component.length > 1) for (const c of component) out.add(c);
      }
    }
  }
  return out;
}

/** The shortest cycle from `start` back to itself among the cycle members, as a list of ids. */
function cyclePath(
  edges: ReadonlyMap<string, readonly string[]>,
  start: string,
  inCycle: ReadonlySet<string>,
): string[] {
  const prev = new Map<string, string>();
  const queue = [start];
  // A for-of over an array also visits what is pushed to it during the loop.
  for (const at of queue) {
    for (const n of edges.get(at) ?? []) {
      if (!inCycle.has(n)) continue;
      if (n === start) {
        const path = [at];
        for (let p = prev.get(at); p !== undefined; p = prev.get(p)) path.push(p);
        return [...path.reverse(), start];
      }
      if (!prev.has(n)) {
        prev.set(n, at);
        queue.push(n);
      }
    }
  }
  return [start, start];
}

/** The folder rendered outputs are written under: the folder that holds the ledger (REQ-339). */
export function renderRootOf(ledgerRoot: string): string {
  return dirname(resolve(ledgerRoot));
}

/** True when `path` is `root` or inside it, compared as written (no file system access). */
export function pathInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/**
 * REQ-331: two active surfaces may not name the same `output` (compared without case), and no
 * active surface may render into the ledger folder.
 */
function checkRenderOutputs(ledger: Ledger): Issue[] {
  const issues: Issue[] = [];
  const ledgerRoot = resolve(ledger.root);
  const base = renderRootOf(ledger.root);
  const seen = new Map<string, string>();
  for (const record of ledger.records) {
    if (record.data.type !== 'surface' || record.data.status !== 'active') continue;
    const output = record.data.output;
    if (output === undefined) continue;
    const key = output.toLowerCase();
    const earlier = seen.get(key);
    if (earlier !== undefined) {
      issues.push({
        gate: 'link',
        id: record.id,
        file: record.file,
        message: `output ${output} is also the output of ${earlier}; each rendered file has one surface`,
      });
    } else {
      seen.set(key, record.id);
    }
    if (pathInside(ledgerRoot.toLowerCase(), resolve(base, output).toLowerCase())) {
      issues.push({
        gate: 'link',
        id: record.id,
        file: record.file,
        message: `output ${output} lies inside the ledger folder; rendered files go outside it`,
      });
    }
  }
  return issues;
}

/** G4 fix in place: a closed miss names the check that now runs where the mistake happens. */
export function checkFixInPlace(ledger: Ledger): Issue[] {
  const issues: Issue[] = [];
  for (const record of ledger.records) {
    if (record.data.type !== 'miss' || record.data.status !== 'closed') continue;
    if (record.data.check === undefined) {
      issues.push({
        gate: 'G4',
        id: record.id,
        file: record.file,
        message:
          'a closed miss must name its check (gate, ci, test or form); a rule_change alone is a note, not a fix',
      });
    }
  }
  return issues;
}

/** G5 no orphans: no live record is owned or checked by someone who has left, and no role is held by them. */
export function checkNoOrphans(ledger: Ledger): Issue[] {
  if (!ledger.config) return [];
  const left = new Map(
    ledger.config.owners.flatMap((o) => (o.left ? [[o.handle, o.left] as const] : [])),
  );
  if (left.size === 0) return [];
  const issues: Issue[] = [];
  for (const role of ledger.config.roles ?? []) {
    const date = left.get(role.holder);
    if (date) {
      issues.push({
        gate: 'G5',
        file: CONFIG_FILE,
        message: `role ${role.name} is held by ${role.holder}, who left on ${date}; give the role a new holder`,
      });
    }
  }
  for (const record of ledger.records) {
    if (!isLive(record)) continue;
    const refs: [string, string][] = [['owner', record.data.owner]];
    // The reserved checker proof (SPEC-0018) is not a person, so it never leaves.
    if (isWorkItem(record) && record.data.checker !== PROOF_CHECKER) {
      refs.push(['checker', record.data.checker]);
    }
    for (const [field, ref] of refs) {
      // A role whose holder left is reported once, on config, above.
      if (ref.startsWith(ROLE_PREFIX)) continue;
      const date = left.get(ref);
      if (date) {
        issues.push({
          gate: 'G5',
          id: record.id,
          file: record.file,
          message: `${field} ${ref} left on ${date} and this ${record.type} is ${record.data.status}; run "brain handoff ${ref} --to <handle>"`,
        });
      }
    }
  }
  return issues;
}

/** Whole days from one YYYY-MM-DD date to a later one. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** One fact a surface is out of sync with, and since when. */
export interface StaleCite {
  fact: string;
  /** The fact's `updated` date, or undefined when the fact is retired. */
  changed?: string;
  retired: boolean;
}

/**
 * The date G6 compares cited facts against: `verified`, or for a rendered surface (one with a
 * `template`) the later of `verified` and `rendered` (SPEC-0020, REQ-332).
 */
export function syncedOn(surface: Surface): string {
  const { verified, rendered, template } = surface;
  return template !== undefined && rendered !== undefined && rendered > verified
    ? rendered
    : verified;
}

/** The fact fields a rendered doc can show; a change to any of them changes the fingerprint. */
const FINGERPRINT_FIELDS = [
  'title',
  'value',
  'source',
  'source_date',
  'updated',
  'verified',
] as const;

/**
 * A short digest of the fact fields a template can use (SPEC-0020, REQ-332, REQ-343). `brain
 * render` writes it beside each fact in the `Rendered` section, so G6 can tell a fact changed
 * later on the same day as the render from one that did not.
 */
export function factFingerprint(fact: Fact): string {
  const fields = FINGERPRINT_FIELDS.map((k) => fact[k] ?? null);
  return createHash('sha256').update(JSON.stringify(fields), 'utf8').digest('hex').slice(0, 16);
}

const RENDERED_HEADING_RE = /^## Rendered (\d{4}-\d{2}-\d{2})[ \t]*$/gm;
const RENDERED_FACT_RE =
  /(FACT-\d{4,}) \(updated (\d{4}-\d{2}-\d{2}), fingerprint ([0-9a-f]{16})\)/g;

/**
 * The last `## Rendered <date>` section of a surface body: its date, the fact ids it names and,
 * for each fact written with one, the fingerprint written then. Undefined when the body has no such section.
 */
export function lastRendered(
  body: string,
): { date: string; named: Set<string>; facts: Map<string, string> } | undefined {
  const text = body.replace(/\r\n?/g, '\n');
  let last: RegExpExecArray | undefined;
  for (const m of text.matchAll(RENDERED_HEADING_RE)) last = m;
  if (last?.[1] === undefined) return undefined;
  const start = last.index + last[0].length;
  const next = text.slice(start).search(/^## /m);
  const section = next === -1 ? text.slice(start) : text.slice(start, start + next);
  const named = new Set([...section.matchAll(/FACT-\d{4,}/g)].map((m) => m[0]));
  const facts = new Map<string, string>();
  for (const m of section.matchAll(RENDERED_FACT_RE)) {
    if (m[1] !== undefined && m[3] !== undefined) facts.set(m[1], m[3]);
  }
  return { date: last[1], named, facts };
}

/**
 * Why a rendered surface's `rendered` date cannot be trusted (SPEC-0020, REQ-332): a date later
 * than today, or no `## Rendered <date>` section for it, as when `rendered` was set by hand.
 * Undefined when there is nothing wrong or the surface has no `rendered` date.
 */
export function renderedProblem(
  surface: LedgerRecord<Surface>,
  today?: string,
): string | undefined {
  const { rendered, template } = surface.data;
  if (template === undefined || rendered === undefined) return undefined;
  if (today !== undefined && rendered > today) {
    return `rendered ${rendered} is later than today (${today}), so G6 cannot trust it`;
  }
  if (lastRendered(surface.body)?.date !== rendered) {
    return `rendered ${rendered} has no "## Rendered ${rendered}" section as its last Rendered section, so G6 cannot trust it`;
  }
  return undefined;
}

/**
 * The cited facts that changed after the surface was last verified (or rendered), or were retired.
 * For a rendered surface whose `rendered` date is the same day as a fact's `updated`, the fact's
 * fingerprint is compared with the one in the last `Rendered` section, so a change made after a
 * render on the same day is still caught (REQ-332).
 */
export function staleCites(ledger: Ledger, surface: LedgerRecord<Surface>): StaleCite[] {
  const out: StaleCite[] = [];
  const since = syncedOn(surface.data);
  const { rendered, template } = surface.data;
  const sameDay = template !== undefined && rendered !== undefined && rendered === since;
  const last = sameDay ? lastRendered(surface.body) : undefined;
  for (const id of surface.data.cites) {
    const fact = ledger.records.find((r) => r.id === id);
    if (fact?.data.type !== 'fact') continue; // reported by the link check
    if (fact.data.status === 'retired') out.push({ fact: id, retired: true });
    else if (fact.data.updated > since)
      out.push({ fact: id, changed: fact.data.updated, retired: false });
    else if (sameDay && fact.data.updated === since) {
      // Changed on the day of the render: in sync only when the render saw this version. A fact
      // the last render did not use cannot be in the output, so it is in sync.
      const seen = last?.date === since ? last.facts.get(id) : undefined;
      const used = last?.date === since ? last.named.has(id) : true;
      if (used && seen !== factFingerprint(fact.data)) {
        out.push({ fact: id, changed: fact.data.updated, retired: false });
      }
    }
  }
  return out;
}

/** Days a surface has been out of sync: since the earliest cited change after it was verified. */
export function daysOutOfSync(stale: StaleCite[], today: string): number {
  const dates = stale.flatMap((s) => (s.changed ? [s.changed] : []));
  if (dates.length === 0) return 0;
  return Math.max(0, daysBetween(dates.sort()[0] ?? today, today));
}

/** G6 in sync: an active surface matches the current version of every fact it cites. */
export function checkInSync(ledger: Ledger, today?: string): Issue[] {
  const issues: Issue[] = [];
  for (const record of ledger.records) {
    if (record.data.type !== 'surface' || record.data.status !== 'active') continue;
    const surface = record as LedgerRecord<Surface>;
    const rendered = surface.data.template !== undefined;
    const when = rendered
      ? `last verified or rendered on ${syncedOn(surface.data)}`
      : `verified on ${surface.data.verified}`;
    // REQ-332: a rendered date in the future, or one with no Rendered section, would silence G6.
    const problem = rendered ? renderedProblem(surface, today) : undefined;
    if (problem !== undefined) {
      issues.push({
        gate: 'G6',
        id: record.id,
        file: record.file,
        message: `${surface.data.location}: ${problem}; run "brain render ${record.id}"`,
      });
    }
    for (const stale of staleCites(ledger, surface)) {
      const since =
        stale.changed === undefined
          ? `${stale.fact} is retired; cite the fact that replaced it`
          : `${stale.fact} changed on ${stale.changed}, after this surface was ${when}${
              today
                ? ` (${String(Math.max(0, daysBetween(stale.changed, today)))} days out of sync)`
                : ''
            }`;
      // REQ-332: a rendered surface is brought back in sync by brain render, not by hand. A
      // retired cite is not: render refuses it until a person removes or replaces the cite.
      const next = !rendered
        ? `update it, then run "brain verify ${record.id}"`
        : stale.retired
          ? 'remove or replace the retired cite; brain render cannot fix it'
          : `run "brain render ${record.id}"`;
      issues.push({
        gate: 'G6',
        id: record.id,
        file: record.file,
        message: `${surface.data.location}: ${since}; ${next}`,
      });
    }
  }
  return issues;
}

/** The fact fields an `Upstream:` line covers: the SPEC-0020 fingerprint without `verified`. */
const UPSTREAM_FIELDS = ['title', 'value', 'source', 'source_date', 'updated'] as const;

/**
 * A short digest of an upstream fact (SPEC-0024, REQ-453). Unlike `factFingerprint` it leaves out
 * `verified`, so confirming an upstream fact never puts its dependents out of sync.
 */
export function upstreamFingerprint(fact: Fact): string {
  const fields = UPSTREAM_FIELDS.map((k) => fact[k] ?? null);
  return createHash('sha256').update(JSON.stringify(fields), 'utf8').digest('hex').slice(0, 16);
}

/** The `Upstream:` line `brain change` and `brain verify` write for one upstream fact (REQ-455). */
export function upstreamLine(fact: Fact): string {
  return `Upstream: ${fact.id} (updated ${fact.updated}, fingerprint ${upstreamFingerprint(fact)})`;
}

const TRAIL_SECTION_RE = /^## (Changed|Verified) (\d{4}-\d{2}-\d{2})[ \t]*$/gm;
const UPSTREAM_LINE_RE =
  /^Upstream: (FACT-\d{4,}) \(updated \d{4}-\d{2}-\d{2}, fingerprint ([0-9a-f]{16})\)[ \t]*$/gm;

/**
 * The `Upstream:` fingerprints of a fact's last `Changed` or `Verified` section dated `date`, or
 * undefined when there is no such section or it has no `Upstream:` line (REQ-453).
 */
export function upstreamOn(body: string, date: string): Map<string, string> | undefined {
  const text = body.replace(/\r\n?/g, '\n');
  let last: RegExpExecArray | undefined;
  for (const m of text.matchAll(TRAIL_SECTION_RE)) if (m[2] === date) last = m;
  if (last === undefined) return undefined;
  const start = last.index + last[0].length;
  const next = text.slice(start).search(/^## /m);
  const section = next === -1 ? text.slice(start) : text.slice(start, start + next);
  const out = new Map<string, string>();
  for (const m of section.matchAll(UPSTREAM_LINE_RE)) {
    if (m[1] !== undefined && m[2] !== undefined) out.set(m[1], m[2]);
  }
  return out.size > 0 ? out : undefined;
}

/** The day a fact was last changed or confirmed: the later of `updated` and `verified`. */
export function checkedOn(fact: Fact): string {
  return fact.verified !== undefined && fact.verified > fact.updated ? fact.verified : fact.updated;
}

/** One upstream fact a dependent fact is out of sync with (G7). */
export interface StaleDep {
  fact: string;
  /** The upstream fact's `updated` date, or undefined when it is retired. */
  changed?: string;
  retired: boolean;
}

/**
 * The direct upstream facts a fact is out of sync with (SPEC-0024, REQ-453): retired, changed
 * after the fact was last changed or verified, or changed that same day with a fingerprint the
 * fact's `Upstream:` lines do not record. A missing target is a `link` problem, not listed here.
 */
export function staleDeps(ledger: Ledger, fact: LedgerRecord<Fact>): StaleDep[] {
  const out: StaleDep[] = [];
  const deps = fact.data.depends_on ?? [];
  if (deps.length === 0) return out;
  const since = checkedOn(fact.data);
  let recorded: Map<string, string> | undefined;
  let read = false;
  for (const id of deps) {
    const up = ledger.records.find((r) => r.id === id);
    if (up === undefined || !isFactRecord(up)) continue;
    if (up.data.status === 'retired') out.push({ fact: id, retired: true });
    else if (up.data.updated > since) {
      out.push({ fact: id, changed: up.data.updated, retired: false });
    } else if (up.data.updated === since) {
      if (!read) {
        recorded = upstreamOn(fact.body, since);
        read = true;
      }
      // No Upstream line that day (a hand-written record): the dates alone decide, and they match.
      if (recorded !== undefined && recorded.get(id) !== upstreamFingerprint(up.data)) {
        out.push({ fact: id, changed: up.data.updated, retired: false });
      }
    }
  }
  return out;
}

/** G7 upstream in sync: a current fact matches the current version of every fact it depends on. */
export function checkUpstreamInSync(ledger: Ledger, today?: string): Issue[] {
  const issues: Issue[] = [];
  for (const record of ledger.records) {
    if (!isFactRecord(record) || record.data.status !== 'current') continue;
    for (const stale of staleDeps(ledger, record)) {
      const days =
        today !== undefined && stale.changed !== undefined
          ? ` (${String(Math.max(0, daysBetween(stale.changed, today)))} days out of sync)`
          : '';
      const message =
        stale.changed === undefined
          ? `upstream fact ${stale.fact} is retired; remove or replace it in depends_on, or retire ${record.id}`
          : `upstream fact ${stale.fact} changed on ${stale.changed}, after ${record.id} was last changed or verified (${checkedOn(record.data)})${days}; run "brain change ${record.id}" if it changed, or "brain verify ${record.id}" if it still holds`;
      issues.push({ gate: 'G7', id: record.id, file: record.file, message });
    }
  }
  return issues;
}

/**
 * The checker proof check (SPEC-0018, REQ-293), with the mode on only: a work item checked by
 * proof that has started needs a done test, and one that is done needs proof on record.
 */
export function checkProof(ledger: Ledger): Issue[] {
  if (!checkerMode(ledger).on) return [];
  const issues: Issue[] = [];
  for (const record of ledger.records) {
    if (!hasProofChecker(ledger, record) || !STARTED_STATUSES.has(record.data.status)) continue;
    const where = { gate: 'proof' as const, id: record.id, file: record.file };
    if (record.data.done_test === undefined) {
      issues.push({
        ...where,
        message: `an item checked by proof that is ${record.data.status} needs a done_test to measure proof against`,
      });
    }
    if (record.data.status === 'done') {
      const proof = checkerProof(ledger, record);
      if (!proof.ok) {
        issues.push({ ...where, message: `done with checker proof, but ${proof.reason}` });
      }
    }
  }
  return issues;
}

/** Run every check over a loaded ledger: load problems, schema, links, gates G1 to G7 and step rules. */
export function checkLedger(ledger: Ledger, today?: string): Issue[] {
  return [
    ...ledger.loadIssues,
    ...checkerMode(ledger).problems,
    ...checkLinks(ledger),
    ...checkOneOwner(ledger),
    ...checkSpecFirst(ledger),
    ...checkWipCap(ledger),
    ...checkFixInPlace(ledger),
    ...checkNoOrphans(ledger),
    ...checkInSync(ledger, today),
    ...checkUpstreamInSync(ledger, today),
    ...checkSteps(ledger),
    ...checkProof(ledger),
  ];
}

/** Render one issue as a single readable line naming gate, record and file. */
export function formatIssue(issue: Issue): string {
  // Only the numbered gates start with a capital G; the warning names are lowercase.
  const gate = /^G\d$/.test(issue.gate)
    ? `${issue.gate} ${GATE_NAMES[issue.gate]}`
    : GATE_NAMES[issue.gate];
  const where = issue.id ? `${issue.id} (${issue.file})` : issue.file;
  return `[${gate}] ${where}: ${issue.message}`;
}

function issueKey(issue: Issue): string {
  return `${issue.gate}|${issue.id ?? ''}|${issue.file}|${issue.message}`;
}

/** Issues present in `after` that were not present in `before`. */
export function newIssues(before: Issue[], after: Issue[]): Issue[] {
  const seen = new Set(before.map(issueKey));
  return after.filter((issue) => !seen.has(issueKey(issue)));
}
