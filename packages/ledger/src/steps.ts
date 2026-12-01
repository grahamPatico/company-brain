import { PROOF_CHECKER, ROLE_PREFIX, type WorkItem } from './schemas.js';
import type { Issue, Ledger, LedgerRecord } from './store.js';

/**
 * Statuses that mean work has started, so its done test is fixed (REQ-165). The proposal warning
 * and the guard's `done-test` rule (SPEC-0018, REQ-295) use this one set.
 */
export const STARTED_STATUSES: ReadonlySet<string> = new Set(['active', 'blocked', 'done']);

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

/** The `Verified by:` text of a Verification section, trimmed; empty when there is none. */
export function verifiedByText(section: StepSection): string {
  return /^Verified by:[ \t]*(.*)$/m.exec(section.text)?.[1]?.trim() ?? '';
}

/**
 * True when a `Verified by:` label names someone or something other than the owner: not empty,
 * not the reserved value `proof`, not the owner's handle or role, and not the person behind the
 * owner's role. Shared by the low-risk list (REQ-281) and checker proof (SPEC-0018, REQ-291).
 */
export function isOtherThanOwner(ledger: Ledger, record: LedgerRecord, by: string): boolean {
  // Handles are compared trimmed and ignoring case: `Ana` names the owner `ana`. The label is
  // still only a label, not an identity.
  const label = by.trim().toLowerCase();
  if (label.length === 0 || label === PROOF_CHECKER) return false;
  const { owner } = record.data;
  const person = owner.startsWith(ROLE_PREFIX)
    ? ledger.config?.roles?.find((r) => r.name === owner.slice(ROLE_PREFIX.length))?.holder
    : owner;
  return label !== owner.trim().toLowerCase() && label !== person?.trim().toLowerCase();
}

/** Which kind of proof a Verification is (SPEC-0018): a verifier session or a command run. */
export type ProofKind = 'verifier' | 'command';

/** The label `brain step-verify --run` writes, by where it ran (REQ-292). */
export const COMMAND_LABELS = { ci: 'command (ci)', local: 'command (local)' } as const;

/**
 * True for a `Verified by:` label that only a command run may write: it starts with `command (`,
 * ignoring case and spacing. A typed verdict may not use it ("Nobody types the verdict").
 */
export function isCommandLabel(by: string): boolean {
  return /^command\s*\(/i.test(by.trim());
}

/** Recorded proof that stands in for a second person (SPEC-0018, REQ-291). */
export interface CheckerProof {
  kind: ProofKind;
  /** The `Verified by:` text. */
  by: string;
  /** The date of the Verification. */
  date: string;
}

export type CheckerProofResult = { ok: true; proof: CheckerProof } | { ok: false; reason: string };

/**
 * The proof on record for a work item, or the reason there is none (REQ-291). Proof holds when
 * the latest Verification says pass, is not older than the latest Step report (when there is
 * one), and names someone or something other than the owner.
 */
export function checkerProof(ledger: Ledger, record: LedgerRecord): CheckerProofResult {
  const proof = stepProof(record.body);
  const last = proof.lastVerification;
  if (last === undefined) {
    return {
      ok: false,
      reason:
        'it has no Verification; a verifier writes one with "brain step-verify", or the done test command is run with "brain step-verify --run"',
    };
  }
  if (proof.lastReport !== undefined && proof.waiting) {
    return {
      ok: false,
      reason: `its latest Step report (${proof.lastReport.date}) has no Verification after it`,
    };
  }
  if (last.verdict !== 'pass') {
    return { ok: false, reason: `its latest Verification (${last.date}) does not say pass` };
  }
  const by = verifiedByText(last);
  if (!isOtherThanOwner(ledger, record, by)) {
    return {
      ok: false,
      reason:
        by.length === 0
          ? `its latest Verification (${last.date}) names no verifier`
          : `its latest Verification (${last.date}) is by ${by}, which is the owner or the word proof, not someone or something else`,
    };
  }
  const kind: ProofKind = isCommandLabel(by) ? 'command' : 'verifier';
  return { ok: true, proof: { kind, by, date: last.date } };
}

/**
 * True when a work item names the reserved checker `proof` (SPEC-0018) and `proof` is not the
 * handle of a listed owner. A ledger that lists a real person with the handle `proof` (valid
 * before checker mode, and a config problem only once the mode is asked for) keeps checking that
 * person as a named checker, as G1 does.
 */
export function hasProofChecker(
  ledger: Ledger,
  record: LedgerRecord,
): record is LedgerRecord<WorkItem> {
  return (
    record.data.type === 'work_item' &&
    record.data.checker === PROOF_CHECKER &&
    !(ledger.config?.owners ?? []).some((o) => o.handle === PROOF_CHECKER)
  );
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
