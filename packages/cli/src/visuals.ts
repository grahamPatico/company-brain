// SPEC-0026 (draft): `brain goal-plan` proposes milestones or a new goal (REQ-481, REQ-482), and
// `brain status-page` writes one static HTML file (REQ-488). Kept out of program.ts so the
// command table there stays small.
import { existsSync } from 'node:fs';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import {
  findRecord,
  GateError,
  isCadence,
  isInside,
  isProject,
  loadLedger,
  oneLine,
  renderStatusPage,
  runGoalPlan,
  runNewGoal,
  todayIso,
  type GoalPlanCadence,
  type GoalPlanResult,
  type Ledger,
  type NewGoalResult,
  type OperationOptions,
} from '@company-brain/ledger';
import type { Command } from 'commander';

export interface VisualCommandDeps {
  globals: () => { root: string; options: OperationOptions };
  label: () => string;
  cwd: string;
  env: Record<string, string | undefined>;
  println: (text?: string) => void;
  /** A usage error to throw (exit 2). */
  usage: (message: string) => Error;
  dateArg: (value: string | undefined, name: string) => string | undefined;
  /** The git commit checked out in a folder, or undefined outside a repository. */
  commit: (dir: string) => Promise<string | undefined>;
}

/** The default output of `brain status-page`, under the current folder (REQ-488). */
export const STATUS_PAGE_DEFAULT = 'status-page/index.html';

interface GoalPlanOpts {
  cadence?: string;
  count?: string;
  as?: string;
  dryRun?: boolean;
  json?: boolean;
  new?: boolean;
  title?: string;
  metric?: string;
  targetDate?: string;
  reviewDate?: string;
}

export function registerVisualCommands(program: Command, deps: VisualCommandDeps): void {
  const { println, usage } = deps;

  const owner = (ledger: Ledger, as: string | undefined): string | undefined => {
    const handle = as ?? deps.env.BRAIN_AS;
    if (handle === undefined) return undefined;
    const entry = ledger.config?.owners.find((o) => o.handle === handle);
    if (entry === undefined) throw usage(`${handle} is not an owner in config.yaml`);
    if (entry.left !== undefined) throw usage(`${handle} left on ${entry.left}; pass another --as`);
    return handle;
  };

  program
    .command('goal-plan')
    .description(
      'propose dated milestones for an active goal, or a new goal with suggested milestones; writes proposals only and approves nothing',
    )
    .argument('[goal]', 'GOAL id (leave out with --new)')
    .option('--cadence <cadence>', 'week, biweek or month (default by the span to the target)')
    .option('--count <n>', 'how many checkpoints, 1 to 6')
    .option('--as <handle>', 'owner of the milestones (default: the goal owner, or BRAIN_AS)')
    .option('--dry-run', 'print what it would propose and write nothing')
    .option('--json', 'print JSON')
    .option('--new', 'propose a new goal instead (needs --title, --metric, --target-date)')
    .option('--title <text>', 'title of the new goal')
    .option('--metric <text>', 'how the new goal is measured')
    .option('--target-date <date>', 'target date of the new goal')
    .option('--review-date <date>', 'review date of the new goal (default: first checkpoint)')
    .action(async (goal: string | undefined, opts: GoalPlanOpts) => {
      const { root, options } = deps.globals();
      const today = options.today ?? todayIso();
      if (opts.cadence !== undefined && opts.count !== undefined) {
        throw usage('pass --cadence or --count, not both');
      }
      let cadence: GoalPlanCadence | undefined;
      if (opts.cadence !== undefined) {
        if (!isCadence(opts.cadence)) throw usage('--cadence must be week, biweek or month');
        cadence = opts.cadence;
      }
      let count: number | undefined;
      if (opts.count !== undefined) {
        count = Number(opts.count);
        if (!/^\d+$/.test(opts.count) || count < 1 || count > 6) {
          throw usage('--count must be a whole number from 1 to 6');
        }
      }
      const schedule = {
        ...(cadence !== undefined ? { cadence } : {}),
        ...(count !== undefined ? { count } : {}),
      };
      const ledger = await loadLedger(root);
      if (!ledger.config) {
        throw new GateError('the ledger has no valid config.yaml; run "brain init" first');
      }
      const as = owner(ledger, opts.as);

      if (opts.new === true) {
        if (goal !== undefined) throw usage('--new takes no goal id');
        if (opts.title === undefined || opts.metric === undefined) {
          throw usage('--new needs --title, --metric and --target-date');
        }
        const target = deps.dateArg(opts.targetDate, '--target-date');
        if (target === undefined) throw usage('--new needs --title, --metric and --target-date');
        const review = deps.dateArg(opts.reviewDate, '--review-date');
        const who = as ?? ledger.config.owners.find((o) => o.left === undefined)?.handle;
        if (who === undefined) throw usage('pass --as <handle>; config.yaml has no present owner');
        const result = await runNewGoal(
          root,
          {
            title: opts.title,
            metric: opts.metric,
            target_date: target,
            ...(review !== undefined ? { review_date: review } : {}),
            owner: who,
            ...schedule,
          },
          { today, ...(opts.dryRun === true ? { dryRun: true } : {}) },
        );
        if (opts.json === true) println(JSON.stringify(result, null, 2));
        else for (const line of newGoalLines(result, today)) println(line);
        return;
      }

      if (goal === undefined) throw usage('name a GOAL id, or pass --new');
      for (const flag of ['title', 'metric', 'targetDate', 'reviewDate'] as const) {
        if (opts[flag] !== undefined)
          throw usage('--title, --metric, --target-date and --review-date go with --new');
      }
      const result = await runGoalPlan(root, goal, {
        today,
        ...schedule,
        ...(as !== undefined ? { as } : {}),
        ...(opts.dryRun === true ? { dryRun: true } : {}),
      });
      if (opts.json === true) println(JSON.stringify(result, null, 2));
      else for (const line of goalPlanLines(result)) println(line);
    });

  program
    .command('status-page')
    .description(
      'write one static HTML page showing whether goals, projects, facts and surfaces are current; writes nothing in the ledger',
    )
    .option('--out <path>', `where to write it (default ${STATUS_PAGE_DEFAULT})`)
    .option('--project <id>', 'only this project and its goal')
    .option('--as-of <date>', 'the date the page shows (default: today)')
    .action(async (opts: { out?: string; project?: string; asOf?: string }) => {
      const { root, options } = deps.globals();
      const today = deps.dateArg(opts.asOf, '--as-of') ?? options.today ?? todayIso();
      const out = resolve(deps.cwd, opts.out ?? STATUS_PAGE_DEFAULT);
      if (isInside(root, out) || isInside(await realOf(root), await realOf(out))) {
        throw new GateError(
          `${oneLine(opts.out ?? STATUS_PAGE_DEFAULT)} is inside the ledger folder; write the status page somewhere else (nothing written)`,
        );
      }
      const ledger = await loadLedger(root);
      if (opts.project !== undefined) {
        const record = findRecord(ledger, opts.project);
        if (!isProject(record)) {
          throw new GateError(
            `${oneLine(opts.project)} is not a project in this ledger (nothing written)`,
          );
        }
      }
      const commit = await deps.commit(root);
      const html = renderStatusPage(ledger, today, {
        ledgerLabel: deps.label(),
        ...(commit !== undefined ? { commit } : {}),
        ...(opts.project !== undefined ? { project: opts.project } : {}),
      });
      await mkdir(dirname(out), { recursive: true });
      await writeFile(out, html, 'utf8');
      const shown = relative(deps.cwd, out) || out;
      println(
        `Wrote ${shown} (as of ${today}${commit !== undefined ? `, commit ${commit.slice(0, 12)}` : ', no git commit'}).`,
      );
      println('Sections: currency banner, goals and projects, facts and surfaces.');
    });
}

/** A path with symbolic links resolved as far as it exists, so a link into the ledger is caught. */
async function realOf(path: string): Promise<string> {
  let existing = path;
  const rest: string[] = [];
  while (!existsSync(existing) && dirname(existing) !== existing) {
    rest.unshift(basename(existing));
    existing = dirname(existing);
  }
  return join(await realpath(existing), ...rest);
}

function goalPlanLines(result: GoalPlanResult): string[] {
  const { plan } = result;
  const lines = [
    `Goal plan for ${plan.goal.id} ${oneLine(plan.goal.title)}, ${plan.today} to ${plan.goal.target_date}${result.dryRun ? ' (dry run, nothing written)' : ''}`,
    `Metric: ${oneLine(plan.goal.metric)}`,
    `${plan.cadence !== undefined ? `Cadence ${plan.cadence}` : 'Count given'}: ${String(plan.checkpoints.length)} checkpoint(s)${plan.capped ? ', capped at 6' : ''}. Owner ${plan.owner}, checker ${plan.checker}, risk ${plan.risk_class}.`,
  ];
  for (const c of result.checkpoints) {
    const head =
      c.outcome === 'duplicate'
        ? `skipped        ${c.date}  within 3 days of ${c.duplicateOf?.id ?? '?'} (${c.duplicateOf?.status ?? '?'}, due ${c.duplicateOf?.due ?? '?'})`
        : c.outcome === 'proposed'
          ? `proposed ${c.id ?? '?'}  ${c.date}  ${oneLine(c.title)}`
          : `would propose  ${c.date}  ${oneLine(c.title)}`;
    lines.push(`  ${head}`);
  }
  const planned = result.checkpoints.filter((c) => c.outcome === 'would propose').length;
  lines.push(
    result.dryRun
      ? `Wrote 0 milestones; a run would write ${String(planned)}.`
      : `Wrote ${String(result.written)} proposed milestone${result.written === 1 ? '' : 's'}.`,
    'A person accepts or rejects each one: brain proposals --in-place',
  );
  return lines;
}

function newGoalLines(result: NewGoalResult, today: string): string[] {
  const f = result.plan.fields;
  const lines = [
    `New goal proposal "${oneLine(String(f.title))}", target ${String(f.target_date)}, review ${String(f.review_date)}${result.dryRun ? ' (dry run, nothing written)' : ''}`,
    `Suggested milestones, computed on ${today}:`,
    ...result.plan.schedule.dates.map((d) => `  ${d}`),
  ];
  if (result.file !== undefined) {
    lines.push(
      `Wrote ${result.file} (${result.id ?? '?'}). No milestone is written until a person approves the goal: brain proposal ${basename(result.file, '.md')}, then brain goal-plan ${result.id ?? ''}.`,
    );
  } else {
    lines.push('Wrote nothing.');
  }
  return lines;
}
