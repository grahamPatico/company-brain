// The guard test of SPEC-0018 (REQ-297 to REQ-299, REQ-301): one file that builds its own git
// repository in a temporary folder outside the working tree, with its own identity, no signing,
// no global or system git config and no network.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { stringify } from 'yaml';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { stringifyRecord } from '@company-brain/ledger';
import { EXIT, run } from '../src/index.js';
import { namesCoAuthor } from '../src/guard.js';

let repo: string;
let outside: string;

const TODAY = '2026-11-30';
const dates = { created: '2026-11-20', updated: '2026-11-20' };

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
}

async function put(file: string, text: string): Promise<void> {
  await mkdir(dirname(join(repo, file)), { recursive: true });
  await writeFile(join(repo, file), text);
}

function config(people: string[], anaCap = 2, extra: Record<string, unknown> = {}): string {
  return stringify({
    owners: [
      { handle: 'ana', wip_cap: anaCap },
      { handle: 'ben', wip_cap: 2 },
    ],
    default_wip_cap: 3,
    guard: { people },
    ...extra,
  });
}

const VERIFIED_STEP = [
  '## Step report 2026-11-21',
  '',
  '### What changed',
  '',
  'Wrote the page.',
  '',
  '## Verification 2026-11-22',
  '',
  'Verdict: pass',
  'Verified by: verifier',
  '',
  'Evidence:',
  '',
  'Ran it.',
].join('\n');

function stepRecord(extra: Record<string, unknown> = {}): string {
  return stringifyRecord(
    {
      id: 'WI-0002',
      type: 'work_item',
      title: 'Write the page',
      owner: 'ana',
      status: 'active',
      kind: 'task',
      parent: 'WI-0001',
      step: 1,
      spec: 'SPEC-0001',
      next_action: 'close it',
      due: '2026-12-10',
      risk_class: 'standard',
      checker: 'ben',
      done_test: 'run `pnpm test` and see it pass',
      estimate_minutes: 60,
      ...dates,
      ...extra,
    },
    VERIFIED_STEP,
  );
}

function commit(message: string, trailer?: string): void {
  git('add', '-A');
  const args = ['commit', '-q', '--no-verify', '-m', message];
  if (trailer !== undefined) args.push('-m', trailer);
  git(...args);
}

async function branch(name: string, change: () => Promise<void>, trailer?: string): Promise<void> {
  git('checkout', '-q', '-b', name, 'main');
  await change();
  commit(`change on ${name}`, trailer);
  git('checkout', '-q', 'main');
}

interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

async function guard(cwd: string, ...argv: string[]): Promise<Result> {
  let stdout = '';
  let stderr = '';
  const code = await run(['--today', TODAY, 'guard', ...argv], {
    cwd,
    env: {},
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
  });
  return { code, stdout, stderr };
}

interface JsonReport {
  base: string;
  head: string;
  ledger: string;
  actor?: string;
  findings: {
    rule: string;
    id?: string;
    file: string;
    message: string;
    from?: string;
    to?: string;
    coauthored: boolean;
    person: boolean;
  }[];
  failed: boolean;
}

async function json(
  head: string,
  ...argv: string[]
): Promise<{ code: number; report: JsonReport }> {
  const result = await guard(repo, '--base', 'main', '--head', head, '--json', ...argv);
  return { code: result.code, report: JSON.parse(result.stdout) as JsonReport };
}

/** Every file in the repository (including .git) with a hash of its content. */
async function hashes(dir = repo, prefix = ''): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = `${prefix}${entry.name}`;
    if (entry.isDirectory()) {
      for (const [k, v] of await hashes(join(dir, entry.name), `${rel}/`)) out.set(k, v);
    } else if (entry.isFile()) {
      out.set(
        rel,
        createHash('sha256')
          .update(await readFile(join(dir, entry.name)))
          .digest('hex'),
      );
    }
  }
  return out;
}

beforeAll(async () => {
  // No global or system git config: the test sets everything it needs in the repository itself.
  vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  repo = await mkdtemp(join(tmpdir(), 'brain-guard-'));
  outside = await mkdtemp(join(tmpdir(), 'brain-guard-plain-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test Person');
  git('config', 'user.email', 'nobody');
  git('config', 'commit.gpgsign', 'false');

  await put('ledger/config.yaml', config(['ana']));
  await put(
    'ledger/work/WI-0001.md',
    stringifyRecord(
      {
        id: 'WI-0001',
        type: 'work_item',
        title: 'The guide',
        owner: 'ana',
        status: 'active',
        kind: 'project',
        spec: 'SPEC-0001',
        next_action: 'finish the steps',
        due: '2026-12-31',
        risk_class: 'standard',
        checker: 'ben',
        exit: 'Stop on 2026-12-31',
        review_date: '2026-12-15',
        ...dates,
      },
      '',
    ),
  );
  await put(
    'ledger/specs/SPEC-0001.md',
    stringifyRecord(
      {
        id: 'SPEC-0001',
        type: 'spec',
        title: 'The guide',
        owner: 'ana',
        status: 'approved',
        work_item: 'WI-0001',
        in_order_to: 'help readers',
        done_test: 'the guide is out',
        approved_on: '2026-11-20',
        ...dates,
      },
      '',
    ),
  );
  await put('ledger/work/WI-0002.md', stepRecord());
  await put('README.md', 'A test repository.\n');
  commit('base');

  await branch('agent-self-approve', () =>
    put('ledger/work/WI-0002.md', stepRecord({ status: 'done' })),
  );
  await branch('agent-done-test', () =>
    put('ledger/work/WI-0002.md', stepRecord({ done_test: 'run `pnpm lint` and see it pass' })),
  );
  await branch('agent-config', () =>
    put('ledger/config.yaml', config(['ana'], 5, { checker_mode: { decision: 'DEC-0001' } })),
  );
  await branch('agent-adds-itself', async () => {
    await put('ledger/config.yaml', config(['ana', 'mallory']));
    await put('ledger/work/WI-0002.md', stepRecord({ status: 'done' }));
  });
  await branch(
    'co-authored',
    () => put('ledger/work/WI-0002.md', stepRecord({ status: 'done' })),
    'Co-Authored-By: Agent Session',
  );
  await branch('harmless', async () => {
    const text = stepRecord().trimEnd();
    await put(
      'ledger/work/WI-0002.md',
      `${text}\n\n## Step report 2026-11-30\n\n### What changed\n\nOne more pass.\n`,
    );
    await put(
      'ledger/work/WI-0003.md',
      stringifyRecord(
        {
          id: 'WI-0003',
          type: 'work_item',
          title: 'A new idea',
          owner: 'ana',
          status: 'proposed',
          kind: 'task',
          next_action: 'triage it',
          due: '2026-12-20',
          risk_class: 'standard',
          checker: 'ben',
          created: TODAY,
          updated: TODAY,
        },
        '',
      ),
    );
    await put('src/code.ts', 'export const x = 1;\n');
  });
  await branch('person-closes', () =>
    put('ledger/work/WI-0002.md', stepRecord({ status: 'done' })),
  );
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(repo, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

describe('brain guard on a temporary git repository (REQ-301)', () => {
  it('REQ-297 REQ-301 the base ledger itself passes brain check', async () => {
    let stderr = '';
    const code = await run(['--today', TODAY, '--ledger', join(repo, 'ledger'), 'check'], {
      cwd: repo,
      env: {},
      stdout: () => undefined,
      stderr: (t) => (stderr += t),
    });
    expect(stderr).toBe('');
    expect(code).toBe(EXIT.ok);
  });

  it('REQ-297 REQ-301 agent self-approve: exit 1, one status finding', async () => {
    const { code, report } = await json('agent-self-approve');
    expect(code).toBe(1);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      rule: 'status',
      id: 'WI-0002',
      file: 'work/WI-0002.md',
      from: 'active',
      to: 'done',
      person: false,
      coauthored: false,
    });
    expect(report.failed).toBe(true);
  });

  it('REQ-297 REQ-301 agent done test: exit 1, one done-test finding', async () => {
    const { code, report } = await json('agent-done-test');
    expect(code).toBe(1);
    expect(report.findings.map((f) => f.rule)).toEqual(['done-test']);
  });

  it('REQ-297 REQ-301 agent config: exit 1, a config finding naming both keys', async () => {
    const { code, report } = await json('agent-config');
    expect(code).toBe(1);
    expect(report.findings.map((f) => f.rule)).toEqual(['config']);
    expect(report.findings[0]?.message).toMatch(/wip_cap/);
    expect(report.findings[0]?.message).toMatch(/checker_mode/);
  });

  it('REQ-297 REQ-301 an agent that adds itself to guard.people still fails: people come from base', async () => {
    const { code, report } = await json('agent-adds-itself', '--actor', 'mallory');
    expect(code).toBe(1);
    expect(report.actor).toBe('mallory');
    expect(report.findings.map((f) => [f.rule, f.person])).toEqual([
      ['config', false],
      ['status', false],
    ]);
  });

  it('REQ-297 REQ-301 a co-authored commit fails even for a listed person', async () => {
    const { code, report } = await json('co-authored', '--actor', 'ana');
    expect(code).toBe(1);
    expect(report.findings).toMatchObject([{ rule: 'status', coauthored: true, person: false }]);
  });

  it('REQ-297 REQ-301 harmless agent work: exit 0, no finding', async () => {
    const result = await guard(repo, '--base', 'main', '--head', 'harmless');
    expect(result.code).toBe(EXIT.ok);
    expect(result.stdout).toBe('Guard main..harmless on ledger: 0 guarded change(s)\nPassed.\n');
  });

  it('REQ-297 REQ-301 a person closes: exit 0, one finding marked a person', async () => {
    const result = await guard(repo, '--base', 'main', '--head', 'person-closes', '--actor', 'Ana');
    expect(result.code).toBe(EXIT.ok);
    expect(result.stdout).toBe(
      [
        'Guard main..person-closes on ledger: 1 guarded change(s)',
        '[status] WI-0002 (work/WI-0002.md): status set to done (was active); by a listed person (Ana)',
        'Passed.',
        '',
      ].join('\n'),
    );
  });

  it('REQ-297 the text output names each failing finding and how to fix it', async () => {
    const result = await guard(repo, '--base', 'main', '--head', 'agent-self-approve');
    expect(result.code).toBe(1);
    expect(result.stdout).toContain(
      "[status] WI-0002 (work/WI-0002.md): status set to done (was active); not shown to be a person's",
    );
    expect(result.stdout).toMatch(
      /Failed: 1 guarded change\(s\) not shown to be a person's\. A person makes these changes in their own commit\.\n$/,
    );
  });

  it('REQ-298 --json has the keys and types of the spec on every branch', async () => {
    for (const head of [
      'agent-self-approve',
      'agent-done-test',
      'agent-config',
      'agent-adds-itself',
      'co-authored',
      'harmless',
      'person-closes',
    ]) {
      const { report } = await json(head);
      expect(Object.keys(report).sort()).toEqual(['base', 'failed', 'findings', 'head', 'ledger']);
      expect(report).toMatchObject({ base: 'main', head, ledger: 'ledger' });
      expect(typeof report.failed).toBe('boolean');
      for (const f of report.findings) {
        expect(typeof f.rule).toBe('string');
        expect(typeof f.file).toBe('string');
        expect(typeof f.message).toBe('string');
        expect(typeof f.coauthored).toBe('boolean');
        expect(typeof f.person).toBe('boolean');
      }
    }
  });

  it('REQ-298 exit 2 for usage: an unknown ref, a ref like an option, no --base, no repository', async () => {
    expect((await guard(repo, '--base', 'no-such-ref')).code).toBe(EXIT.usage);
    expect((await guard(repo, '--base', 'main', '--head', 'nope')).code).toBe(EXIT.usage);
    expect((await guard(repo, '--base=--output=x')).code).toBe(EXIT.usage);
    expect((await guard(repo)).code).toBe(EXIT.usage);
    const plain = await guard(outside, '--base', 'main');
    expect(plain.code).toBe(EXIT.usage);
    expect(plain.stderr).toMatch(/inside a git repository/);
  });

  it('REQ-299 a guard run changes no file in the repository and leaves git status as it was', async () => {
    git('checkout', '-q', 'harmless');
    const before = await hashes();
    const status = git('status', '--porcelain', '--untracked-files=all');
    for (const head of ['agent-self-approve', 'agent-config', 'co-authored', 'person-closes']) {
      await guard(repo, '--base', 'main', '--head', head, '--actor', 'ana');
    }
    expect(await hashes()).toEqual(before);
    expect(git('status', '--porcelain', '--untracked-files=all')).toBe(status);
    expect(git('rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('harmless');
    git('checkout', '-q', 'main');
  });

  it('REQ-299 the guard source runs git with argument lists only and imports no write function', async () => {
    const source = await readFile(new URL('../src/guard.ts', import.meta.url), 'utf8');
    expect(source).toContain("execFile(\n      'git',");
    for (const banned of ['shell:', 'spawn(', 'exec(', 'node:fs', 'writeFile', 'fetch(']) {
      expect(source.includes(banned)).toBe(false);
    }
    const ledgerImport =
      /import \{([^}]*)\} from '@company-brain\/ledger';/.exec(source)?.[1] ?? '';
    expect(
      ledgerImport
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .sort(),
    ).toEqual(['guardPeople', 'guardRange', 'guardVerdict', 'oneLine', 'type JudgedFinding']);
  });
});

describe('brain guard: routes around the rules found in review (REQ-295, REQ-296, REQ-297)', () => {
  const proposedItem = (id: string, extra: Record<string, unknown> = {}): string =>
    stringifyRecord(
      {
        id,
        type: 'work_item',
        title: 'Another task',
        owner: 'ana',
        status: 'proposed',
        kind: 'task',
        next_action: 'start it',
        due: '2026-12-20',
        risk_class: 'outward',
        checker: 'ben',
        done_test: 'run `pnpm test` and see it pass',
        ...dates,
        ...extra,
      },
      '',
    );

  beforeAll(async () => {
    // A root branch with a proposed item, and branches off it.
    git('checkout', '-q', '-b', 'race-root', 'main');
    await put('ledger/work/WI-0005.md', proposedItem('WI-0005'));
    commit('add WI-0005');
    // The base branch starts the item; the head rewords its done test meanwhile.
    git('checkout', '-q', '-b', 'race-base', 'race-root');
    await put('ledger/work/WI-0005.md', proposedItem('WI-0005', { status: 'blocked' }));
    commit('block WI-0005');
    git('checkout', '-q', '-b', 'race-head', 'race-root');
    await put('ledger/work/WI-0005.md', proposedItem('WI-0005', { done_test: 'run `true`' }));
    commit('reword WI-0005');
    // Renumber the item and lower its risk class in the same commit.
    git('checkout', '-q', '-b', 'renumber', 'race-root');
    git('mv', 'ledger/work/WI-0005.md', 'ledger/work/WI-0006.md');
    await put('ledger/work/WI-0006.md', proposedItem('WI-0006', { risk_class: 'low' }));
    commit('renumber WI-0005');
    // A co-authored commit closes WI-0002, then a plain commit renames the file.
    git('checkout', '-q', '-b', 'co-then-rename', 'main');
    await put('ledger/work/WI-0002.md', stepRecord({ status: 'done' }));
    commit('close WI-0002', 'Co-Authored-By: Agent Session');
    git('mv', 'ledger/work/WI-0002.md', 'ledger/work/WI-0002-page.md');
    commit('rename WI-0002');
    // A co-author line followed by another paragraph is not a git trailer, but still counts.
    git('checkout', '-q', '-b', 'co-not-trailer', 'main');
    await put('ledger/work/WI-0002.md', stepRecord({ status: 'done' }));
    git('add', '-A');
    git(
      'commit',
      '-q',
      '--no-verify',
      '-m',
      'close WI-0002',
      '-m',
      'co-authored-by: Agent Session',
      '-m',
      'A closing note.',
    );
    git('checkout', '-q', 'main');
  });

  it('REQ-297 a done test reworded while the base branch started the item is a finding', async () => {
    const { code, report } = await json('race-head');
    // Against main the item is new and proposed: nothing to flag.
    expect(code).toBe(EXIT.ok);
    const raced = await guard(repo, '--base', 'race-base', '--head', 'race-head', '--json');
    expect(raced.code).toBe(1);
    const found = (JSON.parse(raced.stdout) as JsonReport).findings;
    expect(found).toMatchObject([
      {
        rule: 'done-test',
        id: 'WI-0005',
        from: 'run `pnpm test` and see it pass',
        to: 'run `true`',
      },
    ]);
    expect(found[0]?.message).toMatch(/against the base branch as it is now/);
    expect(report.failed).toBe(false);
  });

  it('REQ-295 a renumbered item with a lowered risk class is a weaken finding', async () => {
    const result = await guard(repo, '--base', 'race-root', '--head', 'renumber', '--json');
    expect(result.code).toBe(1);
    expect((JSON.parse(result.stdout) as JsonReport).findings).toMatchObject([
      { rule: 'weaken', id: 'WI-0006', from: 'outward', to: 'low', person: false },
    ]);
  });

  it('REQ-296 a later plain rename does not wash out a co-authored commit', async () => {
    const { code, report } = await json('co-then-rename', '--actor', 'ana');
    expect(code).toBe(1);
    expect(report.findings.length).toBeGreaterThan(0);
    for (const f of report.findings) expect(f).toMatchObject({ coauthored: true, person: false });
  });

  it('REQ-296 a co-author line that git does not read as a trailer still counts', async () => {
    const { code, report } = await json('co-not-trailer', '--actor', 'ana');
    expect(code).toBe(1);
    expect(report.findings).toMatchObject([{ rule: 'status', coauthored: true, person: false }]);
    expect(namesCoAuthor('Fix\n\nCo-authored-by: x\n\nMore.')).toBe(true);
    expect(namesCoAuthor('Fix\n\nCO-AUTHORED-BY: x')).toBe(true);
    expect(namesCoAuthor('Fix the co-authored-by: parser')).toBe(false);
  });
});
