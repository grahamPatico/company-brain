import { join } from 'node:path';
import { checkLedger, isLive, newIssues } from './gates.js';
import { GateError, todayIso, type OperationOptions, type WriteResult } from './operations.js';
import { validateRecordData, type Miss } from './schemas.js';
import {
  LedgerPathError,
  loadLedger,
  writeRecord,
  type Ledger,
  type LedgerRecord,
} from './store.js';

/** One chain of misses that repeat each other, starting at the first miss. */
export interface RepeatChain {
  /** The first miss in the chain. */
  root: string;
  /** Every miss in the chain, oldest first by id. */
  ids: string[];
  length: number;
  /** The most recent miss (highest id) in the chain. */
  latest: string;
  /** Whether the first miss names a check (gate G4). */
  rootHasCheck: boolean;
}

export interface RepeatReport {
  misses: number;
  /** Misses that link an earlier miss with `repeat_of`. */
  repeats: number;
  /** repeats / misses, 0 when there are no misses. */
  rate: number;
  /** Chains of two or more misses, longest first. */
  chains: RepeatChain[];
}

function isMiss(record: LedgerRecord): record is LedgerRecord<Miss> {
  return record.type === 'miss';
}

/** Count repeated misses and group them into chains, so a review sees which lessons did not stick. */
export function repeatReport(ledger: Ledger): RepeatReport {
  const misses = ledger.records.filter(isMiss);
  const byId = new Map(misses.map((m) => [m.id, m]));
  const rootOf = (start: LedgerRecord<Miss>): string => {
    const seen = new Set<string>();
    let current = start;
    while (current.data.repeat_of !== undefined && !seen.has(current.id)) {
      seen.add(current.id);
      const next = byId.get(current.data.repeat_of);
      if (!next) break;
      current = next;
    }
    return current.id;
  };
  const groups = new Map<string, string[]>();
  for (const miss of misses) {
    const root = rootOf(miss);
    groups.set(root, [...(groups.get(root) ?? []), miss.id]);
  }
  const chains: RepeatChain[] = [...groups.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([root, ids]) => {
      const sorted = [...ids].sort();
      return {
        root,
        ids: sorted,
        length: sorted.length,
        latest: sorted[sorted.length - 1] ?? root,
        rootHasCheck: byId.get(root)?.data.check !== undefined,
      };
    })
    .sort((a, b) => b.length - a.length || a.root.localeCompare(b.root));
  const repeats = misses.filter((m) => m.data.repeat_of !== undefined).length;
  return {
    misses: misses.length,
    repeats,
    rate: misses.length === 0 ? 0 : repeats / misses.length,
    chains,
  };
}

/** Misses created in a window and how many of them repeat an earlier miss (SPEC-0021, REQ-371). */
export interface RepeatRateWindow {
  from: string;
  to: string;
  misses: number;
  repeats: number;
  /** repeats / misses, 0 when there are none. */
  rate: number;
}

/**
 * The repeat rate of the misses with `created` from `from` to `to`, both days included
 * (REQ-371). `repeatReport` and the metrics snapshot keep the all-time rate.
 */
export function repeatRateBetween(ledger: Ledger, from: string, to: string): RepeatRateWindow {
  const misses = ledger.records
    .filter(isMiss)
    .filter((m) => m.data.created >= from && m.data.created <= to);
  const repeats = misses.filter((m) => m.data.repeat_of !== undefined).length;
  return {
    from,
    to,
    misses: misses.length,
    repeats,
    rate: misses.length === 0 ? 0 : repeats / misses.length,
  };
}

/**
 * Hand every live record owned or checked by `from` to `to`, in one step. Nothing is written if
 * `to` is unknown or has left, or if any changed record would then fail a gate.
 */
export async function handoffRecords(
  root: string,
  from: string,
  to: string,
  options: OperationOptions = {},
): Promise<WriteResult[]> {
  const today = options.today ?? todayIso();
  const ledger = await loadLedger(root);
  if (!ledger.config)
    throw new GateError('the ledger has no valid config.yaml; run "brain init" first');
  if (from.startsWith('role:') || to.startsWith('role:')) {
    throw new GateError(
      'handoff moves work between people; to move a role, change its holder in config.yaml',
    );
  }
  if (from === to) throw new GateError('handoff needs two different people');
  const target = ledger.config.owners.find((o) => o.handle === to);
  if (!target) throw new GateError(`${to} is not listed in config.yaml owners`);
  if (target.left) throw new GateError(`${to} left on ${target.left}; hand off to someone present`);

  const changed: LedgerRecord[] = [];
  for (const record of ledger.records) {
    if (!isLive(record)) continue;
    const data = { ...record.data } as Record<string, unknown>;
    let touched = false;
    if (data.owner === from) {
      data.owner = to;
      touched = true;
    }
    if (record.type === 'work_item' && data.checker === from) {
      data.checker = to;
      touched = true;
    }
    if (!touched) continue;
    data.updated = today;
    const result = validateRecordData(data);
    if (!result.ok) throw new GateError(`${record.id} would not be a valid record after handoff`);
    const note = `## Handed off ${today}\n\nFrom ${from} to ${to}.`;
    const body = record.body.trim().length > 0 ? `${record.body.trimEnd()}\n\n${note}` : note;
    changed.push({ ...record, data: result.data, body });
  }
  if (changed.length === 0) return [];

  const ids = new Set(changed.map((r) => r.id));
  const after: Ledger = {
    ...ledger,
    records: ledger.records.map((r) => changed.find((c) => c.id === r.id) ?? r),
  };
  const blocking = newIssues(checkLedger(ledger), checkLedger(after)).filter(
    (issue) => (issue.id !== undefined && ids.has(issue.id)) || issue.gate === 'G3',
  );
  if (blocking.length > 0) {
    throw new GateError(`refused to hand off from ${from} to ${to}; nothing was changed`, blocking);
  }
  const results: WriteResult[] = [];
  for (const record of changed) {
    let file: string;
    try {
      file = await writeRecord(root, record.data, record.body);
    } catch (error) {
      if (error instanceof LedgerPathError) throw new GateError(error.message);
      throw error;
    }
    results.push({ id: record.id, file, path: join(root, file), data: record.data });
  }
  return results;
}
