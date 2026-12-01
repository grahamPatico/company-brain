import type { WorkItem } from './schemas.js';
import type { Issue, Ledger, LedgerRecord } from './store.js';

/** The size limit for one step when config gives none (SPEC-0011, REQ-161). */
export const DEFAULT_STEP_MAX_MINUTES = 240;

/** Heading of the section a worker appends when it finishes a step (REQ-163). */
export const STEP_REPORT_HEADING = 'Step report';
/** Heading of the section a verifier appends after checking the done test (REQ-163). */
export const VERIFICATION_HEADING = 'Verification';

export type Verdict = 'pass' | 'fail';

/** True for a verdict value; callers over MCP or JSON may pass anything. */
export function isVerdict(value: unknown): value is Verdict {
  return value === 'pass' || value === 'fail';
}

function isWorkItem(record: LedgerRecord | undefined): record is LedgerRecord<WorkItem> {
  return record?.type === 'work_item';
}

/** The step size limit in minutes for this ledger. */
export function stepMaxMinutes(ledger: Ledger): number {
  return ledger.config?.step_max_minutes ?? DEFAULT_STEP_MAX_MINUTES;
}

/** True when the record is a work item of kind project. */
export function isProject(record: LedgerRecord | undefined): record is LedgerRecord<WorkItem> {
  return isWorkItem(record) && record.data.kind === 'project';
}

/**
 * True when the record is a step: a work item whose parent is a project and that has a
 * done test (REQ-160).
 */
export function isStep(ledger: Ledger, record: LedgerRecord | undefined): boolean {
  if (!isWorkItem(record) || record.data.done_test === undefined) return false;
  const parent = record.data.parent;
  if (parent === undefined) return false;
  return isProject(ledger.records.find((r) => r.id === parent));
}

/** The steps of a project, ordered by step number (unnumbered last), then id. */
export function stepsOf(ledger: Ledger, projectId: string): LedgerRecord<WorkItem>[] {
  return ledger.records
    .filter(isWorkItem)
    .filter((r) => r.data.parent === projectId && r.data.done_test !== undefined)
    .sort((a, b) => stepNumber(a) - stepNumber(b) || a.id.localeCompare(b.id));
}

/** A step's number, or a very large number when it has none, so it sorts last. */
export function stepNumber(record: LedgerRecord<WorkItem>): number {
  return record.data.step ?? Number.MAX_SAFE_INTEGER;
}

/** One dated section appended to a step's body. */
export interface StepSection {
  kind: 'report' | 'verification';
  date: string;
  /** Position of the heading in the body, so sections compare in the order they were written. */
  index: number;
  /** The section text without its heading. */
  text: string;
  /** For a verification: the verdict it gave, when it gave one. */
  verdict?: Verdict;
  /** For a report: the done test result the worker claimed. */
  claimed?: Verdict;
}

const SECTION_RE = /^## (Step report|Verification) (\d{4}-\d{2}-\d{2})[ \t]*$/gm;

/** Read the Step report and Verification sections of a body, in the order they appear. */
export function stepSections(body: string): StepSection[] {
  const heads = [...body.matchAll(SECTION_RE)];
  return heads.map((match, i) => {
    const start = match.index + match[0].length;
    const next = heads[i + 1];
    // A section runs to the next level-two heading of any kind.
    const rest = body.slice(start, next ? next.index : undefined);
    const end = rest.search(/^## /m);
    const text = (end >= 0 ? rest.slice(0, end) : rest).trim();
    const kind = match[1] === STEP_REPORT_HEADING ? 'report' : 'verification';
    const section: StepSection = { kind, date: match[2] ?? '', index: match.index, text };
    if (kind === 'verification') {
      const verdict = /^Verdict: (pass|fail)\s*$/m.exec(text)?.[1];
      if (verdict === 'pass' || verdict === 'fail') section.verdict = verdict;
    } else {
      const claimed = /^### Done test result[^\n]*\n+\s*(pass|fail)\b/im.exec(text)?.[1];
      if (claimed === 'pass' || claimed === 'fail') section.claimed = claimed;
    }
    return section;
  });
}

/** Where a step stands on proof: what was reported and what was verified (REQ-162, REQ-164). */
export interface StepProof {
  lastReport?: StepSection;
  lastVerification?: StepSection;
  /** A Step report with no Verification written after it. */
  waiting: boolean;
  /** The latest Verification says fail. */
  sentBack: boolean;
  /** The latest Verification says pass and was written after the latest Step report. */
  verified: boolean;
}

export function stepProof(body: string): StepProof {
  const sections = stepSections(body);
  const lastReport = sections.filter((s) => s.kind === 'report').at(-1);
  const lastVerification = sections.filter((s) => s.kind === 'verification').at(-1);
  const after =
    lastReport !== undefined &&
    lastVerification !== undefined &&
    lastVerification.index > lastReport.index &&
    lastVerification.date >= lastReport.date;
  return {
    ...(lastReport ? { lastReport } : {}),
    ...(lastVerification ? { lastVerification } : {}),
    waiting: lastReport !== undefined && !after,
    sentBack: lastVerification?.verdict === 'fail',
    verified: after && lastVerification.verdict === 'pass',
  };
}

/**
 * What is missing before a step may close, or undefined when nothing is (REQ-164).
 */
export function closeBlocker(record: LedgerRecord): string | undefined {
  const proof = stepProof(record.body);
  if (!proof.lastReport) {
    return 'it has no Step report; the worker writes one with "brain step-report"';
  }
  if (!proof.lastVerification || proof.waiting) {
    return 'its latest Step report has no Verification after it; a verifier writes one with "brain step-verify"';
  }
  if (proof.lastVerification.verdict !== 'pass') {
    return `its latest Verification (${proof.lastVerification.date}) says fail; the step goes back to a worker`;
  }
  return undefined;
}

/**
 * Step rules for "brain check": a step has an estimate inside the size limit (REQ-161), links its
 * project's spec (REQ-160), and is done only with a passing Verification (REQ-164).
 */
export function checkSteps(ledger: Ledger): Issue[] {
  const issues: Issue[] = [];
  const max = stepMaxMinutes(ledger);
  for (const record of ledger.records) {
    if (!isWorkItem(record) || !isStep(ledger, record)) continue;
    const item = record.data;
    const where = { gate: 'step' as const, id: record.id, file: record.file };
    if (item.status === 'stopped') continue;
    if (item.estimate_minutes === undefined) {
      issues.push({
        ...where,
        message: `a step needs estimate_minutes (at most ${String(max)}); if you cannot size it, split this step`,
      });
    } else if (item.estimate_minutes > max) {
      issues.push({
        ...where,
        message: `estimate ${String(item.estimate_minutes)} minutes is over the step limit of ${String(max)}; split this step`,
      });
    }
    const project = ledger.records.find((r) => r.id === item.parent);
    if (isProject(project) && project.data.spec !== undefined && item.spec !== project.data.spec) {
      issues.push({
        ...where,
        message: `a step links its project's spec ${project.data.spec}, not ${item.spec ?? 'no spec'}`,
      });
    }
    if (item.status === 'done') {
      const blocker = closeBlocker(record);
      if (blocker !== undefined) {
        issues.push({
          ...where,
          message: `a done step needs a passing Verification: ${blocker}`,
        });
      }
    }
  }
  return issues;
}

/** Make text safe to append inside a step section: no line can pose as a section heading. */
export function inertText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => (/^\s{0,3}#/.test(line) ? `\\${line.trimStart()}` : line))
    .join('\n')
    .trim();
}
