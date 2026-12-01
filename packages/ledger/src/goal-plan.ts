// The goal and milestone generator (SPEC-0026, REQ-481, REQ-482). Plain date arithmetic, no
// model. It only proposes: milestones as `proposed` work items and a new goal as a proposal file,
// both through `proposeRecord`. A person accepts or rejects each one; nothing here approves.
import { addDays } from './agenda.js';
import { daysBetween, resolveOwner } from './gates.js';
import { nextId } from './ids.js';
import { GateError, gateChange, oneLine, proposeRecord, todayIso } from './operations.js';
import { validateRecordData, type Goal } from './schemas.js';
import { allIds, loadLedger, type Issue, type Ledger, type LedgerRecord } from './store.js';
import { milestonesOf } from './visuals.js';

export const GOAL_PLAN_CADENCES = ['week', 'biweek', 'month'] as const;
export type GoalPlanCadence = (typeof GOAL_PLAN_CADENCES)[number];
/** Days per cadence step; a month counts 30 days. */
export const CADENCE_DAYS: Readonly<Record<GoalPlanCadence, number>> = {
  week: 7,
  biweek: 14,
  month: 30,
};
/** The most milestones one run proposes (REQ-481). */
export const GOAL_PLAN_MAX = 6;
/** A checkpoint this close to an existing milestone's due date is a duplicate. */
export const GOAL_PLAN_DEDUP_DAYS = 3;
/** The author label on everything the generator writes. */
export const GOAL_PLAN_AUTHOR = 'brain goal-plan';
export const MILESTONE_NEXT_ACTION =
  'A person reviews the date and done test of this milestone, then accepts or rejects it in the proposal inbox';

export function isCadence(value: unknown): value is GoalPlanCadence {
  return typeof value === 'string' && (GOAL_PLAN_CADENCES as readonly string[]).includes(value);
}

export interface ScheduleOptions {
  cadence?: GoalPlanCadence;
  count?: number;
}

export interface Schedule {
  dates: string[];
  /** The cadence used, when the count came from one. */
  cadence?: GoalPlanCadence;
  /** The cadence asked for more than GOAL_PLAN_MAX checkpoints. */
  capped: boolean;
}

/** The default cadence for a span: week up to 21 days, biweek up to 60, month after. */
export function defaultCadence(spanDays: number): GoalPlanCadence {
  if (spanDays <= 21) return 'week';
  if (spanDays <= 60) return 'biweek';
  return 'month';
}

/**
 * Evenly spaced checkpoint dates after `today`, the last on `target` (REQ-481). Throws when the
 * target is today or past, or the options are not valid.
 */
export function checkpointDates(
  today: string,
  target: string,
  options: ScheduleOptions = {},
): Schedule {
  if (options.cadence !== undefined && options.count !== undefined) {
    throw new GateError('pass --cadence or --count, not both');
  }
  if (
    options.count !== undefined &&
    (!Number.isInteger(options.count) || options.count < 1 || options.count > GOAL_PLAN_MAX)
  ) {
    throw new GateError(`--count must be a whole number from 1 to ${String(GOAL_PLAN_MAX)}`);
  }
  const span = daysBetween(today, target);
  if (span <= 0) {
    throw new GateError(
      `the target date ${target} is not after ${today}; there is nothing to plan`,
    );
  }
  let n: number;
  let cadence: GoalPlanCadence | undefined;
  let capped = false;
  if (options.count !== undefined) {
    n = options.count;
  } else {
    cadence = options.cadence ?? defaultCadence(span);
    n = Math.ceil(span / CADENCE_DAYS[cadence]);
    if (n > GOAL_PLAN_MAX) {
      capped = true;
      n = GOAL_PLAN_MAX;
    }
  }
  n = Math.min(n, span);
  const dates: string[] = [];
  for (let i = 1; i <= n; i += 1) {
    const date = addDays(today, Math.round((span * i) / n));
    if (!dates.includes(date)) dates.push(date);
  }
  return { dates, ...(cadence !== undefined ? { cadence } : {}), capped };
}

/** The done test written on a checkpoint. */
export function checkpointDoneTest(
  metric: string,
  index: number,
  of: number,
  date: string,
): string {
  return `Verify progress on "${oneLine(metric)}" at checkpoint ${String(index)} of ${String(of)} (${date})`;
}

/** Checker and risk class as brain retro picks them: another present owner, else low risk. */
function checkerFor(ledger: Ledger, owner: string): { checker: string; risk_class: string } {
  const person = resolveOwner(ledger, owner) ?? owner;
  const second = ledger.config?.owners.find((o) => o.handle !== person && o.left === undefined);
  return second === undefined
    ? { checker: owner, risk_class: 'low' }
    : { checker: second.handle, risk_class: 'standard' };
}

export interface Checkpoint {
  index: number;
  of: number;
  date: string;
  /** An existing milestone on the goal due within GOAL_PLAN_DEDUP_DAYS of this date. */
  duplicateOf?: { id: string; due: string; status: string };
  title: string;
  done_test: string;
}

export interface GoalPlan {
  goal: { id: string; title: string; metric: string; target_date: string; owner: string };
  today: string;
  cadence?: GoalPlanCadence;
  capped: boolean;
  owner: string;
  checker: string;
  risk_class: string;
  checkpoints: Checkpoint[];
}

export interface GoalPlanOptions extends ScheduleOptions {
  /** The milestones' owner; defaults to the goal's owner. */
  as?: string;
}

function requireGoal(ledger: Ledger, goalId: string): LedgerRecord<Goal> {
  const record = ledger.records.find((r) => r.id === goalId);
  if (record === undefined) {
    if (ledger.invalidIds.includes(goalId)) {
      throw new GateError(`${goalId} has schema errors; run "brain check" and fix them first`);
    }
    throw new GateError(`${oneLine(goalId)} not found`);
  }
  if (record.data.type !== 'goal') {
    throw new GateError(`${goalId} is a ${record.type}, not a goal`);
  }
  if (record.data.status !== 'active') {
    throw new GateError(`${goalId} is ${record.data.status}; only an active goal gets milestones`);
  }
  return record as LedgerRecord<Goal>;
}

/** Work out the milestones for one active goal, marking duplicates (REQ-481). Writes nothing. */
export function planGoalMilestones(
  ledger: Ledger,
  goalId: string,
  today: string,
  options: GoalPlanOptions = {},
): GoalPlan {
  const goal = requireGoal(ledger, goalId);
  const g = goal.data;
  const schedule = checkpointDates(today, g.target_date, options);
  const existing = milestonesOf(ledger, goalId);
  const owner = options.as ?? g.owner;
  const of = schedule.dates.length;
  const checkpoints = schedule.dates.map((date, i): Checkpoint => {
    const near = existing.find(
      (m) => Math.abs(daysBetween(m.data.due, date)) <= GOAL_PLAN_DEDUP_DAYS,
    );
    return {
      index: i + 1,
      of,
      date,
      ...(near !== undefined
        ? { duplicateOf: { id: near.id, due: near.data.due, status: near.data.status } }
        : {}),
      title: oneLine(`Checkpoint ${String(i + 1)} of ${String(of)}: ${g.title}`),
      done_test: checkpointDoneTest(g.metric, i + 1, of, date),
    };
  });
  return {
    goal: {
      id: goal.id,
      title: g.title,
      metric: g.metric,
      target_date: g.target_date,
      owner: g.owner,
    },
    today,
    ...(schedule.cadence !== undefined ? { cadence: schedule.cadence } : {}),
    capped: schedule.capped,
    owner,
    ...checkerFor(ledger, owner),
    checkpoints,
  };
}

/** The fields and body of the milestone for one checkpoint. */
export function milestoneDraft(
  plan: GoalPlan,
  c: Checkpoint,
): { fields: Record<string, unknown>; body: string } {
  return {
    fields: {
      title: c.title,
      owner: plan.owner,
      kind: 'milestone',
      goal: plan.goal.id,
      due: c.date,
      done_test: c.done_test,
      next_action: MILESTONE_NEXT_ACTION,
      risk_class: plan.risk_class,
      checker: plan.checker,
    },
    body: [
      `Proposed by ${GOAL_PLAN_AUTHOR} on ${plan.today} for ${plan.goal.id}, checkpoint ${String(c.index)} of ${String(c.of)}, target date ${plan.goal.target_date}.`,
      '',
      'A person accepts or rejects this milestone in the proposal inbox. Sharpen the title or the done test before accepting it if the checkpoint needs a number.',
      '',
    ].join('\n'),
  };
}

export type CheckpointOutcome = 'proposed' | 'would propose' | 'duplicate';

export interface GoalPlanResult {
  plan: GoalPlan;
  dryRun: boolean;
  checkpoints: (Checkpoint & { outcome: CheckpointOutcome; id?: string })[];
  files: string[];
  written: number;
}

export interface GoalPlanRunOptions extends GoalPlanOptions {
  today?: string;
  dryRun?: boolean;
}

function refuseInvalid(
  what: string,
  id: string,
  file: string,
  data: Record<string, unknown>,
): never {
  const result = validateRecordData(data);
  const issues: Issue[] = result.ok
    ? []
    : result.issues.map((issue) => ({
        gate: 'schema' as const,
        id,
        file,
        message: issue.path ? `${issue.path}: ${issue.message}` : issue.message,
      }));
  throw new GateError(`${what}: the record would not be valid; nothing written`, issues);
}

/**
 * Plan, check every milestone against the schema and the gates, then (unless `dryRun`) write each
 * through `proposeRecord` (REQ-481). A refusal writes nothing.
 */
export async function runGoalPlan(
  root: string,
  goalId: string,
  options: GoalPlanRunOptions = {},
): Promise<GoalPlanResult> {
  const today = options.today ?? todayIso();
  const ledger = await loadLedger(root);
  if (!ledger.config) {
    throw new GateError('the ledger has no valid config.yaml; run "brain init" first');
  }
  const plan = planGoalMilestones(ledger, goalId, today, options);
  const fresh = plan.checkpoints.filter((c) => c.duplicateOf === undefined);
  const ids = allIds(ledger);
  const drafts = fresh.map((c) => {
    const draft = milestoneDraft(plan, c);
    const id = nextId('work_item', ids);
    ids.push(id);
    const data = {
      ...draft.fields,
      id,
      type: 'work_item',
      status: 'proposed',
      created: today,
      updated: today,
    };
    const result = validateRecordData(data);
    if (!result.ok) refuseInvalid(`refused checkpoint ${c.date}`, id, `work/${id}.md`, data);
    const blocking = gateChange(ledger, result.data, draft.body);
    if (blocking.length > 0) {
      throw new GateError(`refused checkpoint ${c.date}; nothing written`, blocking);
    }
    return { c, draft };
  });
  const written = new Map<Checkpoint, string>();
  const files: string[] = [];
  if (options.dryRun !== true) {
    for (const { c, draft } of drafts) {
      const result = await proposeRecord(
        root,
        { type: 'work_item', fields: draft.fields, body: draft.body, author: GOAL_PLAN_AUTHOR },
        { today },
      );
      written.set(c, result.id);
      files.push(result.file);
    }
  }
  return {
    plan,
    dryRun: options.dryRun === true,
    checkpoints: plan.checkpoints.map((c) => {
      const id = written.get(c);
      const outcome: CheckpointOutcome =
        c.duplicateOf !== undefined ? 'duplicate' : id !== undefined ? 'proposed' : 'would propose';
      return { ...c, outcome, ...(id !== undefined ? { id } : {}) };
    }),
    files,
    written: files.length,
  };
}

// ---------- a new goal (REQ-482) ----------

export interface NewGoalInput extends ScheduleOptions {
  title: string;
  metric: string;
  target_date: string;
  review_date?: string;
  owner: string;
}

export interface NewGoalPlan {
  fields: Record<string, unknown>;
  body: string;
  schedule: Schedule;
}

/** The fields and body of a new goal proposal with its suggested milestones. Writes nothing. */
export function planNewGoal(input: NewGoalInput, today: string): NewGoalPlan {
  const schedule = checkpointDates(today, input.target_date, input);
  const title = oneLine(input.title);
  const metric = oneLine(input.metric);
  const of = schedule.dates.length;
  const fields = {
    title,
    owner: input.owner,
    metric,
    target_date: input.target_date,
    review_date: input.review_date ?? schedule.dates[0] ?? input.target_date,
  };
  const lines = [
    `Proposed by ${GOAL_PLAN_AUTHOR} on ${today}.`,
    '',
    '## Suggested milestones',
    '',
    `Computed on ${today}${schedule.cadence !== undefined ? `, cadence ${schedule.cadence}` : ''}. After a person approves this goal, "brain goal-plan" on its id proposes these as milestone work items, recomputed from that day.`,
    '',
    ...schedule.dates.map((date, i) => `- ${date}: ${checkpointDoneTest(metric, i + 1, of, date)}`),
    '',
  ];
  return { fields, body: lines.join('\n'), schedule };
}

export interface NewGoalResult {
  plan: NewGoalPlan;
  dryRun: boolean;
  /** The proposal file written, relative to the ledger root. */
  file?: string;
  id?: string;
}

/** Write one goal proposal and nothing else (REQ-482), or check it on a dry run. */
export async function runNewGoal(
  root: string,
  input: NewGoalInput,
  options: { today?: string; dryRun?: boolean } = {},
): Promise<NewGoalResult> {
  const today = options.today ?? todayIso();
  const ledger = await loadLedger(root);
  if (!ledger.config) {
    throw new GateError('the ledger has no valid config.yaml; run "brain init" first');
  }
  const plan = planNewGoal(input, today);
  const id = nextId('goal', allIds(ledger));
  const data = {
    ...plan.fields,
    id,
    type: 'goal',
    status: 'active',
    created: today,
    updated: today,
  };
  if (!validateRecordData(data).ok)
    refuseInvalid('refused the new goal', id, `goals/${id}.md`, data);
  if (options.dryRun === true) return { plan, dryRun: true };
  const result = await proposeRecord(
    root,
    { type: 'goal', fields: plan.fields, body: plan.body, author: GOAL_PLAN_AUTHOR },
    { today },
  );
  return { plan, dryRun: false, file: result.file, id: result.id };
}
