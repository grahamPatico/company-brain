/**
 * Date checks that warn and never refuse (SPEC-0016): freshness of facts and surfaces, the exit
 * clock on projects, and the scope lock on steps added after a spec was approved.
 *
 * Nothing that writes calls `checkWarnings` (REQ-252), so a warning can never refuse a write, an
 * approve, a close or a stop. `checkLedger` stays exactly as it was and returns problems only.
 */
import { daysBetween } from './gates.js';
import { oneLine } from './operations.js';
import type { Fact, Spec, Surface, WorkItem } from './schemas.js';
import type { Issue, IssueGate, Ledger, LedgerRecord } from './store.js';

/** Subjects whose facts go stale after 30 days by default (outline L5). */
export const SHORT_FRESH_SUBJECTS: ReadonlySet<string> = new Set([
  'price',
  'lead_time',
  'product_spec',
]);
/** Default freshness limit in days for a price, lead time or product spec. */
export const SHORT_FRESH_DAYS = 30;
/** Default freshness limit in days for everything else. */
export const DEFAULT_FRESH_DAYS = 90;

/** Project statuses the exit clock and the scope lock watch (REQ-257, REQ-260). */
const OPEN_PROJECT_STATUSES: ReadonlySet<string> = new Set(['ready', 'active', 'blocked']);

const WARNING_ORDER: readonly IssueGate[] = ['fresh', 'clock', 'scope'];

/** "1 day" or "n days". */
function dayCount(n: number): string {
  return `${String(n)} ${n === 1 ? 'day' : 'days'}`;
}

function isType<T extends LedgerRecord['data']['type']>(
  record: LedgerRecord,
  type: T,
): record is LedgerRecord<Extract<LedgerRecord['data'], { type: T }>> {
  return record.data.type === type;
}

function warn(gate: IssueGate, record: LedgerRecord, message: string): Issue {
  return { gate, id: record.id, file: record.file, message, level: 'warning' };
}

/** The date a person last confirmed a fact: the later of `verified` and `updated` (REQ-254). */
export function lastConfirmed(fact: Fact): string {
  return fact.verified !== undefined && fact.verified > fact.updated ? fact.verified : fact.updated;
}

/** A fact's freshness limit in days: `fresh_days`, else 30 for a short subject, else 90. */
export function factFreshLimit(fact: Fact): number {
  if (fact.fresh_days !== undefined) return fact.fresh_days;
  return fact.subject !== undefined && SHORT_FRESH_SUBJECTS.has(fact.subject)
    ? SHORT_FRESH_DAYS
    : DEFAULT_FRESH_DAYS;
}

/**
 * A surface's freshness limit in days: `fresh_days`, else 30 when it cites a current fact with a
 * short subject, else 90 (REQ-255).
 */
export function surfaceFreshLimit(ledger: Ledger, surface: Surface): number {
  if (surface.fresh_days !== undefined) return surface.fresh_days;
  const short = surface.cites.some((id) => {
    const fact = ledger.records.find((r) => r.id === id);
    return (
      fact?.data.type === 'fact' &&
      fact.data.status === 'current' &&
      fact.data.subject !== undefined &&
      SHORT_FRESH_SUBJECTS.has(fact.data.subject)
    );
  });
  return short ? SHORT_FRESH_DAYS : DEFAULT_FRESH_DAYS;
}

/** Current facts and active surfaces nobody has confirmed within their limit (REQ-254, REQ-255). */
export function checkFreshness(ledger: Ledger, today: string): Issue[] {
  const issues: Issue[] = [];
  for (const record of ledger.records) {
    if (isType(record, 'fact')) {
      const fact = record.data;
      if (fact.status !== 'current') continue;
      const since = lastConfirmed(fact);
      const days = daysBetween(since, today);
      const limit = factFreshLimit(fact);
      if (days <= limit) continue;
      issues.push(
        warn(
          'fresh',
          record,
          `${fact.subject ?? 'no subject'} fact last confirmed on ${since}, ${dayCount(days)} ago, over its limit of ${dayCount(limit)}; run "brain verify ${record.id}" if it still holds, "brain change ${record.id}" if it changed, or retire it`,
        ),
      );
    } else if (isType(record, 'surface')) {
      const surface = record.data;
      if (surface.status !== 'active') continue;
      const days = daysBetween(surface.verified, today);
      const limit = surfaceFreshLimit(ledger, surface);
      if (days <= limit) continue;
      issues.push(
        warn(
          'fresh',
          record,
          `${oneLine(surface.location)}: last verified on ${surface.verified}, ${dayCount(days)} ago, over its limit of ${dayCount(limit)}; check the page against the facts it cites, then run "brain verify ${record.id}"`,
        ),
      );
    }
  }
  return issues;
}

function openProjects(ledger: Ledger): LedgerRecord<WorkItem>[] {
  return ledger.records.filter(
    (r): r is LedgerRecord<WorkItem> =>
      isType(r, 'work_item') &&
      r.data.kind === 'project' &&
      OPEN_PROJECT_STATUSES.has(r.data.status),
  );
}

/** Open projects past the review date they agreed to (REQ-257, REQ-258). */
export function checkExitClock(ledger: Ledger, today: string): Issue[] {
  const issues: Issue[] = [];
  for (const record of openProjects(ledger)) {
    const review = record.data.review_date;
    if (review === undefined || review >= today) continue;
    const days = daysBetween(review, today);
    issues.push(
      warn(
        'clock',
        record,
        `project review was due on ${review}, ${dayCount(days)} overdue; exit: "${oneLine(record.data.exit ?? '')}". A review asks whether the project still meets its exit: hold it, then set the next review_date, or close or stop the project`,
      ),
    );
  }
  return issues;
}

/** Steps added to a project after its spec was approved, without an accepted decision (REQ-260, REQ-261). */
export function checkScopeLock(ledger: Ledger): Issue[] {
  const byId = new Map(ledger.records.map((r) => [r.id, r]));
  const issues: Issue[] = [];
  for (const project of openProjects(ledger)) {
    const specId = project.data.spec;
    if (specId === undefined) continue;
    const specRecord = byId.get(specId);
    if (specRecord === undefined || !isType(specRecord, 'spec')) continue;
    const spec: Spec = specRecord.data;
    if (spec.status !== 'approved') continue;
    const children = ledger.records.filter(
      (r): r is LedgerRecord<WorkItem> =>
        isType(r, 'work_item') && r.data.parent === project.id && r.data.status !== 'stopped',
    );
    if (spec.approved_on === undefined) {
      if (children.length > 0) {
        issues.push(
          warn(
            'scope',
            project,
            `cannot check for steps added after ${specId} was approved: ${specId} has no approved_on; the person who approved it writes the approval date there`,
          ),
        );
      }
      continue;
    }
    const approvedOn = spec.approved_on;
    for (const child of children) {
      if (child.data.created <= approvedOn) continue;
      const decisionId = child.data.scope_decision;
      const decision = decisionId === undefined ? undefined : byId.get(decisionId);
      if (decision?.data.type === 'decision' && decision.data.status === 'accepted') continue;
      const why =
        decisionId === undefined
          ? 'with no accepted decision'
          : decision === undefined
            ? `and scope_decision ${decisionId} does not exist`
            : decision.data.type === 'decision'
              ? `and scope_decision ${decisionId} is ${decision.data.status}, not accepted`
              : `and scope_decision ${decisionId} is not a decision`;
      issues.push(
        warn(
          'scope',
          child,
          `added to project ${project.id} on ${child.data.created}, after its spec ${specId} was approved on ${approvedOn}, ${why}; link an accepted decision with scope_decision, or stop the step`,
        ),
      );
    }
  }
  return issues;
}

/**
 * Every date warning, ordered freshness, exit clock, scope lock, then by record id (REQ-251).
 * `today` is required so a result never depends on the calendar. Writes nothing.
 */
export function checkWarnings(ledger: Ledger, today: string): Issue[] {
  const all = [
    ...checkFreshness(ledger, today),
    ...checkExitClock(ledger, today),
    ...checkScopeLock(ledger),
  ];
  return all.sort(
    (a, b) =>
      WARNING_ORDER.indexOf(a.gate) - WARNING_ORDER.indexOf(b.gate) ||
      (a.id ?? '').localeCompare(b.id ?? ''),
  );
}
