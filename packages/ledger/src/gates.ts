import {
  PROOF_CHECKER,
  ROLE_PREFIX,
  TERMINAL_STATUSES,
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
  schema: 'schema',
  link: 'broken link',
  config: 'config',
  step: 'project step',
  proof: 'checker proof',
  fresh: 'freshness',
  clock: 'exit clock',
  scope: 'scope lock',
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

/** The cited facts that changed after the surface was last verified, or were retired. */
export function staleCites(ledger: Ledger, surface: LedgerRecord<Surface>): StaleCite[] {
  const out: StaleCite[] = [];
  for (const id of surface.data.cites) {
    const fact = ledger.records.find((r) => r.id === id);
    if (fact?.data.type !== 'fact') continue; // reported by the link check
    if (fact.data.status === 'retired') out.push({ fact: id, retired: true });
    else if (fact.data.updated > surface.data.verified)
      out.push({ fact: id, changed: fact.data.updated, retired: false });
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
    for (const stale of staleCites(ledger, surface)) {
      const since =
        stale.changed === undefined
          ? `${stale.fact} is retired; cite the fact that replaced it`
          : `${stale.fact} changed on ${stale.changed}, after this surface was verified on ${surface.data.verified}${
              today
                ? ` (${String(Math.max(0, daysBetween(stale.changed, today)))} days out of sync)`
                : ''
            }`;
      issues.push({
        gate: 'G6',
        id: record.id,
        file: record.file,
        message: `${surface.data.location}: ${since}; update it, then run "brain verify ${record.id}"`,
      });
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

/** Run every check over a loaded ledger: load problems, schema, links, gates G1 to G6 and step rules. */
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
