// The library part of the step runner (SPEC-0022, draft): config, budgets, the cost line, the run
// record, run names, cost per closed step and the verify brief (REQ-386 to REQ-394).
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { afterEach, describe, expect, it } from 'vitest';
import {
  appendRun,
  BRIEF_MAX_CHARS,
  configSchema,
  costFromLine,
  loadLedger,
  readRuns,
  RUN_END_FIELDS,
  RUN_START_FIELDS,
  runBudget,
  MAX_RUN_MINUTES,
  runCost,
  runCosts,
  runName,
  RUNNER_NOTE,
  RUNS_FILE,
  runStates,
  verifyBrief,
  type LedgerConfig,
  type RunEndLine,
  type RunLine,
  type RunStartLine,
} from '../src/index.js';
import { tempLedger, TODAY, workItem, type TempLedger } from './helpers.js';

const owners = [{ handle: 'alice', wip_cap: 3 }];
const adapterA = { name: 'worker-a', command: ['agent-a', '--print'], brief: 'stdin' };
const adapterB = {
  name: 'checker-b',
  command: ['agent-b', '--prompt-file', '{brief}'],
  brief: 'file',
  env: ['AGENT_B_KEY'],
};

function parseRunner(runner: unknown) {
  return configSchema.safeParse({ owners, runner });
}

function messages(result: ReturnType<typeof parseRunner>): string {
  return result.success ? '' : result.error.issues.map((i) => i.message).join('; ');
}

let ledger: TempLedger | undefined;
afterEach(async () => {
  await ledger?.cleanup();
  ledger = undefined;
});

function start(run: string, extra: Partial<RunStartLine> = {}): RunStartLine {
  return {
    v: 1,
    event: 'start',
    run,
    role: 'worker',
    step: run.replace(/-\d+$/, ''),
    adapter: 'worker-a',
    start: '2026-12-01T10:00:00.000Z',
    branch: `brain-run/${run}`,
    base: 'abc123',
    budget: { max_wall_clock_minutes: 30, max_cost_usd: 2 },
    pid: 4242,
    ...extra,
  };
}

function end(run: string, extra: Partial<RunEndLine> = {}): RunEndLine {
  return {
    v: 1,
    event: 'end',
    run,
    role: 'worker',
    step: run.replace(/-\d+$/, ''),
    adapter: 'worker-a',
    start: '2026-12-01T10:00:00.000Z',
    branch: `brain-run/${run}`,
    base: 'abc123',
    end: '2026-12-01T10:01:00.000Z',
    wall_seconds: 60,
    exit: 0,
    signal: null,
    cost_usd: 0.5,
    cost: 'reported',
    outcome: 'ok',
    commit: 'def456',
    snapshot: false,
    report: 'written',
    cleanup: 'removed',
    ...extra,
  };
}

describe('the runner config (SPEC-0022)', () => {
  it('REQ-386 with no runner key the config is unchanged and the runner is off', async () => {
    ledger = await tempLedger(owners);
    const loaded = await loadLedger(ledger.root);
    expect(loaded.loadIssues).toEqual([]);
    expect(loaded.config?.runner).toBeUndefined();
  });

  it('REQ-386 a valid runner key loads', async () => {
    ledger = await tempLedger(owners);
    await writeFile(
      join(ledger.root, 'config.yaml'),
      stringify({
        owners,
        runner: {
          adapters: [adapterA, adapterB],
          worker: 'worker-a',
          verifier: 'checker-b',
          budget: { max_wall_clock_minutes: 30, max_cost_usd: 2 },
        },
      }),
    );
    const loaded = await loadLedger(ledger.root);
    expect(loaded.loadIssues).toEqual([]);
    expect(loaded.config?.runner?.adapters.map((a) => a.name)).toEqual(['worker-a', 'checker-b']);
  });

  it('REQ-386 worker and verifier must name listed adapters', () => {
    expect(messages(parseRunner({ adapters: [adapterA], worker: 'nobody' }))).toMatch(
      /not a listed adapter/,
    );
    expect(
      messages(parseRunner({ adapters: [adapterA], worker: 'worker-a', verifier: 'ghost' })),
    ).toMatch(/ghost, which is not a listed adapter/);
  });

  it('REQ-386 adapter names are unique', () => {
    expect(messages(parseRunner({ adapters: [adapterA, adapterA], worker: 'worker-a' }))).toMatch(
      /listed more than once/,
    );
  });

  it('REQ-386 an unknown key under runner is refused', () => {
    expect(parseRunner({ adapters: [adapterA], worker: 'worker-a', push: true }).success).toBe(
      false,
    );
  });

  it('REQ-387 a command written as one string is refused', () => {
    const r = parseRunner({
      adapters: [{ ...adapterA, command: 'agent-a --print' }],
      worker: 'worker-a',
    });
    expect(r.success).toBe(false);
  });

  it('REQ-387 an empty command, an empty argument and a bad name are refused', () => {
    for (const bad of [
      { ...adapterA, command: [] },
      { ...adapterA, command: ['agent', ''] },
      { ...adapterA, name: 'bad name' },
      { ...adapterA, name: 'under_score' },
      { ...adapterA, brief: 'pipe' },
      { ...adapterA, shell: true },
    ]) {
      expect(parseRunner({ adapters: [bad], worker: bad.name }).success, JSON.stringify(bad)).toBe(
        false,
      );
    }
  });

  it('REQ-387 brief file needs exactly one {brief} and stdin needs none', () => {
    expect(
      messages(
        parseRunner({ adapters: [{ ...adapterB, command: ['agent-b'] }], worker: 'checker-b' }),
      ),
    ).toMatch(/exactly one argument must contain \{brief\}/);
    expect(
      messages(
        parseRunner({
          adapters: [{ ...adapterB, command: ['agent-b', '{brief}', '{brief}'] }],
          worker: 'checker-b',
        }),
      ),
    ).toMatch(/exactly one/);
    expect(
      messages(
        parseRunner({ adapters: [{ ...adapterA, command: ['a', '{brief}'] }], worker: 'worker-a' }),
      ),
    ).toMatch(/no argument may contain/);
  });

  it('REQ-387 an env entry must be a name, never a value', () => {
    for (const env of [['KEY=value'], ['has space'], ['1START'], ['A-B'], ['']]) {
      const r = parseRunner({ adapters: [{ ...adapterA, env }], worker: 'worker-a' });
      expect(r.success, env.join()).toBe(false);
    }
    expect(
      parseRunner({ adapters: [{ ...adapterA, env: ['_OK', 'Key_2'] }], worker: 'worker-a' })
        .success,
    ).toBe(true);
  });
});

describe('budgets and cost lines (SPEC-0022)', () => {
  const config = (budget?: { max_wall_clock_minutes: number; max_cost_usd: number }) =>
    ({
      owners,
      default_wip_cap: 3,
      runner: {
        adapters: [{ name: 'a', command: ['a'], brief: 'stdin' as const }],
        worker: 'a',
        ...(budget ? { budget } : {}),
      },
    }) as LedgerConfig;

  it('REQ-388 the work item budget comes first, then runner.budget', () => {
    const item = { budget: { max_wall_clock_minutes: 10, max_cost_usd: 1 } };
    expect(runBudget(item, config({ max_wall_clock_minutes: 30, max_cost_usd: 2 }))).toEqual(
      item.budget,
    );
    expect(runBudget({}, config({ max_wall_clock_minutes: 30, max_cost_usd: 2 }))).toEqual({
      max_wall_clock_minutes: 30,
      max_cost_usd: 2,
    });
  });

  it('REQ-388 no budget anywhere is refused', () => {
    expect(() => runBudget({}, config())).toThrow(/no budget/);
  });

  it('REQ-388 a wall clock limit over MAX_RUN_MINUTES is refused, since the timer cannot hold it', () => {
    const over = { budget: { max_wall_clock_minutes: MAX_RUN_MINUTES + 1, max_cost_usd: 1 } };
    expect(() => runBudget(over, config())).toThrow(/longest wall clock limit/);
    expect(() =>
      runBudget({}, config({ max_wall_clock_minutes: 50_000, max_cost_usd: 1 })),
    ).toThrow(/longest wall clock limit/);
    const top = { budget: { max_wall_clock_minutes: MAX_RUN_MINUTES, max_cost_usd: 1 } };
    expect(runBudget(top, config()).max_wall_clock_minutes).toBe(MAX_RUN_MINUTES);
    expect(MAX_RUN_MINUTES * 60_000).toBeLessThanOrEqual(2 ** 31 - 1);
  });

  it('REQ-388 flags may lower a limit and never raise one', () => {
    const item = { budget: { max_wall_clock_minutes: 10, max_cost_usd: 1 } };
    expect(runBudget(item, config(), { maxMinutes: 2, maxUsd: 0.5 })).toEqual({
      max_wall_clock_minutes: 2,
      max_cost_usd: 0.5,
    });
    expect(() => runBudget(item, config(), { maxMinutes: 11 })).toThrow(/only lower/);
    expect(() => runBudget(item, config(), { maxUsd: 1.01 })).toThrow(/only lower/);
  });

  it('REQ-389 only a JSON object with a finite cost_usd of 0 or more counts', () => {
    expect(costFromLine('{"cost_usd": 0.25}')).toBe(0.25);
    expect(costFromLine('  {"cost_usd": 0, "note": "x"}  ')).toBe(0);
    expect(costFromLine('{"cost_usd": -1}')).toBeUndefined();
    expect(costFromLine('{"cost_usd": "1"}')).toBeUndefined();
    expect(costFromLine('{"cost_usd": 1e999}')).toBeUndefined();
    expect(costFromLine('spent 3 dollars')).toBeUndefined();
    expect(costFromLine('[{"cost_usd": 1}]')).toBeUndefined();
    expect(costFromLine('{"cost": 1}')).toBeUndefined();
    expect(costFromLine('{"cost_usd": 1')).toBeUndefined();
    const long = `{"cost_usd": 1, "pad": "${'x'.repeat(65_536)}"}`;
    expect(costFromLine(long)).toBeUndefined();
  });

  it('REQ-389 the run cost is the highest value reported, or unknown', () => {
    expect(runCost(['{"cost_usd": 0.5}', 'text', '{"cost_usd": 1.5}', '{"cost_usd": 1}'])).toBe(
      1.5,
    );
    expect(runCost(['nothing', '{}'])).toBeUndefined();
  });
});

describe('the run record (SPEC-0022)', () => {
  it('REQ-390 readRuns reads lines oldest first and skips a damaged line', async () => {
    ledger = await tempLedger(owners);
    expect(await readRuns(ledger.root)).toEqual([]);
    await writeFile(
      join(ledger.root, RUNS_FILE),
      [
        JSON.stringify(start('WI-0002-1')),
        '{not json',
        'null',
        JSON.stringify({ v: 1, event: 'start', run: 'x' }),
        JSON.stringify(end('WI-0002-1')),
        '',
      ].join('\n'),
    );
    const runs = await readRuns(ledger.root);
    expect(runs.map((r) => `${r.run} ${r.event}`)).toEqual(['WI-0002-1 start', 'WI-0002-1 end']);
  });

  it('REQ-390 runStates pairs each start with its end and keeps an unpaired start', () => {
    const states = runStates([start('WI-0002-1'), start('WI-0002-2'), end('WI-0002-1')]);
    expect(states.map((s) => [s.run, s.start !== undefined, s.end !== undefined])).toEqual([
      ['WI-0002-1', true, true],
      ['WI-0002-2', true, false],
    ]);
  });

  it('REQ-391 appendRun appends without touching earlier bytes', async () => {
    ledger = await tempLedger(owners);
    const path = join(ledger.root, RUNS_FILE);
    await writeFile(path, 'earlier bytes, kept as they are');
    await appendRun(ledger.root, start('WI-0002-1'));
    await appendRun(ledger.root, end('WI-0002-1'));
    const text = await readFile(path, 'utf8');
    expect(text.startsWith('earlier bytes, kept as they are\n')).toBe(true);
    expect(text.trimEnd().split('\n')).toHaveLength(3);
  });

  it('REQ-391 a run line holds only the fields of the run record', async () => {
    ledger = await tempLedger(owners);
    const extra = {
      ...start('WI-0002-1'),
      command: ['agent', '--key', 'value'],
      brief: 'the brief text',
      env: { AGENT_KEY: 'a value' },
      output: 'what the child printed',
    } as unknown as RunLine;
    await appendRun(ledger.root, extra);
    await appendRun(ledger.root, { ...end('WI-0002-1'), stdout: 'x' } as unknown as RunLine);
    const lines = (await readFile(join(ledger.root, RUNS_FILE), 'utf8'))
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(Object.keys(lines[0] ?? {})).toEqual([...RUN_START_FIELDS]);
    expect(Object.keys(lines[1] ?? {})).toEqual(RUN_END_FIELDS.filter((f) => f !== 'verdict'));
    const text = JSON.stringify(lines);
    for (const word of ['agent', 'the brief text', 'AGENT_KEY', 'a value', 'what the child']) {
      expect(text).not.toContain(word);
    }
  });

  it('REQ-392 the first run of a step is <step>-1 with its branch, worktree and handoff folder', () => {
    expect(runName('WI-0040', { runs: [], branches: [], worktrees: [] })).toEqual({
      id: 'WI-0040-1',
      n: 1,
      branch: 'brain-run/WI-0040-1',
      worktree: '.worktrees/run-WI-0040-1',
      io: '.worktrees/run-WI-0040-1.io',
    });
  });

  it('REQ-392 the next free number skips runs, branches and folders already used', () => {
    expect(
      runName('WI-0040', {
        runs: [{ run: 'WI-0040-1' }],
        branches: ['brain-run/WI-0040-2', 'main'],
        worktrees: ['run-WI-0040-3.io', 'run-WI-0041-4'],
      }).id,
    ).toBe('WI-0040-4');
    expect(
      runName('WI-0040', { runs: [{ run: 'WI-0040-2' }], branches: [], worktrees: [] }).id,
    ).toBe('WI-0040-1');
    expect(() => runName('../x', { runs: [], branches: [], worktrees: [] })).toThrow();
  });
});

describe('cost per closed step and the verify brief (SPEC-0022)', () => {
  async function costLedger(): Promise<TempLedger> {
    const l = await tempLedger(owners);
    await l.write(workItem('WI-0002', { status: 'done', owner: 'alice', checker: 'alice' }));
    await l.write(workItem('WI-0003', { status: 'done', owner: 'alice', checker: 'alice' }));
    await l.write(workItem('WI-0004', { status: 'active', owner: 'alice', checker: 'alice' }));
    await l.write(workItem('WI-0005', { status: 'done', owner: 'alice', checker: 'alice' }));
    return l;
  }

  it('REQ-393 known costs sum over all runs of a closed step, worker and verifier, any outcome', async () => {
    ledger = await costLedger();
    const loaded = await loadLedger(ledger.root);
    const costs = runCosts(loaded, [
      start('WI-0002-1'),
      end('WI-0002-1', { cost_usd: 0.25 }),
      end('WI-0002-2', { cost_usd: 1.5, outcome: 'over_cost' }),
      end('WI-0002-3', { role: 'verifier', cost_usd: 0.25, verdict: 'pass' }),
      end('WI-0003-1', { cost_usd: 1 }),
      end('WI-0004-1', { cost_usd: 0.75 }),
    ]);
    expect(costs).toEqual({
      closedSteps: 2,
      unknown: 0,
      totalUsd: 3,
      perClosedStepUsd: 1.5,
      openUsd: 0.75,
      runs: 5,
      unknownRuns: 0,
    });
  });

  it('REQ-393 a closed step with any unknown-cost run is counted apart and left out', async () => {
    ledger = await costLedger();
    const loaded = await loadLedger(ledger.root);
    const costs = runCosts(loaded, [
      end('WI-0002-1', { cost_usd: 0.25 }),
      end('WI-0002-2', { cost_usd: null, cost: 'unknown' }),
      end('WI-0003-1', { cost_usd: 1 }),
    ]);
    expect(costs.closedSteps).toBe(1);
    expect(costs.unknown).toBe(1);
    expect(costs.totalUsd).toBe(1);
    expect(costs.perClosedStepUsd).toBe(1);
    expect(costs.unknownRuns).toBe(1);
  });

  it('REQ-393 with no closed step the cost per closed step is null', async () => {
    ledger = await costLedger();
    const loaded = await loadLedger(ledger.root);
    const costs = runCosts(loaded, [start('WI-0004-1'), end('WI-0004-1', { cost_usd: 0.5 })]);
    expect(costs).toMatchObject({
      closedSteps: 0,
      unknown: 0,
      perClosedStepUsd: null,
      openUsd: 0.5,
    });
    // A done step with no ended run is not a closed step here.
    expect(runCosts(loaded, []).closedSteps).toBe(0);
  });

  async function stepLedger(report: string): Promise<TempLedger> {
    const l = await tempLedger(owners);
    await l.write(workItem('WI-0001', { kind: 'project', status: 'active', checker: 'alice' }));
    await l.write(
      workItem('WI-0002', {
        status: 'active',
        parent: 'WI-0001',
        step: 1,
        done_test: 'run `pnpm test` and see it pass',
        estimate_minutes: 30,
        checker: 'alice',
      }),
      report,
    );
    return l;
  }

  it('REQ-394 the verify brief has the objective, the done test, the report fenced, the verdict format and the rules', async () => {
    ledger = await stepLedger(
      '## Step report 2026-11-29\n\n### What changed\n\nWrote it.\n\n### Evidence\n\nRan it.\n\n### Done test result (as claimed)\n\npass\n\n### Left over\n\nNothing.',
    );
    const brief = verifyBrief(await loadLedger(ledger.root), 'WI-0002', TODAY);
    expect(brief).toMatch(/^# Verify brief for WI-0002 \(2026-11-29\)/);
    expect(brief).toContain('Check the done test of WI-0002 and change nothing');
    expect(brief).toContain('Done test: run `pnpm test` and see it pass');
    expect(brief).toMatch(
      /## The last Step report \(2026-11-29\)[\s\S]*```markdown\n### What changed/,
    );
    expect(brief).toContain('`Verdict: pass` or `Verdict: fail`');
    expect(brief).toContain('## Ledger rules');
    expect(brief.length).toBeLessThanOrEqual(BRIEF_MAX_CHARS);
  });

  it('REQ-394 a long report is cut to fit, and neither text names a path other than BRAIN_RUN_OUT', async () => {
    ledger = await stepLedger(
      `## Step report 2026-11-29\n\n### What changed\n\n${'A long line of work.\n'.repeat(800)}\n### Left over\n\nNothing.`,
    );
    const brief = verifyBrief(await loadLedger(ledger.root), 'WI-0002', TODAY);
    expect(brief.length).toBeLessThanOrEqual(BRIEF_MAX_CHARS);
    expect(brief).toContain('cut to fit');
    expect(RUNNER_NOTE).toContain('BRAIN_RUN_OUT');
    for (const text of [brief, RUNNER_NOTE]) {
      expect(text).not.toMatch(/(^|\s)(\/|~\/|\.\.\/)[\w.-]/m);
      expect(text).not.toContain('.worktrees');
    }
    expect(RUNNER_NOTE).toMatch(/Do not run brain step-report, brain step-verify or brain run/);
  });
});
