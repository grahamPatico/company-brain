import type { RecordType, WorkItem } from './schemas.js';
import { CONFIG_FILE, type Issue, type Ledger, type LedgerRecord } from './store.js';

export const GATE_NAMES = {
  G1: 'one owner',
  G2: 'spec first',
  G3: 'WIP cap',
  schema: 'schema',
  link: 'broken link',
  config: 'config',
} as const;

function isWorkItem(record: LedgerRecord): record is LedgerRecord<WorkItem> {
  return record.type === 'work_item';
}

/** The WIP cap for an owner: their own cap from config, else the default cap. */
export function wipCapFor(ledger: Ledger, owner: string): number {
  const entry = ledger.config?.owners.find((o) => o.handle === owner);
  return entry?.wip_cap ?? ledger.config?.default_wip_cap ?? 3;
}

/** G1 one owner: every record has an owner listed in config; checkers are known and not the owner. */
export function checkOneOwner(ledger: Ledger): Issue[] {
  if (!ledger.config) return [];
  const known = new Set(ledger.config.owners.map((o) => o.handle));
  const issues: Issue[] = [];
  for (const record of ledger.records) {
    const { owner } = record.data;
    if (!known.has(owner)) {
      issues.push({
        gate: 'G1',
        id: record.id,
        file: record.file,
        message: `owner ${owner} is not listed in ${CONFIG_FILE} owners`,
      });
    }
    if (isWorkItem(record)) {
      const { checker, risk_class: riskClass } = record.data;
      if (!known.has(checker)) {
        issues.push({
          gate: 'G1',
          id: record.id,
          file: record.file,
          message: `checker ${checker} is not listed in ${CONFIG_FILE} owners`,
        });
      }
      if (riskClass !== 'low' && checker === owner) {
        issues.push({
          gate: 'G1',
          id: record.id,
          file: record.file,
          message: `risk_class ${riskClass} needs a checker who is not the owner (${owner})`,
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
      const list = active.get(record.data.owner) ?? [];
      list.push(record);
      active.set(record.data.owner, list);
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
  { type: 'spec', field: 'work_item', target: 'work_item' },
  { type: 'decision', field: 'supersedes', target: 'decision' },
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

/** Run every check over a loaded ledger: load problems, schema, links and the three gates. */
export function checkLedger(ledger: Ledger): Issue[] {
  return [
    ...ledger.loadIssues,
    ...checkLinks(ledger),
    ...checkOneOwner(ledger),
    ...checkSpecFirst(ledger),
    ...checkWipCap(ledger),
  ];
}

/** Render one issue as a single readable line naming gate, record and file. */
export function formatIssue(issue: Issue): string {
  const gate = issue.gate.startsWith('G')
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
