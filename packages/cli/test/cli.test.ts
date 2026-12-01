import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CLI_VERSION, EXIT, parseAssignments, run } from '../src/index.js';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

let cwd: string;

interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

async function brain(...argv: string[]): Promise<Result> {
  let stdout = '';
  let stderr = '';
  const code = await run(['--today', '2026-11-29', ...argv], {
    cwd,
    env: {},
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
  });
  return { code, stdout, stderr };
}

async function ok(...argv: string[]): Promise<string> {
  const result = await brain(...argv);
  expect(result.stderr).toBe('');
  expect(result.code).toBe(EXIT.ok);
  return result.stdout;
}

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'brain-cli-'));
});
afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

async function seed(): Promise<void> {
  await ok('init', '--owner', 'alice', '--wip-cap', '1');
  await writeFile(
    join(cwd, 'ledger/config.yaml'),
    'owners:\n  - handle: alice\n    wip_cap: 1\n  - handle: bob\n    wip_cap: 2\ndefault_wip_cap: 3\n',
  );
  await ok(
    'new',
    'goal',
    '--title',
    'Ship it',
    '--owner',
    'alice',
    '--set',
    'metric=shipped',
    '--set',
    'target_date=2026-12-31',
    '--set',
    'review_date=2026-12-15',
  );
  const task = [
    '--owner',
    'alice',
    '--status',
    'ready',
    '--set',
    'kind=task',
    '--set',
    'next_action=write code',
    '--set',
    'due=2026-12-05',
    '--set',
    'risk_class=standard',
    '--set',
    'checker=bob',
    '--set',
    'goal=GOAL-0001',
  ];
  await ok('new', 'work_item', '--title', 'First task', ...task);
  await ok('new', 'work_item', '--title', 'Second task', ...task);
  const linked = await ok(
    'new',
    'spec',
    '--title',
    'Spec for the first task',
    '--owner',
    'alice',
    '--status',
    'approved',
    '--set',
    'work_item=WI-0001',
    '--set',
    'in_order_to=learn',
    '--set',
    'done_test=a test passes',
  );
  expect(linked).toMatch(/Linked work\/WI-0001.md to SPEC-0001/);
}

describe('brain init and check', () => {
  it('REQ-020 REQ-026 initializes an empty ledger that passes check', async () => {
    expect(await ok('init', '--owner', 'alice')).toMatch(/Initialized ledger/);
    expect(await ok('check')).toMatch(/OK: 0 records/);
    expect(await ok('init', '--owner', 'alice')).toMatch(/already exists/);
  });

  it('REQ-013 REQ-026 fails check with readable messages naming record, file and gate', async () => {
    await seed();
    await writeFile(
      join(cwd, 'ledger/work/WI-0009.md'),
      '---\nid: WI-0009\ntype: work_item\ntitle: Sneaky\nowner: alice\nstatus: active\nkind: task\ncreated: 2026-11-29\nupdated: 2026-11-29\nnext_action: x\ndue: 2026-12-01\nrisk_class: low\nchecker: alice\n---\n',
    );
    const result = await brain('check');
    expect(result.code).toBe(EXIT.refused);
    expect(result.stderr).toContain(
      '[G2 spec first] WI-0009 (work/WI-0009.md): a task that is active must link an approved spec',
    );
    expect(result.stderr).toMatch(/1 problem\(s\)/);
  });

  it('REQ-026 prints JSON issues', async () => {
    await seed();
    const result = await brain('check', '--json');
    // REQ-263 adds the warnings list beside issues.
    expect(JSON.parse(result.stdout)).toEqual({ ok: true, records: 4, issues: [], warnings: [] });
  });

  it('REQ-026 uses --ledger to point at another folder', async () => {
    await ok('--ledger', 'elsewhere', 'init', '--owner', 'bob');
    expect(await ok('-l', 'elsewhere', 'check')).toMatch(/elsewhere/);
  });

  it('REQ-026 fails check when the ledger has no config', async () => {
    const result = await brain('check');
    expect(result.code).toBe(EXIT.refused);
    expect(result.stderr).toMatch(/\[config\] config.yaml: config.yaml is missing/);
  });
});

describe('brain new and list', () => {
  it('REQ-021 REQ-022 creates records with allocated ids', async () => {
    await seed();
    const listed = await ok('list', '--type', 'work_item');
    expect(listed).toMatch(/WI-0001 +ready +alice +First task/);
    expect(listed).toMatch(/WI-0002/);
    const json = JSON.parse(await ok('list', '--json', '--text', 'second')) as { id: string }[];
    expect(json.map((r) => r.id)).toEqual(['WI-0002']);
    expect(await ok('list', '--owner', 'nobody')).toBe('No records match.\n');
  });

  it('REQ-021 refuses an invalid record with the field named', async () => {
    await seed();
    const result = await brain('new', 'goal', '--title', 'x', '--owner', 'alice');
    expect(result.code).toBe(EXIT.refused);
    expect(result.stderr).toMatch(/metric/);
  });

  it('REQ-021 rejects an unknown type as a usage error', async () => {
    await seed();
    const result = await brain('new', 'epic', '--title', 'x', '--owner', 'alice');
    expect(result.code).toBe(EXIT.usage);
    expect(result.stderr).toMatch(/unknown type "epic"/);
  });

  it('REQ-025 reports a missing required option as a usage error', async () => {
    const result = await brain('stop', 'WI-0001');
    expect(result.code).toBe(EXIT.usage);
    expect(result.stderr).toMatch(/--reason/);
  });
});

describe('brain next, close and stop', () => {
  it('REQ-011 REQ-023 starts the next item that passes the gates and skips one with no approved spec', async () => {
    await seed();
    await ok('stop', 'WI-0001', '--reason', 'covered elsewhere');
    // WI-0002 has no spec: refused by G2, so nothing starts.
    const refused = await brain('next');
    expect(refused.code).toBe(EXIT.refused);
    expect(refused.stderr).toMatch(/Skipped WI-0002: .*G2 spec first/s);
  });

  it('REQ-012 REQ-023 REQ-024 REQ-025 runs a full cycle and enforces the WIP cap', async () => {
    await seed();
    await ok(
      'new',
      'spec',
      '--title',
      'Spec two',
      '--owner',
      'alice',
      '--status',
      'approved',
      '--set',
      'work_item=WI-0002',
      '--set',
      'in_order_to=learn',
      '--set',
      'done_test=passes',
    );
    await ok(
      'new',
      'work_item',
      '--title',
      'patch',
      '--owner',
      'alice',
      '--status',
      'ready',
      '--set',
      'kind=task',
      '--set',
      'next_action=x',
      '--set',
      'due=2026-12-30',
      '--set',
      'risk_class=low',
      '--set',
      'checker=alice',
      '--set',
      'spec=SPEC-0002',
    );
    expect(await ok('next', 'WI-0001')).toMatch(/Started WI-0001 .*status active/);
    const overCap = await brain('next', 'WI-0002');
    expect(overCap.code).toBe(EXIT.refused);
    expect(overCap.stderr).toMatch(/G3 WIP cap.*close or stop one first: WI-0001/s);
    expect(await ok('close', 'WI-0001')).toMatch(/Closed WI-0001 .*status done/);
    expect(await ok('next', '--owner', 'alice')).toMatch(/Started WI-0002/);
    const stopped = await ok('stop', 'WI-0002', '--reason', 'exit reached', '--json');
    expect((JSON.parse(stopped) as { data: { status: string } }).data.status).toBe('stopped');
    expect(await readFile(join(cwd, 'ledger/work/WI-0002.md'), 'utf8')).toMatch(
      /Reason: exit reached/,
    );
    expect(await ok('check')).toMatch(/^OK: 6 records/);
  });

  it('REQ-023 says so when nothing is ready', async () => {
    await ok('init', '--owner', 'alice');
    const result = await brain('next');
    expect(result.code).toBe(EXIT.refused);
    expect(result.stderr).toMatch(/no ready work item to start/);
  });

  it('rejects a bad --today', async () => {
    await ok('init', '--owner', 'alice');
    const result = await run(['--today', 'tomorrow', 'check'], {
      cwd,
      env: {},
      stdout: () => undefined,
      stderr: () => undefined,
    });
    expect(result).toBe(EXIT.usage);
  });
});

describe('more commands', () => {
  it('REQ-022 filters the list by status', async () => {
    await seed();
    const ready = await ok('list', '--status', 'ready');
    expect(ready).toMatch(/WI-0001/);
    expect(ready).toMatch(/WI-0002/);
    expect(ready).not.toMatch(/GOAL-0001/);
    await ok('stop', 'WI-0002', '--reason', 'not needed');
    const stopped = await ok('list', '--status', 'stopped', '--type', 'work_item');
    expect(stopped).toMatch(/WI-0002 +stopped/);
    expect(stopped).not.toMatch(/WI-0001/);
  });

  it('REQ-024 refuses to close an item that is not active and leaves the file alone', async () => {
    await seed();
    const before = await readFile(join(cwd, 'ledger/work/WI-0001.md'), 'utf8');
    const result = await brain('close', 'WI-0001');
    expect(result.code).toBe(EXIT.refused);
    expect(result.stderr).toMatch(
      /Refused: WI-0001 is ready; only an active work_item can be closed/,
    );
    expect(await readFile(join(cwd, 'ledger/work/WI-0001.md'), 'utf8')).toBe(before);
  });

  it('prints the version and help and exits 0', async () => {
    const version = await brain('--version');
    expect(version.code).toBe(EXIT.ok);
    expect(version.stdout.trim()).toBe(CLI_VERSION);
    const pkg = JSON.parse(await readFile(join(repoRoot, 'packages/cli/package.json'), 'utf8')) as {
      version: string;
    };
    expect(CLI_VERSION).toBe(pkg.version);
    const help = await brain('--help');
    expect(help.code).toBe(EXIT.ok);
    expect(help.stdout).toMatch(/Usage: brain/);
  });
});

describe('this repository', () => {
  it('REQ-040 REQ-266 its own ledger passes brain check (date warnings allowed)', async () => {
    const result = await brain('--ledger', join(repoRoot, 'ledger'), 'check');
    const lines = result.stderr.split('\n').filter(Boolean);
    expect(lines.every((l) => l.startsWith('warning: '))).toBe(true);
    expect(result.code).toBe(EXIT.ok);
  });

  it('REQ-027 pnpm run ci includes the ledger check against ./ledger', async () => {
    const pkg = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts['check:ledger']).toMatch(
      /packages\/cli\/dist\/bin\.js check --ledger ledger/,
    );
    expect(pkg.scripts.ci).toMatch(/pnpm check:ledger/);
  });

  it('REQ-041 CI runs every check on Node 22 and 24', async () => {
    const workflow = await readFile(join(repoRoot, '.github/workflows/ci.yml'), 'utf8');
    expect(workflow).toMatch(/node: \[22, 24\]/);
    expect(workflow).toMatch(/run: pnpm run ci/);
    const pkg = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    for (const step of ['build', 'typecheck', 'lint', 'format:check', 'test', 'check:ledger']) {
      expect(pkg.scripts.ci).toContain(`pnpm ${step}`);
    }
    expect(pkg.scripts.lint).toMatch(/--max-warnings 0/);
  });
});

describe('parseAssignments', () => {
  it('REQ-021 reads YAML values and dotted keys', () => {
    expect(
      parseAssignments([
        'kind=task',
        'budget.max_cost_usd=2.5',
        'budget.max_wall_clock_minutes=30',
        'attendees=[a, b]',
        'due=2026-12-01',
        'empty=',
      ]),
    ).toEqual({
      kind: 'task',
      budget: { max_cost_usd: 2.5, max_wall_clock_minutes: 30 },
      attendees: ['a', 'b'],
      due: '2026-12-01',
      empty: '',
    });
  });

  it('REQ-021 rejects a pair without =', () => {
    expect(() => parseAssignments(['nope'])).toThrow(/key=value/);
  });

  it('REQ-021 rejects field names that could reach the object prototype', () => {
    for (const key of ['__proto__.status', 'constructor.prototype.x', 'a..b', 'budget.__proto__']) {
      expect(() => parseAssignments([`${key}=active`])).toThrow(/bad field name/);
    }
    expect(({} as Record<string, unknown>).status).toBeUndefined();
  });

  it('REQ-021 builds plain own properties, and a later dotted key replaces an earlier scalar', () => {
    const fields = parseAssignments(['budget=5', 'budget.max_cost_usd=2', 'kind=task']);
    expect(fields).toEqual({ budget: { max_cost_usd: 2 }, kind: 'task' });
    expect(Object.getPrototypeOf(fields)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(fields.budget)).toBe(Object.prototype);
  });
});

describe('learning loop commands', () => {
  async function seedMisses(): Promise<void> {
    await ok('init', '--owner', 'alice');
    const miss = (id: string, extra = ''): string =>
      `---\nid: ${id}\ntype: miss\ntitle: "Miss ${id}"\nowner: alice\nstatus: open\ncreated: 2026-11-29\nupdated: 2026-11-29\nwhat_happened: "the forecast drifted"\n${extra}---\n`;
    await writeFile(join(cwd, 'ledger/misses/MISS-0001.md'), miss('MISS-0001'));
    await writeFile(
      join(cwd, 'ledger/misses/MISS-0002.md'),
      miss('MISS-0002', 'repeat_of: MISS-0001\n'),
    );
  }

  it('REQ-052 brain repeats prints the rate and the chains and writes nothing', async () => {
    await seedMisses();
    const out = await ok('repeats');
    expect(out).toContain('2 misses, 1 repeat an earlier miss (50%).');
    expect(out).toContain('MISS-0001  2 times, latest MISS-0002  no check on the first miss');
    const json = JSON.parse(await ok('repeats', '--json')) as { repeats: number };
    expect(json.repeats).toBe(1);
  });

  it('REQ-051 brain check refuses a closed miss with no check', async () => {
    await seedMisses();
    const file = join(cwd, 'ledger/misses/MISS-0001.md');
    await writeFile(file, (await readFile(file, 'utf8')).replace('status: open', 'status: closed'));
    const result = await brain('check');
    expect(result.code).toBe(EXIT.refused);
    expect(result.stderr).toContain('[G4 fix in place] MISS-0001');
  });

  it('REQ-056 brain handoff moves live records and brain check passes after', async () => {
    await ok('init', '--owner', 'alice');
    await writeFile(
      join(cwd, 'ledger/config.yaml'),
      'owners:\n  - handle: alice\n    wip_cap: 3\n  - handle: bob\n    wip_cap: 3\ndefault_wip_cap: 3\n',
    );
    await ok(
      'new',
      'goal',
      '--title',
      'Keep the books',
      '--owner',
      'alice',
      '--set',
      'metric=closed monthly',
      '--set',
      'target_date=2026-12-31',
      '--set',
      'review_date=2026-12-15',
    );
    // alice leaves: her live goal is now an orphan, and new records for her are refused.
    await writeFile(
      join(cwd, 'ledger/config.yaml'),
      'owners:\n  - handle: alice\n    wip_cap: 3\n    left: 2026-11-20\n  - handle: bob\n    wip_cap: 3\ndefault_wip_cap: 3\n',
    );
    const before = await brain('check');
    expect(before.code).toBe(EXIT.refused);
    expect(before.stderr).toContain('[G5 no orphans] GOAL-0001');
    const out = await ok('handoff', 'alice', '--to', 'bob');
    expect(out).toContain('Handed 1 live record(s) from alice to bob:');
    expect(await ok('check')).toContain('pass schema, links and gates G1 to G6');
  });

  it('REQ-056 brain handoff refuses an unknown target', async () => {
    await ok('init', '--owner', 'alice');
    const result = await brain('handoff', 'alice', '--to', 'mallory');
    expect(result.code).toBe(EXIT.refused);
    expect(result.stderr).toContain('mallory is not listed');
  });
});

describe('change propagation commands', () => {
  async function seedSurfaces(): Promise<void> {
    await ok('init', '--owner', 'alice');
    await writeFile(
      join(cwd, 'ledger/config.yaml'),
      'owners:\n  - handle: alice\n    wip_cap: 3\n  - handle: bob\n    wip_cap: 3\ndefault_wip_cap: 3\n',
    );
    await ok(
      'new',
      'fact',
      '--title',
      'Lead time is 3 weeks',
      '--owner',
      'alice',
      '--set',
      'source=supplier email',
      '--set',
      'source_date=2026-11-01',
      '--set',
      'grade=own_account',
    );
    for (const [owner, where] of [
      ['alice', 'website: shipping page'],
      ['bob', 'store: ships-in line'],
    ] as const) {
      await ok(
        'new',
        'surface',
        '--title',
        where,
        '--owner',
        owner,
        '--set',
        `location="${where}"`,
        '--set',
        'cites=[FACT-0001]',
        '--set',
        'verified=2026-11-29',
      );
    }
  }

  it('REQ-062 REQ-063 brain change prints who to tell, and brain impact agrees', async () => {
    await seedSurfaces();
    const out = await brain(
      '--today',
      '2026-11-30',
      'change',
      'FACT-0001',
      '--title',
      'Lead time is 8 weeks',
      '--reason',
      'supplier notice',
    );
    expect(out.code).toBe(EXIT.ok);
    expect(out.stdout).toContain('Changed FACT-0001 (facts/FACT-0001.md): Lead time is 8 weeks');
    expect(out.stdout).toContain('Tell:\n  alice: SURF-0001\n  bob: SURF-0002');
    const check = await brain('--today', '2026-11-30', 'check');
    expect(check.code).toBe(EXIT.refused);
    expect(check.stderr).toContain('[G6 in sync] SURF-0002');
    const impact = await brain('--today', '2026-11-30', 'impact', 'FACT-0001');
    expect(impact.stdout).toContain('OUT OF SYNC 0 day(s)');
  });

  it('REQ-064 REQ-065 REQ-066 brain verify clears G6, timeline shows it, metrics records it', async () => {
    await seedSurfaces();
    await brain(
      '--today',
      '2026-11-30',
      'change',
      'FACT-0001',
      '--title',
      'Lead time is 8 weeks',
      '--reason',
      'supplier notice',
    );
    expect((await brain('--today', '2026-12-01', 'metrics', '--record')).stdout).toContain(
      '2 out of sync, oldest 1 day(s)',
    );
    await brain('--today', '2026-12-02', 'verify', 'SURF-0001');
    await brain('--today', '2026-12-02', 'verify', 'SURF-0002', '--note', 'listing updated');
    expect((await brain('--today', '2026-12-02', 'check')).code).toBe(EXIT.ok);
    await brain('--today', '2026-12-02', 'metrics', '--record');
    const history = (await brain('metrics', '--history')).stdout;
    expect(history.split('\n').filter((l) => /^\d{4}/.test(l))).toHaveLength(2);
    const tl = (await brain('timeline', '--since', '2026-11-30')).stdout;
    expect(tl).toContain('2026-11-30  FACT-0001  changed    now: Lead time is 8 weeks');
    expect(tl).toContain('2026-12-02  SURF-0002  verified');
  });
});

describe('the daily loop', () => {
  it('REQ-149 captures, triages, plans and shows the day', async () => {
    await seed();
    expect(await ok('capture', 'Call the printer', '--note', 'About flyers')).toMatch(
      /^Captured WI-\d{4} .*status triage/,
    );
    const id = /WI-\d{4}/.exec(await ok('list', '--status', 'triage'))?.[0] ?? '';
    expect((await brain('triage', id, 'decline')).code).toBe(EXIT.usage);
    expect((await brain('triage', id, 'merge')).code).toBe(EXIT.usage);
    expect(
      await ok('triage', id, 'accept', '--next', 'Ask for a quote', '--plan', '2026-11-29'),
    ).toContain('status ready');
    expect(await ok('plan', id, '--estimate', '20', '--when', 'after lunch')).toContain('Planned');
    expect((await brain('plan', id, '--estimate', 'lots')).code).toBe(EXIT.usage);
    const day = await ok('today', '--as', 'alice');
    expect(day).toContain('alice, 2026-11-29');
    expect(day).toContain(`${id} Call the printer (ready, 20 min, when: after lunch`);
    expect(JSON.parse(await ok('today', '--json'))).toMatchObject({
      person: 'alice',
      plannedMinutes: 20,
    });
    expect((await brain('today', '--as', 'nobody')).code).toBe(EXIT.usage);
    expect(await ok('plan', id, '--clear')).toContain('Planned');
    expect(await ok('today')).toContain('Nothing planned');
  });

  it('REQ-149 completes a routine', async () => {
    await seed();
    await ok(
      'new',
      'work_item',
      '--title',
      'Weekly blog',
      '--owner',
      'bob',
      '--status',
      'ready',
      '--set',
      'kind=routine',
      '--set',
      'every=week',
      '--set',
      'next_action=write it',
      '--set',
      'due=2026-11-27',
      '--set',
      'risk_class=low',
      '--set',
      'checker=bob',
    );
    const id = /WI-\d{4}/.exec(await ok('list', '--text', 'Weekly blog'))?.[0] ?? '';
    expect(await ok('routine-done', id, '--note', 'posted')).toBe(
      `Done ${id}. Next due 2026-12-06\n`,
    );
    expect((await brain('routine-done', 'GOAL-0001')).code).toBe(EXIT.refused);
  });

  it('REQ-148 prints or writes the context brief', async () => {
    await seed();
    expect(await ok('context')).toContain('# Where things stand (2026-11-29)');
    expect(await ok('context', '--out', 'brief.md')).toBe('Wrote the brief to brief.md\n');
    expect(await readFile(join(cwd, 'brief.md'), 'utf8')).toContain('## Rules for any agent');
  });

  it('REQ-156 the demo ledger passes check', async () => {
    const demo = join(repoRoot, 'examples/demo/ledger');
    expect((await brain('--today', '2026-11-30', '--ledger', demo, 'check')).code).toBe(EXIT.ok);
  });
});
