/**
 * `brain retro` (SPEC-0021, draft): find the evidence of the last two weeks that a lesson did not
 * stick, and write one proposed work item per finding for a person to accept or reject
 * (REQ-360 to REQ-371).
 *
 * The evidence rules, the plan and the Retro section parser are pure. `runRetro` is the only
 * function here that writes, and it writes only new work items through `proposeRecord`, the path
 * `ledger_propose` uses, plus its own lock file. Nothing here approves, rejects, closes, stops or
 * changes a record or proposes a gate change by rule.
 *
 * With `withSignals` (SPEC-0027, REQ-494), four more rules read the local signal file and the
 * rejected proposals in proposals/archive/. Gate refusals from signals are only counted (REQ-495).
 */
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';

import { addDays } from './agenda.js';
import { resolveOwner } from './gates.js';
import { nextId } from './ids.js';
import { repeatReport } from './learning.js';
import { gateChange, GateError, oneLine, proposeRecord, todayIso } from './operations.js';
import { isIsoDate, validateRecordData, type Miss, type WorkItem } from './schemas.js';
import { SEARCH_MAX_LIMIT, searchLedger } from './search.js';
import {
  normalizeQuery,
  querySlug,
  readRejections,
  readSignals,
  recordState,
  signalsEnabled,
  SIGNAL_GATES,
  signalsInWindow,
  type Rejection,
  type Signal,
} from './signals.js';
import { stepSections } from './steps.js';
import {
  allIds,
  isFileExistsError,
  LedgerPathError,
  loadLedger,
  writeLedgerFile,
  type Issue,
  type Ledger,
  type LedgerRecord,
} from './store.js';

/** A work item needs this many failed Verifications in the window to be a finding (REQ-363). */
export const RETRO_FAIL_THRESHOLD = 2;

/** One run writes at most this many proposals (REQ-367). */
export const RETRO_MAX_PROPOSALS = 5;

/** The default window: this many days before today, to today (SPEC-0021). */
export const RETRO_DEFAULT_DAYS = 14;

/** A retro proposal is due this many days after the run (SPEC-0021). */
export const RETRO_DUE_DAYS = 14;

/** The next action every retro proposal carries. */
export const RETRO_NEXT_ACTION = 'A person accepts or rejects this retro proposal in the inbox';

/** Held from load to the last write, as `brain review` holds its lock (REQ-370). */
export const RETRO_LOCK_FILE = '.retro.lock';

/** The heading of the section `brain retro` writes, before its date (REQ-366). */
export const RETRO_HEADING = 'Retro';

/** The one line retro prints about gates (REQ-364). */
export const GATES_NOTE =
  'Gates: refused gate attempts are not logged, so retro cannot tell which gate catches nothing; a person who wants a gate removed or changed proposes it as a decision.';

/** The gates line for a `--with-signals` run, which does count refusals on this machine (SPEC-0027). */
export const GATES_NOTE_WITH_SIGNALS =
  'Gates: refused gate attempts are counted only on this machine, below; retro never proposes changing a gate, and a person who wants a gate removed or changed proposes it as a decision.';

export const RETRO_RULES = ['repeat', 'no-check', 'sent-back'] as const;
/** The rules `--with-signals` adds (SPEC-0027, REQ-494). None is keyed on a gate (REQ-495). */
export const RETRO_SIGNAL_RULES = [
  'hot-stale',
  'missing-topic',
  'flagged-fact',
  'proposal-churn',
] as const;
export type RetroRule = (typeof RETRO_RULES)[number] | (typeof RETRO_SIGNAL_RULES)[number];

/** One finding of the evidence rules (REQ-360). */
export interface RetroFinding {
  rule: RetroRule;
  /** `<rule>:<record id>`, the dedup key written into the proposal. */
  key: string;
  /** The ids (or `<id>@<date>` for a Verification) the finding rests on. */
  evidence: string[];
  /** The proposal title. */
  title: string;
  /** The record the first evidence token names. */
  subject: string;
  /**
   * The person the proposal would be owned by: who the first evidence record's owner resolves
   * to, when that person is listed and present. Undefined means the person retro runs as.
   */
  owner?: string;
  /** The number of misses in a chain or failed Verifications behind the finding. */
  count: number;
}

/** A work item with failed Verifications in the window, below the threshold (REQ-373). */
export interface RetroBelow {
  id: string;
  title: string;
  dates: string[];
}

export interface RetroCounts {
  /** Open misses created or updated in the window. */
  openInWindow: number;
  /** Open misses neither created nor updated in the window. */
  openOutside: number;
  /** Repeat chains whose latest miss was created in the window. */
  chains: number;
  /** Verifications that say fail, dated in the window, on work items retro did not write. */
  failedVerifications: number;
}

export interface RetroEvidence {
  since: string;
  today: string;
  findings: RetroFinding[];
  counts: RetroCounts;
  belowThreshold: RetroBelow[];
}

function isMiss(record: LedgerRecord): record is LedgerRecord<Miss> {
  return record.type === 'miss';
}

function isWorkItem(record: LedgerRecord): record is LedgerRecord<WorkItem> {
  return record.type === 'work_item';
}

// ---------- the Retro section (REQ-366) ----------

// Anchored like SECTION_RE in steps.ts: a level-two heading, the word, one date, nothing else.
const RETRO_SECTION_RE = /^## Retro (\d{4}-\d{2}-\d{2})[ \t]*$/gm;
// The signal rules of SPEC-0027 (REQ-494) add four keys; missing-topic names a query slug.
const KEY_RE =
  /^(?:(?:repeat|no-check|sent-back|hot-stale|flagged-fact|proposal-churn):[A-Z]+-\d{4,}|missing-topic:[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*)$/u;
// A Verification token may end in `#<n>` for the second and later fail on the same date. A
// missing-topic token is `search@<date>`, with the same `#<n>` (REQ-494).
const TOKEN_RE =
  /^(?:[A-Z]+-\d{4,}(?:@\d{4}-\d{2}-\d{2}(?:#[2-9]|#[1-9]\d+)?)?|search@\d{4}-\d{2}-\d{2}(?:#[2-9]|#[1-9]\d+)?)$/;

/** What a Retro section says, or why it cannot be read. */
export type RetroRead =
  { ok: true; date: string; key: string; evidence: string[] } | { ok: false; reason: string };

/** True when a body has at least one `## Retro <date>` heading. */
export function hasRetroSection(body: string): boolean {
  return [...body.matchAll(RETRO_SECTION_RE)].length > 0;
}

/**
 * Read the key and evidence of a body's Retro section (REQ-366). Undefined when the body has no
 * Retro section. Two sections, a missing or repeated line, or a line that is not exactly
 * `Retro-key: <key>` or `Evidence: <tokens separated by ", ">` make it unreadable.
 */
export function readRetroSection(body: string): RetroRead | undefined {
  const text = body.replace(/\r\n?/g, '\n');
  const heads = [...text.matchAll(RETRO_SECTION_RE)];
  if (heads.length === 0) return undefined;
  if (heads.length > 1) return { ok: false, reason: 'it has more than one Retro section' };
  const head = heads[0];
  if (head === undefined) return undefined;
  const rest = text.slice(head.index + head[0].length);
  const end = rest.search(/^## /m);
  const lines = (end >= 0 ? rest.slice(0, end) : rest).split('\n');
  const keyLines = lines.filter((l) => l.startsWith('Retro-key:'));
  const evidenceLines = lines.filter((l) => l.startsWith('Evidence:'));
  if (keyLines.length !== 1) {
    return {
      ok: false,
      reason:
        keyLines.length === 0 ? 'its Retro section has no Retro-key line' : 'two Retro-key lines',
    };
  }
  if (evidenceLines.length !== 1) {
    return {
      ok: false,
      reason:
        evidenceLines.length === 0
          ? 'its Retro section has no Evidence line'
          : 'two Evidence lines',
    };
  }
  const keyMatch = /^Retro-key: (\S+)$/.exec(keyLines[0] ?? '');
  const key = keyMatch?.[1];
  if (key === undefined || !KEY_RE.test(key)) {
    return { ok: false, reason: 'the Retro-key line is malformed' };
  }
  const evidenceMatch = /^Evidence: (\S.*\S|\S)$/.exec(evidenceLines[0] ?? '');
  const tokens = evidenceMatch?.[1]?.split(', ');
  if (tokens === undefined || tokens.length === 0 || !tokens.every((t) => TOKEN_RE.test(t))) {
    return { ok: false, reason: 'the Evidence line is malformed' };
  }
  return { ok: true, date: head[1] ?? '', key, evidence: tokens };
}

// ---------- the evidence (REQ-360 to REQ-364) ----------

/** The person a record's owner resolves to, when that person is listed and has not left. */
function presentPerson(ledger: Ledger, owner: string | undefined): string | undefined {
  if (owner === undefined) return undefined;
  const person = resolveOwner(ledger, owner);
  if (person === undefined) return undefined;
  const entry = ledger.config?.owners.find((o) => o.handle === person);
  return entry !== undefined && entry.left === undefined ? person : undefined;
}

function ownerOf(ledger: Ledger, id: string): string | undefined {
  return presentPerson(ledger, ledger.records.find((r) => r.id === id)?.data.owner);
}

function byEvidence(a: RetroFinding, b: RetroFinding): number {
  return b.evidence.length - a.evidence.length || a.key.localeCompare(b.key);
}

/**
 * The findings of the three rules for the window `since` to `today`, both days included, and
 * the counts printed without a proposal (REQ-360). Pure: reads no file and writes nothing.
 */
export function retroEvidence(ledger: Ledger, since: string, today: string): RetroEvidence {
  if (!isIsoDate(since) || !isIsoDate(today)) {
    throw new GateError('retro needs two dates, since and today, as YYYY-MM-DD');
  }
  if (since > today) throw new GateError(`since (${since}) must be on or before today (${today})`);
  const inWindow = (date: string | undefined): boolean =>
    date !== undefined && date >= since && date <= today;
  const misses = ledger.records.filter(isMiss);
  const missById = new Map(misses.map((m) => [m.id, m]));
  const findings: RetroFinding[] = [];

  // repeat (REQ-361): chains as `brain repeats` sees them, kept when the latest miss is new.
  const chains = repeatReport(ledger).chains.filter((c) =>
    inWindow(missById.get(c.latest)?.data.created),
  );
  const chained = new Set<string>();
  for (const chain of chains) {
    for (const id of chain.ids) chained.add(id);
    findings.push({
      rule: 'repeat',
      key: `repeat:${chain.root}`,
      evidence: [...chain.ids],
      title: chain.rootHasCheck
        ? `Retro: the check for ${chain.root} did not stop a repeat; fix or replace it`
        : `Retro: put the fix for ${chain.root} where it runs (repeated ${String(chain.length)} times)`,
      subject: chain.root,
      ...optionalOwner(ownerOf(ledger, chain.root)),
      count: chain.length,
    });
  }

  // no-check (REQ-362): open, no check, touched in the window, in no reported chain.
  const open = misses.filter((m) => m.data.status === 'open');
  const touched = (m: LedgerRecord<Miss>): boolean =>
    inWindow(m.data.created) || inWindow(m.data.updated);
  for (const miss of open) {
    if (miss.data.check !== undefined || !touched(miss) || chained.has(miss.id)) continue;
    findings.push({
      rule: 'no-check',
      key: `no-check:${miss.id}`,
      evidence: [miss.id],
      title: `Retro: turn the lesson of ${miss.id} into a check`,
      subject: miss.id,
      ...optionalOwner(ownerOf(ledger, miss.id)),
      count: 1,
    });
  }

  // sent-back (REQ-363): failed Verifications dated in the window, on items retro did not write.
  const belowThreshold: RetroBelow[] = [];
  let failedVerifications = 0;
  for (const item of ledger.records.filter(isWorkItem)) {
    if (hasRetroSection(item.body)) continue;
    const dates = stepSections(item.body)
      .filter((s) => s.kind === 'verification' && s.verdict === 'fail' && inWindow(s.date))
      .map((s) => s.date)
      .sort();
    if (dates.length === 0) continue;
    failedVerifications += dates.length;
    if (dates.length < RETRO_FAIL_THRESHOLD) {
      belowThreshold.push({ id: item.id, title: item.data.title, dates });
      continue;
    }
    findings.push({
      rule: 'sent-back',
      key: `sent-back:${item.id}`,
      evidence: failTokens(item.id, dates),
      title: `Retro: ${item.id} failed verification ${String(dates.length)} times; tighten its brief or done test`,
      subject: item.id,
      ...optionalOwner(presentPerson(ledger, item.data.owner)),
      count: dates.length,
    });
  }

  return {
    since,
    today,
    findings: findings.sort(byEvidence),
    counts: {
      openInWindow: open.filter(touched).length,
      openOutside: open.filter((m) => !touched(m)).length,
      chains: chains.length,
      failedVerifications,
    },
    belowThreshold: belowThreshold.sort((a, b) => a.id.localeCompare(b.id)),
  };
}

/**
 * One distinct token per failed Verification, in date order: `<id>@<date>` for the first fail on a
 * date and `<id>@<date>#<n>` for the n-th, so a later fail on the same date is new evidence.
 */
export function failTokens(id: string, dates: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return [...dates].sort().map((date) => {
    const n = (seen.get(date) ?? 0) + 1;
    seen.set(date, n);
    return n === 1 ? `${id}@${date}` : `${id}@${date}#${String(n)}`;
  });
}

/**
 * The date an evidence token stands for: the date of a Verification token, or the `created` date
 * of the miss a bare id names. Undefined when the token names no miss in the ledger.
 */
function tokenDate(ledger: Ledger, token: string): string | undefined {
  const at = /@(\d{4}-\d{2}-\d{2})/.exec(token);
  if (at) return at[1];
  const record = ledger.records.find((r) => r.id === token);
  return record?.data.type === 'miss' ? record.data.created : undefined;
}

function optionalOwner(owner: string | undefined): { owner?: string } {
  return owner !== undefined ? { owner } : {};
}

// ---------- the plan (REQ-365 to REQ-367) ----------

export type RetroMark = 'new' | 'already proposed' | 'rejected' | 'done' | 'held back';

export interface RetroPlanEntry {
  finding: RetroFinding;
  mark: RetroMark;
  /** The work item that carries the key, for already proposed, rejected and done. */
  id?: string;
  /** For a finding proposed again on new evidence: the stopped or done item before it. */
  earlier?: string;
}

/** A work item whose Retro section cannot be read, so it is ignored for dedup (REQ-366). */
export interface RetroUnreadable {
  id: string;
  reason: string;
}

export interface RetroPlan {
  today: string;
  entries: RetroPlanEntry[];
  unreadable: RetroUnreadable[];
}

const TERMINAL = new Set(['stopped', 'done']);

/**
 * Mark each finding (REQ-365): `already proposed` when a work item that is not stopped or done
 * carries its key; `rejected` or `done` when a stopped or done item carries the key and has no new
 * evidence (every current token is listed on it or is dated before its Retro date); otherwise
 * `new`, naming the latest stopped or done item as `earlier`. At most `RETRO_MAX_PROPOSALS` findings stay `new`, most evidence first, then by key;
 * the rest are `held back` (REQ-367). Pure.
 */
export function retroPlan(
  ledger: Ledger,
  findings: readonly RetroFinding[],
  today: string,
): RetroPlan {
  const carriers: {
    record: LedgerRecord<WorkItem>;
    key: string;
    date: string;
    evidence: Set<string>;
  }[] = [];
  const unreadable: RetroUnreadable[] = [];
  for (const item of ledger.records.filter(isWorkItem)) {
    const read = readRetroSection(item.body);
    if (read === undefined) continue;
    if (!read.ok) {
      unreadable.push({ id: item.id, reason: read.reason });
      continue;
    }
    carriers.push({
      record: item,
      key: read.key,
      date: read.date,
      evidence: new Set(read.evidence),
    });
  }
  carriers.sort((a, b) => a.record.id.localeCompare(b.record.id));

  const entries: RetroPlanEntry[] = [...findings].sort(byEvidence).map((finding) => {
    const withKey = carriers.filter((c) => c.key === finding.key);
    const live = withKey.find((c) => !TERMINAL.has(c.record.data.status));
    if (live !== undefined) return { finding, mark: 'already proposed', id: live.record.id };
    // Evidence is new for an earlier item only when it is missing from that item's Evidence line
    // and dated on or after that item's Retro date; older evidence predates its rejection.
    const covering = withKey.find((c) =>
      finding.evidence.every((t) => {
        if (c.evidence.has(t)) return true;
        const date = tokenDate(ledger, t);
        return date !== undefined && date < c.date;
      }),
    );
    if (covering !== undefined) {
      return {
        finding,
        mark: covering.record.data.status === 'done' ? 'done' : 'rejected',
        id: covering.record.id,
      };
    }
    const earlier = withKey.at(-1);
    return { finding, mark: 'new', ...(earlier ? { earlier: earlier.record.id } : {}) };
  });

  let kept = 0;
  for (const entry of entries) {
    if (entry.mark !== 'new') continue;
    kept += 1;
    if (kept > RETRO_MAX_PROPOSALS) entry.mark = 'held back';
  }
  return { today, entries, unreadable: unreadable.sort((a, b) => a.id.localeCompare(b.id)) };
}

// ---------- the proposal record ----------

const SENTENCES: Record<RetroRule, (f: RetroFinding, rootHasCheck: boolean) => string> = {
  repeat: (f, rootHasCheck) =>
    rootHasCheck
      ? `${f.subject} names a check, and the miss was repeated ${String(f.count)} times. Decide whether the check should be fixed or replaced. Accepting this item starts spec-first work and changes no rule by itself.`
      : `${f.subject} was repeated ${String(f.count)} times and the first miss names no check. Decide whether its fix should be put where it runs (a gate, CI, a test or a form). Accepting this item starts spec-first work and changes no rule by itself.`,
  'no-check': (f) =>
    `${f.subject} is open and names no check. Decide whether its lesson should become a check that runs. Accepting this item starts spec-first work and changes no rule by itself.`,
  'sent-back': (f) =>
    `${f.subject} failed verification ${String(f.count)} times in the window. Decide whether its brief or done test should be tightened. Accepting this item starts spec-first work and changes no rule by itself.`,
  'hot-stale': (f) =>
    `${f.subject} was opened ${String(f.count)} times in the window while it was stale or out of sync, and it still is. Decide whether to verify it, change it or retire it. Accepting this item changes no record by itself.`,
  'missing-topic': (f) =>
    `The words "${f.subject}" were searched ${String(f.count)} times in the window and found nothing, and they still find nothing. Decide whether a record, or a word in an existing record, should cover them. Accepting this item changes no record by itself.`,
  'flagged-fact': (f) =>
    `A person flagged ${f.subject} as suspect ${String(f.count)} time(s) in the window. Decide whether to verify it, change it or retire it. Accepting this item changes no record by itself.`,
  'proposal-churn': (f) =>
    `${String(f.count)} proposals for ${f.subject} were rejected. Decide whether its spec, rules or wording should be made clearer so proposals for it stop missing. Accepting this item starts spec-first work and changes no rule by itself.`,
};

/** Where the evidence of a rule came from, written into the proposal body (SPEC-0027). */
const LOCAL_SOURCE = 'Source: local signals on one machine (.brain/signals.jsonl)';
const SOURCE_LINE: Partial<Record<RetroRule, string>> = {
  'hot-stale': LOCAL_SOURCE,
  'missing-topic': LOCAL_SOURCE,
  'flagged-fact': LOCAL_SOURCE,
  'proposal-churn': 'Source: rejected proposals in proposals/archive/',
};

/** The fields and body of the proposal for one finding ("The proposal record" in SPEC-0021). */
export function retroProposal(
  ledger: Ledger,
  entry: RetroPlanEntry,
  since: string,
  today: string,
  as: string,
): { fields: Record<string, unknown>; body: string } {
  const { finding } = entry;
  const owner = finding.owner ?? as;
  const second = ledger.config?.owners.find((o) => o.handle !== owner && o.left === undefined);
  const checker = second?.handle ?? owner;
  const rootHasCheck =
    finding.rule === 'repeat' &&
    ledger.records.some(
      (r) => r.id === finding.subject && r.data.type === 'miss' && r.data.check !== undefined,
    );
  const lines: string[] = [];
  if (second === undefined) {
    lines.push(
      'This ledger lists one person, so the owner is also the checker and the risk class is low (SPEC-0021, open question 3).',
      '',
    );
  }
  lines.push(
    `## ${RETRO_HEADING} ${today}`,
    '',
    `Retro-key: ${finding.key}`,
    `Evidence: ${finding.evidence.join(', ')}`,
    `Window: ${since} to ${today}`,
    'Proposed by: brain retro',
    ...(SOURCE_LINE[finding.rule] !== undefined ? [SOURCE_LINE[finding.rule] ?? ''] : []),
    '',
    oneLine(SENTENCES[finding.rule](finding, rootHasCheck)),
  );
  if (entry.earlier !== undefined) {
    lines.push(
      '',
      `An earlier retro proposal for this key, ${entry.earlier}, was stopped or done; this one is written because of evidence it did not list.`,
    );
  }
  return {
    fields: {
      title: oneLine(finding.title),
      owner,
      kind: 'task',
      next_action: RETRO_NEXT_ACTION,
      due: addDays(today, RETRO_DUE_DAYS),
      risk_class: second === undefined ? 'low' : 'standard',
      checker,
    },
    body: `${lines.join('\n')}\n`,
  };
}

// ---------- the run (REQ-368 to REQ-370) ----------

export interface RetroRunOptions {
  /** The first day of the window; defaults to 14 days before today. */
  since?: string;
  today?: string;
  /** The person retro runs as: the fallback owner. Defaults to the first owner who has not left. */
  as?: string;
  /** Plan and print only; write nothing. */
  dryRun?: boolean;
  /** Also read local signals and rejected proposals (SPEC-0027, REQ-494). */
  withSignals?: boolean;
  /** The environment, for `BRAIN_NO_SIGNALS`; the process environment is always checked too. */
  env?: Record<string, string | undefined>;
}

export type RetroOutcome =
  'proposed' | 'would propose' | 'already proposed' | 'rejected' | 'done' | 'held back';

export interface RetroResultFinding {
  rule: RetroRule;
  key: string;
  evidence: string[];
  title: string;
  outcome: RetroOutcome;
  /** The written proposal, or the item that already carries the key. */
  id?: string;
  /** The stopped or done item a re-proposal follows. */
  earlier?: string;
}

/** A file under `work/` or `misses/` that did not load, so retro cannot see it (REQ-385). */
export interface RetroLoadProblem {
  file: string;
  message: string;
}

/** The folders whose records retro reads as evidence or for dedup. */
const RETRO_FOLDERS = ['work/', 'misses/'];

/** The load problems of the files retro reads, in file order (REQ-385). */
export function retroLoadProblems(ledger: Ledger): RetroLoadProblem[] {
  return ledger.loadIssues
    .filter((issue) => RETRO_FOLDERS.some((folder) => issue.file.startsWith(folder)))
    .map((issue) => ({ file: issue.file, message: issue.message }))
    .sort((a, b) => a.file.localeCompare(b.file));
}

export interface RetroResult {
  since: string;
  today: string;
  dryRun: boolean;
  findings: RetroResultFinding[];
  counts: RetroCounts;
  belowThreshold: RetroBelow[];
  unreadable: RetroUnreadable[];
  /** Files under `work/` or `misses/` that did not load; a run that is not a dry run refuses. */
  loadProblems: RetroLoadProblem[];
  /** Paths, relative to the ledger root, of the files written. */
  files: string[];
  written: number;
  /** With `withSignals`: the events read in the window and the refusal counts (REQ-495). */
  signals?: RetroSignals;
}

function outcomeOf(mark: RetroMark, dryRun: boolean): RetroOutcome {
  return mark === 'new' ? (dryRun ? 'would propose' : 'proposed') : mark;
}

/**
 * Load, find, plan and, unless `dryRun`, write one proposal per `new` finding within the cap
 * through `proposeRecord` (REQ-368). Every planned record is validated and gated before the first
 * write; a refusal writes nothing. A run holds `.retro.lock` from load to the last write, and a
 * second run that finds it is refused (REQ-370). A dry run takes no lock and writes nothing.
 */
export async function runRetro(root: string, options: RetroRunOptions = {}): Promise<RetroResult> {
  const today = options.today ?? todayIso();
  const since = options.since ?? addDays(today, -RETRO_DEFAULT_DAYS);
  if (!isIsoDate(since) || since > today) {
    throw new GateError(`--since must be a date on or before ${today}`);
  }
  const first = await loadLedger(root);
  if (!first.config) {
    throw new GateError('the ledger has no valid config.yaml; run "brain init" first');
  }
  if (options.dryRun === true) return plan(root, first, since, today, options, true);
  try {
    await writeLedgerFile(root, RETRO_LOCK_FILE, `${today}\n`, 'create');
  } catch (error) {
    if (error instanceof LedgerPathError) throw new GateError(error.message);
    if (isFileExistsError(error)) {
      throw new GateError(
        `another "brain retro" is running in this ledger (${RETRO_LOCK_FILE} exists); nothing written. If none is running, delete ${RETRO_LOCK_FILE} and run it again`,
      );
    }
    throw error;
  }
  try {
    return await plan(root, await loadLedger(root), since, today, options, false);
  } finally {
    await unlink(join(root, RETRO_LOCK_FILE)).catch(() => undefined);
  }
}

async function plan(
  root: string,
  ledger: Ledger,
  since: string,
  today: string,
  options: RetroRunOptions,
  dryRun: boolean,
): Promise<RetroResult> {
  // With no `as`, the first owner who has not left, so the fallback can pass G1 and G5. A named
  // `as` is the caller's to check (the CLI refuses one who has left); the gates refuse it here.
  const as = options.as ?? ledger.config?.owners.find((o) => o.left === undefined)?.handle;
  if (as === undefined) throw new GateError('retro needs a present owner in config.yaml');
  // A record that did not load is invisible to dedup and to the evidence (REQ-385).
  const loadProblems = retroLoadProblems(ledger);
  if (!dryRun && loadProblems.length > 0) {
    const unread = [...new Set(loadProblems.map((p) => p.file))];
    throw new GateError(
      `retro cannot read ${unread.join(', ')}; fix ${unread.length === 1 ? 'it' : 'them'} (brain check names the problem) and run it again; nothing written`,
      loadProblems.map((p): Issue => ({ gate: 'schema', file: p.file, message: p.message })),
    );
  }
  const evidence = retroEvidence(ledger, since, today);
  let signals: RetroSignals | undefined;
  let findings = evidence.findings;
  if (options.withSignals === true) {
    const events = signalsEnabled(options.env ?? process.env) ? await readSignals(root) : [];
    const fromSignals = signalEvidence(ledger, events, await readRejections(root), since, today);
    findings = [...findings, ...fromSignals.findings];
    signals = fromSignals.signals;
  }
  const planned = retroPlan(ledger, findings, today);
  const toWrite = planned.entries.filter((e) => e.mark === 'new');

  // Validate and gate every record before the first write (REQ-368).
  const ids = allIds(ledger);
  const drafts = toWrite.map((entry) => {
    const proposal = retroProposal(ledger, entry, since, today, as);
    const id = nextId('work_item', ids);
    ids.push(id);
    const result = validateRecordData({
      ...proposal.fields,
      id,
      type: 'work_item',
      status: 'proposed',
      created: today,
      updated: today,
    });
    if (!result.ok) {
      throw new GateError(
        `refused to propose the finding ${entry.finding.key}: the record would not be valid; nothing written`,
        result.issues.map((issue): Issue => ({
          gate: 'schema',
          id,
          file: `work/${id}.md`,
          message: issue.path ? `${issue.path}: ${issue.message}` : issue.message,
        })),
      );
    }
    const blocking = gateChange(ledger, result.data, proposal.body);
    if (blocking.length > 0) {
      throw new GateError(
        `refused to propose the finding ${entry.finding.key}; nothing written`,
        blocking,
      );
    }
    return { entry, proposal };
  });

  const written = new Map<RetroPlanEntry, string>();
  const files: string[] = [];
  if (!dryRun) {
    for (const { entry, proposal } of drafts) {
      const result = await proposeRecord(
        root,
        { type: 'work_item', fields: proposal.fields, body: proposal.body, author: 'brain retro' },
        { today },
      );
      written.set(entry, result.id);
      files.push(result.file);
    }
  }

  return {
    since,
    today,
    dryRun,
    findings: planned.entries.map((entry) => {
      const id = written.get(entry) ?? entry.id;
      return {
        rule: entry.finding.rule,
        key: entry.finding.key,
        evidence: [...entry.finding.evidence],
        title: entry.finding.title,
        outcome: outcomeOf(entry.mark, dryRun),
        ...(id !== undefined ? { id } : {}),
        ...(entry.earlier !== undefined ? { earlier: entry.earlier } : {}),
      };
    }),
    counts: evidence.counts,
    belowThreshold: evidence.belowThreshold,
    unreadable: planned.unreadable,
    loadProblems,
    files,
    written: files.length,
    ...(signals !== undefined ? { signals } : {}),
  };
}

// ---------- the signal rules (SPEC-0027, REQ-494, REQ-495) ----------

/** A fact or surface opened this many times while stale or out of sync is a finding. */
export const RETRO_HOT_STALE_OPENS = 5;
/** The same normalized query with this many zero-hit searches is a finding. */
export const RETRO_MISSING_TOPIC_SEARCHES = 3;
/** This many rejected proposals for one record is a finding. */
export const RETRO_CHURN_REJECTIONS = 3;
/** Rejections are counted over at least this many days to today. */
export const RETRO_CHURN_DAYS = 30;

/** The caveat printed with the gate refusal counts (REQ-495). */
export const SIGNALS_GATE_CAVEAT =
  'Counted on this machine only, from .brain/signals.jsonl; a refusal is the gate working, and retro never proposes changing a gate.';

export interface RetroSignals {
  /** Signal events dated in the window. */
  events: number;
  /** Gate refusals in the window, by gate. Counted only, never a finding. */
  gateRefusals: Record<string, number>;
  caveat: string;
}

function liveFactOrSurface(ledger: Ledger, id: string): LedgerRecord | undefined {
  const record = ledger.records.find((r) => r.id === id);
  if (record === undefined) return undefined;
  if (record.type === 'fact' && record.data.status === 'current') return record;
  if (record.type === 'surface' && record.data.status === 'active') return record;
  return undefined;
}

function dayOf(signal: Signal): string {
  return signal.ts.slice(0, 10);
}

function grouped<T>(items: readonly T[], key: (item: T) => string): [string, T[]][] {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    map.set(k, [...(map.get(k) ?? []), item]);
  }
  return [...map].sort(([a], [b]) => a.localeCompare(b));
}

type OpenSignal = Extract<Signal, { kind: 'record_open' }>;
type ZeroSignal = Extract<Signal, { kind: 'search_zero' }>;
type FlagSignal = Extract<Signal, { kind: 'fact_flag' }>;

/**
 * The findings of the four signal rules for the window `since` to `today`, and the gate refusal
 * counts (REQ-494, REQ-495). Pure: the caller reads the signals and the rejections. No rule is
 * keyed on a gate.
 */
export function signalEvidence(
  ledger: Ledger,
  events: readonly Signal[],
  rejections: readonly Rejection[],
  since: string,
  today: string,
): { findings: RetroFinding[]; signals: RetroSignals } {
  const inside = signalsInWindow(events, since, today);
  const findings: RetroFinding[] = [];

  // hot-stale: opened 5 or more times while stale or out of sync, and still so today.
  const opens = inside.filter(
    (e): e is OpenSignal => e.kind === 'record_open' && (e.stale || e.out_of_sync),
  );
  for (const [id, list] of grouped(opens, (e) => e.id)) {
    if (list.length < RETRO_HOT_STALE_OPENS) continue;
    const record = liveFactOrSurface(ledger, id);
    if (record === undefined) continue;
    const state = recordState(ledger, id, today);
    if (!state.stale && !state.out_of_sync) continue;
    findings.push({
      rule: 'hot-stale',
      key: `hot-stale:${id}`,
      evidence: failTokens(id, list.map(dayOf)),
      title: `Retro: verify or update ${id} (opened ${String(list.length)} times while stale)`,
      subject: id,
      ...optionalOwner(presentPerson(ledger, record.data.owner)),
      count: list.length,
    });
  }

  // missing-topic: the same normalized query found nothing 3 or more times, and still does.
  const zero = inside.filter((e): e is ZeroSignal => e.kind === 'search_zero');
  for (const [query, list] of grouped(zero, (e) => normalizeQuery(e.query))) {
    if (list.length < RETRO_MISSING_TOPIC_SEARCHES) continue;
    const slug = querySlug(query);
    if (slug === '') continue;
    // A retro proposal for this topic names the words in its title; it is not an answer, so it
    // does not count as a hit (otherwise the next run would drop the key instead of deduping it).
    const own = new RegExp(`^Retro-key: missing-topic:${slug}$`, 'mu');
    const answered = searchLedger(ledger, query, { limit: SEARCH_MAX_LIMIT }).hits.some(
      (hit) => !own.test(ledger.records.find((r) => r.id === hit.id)?.body ?? ''),
    );
    if (answered) continue;
    const shown = oneLine(query).replace(/"/g, "'");
    findings.push({
      rule: 'missing-topic',
      key: `missing-topic:${slug}`,
      evidence: failTokens('search', list.map(dayOf)),
      title: `Retro: add a record or alias for "${shown}" (${String(list.length)} zero-hit searches)`,
      subject: shown,
      count: list.length,
    });
  }

  // flagged-fact: a person flagged a current fact or an active surface.
  const flags = inside.filter((e): e is FlagSignal => e.kind === 'fact_flag');
  for (const [id, list] of grouped(flags, (e) => e.id)) {
    const record = liveFactOrSurface(ledger, id);
    if (record === undefined) continue;
    const reasons = [...new Set(list.map((f) => f.reason_code as string))].sort();
    findings.push({
      rule: 'flagged-fact',
      key: `flagged-fact:${id}`,
      evidence: failTokens(id, list.map(dayOf)),
      title: `Retro: check flagged record ${id} (${reasons.join(', ')})`,
      subject: id,
      ...optionalOwner(presentPerson(ledger, record.data.owner)),
      count: list.length,
    });
  }

  // proposal-churn: 3 or more rejected proposals for one record, in the window or 30 days.
  const thirty = addDays(today, -(RETRO_CHURN_DAYS - 1));
  const churnFrom = since < thirty ? since : thirty;
  const rejected = rejections.filter((r) => r.on >= churnFrom && r.on <= today);
  for (const [id, list] of grouped(rejected, (r) => r.target)) {
    if (list.length < RETRO_CHURN_REJECTIONS) continue;
    const record = ledger.records.find((r) => r.id === id);
    if (record === undefined) continue;
    findings.push({
      rule: 'proposal-churn',
      key: `proposal-churn:${id}`,
      evidence: failTokens(
        id,
        list.map((r) => r.on),
      ),
      title: `Retro: clarify spec or rules for ${id} (${String(list.length)} rejected proposals)`,
      subject: id,
      ...optionalOwner(presentPerson(ledger, record.data.owner)),
      count: list.length,
    });
  }

  const gateRefusals: Record<string, number> = {};
  for (const gate of SIGNAL_GATES) {
    const n = inside.filter((e) => e.kind === 'gate_refusal' && e.gate === gate).length;
    if (n > 0) gateRefusals[gate] = n;
  }
  return {
    findings: findings.sort(byEvidence),
    signals: { events: inside.length, gateRefusals, caveat: SIGNALS_GATE_CAVEAT },
  };
}
