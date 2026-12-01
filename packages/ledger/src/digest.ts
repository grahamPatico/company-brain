/**
 * The daily digest and the weekly review page (SPEC-0017, draft). Both are built from a loaded
 * ledger and a date by pure functions: this module reads no file and writes nothing (REQ-268,
 * REQ-274). The callers load the proposals and the metrics history and pass them in.
 *
 * The proposal, check, warning and WIP lists come straight from the checks that already exist;
 * this module adds only the stalled rule, the closed list, the review line and the low-risk list.
 */
import { addDays } from './agenda.js';
import { checkWarnings } from './freshness.js';
import {
  checkerMode,
  checkLedger,
  daysBetween,
  formatIssue,
  isLive,
  resolveOwner,
} from './gates.js';
import { nextId } from './ids.js';
import { repeatRateBetween, repeatReport, type RepeatRateWindow } from './learning.js';
import { oneLine } from './operations.js';
import { metricsSnapshot, type MetricsSnapshot } from './propagation.js';
import { listProposedInPlace, type ProposalEntry, type ProposalKind } from './proposals.js';
import { readRetroSection } from './retro.js';
import { isIsoDate, type Miss, type Review, type WorkItem } from './schemas.js';
import type { SignalSummary } from './signals.js';
import {
  checkerProof,
  hasProofChecker,
  isOtherThanOwner,
  stepSections,
  verifiedByText,
  type CheckerProof,
} from './steps.js';
import { allIds, type Issue, type Ledger, type LedgerRecord } from './store.js';

/** A work item is stalled when its last change is this many days before today or more (REQ-269). */
export const STALL_DAYS = 7;

/** The weekly review line says overdue when the latest held review is more than this many days old. */
export const REVIEW_DUE_DAYS = 7;

/** The nine digest sections, in the order they are printed (REQ-268, REQ-272). */
export const DIGEST_HEADINGS = [
  'Proposals waiting',
  'Check problems',
  'Late',
  'Stalled',
  'Surfaces out of sync',
  'Date warnings',
  'Work in progress against the cap',
  'Closed',
  'Weekly review',
] as const;

/** The eleven agenda headings of the review page, in order (REQ-276). */
export const REVIEW_HEADINGS = [
  'Closed this week',
  'Late and stalled',
  'Project reviews and exits',
  'Work in progress against caps',
  'Stale facts and pages',
  'Low-risk items closed without a second person',
  'Misses',
  'Proposals and proposed rule changes',
  'Not tracked yet',
  'Decisions needed',
  'Numbers',
] as const;

/** The list under agenda item 6 of items closed on proof (SPEC-0018, REQ-294). */
export const CLOSED_ON_PROOF_HEADING = 'Closed on proof, no second person:';

/** The line before that list when checker mode is on (SPEC-0018, REQ-294). */
export function checkerModeLine(decision: string): string {
  return `Checker mode is on (${decision}): proof stands in for a second person on standard-risk work.`;
}

/** The caveat printed under the low-risk heading (REQ-281). */
export const LOW_RISK_CAVEAT =
  'Caveat: the ledger does not record who closed an item or when (updated stands in for the close date, and Verified by is free text), so this lists low-risk items with no second check on record.';

/** Agenda item 9: what the outline asks for and the ledger does not hold yet (REQ-282). */
export const NOT_TRACKED_LINES = [
  '- Inquiry response times: on the outline agenda; the ledger does not hold them yet.',
  '- Customer conversations against quota: on the outline agenda; the ledger does not hold them yet.',
] as const;

/** Agenda item 10: always empty apart from this line (REQ-282). */
export const DECISIONS_LINE =
  '- Record each decision as a DEC record (brain new decision); this page records none.';

/** One entry in the Proposals waiting section. */
export interface DigestProposalEntry {
  /** A file in proposals/, or a work item written in place with status proposed. */
  source: 'file' | 'in_place';
  /** The proposal file name (WI-0008-1) or the id of the work item proposed in place. */
  name: string;
  /** For a proposal file: what it would do, or `unreadable` when it does not parse. */
  kind?: ProposalKind;
  target: string;
  title?: string;
  /** What a proposal file says about who wrote it; `unknown` for a work item proposed in place. */
  author: string;
  /** The owner of a work item proposed in place. */
  owner?: string;
  ageDays?: number;
}

export interface DigestProposals {
  count: number;
  /** Age in days of the oldest entry, or null when nothing waits. */
  oldestDays: number | null;
  /** Always true: a proposal carries no owner of its own, so this section is never filtered. */
  allOwners: true;
  entries: DigestProposalEntry[];
}

/** One work item line: the owner is the person behind it (the holder of a role). */
export interface DigestWorkLine {
  id: string;
  title: string;
  owner: string;
  status: string;
}

export interface DigestLate extends DigestWorkLine {
  due: string;
  daysLate: number;
}

export interface DigestStalled extends DigestWorkLine {
  /** The last change: `updated`, or for a project the latest `updated` of it and its steps. */
  updated: string;
  daysSince: number;
}

export interface DigestWip {
  person: string;
  active: number;
  cap: number;
  overCap: boolean;
}

export interface DigestClosed {
  id: string;
  type: string;
  title: string;
  owner: string;
  status: string;
  updated: string;
  /** A done work item checked by proof, and the proof on record (SPEC-0018, REQ-294). */
  proof?: CheckerProof;
}

export interface DigestReview {
  /** The latest review with status held. */
  lastHeld?: { id: string; date: string };
  /** No review was held, or the latest was more than 7 days before today. */
  overdue: boolean;
  /** Reviews still prepared and not held, by id. */
  prepared: string[];
}

/** The digest as one plain object; `brain digest --json` prints exactly this (REQ-273). */
export interface Digest {
  date: string;
  person?: string;
  proposals: DigestProposals;
  problems: Issue[];
  late: DigestLate[];
  stalled: DigestStalled[];
  outOfSync: Issue[];
  warnings: Issue[];
  wip: DigestWip[];
  closed: DigestClosed[];
  review: DigestReview;
  /** The local signal summary the caller read, when it passed one (SPEC-0027, REQ-496). */
  local?: SignalSummary;
}

export interface DigestOptions {
  /** Keep only what belongs to this person (REQ-271). */
  person?: string;
  /**
   * A local signal summary the caller read beforehand (SPEC-0027, REQ-496). The digest stays
   * pure: it never reads the signal file itself.
   */
  signals?: SignalSummary;
}

function isWorkItem(record: LedgerRecord): record is LedgerRecord<WorkItem> {
  return record.data.type === 'work_item';
}

function personOf(ledger: Ledger, record: LedgerRecord): string {
  return resolveOwner(ledger, record.data.owner) ?? record.data.owner;
}

function byId(a: { id: string }, b: { id: string }): number {
  return a.id.localeCompare(b.id);
}

/** "1 day" or "n days". */
function days(n: number): string {
  return `${String(n)} ${n === 1 ? 'day' : 'days'}`;
}

/** The Monday of the week (Monday to Sunday) that holds a YYYY-MM-DD date (REQ-278). */
export function weekStart(date: string): string {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}

/** True when two dates fall in the same Monday to Sunday week. */
export function sameWeek(a: string, b: string): boolean {
  return weekStart(a) === weekStart(b);
}

/**
 * The last change of a work item: its own `updated`, or for a project the latest `updated` of
 * the project and of every work item whose `parent` is the project (REQ-269).
 */
export function lastChange(ledger: Ledger, record: LedgerRecord<WorkItem>): string {
  let latest = record.data.updated;
  if (record.data.kind !== 'project') return latest;
  for (const r of ledger.records) {
    if (isWorkItem(r) && r.data.parent === record.id && r.data.updated > latest) {
      latest = r.data.updated;
    }
  }
  return latest;
}

/** Active or blocked work items, not routines, last changed STALL_DAYS or more ago; longest first. */
export function stalledItems(ledger: Ledger, today: string): DigestStalled[] {
  const out: DigestStalled[] = [];
  for (const record of ledger.records) {
    if (!isWorkItem(record)) continue;
    const item = record.data;
    if (item.status !== 'active' && item.status !== 'blocked') continue;
    if (item.kind === 'routine') continue;
    const updated = lastChange(ledger, record);
    const daysSince = daysBetween(updated, today);
    if (daysSince < STALL_DAYS) continue;
    out.push({
      id: record.id,
      title: item.title,
      owner: personOf(ledger, record),
      status: item.status,
      updated,
      daysSince,
    });
  }
  return out.sort((a, b) => b.daysSince - a.daysSince || byId(a, b));
}

/** Live work items not in triage whose due date is before today, oldest due first (REQ-270). */
export function lateItems(ledger: Ledger, today: string): DigestLate[] {
  return ledger.records
    .filter(isWorkItem)
    .filter((r) => isLive(r) && r.data.status !== 'triage' && r.data.due < today)
    .map((r) => ({
      id: r.id,
      title: r.data.title,
      owner: personOf(ledger, r),
      status: r.data.status,
      due: r.data.due,
      daysLate: daysBetween(r.data.due, today),
    }))
    .sort((a, b) => a.due.localeCompare(b.due) || byId(a, b));
}

/** Work items and goals done or stopped with `updated` from `from` to `to`, by id. */
export function closedBetween(ledger: Ledger, from: string, to: string): DigestClosed[] {
  return ledger.records
    .filter(
      (r) =>
        (r.data.type === 'work_item' || r.data.type === 'goal') &&
        (r.data.status === 'done' || r.data.status === 'stopped') &&
        r.data.updated >= from &&
        r.data.updated <= to,
    )
    .map((r): DigestClosed => {
      const proof =
        r.data.status === 'done' && hasProofChecker(ledger, r)
          ? checkerProof(ledger, r)
          : undefined;
      return {
        id: r.id,
        type: r.type,
        title: r.data.title,
        owner: personOf(ledger, r),
        status: r.data.status,
        updated: r.data.updated,
        ...(proof?.ok ? { proof: proof.proof } : {}),
      };
    })
    .sort(byId);
}

/** The weekly review line: the latest held review, whether one is overdue, and prepared ones. */
export function reviewStatus(ledger: Ledger, today: string): DigestReview {
  const reviews = ledger.records.filter((r): r is LedgerRecord<Review> => r.data.type === 'review');
  const held = reviews
    .filter((r) => r.data.status === 'held' && r.data.date <= today)
    .map((r) => ({ id: r.id, date: r.data.date }))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  const lastHeld = held[0];
  return {
    ...(lastHeld ? { lastHeld } : {}),
    overdue: lastHeld === undefined || daysBetween(lastHeld.date, today) > REVIEW_DUE_DAYS,
    prepared: reviews
      .filter((r) => r.data.status === 'prepared')
      .map((r) => r.id)
      .sort(),
  };
}

function proposalEntries(
  ledger: Ledger,
  proposals: readonly ProposalEntry[],
  today: string,
): DigestProposalEntry[] {
  const files = proposals.map((p): DigestProposalEntry => ({
    source: 'file',
    name: p.name,
    kind: p.kind,
    target: p.target,
    ...(p.title !== undefined ? { title: p.title } : {}),
    author: p.author,
    ...(p.ageDays !== undefined ? { ageDays: p.ageDays } : {}),
  }));
  const inPlace = listProposedInPlace(ledger, today).map((p): DigestProposalEntry => ({
    source: 'in_place',
    name: p.id,
    target: p.id,
    title: p.title,
    author: 'unknown',
    owner: p.owner,
    ageDays: p.ageDays,
  }));
  return [...files, ...inPlace];
}

/**
 * Build the digest for one date (REQ-268). `proposals` is what `listProposals` returned for the
 * same ledger and date. Sections 1, 2, 5, 6 and 7 hold exactly what their sources return; with
 * `options.person` the record lines, issues, warnings and WIP rows are kept for that person only,
 * and the proposals stay unfiltered (REQ-271). Reads no file and writes nothing.
 */
export function buildDigest(
  ledger: Ledger,
  proposals: readonly ProposalEntry[],
  today: string,
  options: DigestOptions = {},
): Digest {
  const who = options.person;
  const mine = (owner: string): boolean => who === undefined || owner === who;
  const recordIsMine = (id: string | undefined): boolean => {
    if (who === undefined || id === undefined) return true;
    const record = ledger.records.find((r) => r.id === id);
    return record === undefined || personOf(ledger, record) === who;
  };
  const issues = checkLedger(ledger, today).filter((i) => recordIsMine(i.id));
  const entries = proposalEntries(ledger, proposals, today);
  const ages = entries.flatMap((e) => (e.ageDays === undefined ? [] : [e.ageDays]));
  return {
    date: today,
    ...(who !== undefined ? { person: who } : {}),
    proposals: {
      count: entries.length,
      oldestDays: ages.length > 0 ? Math.max(...ages) : null,
      allOwners: true,
      entries,
    },
    problems: issues.filter((i) => i.gate !== 'G6'),
    late: lateItems(ledger, today).filter((l) => mine(l.owner)),
    stalled: stalledItems(ledger, today).filter((l) => mine(l.owner)),
    outOfSync: issues.filter((i) => i.gate === 'G6'),
    warnings: checkWarnings(ledger, today).filter((i) => recordIsMine(i.id)),
    wip: metricsSnapshot(ledger, today)
      .wip.filter((w) => mine(w.person))
      .map((w) => ({ ...w, overCap: w.active > w.cap })),
    closed: closedBetween(ledger, addDays(today, -1), today).filter((c) => mine(c.owner)),
    review: reviewStatus(ledger, today),
    ...(options.signals !== undefined ? { local: options.signals } : {}),
  };
}

function proposalLine(entry: DigestProposalEntry): string {
  const age = entry.ageDays !== undefined ? `, ${days(entry.ageDays)} old` : '';
  if (entry.source === 'in_place') {
    return `${oneLine(entry.name)} ${oneLine(entry.title ?? '')} (proposed in place, owner ${oneLine(entry.owner ?? '?')}${age})`;
  }
  return `${oneLine(entry.name)} ${oneLine(entry.title ?? '')} (target ${oneLine(entry.target) || '?'}, says it is from ${oneLine(entry.author)}${age})`;
}

/** Digest section 1 as lines without indentation. */
function proposalLines(p: DigestProposals): string[] {
  if (p.count === 0) return [];
  return [
    `${String(p.count)} waiting, oldest ${days(p.oldestDays ?? 0)}; all owners (a proposal carries no owner)`,
    ...p.entries.map(proposalLine),
  ];
}

function lateLine(l: DigestLate): string {
  return `${l.id} ${oneLine(l.title)} (owner ${l.owner}, due ${l.due}, ${days(l.daysLate)} late)`;
}

function stalledLine(s: DigestStalled): string {
  return `${s.id} ${oneLine(s.title)} (owner ${s.owner}, ${s.status}, last changed ${s.updated}, ${days(s.daysSince)} ago)`;
}

function wipLine(w: DigestWip): string {
  return `${w.person} ${String(w.active)} of ${String(w.cap)}${w.overCap ? ', over cap' : ''}`;
}

function closedLine(c: DigestClosed): string {
  const mark = c.proof ? `, closed on proof (${oneLine(c.proof.by)})` : '';
  return `${c.id} ${oneLine(c.title)} (${c.status}, owner ${c.owner}, ${c.updated})${mark}`;
}

function issueLine(issue: Issue): string {
  return oneLine(formatIssue(issue));
}

function reviewLines(r: DigestReview): string[] {
  const lines: string[] = [];
  if (r.lastHeld === undefined) lines.push('No review was ever held.');
  else if (r.overdue) {
    lines.push(
      `No review was held in the last 7 days; the latest was ${r.lastHeld.id} on ${r.lastHeld.date}.`,
    );
  } else lines.push(`Last review held: ${r.lastHeld.id} on ${r.lastHeld.date}.`);
  if (r.prepared.length > 0) {
    lines.push(`Still prepared, not held: ${r.prepared.join(', ')}.`);
  }
  return lines;
}

/** The nine sections as [heading, count, lines] in order. */
function digestSections(d: Digest): [string, number, string[]][] {
  const [h1, h2, h3, h4, h5, h6, h7, h8, h9] = DIGEST_HEADINGS;
  return [
    [h1, d.proposals.count, proposalLines(d.proposals)],
    [h2, d.problems.length, d.problems.map(issueLine)],
    [h3, d.late.length, d.late.map(lateLine)],
    [h4, d.stalled.length, d.stalled.map(stalledLine)],
    [h5, d.outOfSync.length, d.outOfSync.map(issueLine)],
    [h6, d.warnings.length, d.warnings.map(issueLine)],
    [h7, d.wip.length, d.wip.map(wipLine)],
    [h8, d.closed.length, d.closed.map(closedLine)],
    [h9, d.review.prepared.length + (d.review.lastHeld ? 1 : 0), reviewLines(d.review)],
  ];
}

/**
 * The digest as text (REQ-272): `Digest for <ledger> on <date>`, then each section as
 * `<Heading> (<count>)` and its lines, or one line saying it is empty. Record text is printed as
 * one line with control characters removed.
 */
export function formatDigest(digest: Digest, ledgerLabel: string): string {
  const out = [
    `Digest for ${oneLine(ledgerLabel)} on ${digest.date}${
      digest.person !== undefined ? ` for ${digest.person}` : ''
    }`,
  ];
  for (const [heading, count, lines] of digestSections(digest)) {
    out.push('', `${heading} (${String(count)})`);
    out.push(...(lines.length > 0 ? lines.map((l) => `  ${l}`) : ['  None.']));
  }
  const local = digest.local;
  if (local !== undefined) {
    const total =
      local.zeroHit.count + local.staleOpens.count + local.flags.count + local.gateRefusals.count;
    if (total > 0) {
      const repeated = local.zeroHit.queries.filter((q) => q.count >= 3).length;
      const hot = local.staleOpens.records.filter((r) => r.count >= 5).length;
      out.push(
        '',
        'Local friction (14 days, this machine)',
        `  ${String(local.zeroHit.count)} zero-hit searches (${String(repeated)} repeated 3 or more times), ${String(local.staleOpens.count)} opens while stale or out of sync (${String(hot)} records 5 or more times), ${String(local.flags.records.length)} flagged records, ${String(local.gateRefusals.count)} gate refusals. See brain signals.`,
      );
    }
  }
  return `${out.join('\n')}\n`;
}

/** A verification counts as a second check when it passed and names someone other than the owner. */
function hasSecondCheck(ledger: Ledger, record: LedgerRecord<WorkItem>): boolean {
  return stepSections(record.body).some(
    (section) =>
      section.kind === 'verification' &&
      section.verdict === 'pass' &&
      isOtherThanOwner(ledger, record, verifiedByText(section)),
  );
}

/** Work items checked by proof and done in the window, by id (SPEC-0018, REQ-294). */
export function closedOnProof(ledger: Ledger, from: string, to: string): LedgerRecord<WorkItem>[] {
  return ledger.records
    .filter(isWorkItem)
    .filter(
      (r) =>
        hasProofChecker(ledger, r) &&
        r.data.status === 'done' &&
        r.data.updated >= from &&
        r.data.updated <= to,
    )
    .sort(byId);
}

/** Low-risk work items done in the window with no passing Verification by someone else (REQ-281). */
export function lowRiskUnchecked(
  ledger: Ledger,
  from: string,
  to: string,
): LedgerRecord<WorkItem>[] {
  return ledger.records
    .filter(isWorkItem)
    .filter(
      (r) =>
        r.data.risk_class === 'low' &&
        r.data.status === 'done' &&
        r.data.updated >= from &&
        r.data.updated <= to &&
        !hasSecondCheck(ledger, r),
    )
    .sort(byId);
}

export interface ReviewPageOptions {
  owner: string;
  successor?: string;
  /** The first day of the window; defaults to six days before today. */
  since?: string;
}

/** The record `brain review` writes: its front matter and body (REQ-276). */
export interface ReviewPage {
  fields: Record<string, unknown>;
  body: string;
  /** The Monday of the week of today. */
  week: string;
  window: { from: string; to: string };
}

function bullets(lines: readonly string[]): string[] {
  return lines.map((l) => `- ${l}`);
}

/** A line read back from metrics.jsonl may be partial or hand edited, so every part is unknown. */
interface StoredSnapshot {
  date?: unknown;
  work?: unknown;
  surfaces?: unknown;
  misses?: unknown;
  issues?: unknown;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A finite number stored at `group.key`, or undefined for anything else. */
function storedNumber(group: unknown, key: string): number | undefined {
  if (!isPlainObject(group)) return undefined;
  const value = group[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** The sum of the issue counts, or undefined when any count is not a finite number. */
function storedProblems(issues: unknown): number | undefined {
  if (issues === undefined) return 0;
  if (!isPlainObject(issues)) return undefined;
  let total = 0;
  for (const value of Object.values(issues)) {
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
    total += value;
  }
  return total;
}

function numberLines(now: MetricsSnapshot, stored: readonly MetricsSnapshot[]): string[] {
  const history = (stored as readonly unknown[]).filter(isPlainObject) as StoredSnapshot[];
  const nowProblems = storedProblems(now.issues) ?? 0;
  const lines = [
    `- Work: ${String(now.work.open)} open, ${String(now.work.active)} active, ${String(now.work.overdue)} overdue. Pages out of date: ${String(now.surfaces.outOfSync)} of ${String(now.surfaces.active)}. Open misses: ${String(now.misses.open)}. Check problems: ${String(nowProblems)}.`,
  ];
  const earlier = history
    .flatMap((s) =>
      typeof s.date === 'string' && isIsoDate(s.date) && s.date < now.date
        ? [{ ...s, date: s.date }]
        : [],
    )
    .at(-1);
  if (earlier === undefined) {
    lines.push('- No earlier line in metrics.jsonl to compare with.');
    return lines;
  }
  // A value missing from the earlier line counts as 0; one that is not a number is unknown.
  const change = (group: unknown, key: string, b: number): string => {
    const present = isPlainObject(group) && group[key] !== undefined;
    const a = present ? storedNumber(group, key) : 0;
    if (a === undefined) return 'unknown';
    const delta = b - a;
    return delta > 0 ? `+${String(delta)}` : String(delta);
  };
  const earlierProblems = storedProblems(earlier.issues);
  const problemChange =
    earlierProblems === undefined
      ? 'unknown'
      : nowProblems - earlierProblems > 0
        ? `+${String(nowProblems - earlierProblems)}`
        : String(nowProblems - earlierProblems);
  lines.push(
    `- Change since ${earlier.date}: open ${change(earlier.work, 'open', now.work.open)}, overdue ${change(earlier.work, 'overdue', now.work.overdue)}, pages out of date ${change(earlier.surfaces, 'outOfSync', now.surfaces.outOfSync)}, open misses ${change(earlier.misses, 'open', now.misses.open)}, check problems ${problemChange}.`,
  );
  return lines;
}

/** Agenda item 8 says this when no work item has a Retro section dated in the window (REQ-377). */
export const RETRO_NOT_RUN_LINE = 'No retro proposal was written in this window.';

/** The days in each window of the windowed repeat rate (SPEC-0021, REQ-371, REQ-378). */
export const REPEAT_WINDOW_DAYS = 28;

/** The last 28 days to today and the 28 days before them, as `repeatRateBetween` counts them. */
export function repeatWindows(
  ledger: Ledger,
  today: string,
): { last28: RepeatRateWindow; prior28: RepeatRateWindow } {
  const from = addDays(today, -(REPEAT_WINDOW_DAYS - 1));
  return {
    last28: repeatRateBetween(ledger, from, today),
    prior28: repeatRateBetween(ledger, addDays(from, -REPEAT_WINDOW_DAYS), addDays(from, -1)),
  };
}

/** The last line of agenda item 7 (REQ-378). */
export function windowedRepeatLine(ledger: Ledger, today: string): string {
  const { last28, prior28 } = repeatWindows(ledger, today);
  return `Repeat rate, last 28 days: ${String(last28.repeats)} of ${String(last28.misses)}; the 28 days before: ${String(prior28.repeats)} of ${String(prior28.misses)}.`;
}

/**
 * The weekly review page (REQ-276): front matter for a new review record with status prepared,
 * and a body with the eleven agenda headings in order, each filled from the ledger or `None.`.
 * `history` is what `metricsHistory` returned. Pure: reads no file and writes nothing.
 */
export function reviewPage(
  ledger: Ledger,
  proposals: readonly ProposalEntry[],
  history: readonly MetricsSnapshot[],
  today: string,
  options: ReviewPageOptions,
): ReviewPage {
  const from = options.since ?? addDays(today, -6);
  const week = weekStart(today);
  const digest = buildDigest(ledger, proposals, today);
  const warnings = checkWarnings(ledger, today);
  const closed = closedBetween(ledger, from, today);
  const inWindow = (date: string): boolean => date >= from && date <= today;

  const upcoming = ledger.records
    .filter(isWorkItem)
    .filter((r) => {
      const review = r.data.review_date;
      return (
        r.data.kind === 'project' &&
        isLive(r) &&
        review !== undefined &&
        review >= today &&
        daysBetween(today, review) <= 7
      );
    })
    .sort(byId)
    .map(
      (r) =>
        `${r.id} ${oneLine(r.data.title)}: review on ${r.data.review_date ?? ''}; exit: "${oneLine(r.data.exit ?? '')}"`,
    );

  const misses = ledger.records.filter((r): r is LedgerRecord<Miss> => r.data.type === 'miss');
  const newMisses = misses.filter((m) => inWindow(m.data.created));
  const openMisses = misses.filter(
    (m) => m.data.status === 'open' && !newMisses.some((n) => n.id === m.id),
  );
  const chains = repeatReport(ledger).chains;

  // SPEC-0021, REQ-377: retro proposals waiting, read from their Retro sections only.
  const retro = ledger.records.filter(isWorkItem).flatMap((r) => {
    const read = readRetroSection(r.body);
    return read?.ok === true ? [{ record: r, read }] : [];
  });
  const retroLines = retro
    .filter(({ record }) => record.data.status === 'proposed')
    .sort((a, b) => byId(a.record, b.record))
    .map(
      ({ record, read }) =>
        `Retro: ${record.id} ${oneLine(record.data.title)} (${read.key}; evidence ${read.evidence.join(', ')})`,
    );
  const retroRan = retro.some(({ read }) => inWindow(read.date));

  const items: string[][] = [
    // 1. Closed this week
    bullets(closed.map(closedLine)),
    // 2. Late and stalled
    bullets([
      ...digest.late.map((l) => `Late: ${lateLine(l)}`),
      ...digest.stalled.map((s) => `Stalled: ${stalledLine(s)}`),
    ]),
    // 3. Project reviews and exits
    bullets([
      ...warnings.filter((w) => w.gate === 'clock').map(issueLine),
      ...upcoming.map((u) => `Coming up: ${u}`),
    ]),
    // 4. Work in progress against caps
    bullets(digest.wip.map(wipLine)),
    // 5. Stale facts and pages
    bullets([
      ...warnings.filter((w) => w.gate === 'fresh' || w.gate === 'scope').map(issueLine),
      ...digest.outOfSync.map(issueLine),
    ]),
    // 6. Low-risk items closed without a second person
    (() => {
      const list = lowRiskUnchecked(ledger, from, today).map(
        (r) =>
          `${r.id} ${oneLine(r.data.title)} (owner ${personOf(ledger, r)}, checker ${r.data.checker})`,
      );
      const mode = checkerMode(ledger);
      const onProof = closedOnProof(ledger, from, today).map((r) => {
        const result = checkerProof(ledger, r);
        const detail = result.ok
          ? `${result.proof.kind} proof, verified by ${oneLine(result.proof.by)} on ${result.proof.date}`
          : `no proof on record: ${oneLine(result.reason)}`;
        return `${r.id} ${oneLine(r.data.title)} (owner ${personOf(ledger, r)}, ${detail})`;
      });
      return [
        LOW_RISK_CAVEAT,
        '',
        ...(list.length > 0 ? bullets(list) : ['None.']),
        '',
        ...(mode.on && mode.decision !== undefined ? [checkerModeLine(mode.decision), ''] : []),
        CLOSED_ON_PROOF_HEADING,
        '',
        ...(onProof.length > 0 ? bullets(onProof) : ['None.']),
      ];
    })(),
    // 7. Misses
    bullets([
      ...newMisses.map(
        (m) => `${m.id} ${oneLine(m.data.title)} (created ${m.data.created}, ${m.data.status})`,
      ),
      ...openMisses.map((m) => `Open: ${m.id} ${oneLine(m.data.title)}`),
      ...chains.map(
        (c) =>
          `Repeats: ${c.root} ${String(c.length)} times, latest ${c.latest} (${c.ids.join(', ')})`,
      ),
      windowedRepeatLine(ledger, today),
    ]),
    // 8. Proposals and proposed rule changes
    bullets([
      ...retroLines,
      ...(retroRan ? [] : [RETRO_NOT_RUN_LINE]),
      ...proposalLines(digest.proposals),
      ...misses
        .filter((m) => m.data.status === 'open' && m.data.rule_change !== undefined)
        .map((m) => `${m.id} proposes a rule change: ${oneLine(m.data.rule_change ?? '')}`),
    ]),
    // 9. Not tracked yet
    [...NOT_TRACKED_LINES],
    // 10. Decisions needed
    [DECISIONS_LINE],
    // 11. Numbers
    numberLines(metricsSnapshot(ledger, today), history),
  ];

  const body: string[] = [
    `Window: ${from} to ${today}. Owner: ${options.owner}. ${
      options.successor !== undefined
        ? `Successor: ${options.successor}.`
        : 'Successor: not named. Name one.'
    }`,
    '',
    'Prepared by brain review from the ledger. A person holds the review, sets the status to held, fills in attendees and records each decision as a DEC record.',
  ];
  REVIEW_HEADINGS.forEach((heading, i) => {
    const content = items[i] ?? [];
    body.push('', `## ${String(i + 1)}. ${heading}`, '');
    body.push(...(content.length > 0 ? content : ['None.']));
  });

  return {
    fields: {
      id: nextId('review', allIds(ledger)),
      type: 'review',
      title: `Weekly review, week of ${week}`,
      owner: options.owner,
      status: 'prepared',
      created: today,
      updated: today,
      date: today,
      attendees: [],
      closed: closed.map((c) => c.id),
      ...(options.successor !== undefined ? { successor: options.successor } : {}),
    },
    body: `${body.join('\n')}\n`,
    week,
    window: { from, to: today },
  };
}
