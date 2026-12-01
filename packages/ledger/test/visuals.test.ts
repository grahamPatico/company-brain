// SPEC-0026: the milestone kind (REQ-480), the goal plan (REQ-481, REQ-482), the chart data
// (REQ-483 to REQ-485) and the status page (REQ-487).
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkLedger,
  checkpointDates,
  EDIT_FIELDS,
  factGraph,
  freshnessMap,
  GateError,
  goalTimeline,
  GRAPH_MAX_NODES,
  loadLedger,
  planGoalMilestones,
  planNewGoal,
  projectProgress,
  projectSummaries,
  renderStatusPage,
  runGoalPlan,
  runNewGoal,
  validateRecordData,
  WORK_ITEM_KINDS,
} from '../src/index.js';
import { goal, tempLedger, workItem, type TempLedger } from './helpers.js';

const TODAY = '2026-12-01';
let ledgers: TempLedger[] = [];
afterEach(async () => {
  for (const l of ledgers) await l.cleanup();
  ledgers = [];
});
async function make(owners?: { handle: string; wip_cap: number }[]): Promise<TempLedger> {
  const l = await tempLedger(owners);
  ledgers.push(l);
  return l;
}

function issuesOf(data: unknown): string[] {
  const result = validateRecordData(data);
  return result.ok ? [] : result.issues.map((i) => `${i.path}: ${i.message}`);
}

const milestone = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> =>
  workItem(id, {
    kind: 'milestone',
    goal: 'GOAL-0001',
    done_test: 'subscribers counted on the day',
    ...extra,
  });

function fact(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    type: 'fact',
    title: `Fact ${id}`,
    owner: 'alice',
    status: 'current',
    created: '2026-11-20',
    updated: '2026-11-20',
    source: 'a sheet',
    source_date: '2026-11-20',
    grade: 'measured',
    ...extra,
  };
}

function surface(id: string, cites: string[], extra: Record<string, unknown> = {}) {
  return {
    id,
    type: 'surface',
    title: `Page ${id}`,
    owner: 'bob',
    status: 'active',
    created: '2026-11-20',
    updated: '2026-11-20',
    location: `site ${id}`,
    cites,
    verified: '2026-11-20',
    ...extra,
  };
}

async function files(root: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const walk = async (rel: string): Promise<void> => {
    for (const e of await readdir(join(root, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(path);
      else out.set(path, await readFile(join(root, path), 'utf8'));
    }
  };
  await walk('');
  return out;
}

describe('REQ-480 the milestone kind', () => {
  it('REQ-480 adds milestone and requires goal and done_test', () => {
    expect(WORK_ITEM_KINDS).toContain('milestone');
    expect(issuesOf(milestone('WI-0001'))).toEqual([]);
    expect(issuesOf(milestone('WI-0001', { goal: undefined })).join('\n')).toMatch(
      /goal: is required when kind is milestone/,
    );
    expect(issuesOf(milestone('WI-0001', { done_test: undefined })).join('\n')).toMatch(
      /done_test: is required when kind is milestone/,
    );
    const kind = EDIT_FIELDS.work_item.find((f) => f.name === 'kind');
    expect(kind?.options).toContain('milestone');
    expect(EDIT_FIELDS.work_item.find((f) => f.name === 'done_test')?.label).toMatch(/milestones/);
  });

  it('REQ-480 an active milestone needs no spec (G2), while G1 and G3 still apply', async () => {
    const l = await make([
      { handle: 'alice', wip_cap: 1 },
      { handle: 'bob', wip_cap: 3 },
    ]);
    await l.write(goal());
    await l.write(milestone('WI-0001', { status: 'active' }));
    expect(checkLedger(await loadLedger(l.root), TODAY)).toEqual([]);
    await l.write(milestone('WI-0002', { status: 'active' }));
    await l.write(milestone('WI-0003', { checker: 'alice' }));
    const gates = checkLedger(await loadLedger(l.root), TODAY).map((i) => i.gate);
    expect(gates).toContain('G3');
    expect(gates).toContain('G1');
    expect(gates).not.toContain('G2');
  });
});

describe('REQ-481 planning milestones for a goal', () => {
  it('REQ-481 spaces checkpoints evenly to the target with the default cadence, capped at 6', () => {
    expect(checkpointDates(TODAY, '2026-12-15')).toEqual({
      dates: ['2026-12-08', '2026-12-15'],
      cadence: 'week',
      capped: false,
    });
    expect(checkpointDates(TODAY, '2027-01-20').cadence).toBe('biweek');
    const long = checkpointDates(TODAY, '2028-12-01');
    expect(long.cadence).toBe('month');
    expect(long.capped).toBe(true);
    expect(long.dates).toHaveLength(6);
    expect(long.dates.at(-1)).toBe('2028-12-01');
    expect(checkpointDates(TODAY, '2027-03-01', { count: 2 }).dates).toEqual([
      '2027-01-15',
      '2027-03-01',
    ]);
    expect(() => checkpointDates(TODAY, TODAY)).toThrow(/nothing to plan/);
    expect(() => checkpointDates(TODAY, '2027-01-01', { count: 7 })).toThrow(/1 to 6/);
    expect(() => checkpointDates(TODAY, '2027-01-01', { count: 2, cadence: 'week' })).toThrow(
      /not both/,
    );
  });

  it('REQ-481 marks a checkpoint within 3 days of any milestone on the goal as a duplicate', async () => {
    const l = await make();
    await l.write(goal('GOAL-0001', { target_date: '2026-12-29' }));
    await l.write(milestone('WI-0001', { due: '2026-12-10', status: 'stopped' }));
    const plan = planGoalMilestones(await loadLedger(l.root), 'GOAL-0001', TODAY, { count: 4 });
    expect(plan.checkpoints.map((c) => [c.date, c.duplicateOf?.id])).toEqual([
      ['2026-12-08', 'WI-0001'],
      ['2026-12-15', undefined],
      ['2026-12-22', undefined],
      ['2026-12-29', undefined],
    ]);
    expect(plan.checker).toBe('bob');
    expect(plan.risk_class).toBe('standard');
  });

  it('REQ-481 refuses a goal that is missing, not active or past its target', async () => {
    const l = await make();
    await l.write(goal('GOAL-0001', { status: 'done' }));
    await l.write(goal('GOAL-0002', { target_date: '2026-11-30', review_date: '2026-11-30' }));
    const ledger = await loadLedger(l.root);
    expect(() => planGoalMilestones(ledger, 'GOAL-0009', TODAY)).toThrow(/not found/);
    expect(() => planGoalMilestones(ledger, 'GOAL-0001', TODAY)).toThrow(/only an active goal/);
    expect(() => planGoalMilestones(ledger, 'GOAL-0002', TODAY)).toThrow(GateError);
  });

  it('REQ-481 a run proposes milestones that pass check, a dry run and a second run write nothing', async () => {
    const l = await make([{ handle: 'alice', wip_cap: 2 }]);
    await l.write(goal('GOAL-0001', { target_date: '2026-12-15' }));
    const before = await files(l.root);
    const dry = await runGoalPlan(l.root, 'GOAL-0001', { today: TODAY, dryRun: true });
    expect(dry.written).toBe(0);
    expect(dry.checkpoints.map((c) => c.outcome)).toEqual(['would propose', 'would propose']);
    expect(await files(l.root)).toEqual(before);

    const run = await runGoalPlan(l.root, 'GOAL-0001', { today: TODAY });
    expect(run.files).toEqual(['work/WI-0001.md', 'work/WI-0002.md']);
    const ledger = await loadLedger(l.root);
    expect(checkLedger(ledger, TODAY)).toEqual([]);
    const one = ledger.records.find((r) => r.id === 'WI-0001');
    expect(one?.data).toMatchObject({
      status: 'proposed',
      kind: 'milestone',
      goal: 'GOAL-0001',
      due: '2026-12-08',
      checker: 'alice',
      risk_class: 'low',
    });
    for (const [file, text] of before) {
      expect(await readFile(join(l.root, file), 'utf8')).toBe(text);
    }
    const again = await runGoalPlan(l.root, 'GOAL-0001', { today: TODAY });
    expect(again.written).toBe(0);
    expect(again.checkpoints.every((c) => c.outcome === 'duplicate')).toBe(true);
  });
});

describe('REQ-482 a new goal with suggested milestones', () => {
  it('REQ-482 writes one goal proposal with a Suggested milestones section and no work item', async () => {
    const l = await make();
    const input = {
      title: 'Reach 40 dealers',
      metric: 'Active dealers',
      target_date: '2027-03-31',
      owner: 'alice',
    };
    const planned = planNewGoal(input, TODAY);
    expect(planned.fields.review_date).toBe(planned.schedule.dates[0]);
    expect(planned.body).toContain('## Suggested milestones');
    const dry = await runNewGoal(l.root, input, { today: TODAY, dryRun: true });
    expect(dry.file).toBeUndefined();
    const result = await runNewGoal(l.root, input, { today: TODAY });
    expect(result.file).toBe('proposals/GOAL-0001-1.md');
    const all = [...(await files(l.root)).keys()].sort();
    expect(all).toEqual(['config.yaml', 'proposals/GOAL-0001-1.md']);
    expect(checkLedger(await loadLedger(l.root), TODAY)).toEqual([]);
  });
});

describe('REQ-483 the goal timeline data', () => {
  it('REQ-483 lists active goals with their milestone states and a date range', async () => {
    const l = await make();
    await l.write(goal());
    await l.write(goal('GOAL-0002', { status: 'stopped' }));
    await l.write(milestone('WI-0001', { due: '2026-11-25' }));
    await l.write(milestone('WI-0002', { due: '2026-12-20', status: 'proposed' }));
    await l.write(milestone('WI-0003', { due: '2026-11-20', status: 'done' }));
    const t = goalTimeline(await loadLedger(l.root), TODAY);
    expect(t.goals.map((g) => g.id)).toEqual(['GOAL-0001']);
    expect(t.goals[0]?.milestones.map((m) => [m.id, m.state])).toEqual([
      ['WI-0003', 'done'],
      ['WI-0001', 'late'],
      ['WI-0002', 'proposed'],
    ]);
    expect(t.start).toBe('2026-11-20');
    expect(t.end).toBe('2026-12-31');
    expect(goalTimeline(await loadLedger((await make()).root), TODAY).goals).toEqual([]);
  });
});

describe('REQ-484 project summaries', () => {
  it('REQ-484 counts match projectProgress and the exit clock says OVERDUE', async () => {
    const l = await make();
    await l.write(goal());
    await l.write(
      workItem('WI-0001', {
        kind: 'project',
        exit: 'ship it',
        review_date: '2026-11-28',
        goal: 'GOAL-0001',
      }),
    );
    const step = (id: string, n: number, extra: Record<string, unknown> = {}) =>
      workItem(id, { parent: 'WI-0001', step: n, done_test: 'it works', ...extra });
    await l.write(step('WI-0002', 1, { status: 'done' }));
    await l.write(step('WI-0003', 2), '## Step report 2026-11-30\n\nDid it.\n');
    await l.write(
      step('WI-0004', 2),
      '## Step report 2026-11-29\n\nDid it.\n\n## Verification 2026-11-30\n\nVerdict: fail\n',
    );
    await l.write(step('WI-0005', 3));
    const ledger = await loadLedger(l.root);
    const [summary] = projectSummaries(ledger, TODAY);
    const progress = projectProgress(ledger, 'WI-0001');
    expect(summary?.total).toBe(progress.total);
    expect(summary?.counts.done).toBe(progress.done);
    expect(summary?.counts.waiting).toBe(progress.waiting.length);
    expect(summary?.counts.blocked).toBe(progress.sentBack.length + progress.blocked.length);
    expect(summary?.counts).toEqual({ done: 1, waiting: 1, open: 1, blocked: 1, stopped: 0 });
    expect(summary?.clock).toEqual({ state: 'overdue', days: 3, text: 'OVERDUE by 3 days' });
    expect(summary?.steps.find((s) => s.id === 'WI-0004')?.verdict).toBe('fail');
  });
});

describe('REQ-485 freshness and the dependency graph', () => {
  it('REQ-485 sorts facts and surfaces into out of sync, stale, due soon and fresh', async () => {
    const l = await make();
    await l.write(fact('FACT-0001', { updated: '2026-11-30' }));
    await l.write(fact('FACT-0002', { depends_on: ['FACT-0001'] }));
    await l.write(fact('FACT-0003', { subject: 'price', updated: '2026-10-01' }));
    await l.write(fact('FACT-0004', { subject: 'price', updated: '2026-11-05' }));
    await l.write(surface('SURF-0001', ['FACT-0001']));
    const map = freshnessMap(await loadLedger(l.root), TODAY);
    const by = new Map(map.tiles.map((t) => [t.id, t]));
    expect(by.get('FACT-0002')).toMatchObject({ bucket: 'out_of_sync', badge: 'G7' });
    expect(by.get('SURF-0001')).toMatchObject({ bucket: 'out_of_sync', badge: 'G6' });
    expect(by.get('FACT-0003')).toMatchObject({ bucket: 'stale', badge: 'Stale' });
    expect(by.get('FACT-0004')).toMatchObject({ bucket: 'due_soon', badge: 'Due' });
    expect(by.get('FACT-0001')).toMatchObject({ bucket: 'fresh', badge: 'OK' });
    expect(map.counts).toEqual({ out_of_sync: 2, stale: 1, due_soon: 1, fresh: 1 });
  });

  it('REQ-485 lays out upstream, downstream and citing surfaces, capped at 30 nodes', async () => {
    const l = await make();
    await l.write(fact('FACT-0001'));
    await l.write(fact('FACT-0002', { depends_on: ['FACT-0001'] }));
    await l.write(fact('FACT-0003', { depends_on: ['FACT-0002'] }));
    await l.write(surface('SURF-0001', ['FACT-0003']));
    const g = factGraph(await loadLedger(l.root), 'FACT-0002', TODAY);
    expect(g?.nodes.map((n) => [n.id, n.layer])).toEqual([
      ['FACT-0001', -1],
      ['FACT-0002', 0],
      ['FACT-0003', 1],
      ['SURF-0001', 2],
    ]);
    expect(g?.edges).toEqual([
      { from: 'FACT-0001', to: 'FACT-0002', kind: 'depends_on' },
      { from: 'FACT-0002', to: 'FACT-0003', kind: 'depends_on' },
      { from: 'FACT-0003', to: 'SURF-0001', kind: 'cites' },
    ]);
    expect(g?.overflow).toBe(0);
    expect(factGraph(await loadLedger(l.root), 'SURF-0001', TODAY)).toBeUndefined();

    const wide = await make();
    await wide.write(fact('FACT-0001'));
    for (let i = 2; i <= 41; i += 1) {
      await wide.write(fact(`FACT-${String(i).padStart(4, '0')}`, { depends_on: ['FACT-0001'] }));
    }
    const big = factGraph(await loadLedger(wide.root), 'FACT-0001', TODAY);
    expect(big?.nodes).toHaveLength(GRAPH_MAX_NODES);
    expect(big?.overflow).toBe(11);
  });
});

describe('REQ-487 the status page', () => {
  async function sample(): Promise<TempLedger> {
    const l = await make();
    await l.write(goal('GOAL-0001', { title: 'Grow <b>sales</b>' }));
    await l.write(
      workItem('WI-0001', {
        kind: 'project',
        title: '<script>alert(1)</script> launch',
        exit: 'ship it',
        review_date: '2026-11-28',
        goal: 'GOAL-0001',
      }),
      '<script>alert(2)</script>\n<form action="x"></form>\n',
    );
    await l.write(milestone('WI-0002', { due: '2026-12-20' }));
    await l.write(fact('FACT-0001', { updated: '2026-11-30' }));
    await l.write(fact('FACT-0002', { depends_on: ['FACT-0001'], title: 'Cost "quoted" & <i>' }));
    await l.write(surface('SURF-0001', ['FACT-0001']));
    return l;
  }

  it('REQ-487 is the same bytes twice and has every currency field', async () => {
    const l = await sample();
    const ledger = await loadLedger(l.root);
    const a = renderStatusPage(ledger, TODAY, { ledgerLabel: 'ledger', commit: 'abc1234' });
    const b = renderStatusPage(await loadLedger(l.root), TODAY, {
      ledgerLabel: 'ledger',
      commit: 'abc1234',
    });
    expect(a).toBe(b);
    for (const text of [
      '<dt>As of</dt><dd>2026-12-01</dd>',
      '<dt>Commit</dt><dd>abc1234</dd>',
      'G1 one owner',
      'G7 upstream in sync',
      '<dt>Last held review</dt><dd>none held</dd>',
      'OVERDUE by 3 days',
      'role="img"',
      'G6 OUT OF SYNC',
      'G7 UPSTREAM CHANGED',
      '<td>never</td>',
      'WI-0002',
    ]) {
      expect(a).toContain(text);
    }
    expect(renderStatusPage(ledger, TODAY)).toContain('no git commit');
  });

  it('REQ-487 escapes record text: no script, form, link, image or outside URL', async () => {
    const l = await sample();
    const html = renderStatusPage(await loadLedger(l.root), TODAY);
    expect(html).not.toMatch(/<script|<form|<link|<img|https?:\/\//i);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; launch');
    expect(html).toContain('Grow &lt;b&gt;sales&lt;/b&gt;');
    expect(html).toContain('Cost &quot;quoted&quot; &amp; &lt;i&gt;');
  });

  it('REQ-487 --project narrows the goals and projects', async () => {
    const l = await sample();
    await l.write(
      workItem('WI-0003', {
        kind: 'project',
        title: 'Other',
        exit: 'x',
        review_date: '2027-01-01',
      }),
    );
    const html = renderStatusPage(await loadLedger(l.root), TODAY, { project: 'WI-0003' });
    expect(html).toContain('WI-0003 Other');
    expect(html).not.toContain('alert(1)');
    expect(html).not.toContain('GOAL-0001');
  });
});
