import { join } from 'node:path';
import {
  createRecord,
  GateError,
  todayIso,
  type OperationOptions,
  type WriteResult,
} from './operations.js';
import { validateRecordData, type WorkItem } from './schemas.js';
import { stripControl } from './operations.js';
import {
  COMMAND_LABELS,
  hasProofChecker,
  isCommandLabel,
  inertText,
  isVerdict,
  isProject,
  isStep,
  stepMaxMinutes,
  stepProof,
  stepsOf,
  type Verdict,
} from './steps.js';
import {
  findRecord,
  LedgerPathError,
  loadLedger,
  writeRecord,
  type Ledger,
  type LedgerRecord,
} from './store.js';

/** One step as the progress view shows it (REQ-162). */
export interface StepRow {
  id: string;
  step?: number;
  title: string;
  status: string;
  owner: string;
  next_action: string;
  done_test: string;
  estimate_minutes?: number;
  /** A Step report with no Verification after it. */
  waiting: boolean;
  /** The latest Verification says fail. */
  sentBack: boolean;
  /** The latest Verification says pass and follows the latest Step report. */
  verified: boolean;
}

export interface ProjectProgress {
  id: string;
  title: string;
  status: string;
  exit?: string;
  spec?: string;
  steps: StepRow[];
  done: number;
  stopped: number;
  total: number;
  /** Steps to brief next: every lower-numbered step is done or stopped. */
  nextReady: StepRow[];
  waiting: StepRow[];
  sentBack: StepRow[];
  blocked: StepRow[];
}

const FINISHED = new Set(['done', 'stopped']);

function rowOf(record: LedgerRecord<WorkItem>): StepRow {
  const item = record.data;
  const proof = stepProof(record.body);
  return {
    id: record.id,
    ...(item.step !== undefined ? { step: item.step } : {}),
    title: item.title,
    status: item.status,
    owner: item.owner,
    next_action: item.next_action,
    done_test: item.done_test ?? '',
    ...(item.estimate_minutes !== undefined ? { estimate_minutes: item.estimate_minutes } : {}),
    waiting: proof.waiting,
    sentBack: proof.sentBack,
    verified: proof.verified,
  };
}

function requireProject(ledger: Ledger, id: string): LedgerRecord<WorkItem> {
  const record = findRecord(ledger, id);
  if (!record) throw new GateError(`${id} not found`);
  if (!isProject(record)) {
    const what = record.data.type === 'work_item' ? `a ${record.data.kind}` : `a ${record.type}`;
    throw new GateError(`${id} is ${what}, not a project`);
  }
  return record;
}

/**
 * Where a project stands: its steps in order, done and total, the next ready steps, and the steps
 * that are blocked, waiting on verification or sent back (REQ-162).
 */
export function projectProgress(ledger: Ledger, id: string): ProjectProgress {
  const project = requireProject(ledger, id);
  const records = stepsOf(ledger, id);
  const steps = records.map(rowOf);
  const open = steps.filter((s) => !FINISHED.has(s.status));
  // The frontier is the lowest step number that is not finished; steps sharing it run together.
  const frontier = open.reduce(
    (min, s) => Math.min(min, s.step ?? Number.MAX_SAFE_INTEGER),
    Number.POSITIVE_INFINITY,
  );
  const nextReady = open.filter(
    (s) =>
      (s.step ?? Number.MAX_SAFE_INTEGER) === frontier &&
      s.status !== 'blocked' &&
      s.status !== 'triage' &&
      !s.waiting,
  );
  return {
    id,
    title: project.data.title,
    status: project.data.status,
    ...(project.data.exit !== undefined ? { exit: project.data.exit } : {}),
    ...(project.data.spec !== undefined ? { spec: project.data.spec } : {}),
    steps,
    done: steps.filter((s) => s.status === 'done').length,
    stopped: steps.filter((s) => s.status === 'stopped').length,
    total: steps.length,
    nextReady,
    waiting: open.filter((s) => s.waiting),
    sentBack: open.filter((s) => s.sentBack && !s.waiting),
    blocked: open.filter((s) => s.status === 'blocked'),
  };
}

function label(row: StepRow): string {
  return `${row.id} step ${row.step === undefined ? '?' : String(row.step)}: ${row.title}`;
}

/** The progress of REQ-162 as plain text, the same for the CLI and the MCP resource (REQ-169). */
export function formatProgress(progress: ProjectProgress): string {
  const out: string[] = [];
  out.push(`${progress.id} ${progress.title} (${progress.status})`);
  out.push(
    `${String(progress.done)} of ${String(progress.total)} steps done${
      progress.stopped > 0 ? `, ${String(progress.stopped)} stopped` : ''
    }`,
  );
  const block = (title: string, rows: StepRow[], extra?: (row: StepRow) => string): void => {
    out.push('');
    out.push(`${title} (${String(rows.length)})`);
    if (rows.length === 0) out.push('  none');
    for (const row of rows) out.push(`  ${label(row)}${extra ? extra(row) : ''}`);
  };
  block('Next ready', progress.nextReady, (r) => (r.sentBack ? ' (sent back)' : ''));
  block('Waiting on verification', progress.waiting);
  block('Sent back', progress.sentBack);
  block('Blocked', progress.blocked, (r) => `\n    next: ${r.next_action}`);
  out.push('');
  out.push('Brief the next step with "brain brief <id>"; a person closes each verified step.');
  return `${out.join('\n')}\n`;
}

async function appendToStep(
  root: string,
  record: LedgerRecord<WorkItem>,
  section: string,
  options: OperationOptions,
): Promise<WriteResult> {
  const today = options.today ?? todayIso();
  const body = record.body.trim().length > 0 ? `${record.body.trimEnd()}\n\n${section}` : section;
  // Only the body and the updated date change; status, done test, owner and checker stay.
  const result = validateRecordData({ ...record.data, updated: today });
  if (!result.ok) throw new GateError(`${record.id} is not a valid record`);
  try {
    const file = await writeRecord(root, result.data, body);
    return { id: record.id, file, path: join(root, file), data: result.data };
  } catch (error) {
    if (error instanceof LedgerPathError) throw new GateError(error.message);
    throw error;
  }
}

/** A record that takes Step reports and Verifications, and whether it is a step. */
interface Checkable {
  record: LedgerRecord<WorkItem>;
  step: boolean;
}

/**
 * A step, or a work item checked by proof that has a done test (SPEC-0018, REQ-292). Anything
 * else is refused.
 */
async function requireCheckable(root: string, id: string): Promise<Checkable> {
  const ledger = await loadLedger(root);
  const record = findRecord(ledger, id);
  if (!record) throw new GateError(`${id} not found`);
  if (record.data.type === 'work_item' && isStep(ledger, record)) {
    return { record: record as LedgerRecord<WorkItem>, step: true };
  }
  if (hasProofChecker(ledger, record) && record.data.done_test !== undefined) {
    return { record, step: false };
  }
  throw new GateError(
    `${id} is not a step; a step is a work item under a project with a done_test (or, in checker mode, a work item with checker proof and a done_test)`,
  );
}

/** The four parts of a Step report (REQ-163). */
export interface StepReport {
  changed: string;
  evidence: string;
  /** The done test result as the worker saw it. */
  result: Verdict;
  leftOver: string;
}

const REPORT_PARTS = [
  ['changed', /^what changed/i],
  ['evidence', /^evidence/i],
  ['result', /^done test/i],
  ['leftOver', /^left over/i],
] as const;

/**
 * Read a Step report written as Markdown with the headings "What changed", "Evidence",
 * "Done test result" and "Left over" (any heading level). Throws when a part is missing.
 */
export function parseStepReport(text: string): StepReport {
  const parts: Record<string, string> = {};
  let current: string | undefined;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const heading = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    const name = heading
      ? REPORT_PARTS.find(([, re]) => re.test(heading[1] ?? ''))?.[0]
      : undefined;
    if (name !== undefined) {
      current = name;
      parts[name] = '';
    } else if (current !== undefined) {
      parts[current] = `${parts[current] ?? ''}${line}\n`;
    }
  }
  const missing = REPORT_PARTS.map(([name]) => name).filter(
    (name) => (parts[name] ?? '').trim().length === 0,
  );
  if (missing.length > 0) {
    throw new GateError(
      `the Step report is missing: ${missing.join(', ')}; use the headings What changed, Evidence, Done test result and Left over`,
    );
  }
  const result = /\b(pass|fail)\b/i.exec(parts.result ?? '')?.[1]?.toLowerCase();
  if (result !== 'pass' && result !== 'fail') {
    throw new GateError('the Done test result part must say pass or fail');
  }
  return {
    changed: (parts.changed ?? '').trim(),
    evidence: (parts.evidence ?? '').trim(),
    result,
    leftOver: (parts.leftOver ?? '').trim(),
  };
}

/**
 * Append a dated Step report to a step (REQ-163). It never changes status, the done test, the
 * owner or the checker. Record text in the report cannot pose as a section heading.
 */
export async function reportStep(
  root: string,
  id: string,
  report: StepReport,
  options: OperationOptions = {},
): Promise<WriteResult> {
  const { record } = await requireCheckable(root, id);
  for (const [name, value] of [
    ['what changed', report.changed],
    ['evidence', report.evidence],
    ['left over', report.leftOver],
  ] as const) {
    if (value.trim().length === 0) throw new GateError(`the Step report needs ${name}`);
  }
  if (!isVerdict(report.result)) {
    throw new GateError('the done test result must be pass or fail');
  }
  const today = options.today ?? todayIso();
  const section = [
    `## Step report ${today}`,
    '',
    '### What changed',
    '',
    inertText(report.changed),
    '',
    '### Evidence',
    '',
    inertText(report.evidence),
    '',
    '### Done test result (as claimed)',
    '',
    report.result,
    '',
    '### Left over',
    '',
    inertText(report.leftOver),
  ].join('\n');
  return appendToStep(root, record, section, options);
}

/**
 * Append a dated Verification to a step (REQ-163): the verdict, who or what verified, and the
 * evidence. Refused when the step has no Step report. It never changes status.
 */
export async function verifyStep(
  root: string,
  id: string,
  verdict: Verdict,
  by: string,
  evidence: string,
  options: OperationOptions = {},
): Promise<WriteResult> {
  // Only a command run writes a command label (REQ-292): a typed verdict cannot pose as one.
  if (isCommandLabel(by)) {
    throw new GateError(
      `refused: "${stripControl(by.trim())}" is the label of a command run; only "brain step-verify --run" writes it`,
    );
  }
  return appendVerification(root, id, verdict, by, evidence, options);
}

/** Write a Verification section; shared by a typed verdict and a command run. */
async function appendVerification(
  root: string,
  id: string,
  verdict: Verdict,
  by: string,
  evidence: string,
  options: OperationOptions,
): Promise<WriteResult> {
  if (!isVerdict(verdict)) {
    throw new GateError('the verdict must be pass or fail');
  }
  const who = by.replace(/\s+/g, ' ').trim();
  if (who.length === 0) throw new GateError('say who or what verified the step (--by)');
  if (evidence.trim().length === 0) throw new GateError('a Verification needs evidence');
  const { record, step } = await requireCheckable(root, id);
  // A work item checked by proof that is not a step may be verified without a Step report.
  if (step && !stepProof(record.body).lastReport) {
    throw new GateError(`${id} has no Step report to verify; the worker writes one first`);
  }
  const today = options.today ?? todayIso();
  const section = [
    `## Verification ${today}`,
    '',
    `Verdict: ${verdict}`,
    `Verified by: ${inertText(who)}`,
    '',
    'Evidence:',
    '',
    inertText(evidence),
  ].join('\n');
  return appendToStep(root, record, section, options);
}

/** The number of output lines a command Verification keeps as evidence (REQ-292). */
export const COMMAND_OUTPUT_LINES = 20;

/** The commands a done test names: every span inside single backticks, as written. */
export function doneTestCommands(doneTest: string): string[] {
  return [...doneTest.matchAll(/`([^`\n]+)`/g)].flatMap((m) => (m[1] ? [m[1]] : []));
}

/**
 * Check that `command` may be run as proof for a record (REQ-292): the record takes
 * Verifications and its done test names the command word for word inside backticks. Returns the
 * command as written in the done test. Writes nothing.
 */
export async function commandForVerification(
  root: string,
  id: string,
  command: string,
): Promise<string> {
  const { record } = await requireCheckable(root, id);
  const doneTest = record.data.done_test ?? '';
  const named = doneTestCommands(doneTest);
  if (command.length === 0 || !named.includes(command)) {
    throw new GateError(
      `refused to run "${stripControl(command)}" for ${id}: its done_test does not name that command word for word inside backticks${
        named.length > 0
          ? `; it names ${named.map((c) => `\`${stripControl(c)}\``).join(', ')}`
          : ''
      }`,
    );
  }
  return command;
}

/** One finished run of a done test command, as the CLI saw it (REQ-292). */
export interface CommandRun {
  command: string;
  exitCode: number;
  /** Standard output and standard error, in the order they came. */
  output: string;
  /** The commit checked out when it ran, when there is one. */
  commit?: string;
  /** True when the environment variable CI was `true`. */
  ci: boolean;
}

/**
 * Append a Verification written from a command run (REQ-292): pass on exit code 0, fail on
 * anything else, `Verified by: command (ci)` or `command (local)`, and the command, exit code,
 * commit and last 20 lines of output as evidence. Nobody types the verdict. It never changes
 * status.
 */
export async function verifyByCommand(
  root: string,
  id: string,
  run: CommandRun,
  options: OperationOptions = {},
): Promise<WriteResult> {
  await commandForVerification(root, id, run.command);
  const verdict: Verdict = run.exitCode === 0 ? 'pass' : 'fail';
  const tail = inertText(stripControl(run.output))
    .split('\n')
    .slice(-COMMAND_OUTPUT_LINES)
    .map((line) => `    ${line}`);
  const evidence = [
    `Command: \`${stripControl(run.command)}\``,
    `Exit code: ${String(run.exitCode)}`,
    ...(run.commit !== undefined ? [`Commit: ${stripControl(run.commit)}`] : []),
    '',
    `Output (last ${String(COMMAND_OUTPUT_LINES)} lines):`,
    '',
    ...(tail.some((line) => line.trim().length > 0) ? tail : ['    (no output)']),
  ].join('\n');
  return appendVerification(
    root,
    id,
    verdict,
    run.ci ? COMMAND_LABELS.ci : COMMAND_LABELS.local,
    evidence,
    options,
  );
}

export interface StepInput {
  title: string;
  doneTest: string;
  estimateMinutes: number;
  step?: number;
  owner?: string;
  due?: string;
}

/**
 * Create a proposed step under a project with the project's spec, goal, risk class and checker,
 * and the next free step number when none is given (REQ-168).
 */
export async function createStep(
  root: string,
  projectId: string,
  input: StepInput,
  options: OperationOptions = {},
): Promise<WriteResult> {
  const ledger = await loadLedger(root);
  const project = requireProject(ledger, projectId);
  if (input.doneTest.trim().length === 0) {
    throw new GateError('a step needs a done test: a command to run or an outcome to observe');
  }
  const max = stepMaxMinutes(ledger);
  if (!Number.isInteger(input.estimateMinutes) || input.estimateMinutes <= 0) {
    throw new GateError('the estimate must be a whole number of minutes');
  }
  if (input.estimateMinutes > max) {
    throw new GateError(
      `estimate ${String(input.estimateMinutes)} minutes is over the step limit of ${String(max)}; split this step`,
    );
  }
  const numbers = stepsOf(ledger, projectId).flatMap((s) =>
    s.data.step !== undefined ? [s.data.step] : [],
  );
  const step = input.step ?? Math.max(0, ...numbers) + 1;
  const p = project.data;
  return createRecord(
    root,
    {
      type: 'work_item',
      fields: {
        title: input.title,
        owner: input.owner ?? p.owner,
        status: 'proposed',
        kind: 'task',
        parent: projectId,
        step,
        next_action: `Brief a worker with "brain brief", then report with "brain step-report"`,
        due: input.due ?? p.due,
        risk_class: p.risk_class,
        checker: p.checker,
        done_test: input.doneTest.trim(),
        estimate_minutes: input.estimateMinutes,
        ...(p.goal !== undefined ? { goal: p.goal } : {}),
        ...(p.spec !== undefined ? { spec: p.spec } : {}),
      },
    },
    options,
  );
}
