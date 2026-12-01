// The command side of the step runner (SPEC-0022, draft): refusals, the child process, cleanup,
// the verifier, orphans, exit codes, metrics, the docs and the no-secrets scan (REQ-395 to
// REQ-415). Each test builds its own temporary git repository with no remote and runs the fake
// adapter script; nothing calls a model or the network.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { chmod, cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { run } from '../src/index.js';
import { childEnv } from '../src/runner.js';
import {
  alive,
  configText,
  expectClean,
  FAKE,
  fingerprint,
  makeRepo,
  startTime,
  stepRecord,
  TODAY,
  type Repo,
} from './runner-helpers.js';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const runnerSource = readFileSync(join(repoRoot, 'packages/cli/src/runner.ts'), 'utf8');

const REPORT = [
  '## Step report 2026-11-30',
  '',
  '### What changed',
  '',
  'Wrote it.',
  '',
  '### Evidence',
  '',
  'Ran it.',
  '',
  '### Done test result (as claimed)',
  '',
  'pass',
  '',
  '### Left over',
  '',
  'Nothing.',
].join('\n');

let r: Repo | undefined;
afterEach(async () => {
  await r?.cleanup();
  r = undefined;
});

async function repo(): Promise<Repo> {
  r = await makeRepo();
  return r;
}

/** Run a refusal and check it changed nothing anywhere. */
async function refused(x: Repo, pattern: RegExp, ...argv: string[]): Promise<void> {
  const before = fingerprint(x);
  const res = await x.brain('run', 'WI-0002', ...argv);
  expect(res.code, res.stdout).toBe(1);
  expect(res.stderr).toMatch(/^Refused: /);
  expect(res.stderr).toMatch(pattern);
  expect(fingerprint(x)).toBe(before);
}

describe('REQ-395 brain run refuses and writes nothing', () => {
  it('REQ-395 with no runner key', async () => {
    const x = await repo();
    await writeFile(join(x.ledger, 'config.yaml'), configText(x.pids, false));
    await refused(x, /brain run is off: config.yaml has no runner key/);
  });

  it('REQ-395 on Windows', async () => {
    const x = await repo();
    const before = fingerprint(x);
    const res = await run(['--today', TODAY, '--ledger', 'ledger', 'run', 'WI-0002'], {
      cwd: x.repo,
      env: x.env,
      stdout: () => undefined,
      stderr: () => undefined,
      runner: { platform: 'win32' },
    });
    expect(res).toBe(1);
    expect(fingerprint(x)).toBe(before);
  });

  it('REQ-395 inside a run (BRAIN_RUN_ID is set)', async () => {
    const x = await repo();
    x.env.BRAIN_RUN_ID = 'WI-0002-1';
    await refused(x, /a run does not start a run/);
  });

  it('REQ-395 outside a git work tree', async () => {
    const x = await repo();
    const outside = await mkdtemp(join(tmpdir(), 'brain-run-nogit-'));
    try {
      await cp(x.ledger, join(outside, 'ledger'), { recursive: true });
      let stderr = '';
      const code = await run(['--today', TODAY, '--ledger', 'ledger', 'run', 'WI-0002'], {
        cwd: outside,
        env: x.env,
        stdout: () => undefined,
        stderr: (t) => (stderr += t),
      });
      expect(code).toBe(1);
      expect(stderr).toMatch(/not inside a git work tree/);
      expect(readdirSync(join(outside, 'ledger')).sort()).toEqual(['config.yaml', 'specs', 'work']);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('REQ-395 when .worktrees/ is not ignored, giving the line to add', async () => {
    const x = await repo();
    await writeFile(join(x.repo, '.gitignore'), '');
    await refused(x, /add the line "\.worktrees\/" to \.gitignore/);
  });

  it('REQ-395 for a record that is not a step', async () => {
    const x = await repo();
    const before = fingerprint(x);
    const res = await x.brain('run', 'WI-0001');
    expect(res.code).toBe(1);
    expect(res.stderr).toMatch(/WI-0001 is not a step/);
    expect(fingerprint(x)).toBe(before);
  });

  it('REQ-395 for a step that is not active', async () => {
    const x = await repo();
    await x.writeStep(stepRecord({ status: 'ready' }));
    await refused(x, /WI-0002 is ready; brain run takes an active step/);
  });

  it('REQ-395 for a step whose Step report waits for a Verification, naming --verify', async () => {
    const x = await repo();
    await x.writeStep(stepRecord({}, REPORT));
    await refused(x, /brain run WI-0002 --verify/);
  });

  it('REQ-395 while a run for the same step is live', async () => {
    const x = await repo();
    await writeFile(
      join(x.ledger, 'runs.jsonl'),
      `${JSON.stringify({
        v: 1,
        event: 'start',
        run: 'WI-0002-1',
        role: 'worker',
        step: 'WI-0002',
        adapter: 'worker-ok',
        start: '2026-12-01T09:00:00.000Z',
        branch: 'brain-run/WI-0002-1',
        base: 'abc',
        budget: { max_wall_clock_minutes: 1, max_cost_usd: 1 },
        pid: process.pid,
      })}\n`,
    );
    await refused(x, /run WI-0002-1 for WI-0002 is still running/);
  });

  it('REQ-395 while an orphan exists, naming the sweep', async () => {
    const x = await repo();
    const dead = spawnSync(process.execPath, ['-e', '0']).pid;
    await writeFile(
      join(x.ledger, 'runs.jsonl'),
      `${JSON.stringify({
        v: 1,
        event: 'start',
        run: 'WI-0009-1',
        role: 'worker',
        step: 'WI-0009',
        adapter: 'worker-ok',
        start: '2026-12-01T09:00:00.000Z',
        branch: 'brain-run/WI-0009-1',
        base: 'abc',
        budget: { max_wall_clock_minutes: 1, max_cost_usd: 1 },
        pid: dead,
      })}\n`,
    );
    await refused(x, /orphan run exists \(WI-0009-1\); remove it with "brain runs --sweep"/);
  });

  it('REQ-395 REQ-388 when no budget can be found, and when a flag would raise it', async () => {
    const x = await repo();
    await refused(x, /would raise the limit/, '--max-usd', '5');
    await x.writeStep(stepRecord({ budget: undefined }));
    await refused(x, /no budget/);
  });

  it('REQ-395 REQ-388 a wall clock limit the timer cannot hold is refused', async () => {
    const x = await repo();
    await x.writeStep(stepRecord({ budget: { max_wall_clock_minutes: 50_000, max_cost_usd: 1 } }));
    await refused(x, /longest wall clock limit/);
  });

  it('REQ-395 REQ-392 a lower claim of the same step beside the next free id is refused, and the claim is removed', async () => {
    const x = await repo();
    await mkdir(join(x.repo, '.worktrees/run-WI-0002-1.io'), { recursive: true });
    await refused(x, /run-WI-0002-1\.io holds another claim for WI-0002/);
    expect(readdirSync(join(x.repo, '.worktrees'))).toEqual(['run-WI-0002-1.io']);
  });

  it('REQ-395 REQ-392 two runs of one step started together: one runs, the other is refused, and neither touches the other', async () => {
    const x = await repo();
    const a = x.start('run', 'WI-0002');
    const b = x.start('run', 'WI-0002');
    const results = await Promise.all([a.done, b.done]);
    const codes = results.map((res) => res.code).sort();
    expect(codes, results.map((res) => res.stderr).join('\n')).toEqual([0, 1]);
    const loser = results.find((res) => res.code === 1);
    // When the winner has already written to the ledger, the loser truthfully notes uncommitted
    // changes before it is refused, so the refusal is the last line, not always the first.
    const said = (loser?.stderr ?? '').trimEnd().split('\n');
    expect(said.at(-1)).toMatch(/^Refused: /);
    expect(said.slice(0, -1).every((line) => line.startsWith('note: '))).toBe(true);
    const lines = x.runs();
    expect(lines.map((l) => `${l.run} ${l.event}`)).toEqual(['WI-0002-1 start', 'WI-0002-1 end']);
    expect(x.lastEnd()).toMatchObject({ outcome: 'ok', cleanup: 'removed' });
    expect((x.stepText().match(/^## Step report /gm) ?? []).length).toBe(1);
    expect(x.git('branch', '--list', 'brain-run/*').trim()).toBe('brain-run/WI-0002-1');
    await expectClean(x, expect, 'WI-0002-1');
  });

  it('REQ-409 --then-verify refuses before the worker starts when the verifier is the worker adapter or missing', async () => {
    const x = await repo();
    await refused(x, /would verify with checker-b/, '--then-verify', '--adapter', 'checker-b');
    const config = join(x.ledger, 'config.yaml');
    const text = readFileSync(config, 'utf8');
    await writeFile(config, text.replace(/^ {2}verifier: checker-b\n/m, ''));
    await refused(x, /needs a runner\.verifier/, '--then-verify');
    await writeFile(config, text);
  });

  it('REQ-395 for an adapter that is not listed', async () => {
    const x = await repo();
    await refused(x, /no adapter named nobody/, '--adapter', 'nobody');
  });
});

describe('starting a run', () => {
  it('REQ-396 warns that uncommitted changes in the main checkout are not in the worktree, and goes on', async () => {
    const x = await repo();
    await writeFile(join(x.repo, 'scratch.txt'), 'not committed\n');
    const res = await x.brain('run', 'WI-0002');
    expect(res.code, res.stderr).toBe(0);
    expect(res.stderr).toMatch(/uncommitted changes; they are not in the run worktree/);
    expect(x.stepText()).toContain('folder: run-WI-0002-1');
    expect(x.git('show', '--name-only', '--format=', 'brain-run/WI-0002-1')).not.toContain(
      'scratch.txt',
    );
    await expectClean(x, expect, 'WI-0002-1');
  });

  it('REQ-396 REQ-405 calls git only with argument lists through execFile, never a shell', () => {
    expect(runnerSource).toMatch(/execFile\(\s*'git',\s*\[\.\.\.args\]/);
    expect(runnerSource).not.toMatch(/(^|[^.\w])exec\(|execSync|shell: true/m);
    expect(runnerSource).toMatch(/shell: false/);
    expect(runnerSource).toMatch(/detached: true/);
  });

  it('REQ-397 an argument with spaces and $(...) arrives as one literal argument', async () => {
    const x = await repo();
    const res = await x.brain('run', 'WI-0002', '--adapter', 'worker-args');
    expect(res.code, res.stderr).toBe(0);
    const args = JSON.parse(/args: (.*)$/m.exec(x.stepText())?.[1] ?? '[]') as string[];
    expect(args.slice(-4)).toEqual(['two words', '$(echo injected)', ';touch injected', '`id`']);
    expect(existsSync(join(x.repo, 'injected'))).toBe(false);
    await expectClean(x, expect, 'WI-0002-1');
  });

  it('REQ-397 with brief: file the brief arrives in a file in the handoff folder, which is removed', async () => {
    const x = await repo();
    const res = await x.brain('run', 'WI-0002', '--adapter', 'worker-file');
    expect(res.code, res.stderr).toBe(0);
    expect(x.stepText()).toContain('brief has runner note: yes');
    expect(x.stepText()).toContain('brief first line: # Brief for WI-0002');
    await expectClean(x, expect, 'WI-0002-1');
  });

  it('REQ-398 the child environment is the base list, the listed names and the BRAIN_RUN_ variables', () => {
    const made = childEnv(
      { PATH: '/bin', HOME: '/h', SECRET: 'nope', LISTED: 'yes', OTHER: 'no' },
      ['LISTED', 'MISSING'],
      { id: 'WI-0002-1', step: 'WI-0002', out: '/o' },
    );
    expect(Object.keys(made.env).sort()).toEqual(
      ['BRAIN_RUN_ID', 'BRAIN_RUN_OUT', 'BRAIN_RUN_STEP', 'HOME', 'LISTED', 'PATH'].sort(),
    );
    expect(made.unset).toEqual(['MISSING']);
  });

  it('REQ-398 runner.ts reads the environment only in the copy and the BRAIN_RUN_ID check', () => {
    expect(runnerSource).not.toMatch(/process\.env/);
    const reads = runnerSource.split('\n').filter((l) => /\benv(\[|\.)/.test(l));
    expect(reads.map((l) => l.trim())).toEqual([
      'const value = env[name];',
      "if (io.env.BRAIN_RUN_ID !== undefined) refuse('BRAIN_RUN_ID is set: a run does not start a run');",
    ]);
  });

  it('REQ-399 by default none of the child output is printed; --show-output sends it to standard error only', async () => {
    const x = await repo();
    const quiet = await x.brain('run', 'WI-0002', '--adapter', 'worker-noisy');
    expect(quiet.code, quiet.stderr).toBe(0);
    expect(`${quiet.stdout}${quiet.stderr}`).not.toMatch(/noisy-standard/);
    await x.writeStep(stepRecord());
    const loud = await x.brain('run', 'WI-0002', '--adapter', 'worker-noisy', '--show-output');
    expect(loud.code, loud.stderr).toBe(0);
    expect(loud.stderr).toContain('noisy-standard-output');
    expect(loud.stderr).toContain('noisy-standard-error');
    expect(loud.stdout).not.toMatch(/noisy-standard/);
    expect(x.runsText()).not.toMatch(/noisy-standard/);
    expect(x.stepText()).not.toMatch(/noisy-standard/);
  });
});

describe('leaving', () => {
  it('REQ-402 when the runner throws, cleanup still runs and the end line is written', async () => {
    const x = await repo();
    // A file where git keeps its worktree list makes git worktree add fail after the start line.
    await writeFile(join(x.repo, '.git/worktrees'), 'in the way\n');
    const res = await x.brain('run', 'WI-0002');
    expect(res.code).toBe(1);
    expect(res.stderr).toMatch(/the runner stopped on an error/);
    expect(x.lastEnd()).toMatchObject({ outcome: 'failed', cleanup: 'removed', commit: null });
    expect(x.git('branch', '--list', 'brain-run/*').trim()).toBe('');
    await rm(join(x.repo, '.git/worktrees'));
    await expectClean(x, expect, 'WI-0002-1');
  });

  it('REQ-395 REQ-392 a handoff folder that cannot be made is a refusal that writes nothing', async () => {
    const x = await repo();
    await writeFile(join(x.repo, '.worktrees'), 'in the way\n');
    const res = await x.brain('run', 'WI-0002');
    expect(res.code).toBe(1);
    expect(res.stderr).toMatch(
      /^Refused: the handoff folder \.worktrees\/run-WI-0002-1\.io could not be made/m,
    );
    expect(x.runsText()).toBe('');
    expect(x.git('branch', '--list', 'brain-run/*').trim()).toBe('');
    await rm(join(x.repo, '.worktrees'));
  });

  it('REQ-389 REQ-399 a line far over COST_LINE_MAX with no newline is dropped, and the run goes on', async () => {
    const x = await repo();
    const res = await x.brain('run', 'WI-0002', '--adapter', 'worker-longline');
    expect(res.code, res.stderr).toBe(0);
    expect(x.lastEnd()).toMatchObject({ outcome: 'ok', cost_usd: 0.3, report: 'written' });
    await expectClean(x, expect, 'WI-0002-1');
  });

  it('REQ-404 a run whose adapter changed the ledger writes nothing, ends failed and names the files', async () => {
    const x = await repo();
    const res = await x.brain('run', 'WI-0002', '--adapter', 'worker-tamper');
    expect(res.code).toBe(1);
    expect(res.stderr).toMatch(/ledger files changed during the run.*work\/WI-0002\.md/);
    expect(x.lastEnd()).toMatchObject({ outcome: 'failed', report: 'none' });
    expect(x.stepText()).not.toMatch(/## Step report/);
    expect(x.stepText()).toContain('status: done');
    await expectClean(x, expect, 'WI-0002-1');
  });

  it('REQ-404 a BRAIN_RUN_OUT file over RUN_OUT_MAX_BYTES is not read and writes no report', async () => {
    const x = await repo();
    const res = await x.brain('run', 'WI-0002', '--adapter', 'worker-bigreport');
    expect(res.code).toBe(1);
    expect(res.stderr).toMatch(/over the 262144 byte limit/);
    expect(x.lastEnd()).toMatchObject({ outcome: 'no_report', report: 'none' });
    expect(x.stepText()).toBe(stepRecord());
    await expectClean(x, expect, 'WI-0002-1');
  });

  it('REQ-402 REQ-404 a worker that leaves the run branch ends failed, its work moves to the run branch and its own branch is deleted', async () => {
    const x = await repo();
    const res = await x.brain('run', 'WI-0002', '--adapter', 'worker-switch');
    expect(res.code).toBe(1);
    expect(res.stderr).toMatch(/the adapter left brain-run\/WI-0002-1 \(HEAD is stray-WI-0002-1\)/);
    expect(res.stderr).toMatch(/deleted branch stray-WI-0002-1, which the adapter made/);
    const end = x.lastEnd();
    expect(end).toMatchObject({ outcome: 'failed', report: 'none', snapshot: true });
    expect(end.commit).toBe(x.git('rev-parse', 'brain-run/WI-0002-1').trim());
    expect(x.git('log', '--format=%s', 'brain-run/WI-0002-1').split('\n').slice(0, 2)).toEqual([
      'brain run WI-0002-1: uncommitted work at exit (failed)',
      'fake work WI-0002-1',
    ]);
    expect(x.git('branch', '--list', 'stray-*').trim()).toBe('');
    expect(x.stepText()).toBe(stepRecord());
    await expectClean(x, expect, 'WI-0002-1');
  });

  it('REQ-402 a worker that exits 0 with no report file or one that does not parse is no_report', async () => {
    const x = await repo();
    const res = await x.brain('run', 'WI-0002', '--adapter', 'worker-noreport');
    expect(res.code).toBe(1);
    expect(x.lastEnd()).toMatchObject({ outcome: 'no_report', report: 'none' });
    expect(x.stepText()).toBe(stepRecord());
  });

  it('REQ-403 a worktree that cannot be removed is reported, exits 1 and is left for the sweep', async () => {
    const x = await repo();
    const res = await x.brain('run', 'WI-0002', '--adapter', 'worker-lock');
    expect(res.code).toBe(1);
    expect(x.lastEnd().cleanup).toBe('failed');
    expect(res.stdout).toMatch(/Cleanup failed: \.worktrees\/run-WI-0002-1 could not be removed/);
    expect(res.stdout).toMatch(/brain runs --sweep/);
    await chmod(join(x.repo, '.worktrees/run-WI-0002-1/locked'), 0o755);
    const swept = await x.brain('runs', '--sweep');
    expect(swept.code, swept.stdout).toBe(0);
    await expectClean(x, expect);
  });

  it('REQ-403 a failed snapshot commit says the work was lost and names the files', async () => {
    const x = await repo();
    const res = await x.brain('run', 'WI-0002', '--adapter', 'worker-indexlock');
    expect(res.code).toBe(1);
    expect(res.stderr).toMatch(
      /the snapshot commit failed, so the uncommitted work was lost: .*lost-file\.txt/,
    );
    expect(x.lastEnd()).toMatchObject({ outcome: 'failed', snapshot: false });
    await expectClean(x, expect, 'WI-0002-1');
  });

  it('REQ-404 runner.ts imports nothing that closes, stops, approves, rejects or changes a status', () => {
    const imports =
      /import \{([\s\S]*?)\} from '@company-brain\/ledger'/.exec(runnerSource)?.[1] ?? '';
    for (const name of [
      'closeRecord',
      'stopRecord',
      'applyStatus',
      'updateRecord',
      'writeRecord',
      'approveProposal',
      'rejectProposal',
      'acceptProposed',
      'rejectProposed',
    ]) {
      expect(imports).not.toMatch(new RegExp(`\\b${name}\\b`));
      expect(runnerSource).not.toMatch(new RegExp(`\\b${name}\\(`));
    }
  });

  it('REQ-405 runner.ts opens no socket, imports no network module and never pushes, fetches, merges, rebases or checks out', () => {
    const modules = [...runnerSource.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    for (const m of modules) {
      expect(m).not.toMatch(/^(node:)?(net|http|https|http2|tls|dgram|dns)$/);
    }
    for (const word of ['push', 'fetch', 'merge', 'rebase', 'checkout', 'pull']) {
      expect(runnerSource).not.toMatch(new RegExp(`'${word}'`));
    }
  });
});

describe('the verifier', () => {
  async function reported(): Promise<Repo> {
    const x = await repo();
    const res = await x.brain('run', 'WI-0002');
    expect(res.code, res.stderr).toBe(0);
    return x;
  }

  it('REQ-406 a verifier run refuses unless a Step report waits', async () => {
    const x = await repo();
    await refused(x, /no Step report waiting/, '--verify');
  });

  it('REQ-406 --at checks out the given commit in a detached worktree', async () => {
    const x = await reported();
    const main = x.git('rev-parse', 'HEAD').trim();
    const res = await x.brain('run', 'WI-0002', '--verify', '--at', 'main');
    expect(res.code, res.stderr).toBe(0);
    expect(x.stepText()).toContain(`head: ${main}`);
    expect(x.lastEnd()).toMatchObject({ base: main, branch: null });
    await expectClean(x, expect, 'WI-0002-2');
  });

  it('REQ-407 the same adapter is refused, and allowed and labelled with --allow-same-adapter', async () => {
    const x = await repo();
    expect((await x.brain('run', 'WI-0002', '--adapter', 'worker-auto')).code).toBe(0);
    await refused(x, /ran the worker/, '--verify', '--adapter', 'worker-auto');
    const res = await x.brain(
      'run',
      'WI-0002',
      '--verify',
      '--adapter',
      'worker-auto',
      '--allow-same-adapter',
    );
    expect(res.code, res.stderr).toBe(0);
    expect(x.stepText()).toContain(
      'Verified by: worker-auto (brain run WI-0002-2), same adapter as the worker',
    );
  });

  it('REQ-408 a fail verdict is written and exits 0', async () => {
    const x = await reported();
    const res = await x.brain('run', 'WI-0002', '--verify', '--adapter', 'checker-fail');
    expect(res.code, res.stderr).toBe(0);
    expect(x.lastEnd()).toMatchObject({ outcome: 'ok', verdict: 'fail' });
    expect(x.stepText()).toMatch(
      /Verdict: fail\nVerified by: checker-fail \(brain run WI-0002-2\)/,
    );
  });

  it('REQ-402 a branch a verifier made is deleted, since its changes are discarded', async () => {
    const x = await reported();
    const res = await x.brain('run', 'WI-0002', '--verify', '--adapter', 'checker-switch');
    expect(res.code, res.stderr).toBe(0);
    expect(res.stderr).toMatch(/deleted branch stray-WI-0002-2, which the adapter made/);
    expect(x.git('branch', '--list', 'stray-*').trim()).toBe('');
    await expectClean(x, expect, 'WI-0002-2');
  });

  it('REQ-408 no verdict writes no Verification', async () => {
    const x = await reported();
    const before = x.stepText();
    const res = await x.brain('run', 'WI-0002', '--verify', '--adapter', 'checker-none');
    expect(res.code).toBe(1);
    expect(x.lastEnd()).toMatchObject({ outcome: 'no_verdict', verdict: 'none' });
    expect(x.stepText()).toBe(before);
  });

  it('REQ-408 a killed verifier writes no Verification', async () => {
    const x = await reported();
    const before = x.stepText();
    const res = await x.brain(
      'run',
      'WI-0002',
      '--verify',
      '--adapter',
      'checker-hang',
      '--max-minutes',
      '0.005',
    );
    expect(res.code).toBe(1);
    expect(x.lastEnd()).toMatchObject({ outcome: 'timeout', verdict: 'none' });
    expect(x.stepText()).toBe(before);
    await expectClean(x, expect, 'WI-0002-2');
  }, 20_000);

  it('REQ-409 --then-verify runs the worker and then the verifier, each with its own run id', async () => {
    const x = await repo();
    const res = await x.brain('run', 'WI-0002', '--then-verify', '--json');
    expect(res.code, res.stderr).toBe(0);
    expect(res.stderr).toMatch(/up to twice the limits/);
    const ends = res.stdout
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { run: string; role: string });
    expect(ends.map((e) => [e.run, e.role])).toEqual([
      ['WI-0002-1', 'worker'],
      ['WI-0002-2', 'verifier'],
    ]);
    expect(x.stepText()).toMatch(/## Step report [\s\S]*## Verification /);
    await expectClean(x, expect, 'WI-0002-2');
  });

  it('REQ-409 the verifier is skipped after a failed worker', async () => {
    const x = await repo();
    const res = await x.brain('run', 'WI-0002', '--then-verify', '--adapter', 'worker-crash');
    expect(res.code).toBe(1);
    expect(res.stderr).toMatch(/The verifier was not started: the worker run ended failed/);
    expect(x.runs().filter((l) => l.event === 'start')).toHaveLength(1);
  });
});

describe('orphans', () => {
  it('REQ-410 brain runs lists ended, live and orphan runs and only reads', async () => {
    const x = await repo();
    expect((await x.brain('run', 'WI-0002')).code).toBe(0);
    const dead = spawnSync(process.execPath, ['-e', '0']).pid;
    const line = (run: string, pid: number) =>
      JSON.stringify({
        v: 1,
        event: 'start',
        run,
        role: 'worker',
        step: run.replace(/-\d+$/, ''),
        adapter: 'worker-ok',
        start: '2026-12-01T09:00:00.000Z',
        branch: `brain-run/${run}`,
        base: 'abc',
        budget: { max_wall_clock_minutes: 1, max_cost_usd: 1 },
        pid,
      });
    await writeFile(
      join(x.ledger, 'runs.jsonl'),
      `${x.runsText()}${line('WI-0007-1', process.pid)}\n${line('WI-0008-1', dead)}\n`,
    );
    const before = fingerprint(x);
    const res = await x.brain('runs');
    expect(res.code).toBe(0);
    expect(res.stdout).toMatch(/WI-0002-1 +worker +worker-ok +ok .*0\.25 USD/);
    expect(res.stdout).toMatch(/Live \(1\)\n {2}WI-0007-1/);
    expect(res.stdout).toMatch(/Orphans \(1\)\n {2}WI-0008-1: runner gone/);
    const json = JSON.parse((await x.brain('runs', '--json')).stdout) as {
      runs: unknown[];
      live: unknown[];
      orphans: { run: string }[];
    };
    expect(json.runs).toHaveLength(1);
    expect(json.live).toHaveLength(1);
    expect(json.orphans.map((o) => o.run)).toEqual(['WI-0008-1']);
    expect(fingerprint(x)).toBe(before);
  });

  it('REQ-411 the sweep kills a live child group, cleans up, records crashed and leaves a foreign folder alone', async () => {
    const x = await repo();
    const base = x.git('rev-parse', 'HEAD').trim();
    const dead = spawnSync(process.execPath, ['-e', '0']).pid;
    await writeFile(
      join(x.ledger, 'runs.jsonl'),
      `${JSON.stringify({
        v: 1,
        event: 'start',
        run: 'WI-0002-1',
        role: 'worker',
        step: 'WI-0002',
        adapter: 'worker-ok',
        start: new Date(Date.now() - 60_000).toISOString(),
        branch: 'brain-run/WI-0002-1',
        base,
        budget: { max_wall_clock_minutes: 1, max_cost_usd: 1 },
        pid: dead,
      })}\n`,
    );
    x.git('worktree', 'add', '-q', '-b', 'brain-run/WI-0002-1', '.worktrees/run-WI-0002-1', base);
    await writeFile(join(x.repo, '.worktrees/run-WI-0002-1/left.txt'), 'left behind\n');
    await mkdir(join(x.repo, '.worktrees/run-WI-0002-1.io'));
    const sleeper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      detached: true,
      stdio: 'ignore',
    });
    sleeper.unref();
    const sleeperPid = sleeper.pid ?? 0;
    await writeFile(
      join(x.repo, '.worktrees/run-WI-0002-1.io/pid'),
      `${String(sleeperPid)}\n${startTime(sleeperPid)}\n`,
    );
    await mkdir(join(x.repo, '.worktrees/someone-elses'));
    await mkdir(join(x.repo, '.worktrees/run-not-ours'));

    const res = await x.brain('runs', '--sweep');
    expect(res.code, res.stdout).toBe(0);
    await new Promise((d) => setTimeout(d, 50));
    expect(alive(sleeperPid)).toBe(false);
    expect(res.stdout).toMatch(/not the runner's: \.worktrees\/someone-elses \(left alone\)/);
    expect(res.stdout).toMatch(/not the runner's: \.worktrees\/run-not-ours \(left alone\)/);
    expect(readdirSync(join(x.repo, '.worktrees')).sort()).toEqual([
      'run-not-ours',
      'someone-elses',
    ]);
    const end = x.lastEnd();
    expect(end).toMatchObject({ outcome: 'crashed', snapshot: true, cleanup: 'removed' });
    expect(x.git('log', '-1', '--format=%s', 'brain-run/WI-0002-1').trim()).toBe(
      'brain run WI-0002-1: uncommitted work at exit (crashed)',
    );
  });
});

describe('the sweep and reused process ids', () => {
  it('REQ-411 the sweep kills nothing when the pid file names a process with another start time', async () => {
    const x = await repo();
    const base = x.git('rev-parse', 'HEAD').trim();
    const dead = spawnSync(process.execPath, ['-e', '0']).pid;
    await writeFile(
      join(x.ledger, 'runs.jsonl'),
      `${JSON.stringify({
        v: 1,
        event: 'start',
        run: 'WI-0002-1',
        role: 'worker',
        step: 'WI-0002',
        adapter: 'worker-ok',
        start: new Date(Date.now() - 60_000).toISOString(),
        branch: 'brain-run/WI-0002-1',
        base,
        budget: { max_wall_clock_minutes: 1, max_cost_usd: 1 },
        pid: dead,
      })}\n`,
    );
    x.git('worktree', 'add', '-q', '-b', 'brain-run/WI-0002-1', '.worktrees/run-WI-0002-1', base);
    await mkdir(join(x.repo, '.worktrees/run-WI-0002-1.io'));
    const bystander = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      detached: true,
      stdio: 'ignore',
    });
    bystander.unref();
    const pid = bystander.pid ?? 0;
    try {
      await writeFile(
        join(x.repo, '.worktrees/run-WI-0002-1.io/pid'),
        `${String(pid)}\nMon Jan  1 00:00:00 2001\n`,
      );
      const res = await x.brain('runs', '--sweep');
      expect(res.code, res.stdout).toBe(0);
      expect(res.stdout).toMatch(
        /is not the run's child \(pid reused, or the pid file was changed\), not killed/,
      );
      expect(alive(pid)).toBe(true);
      expect(x.lastEnd()).toMatchObject({
        run: 'WI-0002-1',
        outcome: 'crashed',
        cleanup: 'removed',
      });
    } finally {
      process.kill(-pid, 'SIGKILL');
    }
  });
});

describe('the command and the numbers', () => {
  it('REQ-412 usage errors exit 2', async () => {
    const x = await repo();
    for (const argv of [
      ['--max-minutes', 'soon'],
      ['--verify', '--then-verify'],
      ['--at', 'main'],
    ]) {
      const res = await x.brain('run', 'WI-0002', ...argv);
      expect(res.code, argv.join(' ')).toBe(2);
      expect(res.stderr).toMatch(/^Error: /);
    }
    expect((await x.brain('runs', '--dry-run')).code).toBe(2);
    expect(x.runsText()).toBe('');
  });

  it('REQ-412 the exit codes 0 and 1, and --json prints the end line', async () => {
    const x = await repo();
    const ok = await x.brain('run', 'WI-0002', '--json');
    expect(ok.code).toBe(0);
    expect(JSON.parse(ok.stdout)).toEqual(x.lastEnd());
    await x.writeStep(stepRecord());
    expect((await x.brain('run', 'WI-0002', '--adapter', 'worker-crash')).code).toBe(1);
  });

  it('REQ-412 a finished run leaves no timer behind, so the process can exit at once', async () => {
    const x = await repo();
    const timers = (): number =>
      process.getActiveResourcesInfo().filter((t) => t === 'Timeout').length;
    const before = timers();
    const res = await run(['--today', TODAY, '--ledger', 'ledger', 'run', 'WI-0002'], {
      cwd: x.repo,
      env: x.env,
      stdout: () => undefined,
      stderr: () => undefined,
      runner: { graceMs: 4000 },
    });
    expect(res).toBe(0);
    expect(timers()).toBeLessThanOrEqual(before);
  });

  it('REQ-413 with no ended run the metrics output and snapshot are as before', async () => {
    const x = await repo();
    const text = await x.brain('metrics');
    expect(text.stdout).not.toMatch(/runs:/);
    const json = JSON.parse((await x.brain('metrics', '--json')).stdout) as Record<string, unknown>;
    expect(json).not.toHaveProperty('runs');
  });

  it('REQ-413 with an ended run, --record adds the runs part to metrics.jsonl', async () => {
    const x = await repo();
    expect((await x.brain('run', 'WI-0002')).code).toBe(0);
    const res = await x.brain('metrics', '--record');
    expect(res.stdout).toMatch(/runs: 0 closed step\(s\) with known cost.*0\.25 USD on open work/);
    const line = JSON.parse(readFileSync(join(x.ledger, 'metrics.jsonl'), 'utf8').trim()) as {
      runs: { openUsd: number };
    };
    expect(line.runs.openUsd).toBe(0.25);
  });

  it('REQ-413 brain check and brain guard ignore runs.jsonl as they ignore metrics.jsonl', async () => {
    const x = await repo();
    expect((await x.brain('run', 'WI-0002')).code).toBe(0);
    const check = await x.brain('check');
    expect(`${check.stdout}${check.stderr}`).not.toMatch(/runs\.jsonl/);
    expect(check.code, check.stdout).toBe(0);
  });
});

describe('words and proof', () => {
  const guide = readFileSync(join(repoRoot, 'docs/guide/runner.md'), 'utf8');
  const agents = readFileSync(join(repoRoot, 'AGENTS.md'), 'utf8');

  it('REQ-414 the guide covers turning it on, adapters, the cost line, what is enforced, the sweep and what it never does', () => {
    for (const words of [
      /runner:/,
      /adapters:/,
      /\{"cost_usd": /,
      /not enforced/,
      /brain runs --sweep/,
      /never pushes/,
      /--show-output/,
      /SIGTERM/,
    ]) {
      expect(guide).toMatch(words);
    }
  });

  it('REQ-414 AGENTS.md says an agent never edits runner, never runs brain run inside a run and never pushes a brain-run branch', () => {
    const para = agents.split('\n\n').find((p) => p.includes('brain run')) ?? '';
    expect(para).toMatch(/never adds or edits `runner` in `config.yaml`/);
    expect(para).toMatch(/never runs `brain run` from inside a run/);
    expect(para).toMatch(/never pushes a `brain-run\/` branch/);
  });

  it('REQ-414 neither names a product as supported', () => {
    for (const text of [guide, agents]) {
      expect(text).not.toMatch(
        /\b(supported agents?|works with) (Claude|Codex|Gemini|Cursor|Aider)/i,
      );
    }
  });

  it('REQ-415 the fixtures hold no credential and the sentinels are plain words', () => {
    const helpers = readFileSync(join(repoRoot, 'packages/cli/test/runner-helpers.ts'), 'utf8');
    const fake = readFileSync(FAKE, 'utf8');
    for (const text of [helpers, fake]) {
      expect(text).not.toMatch(
        /sk-[A-Za-z0-9]{8,}|ghp_[A-Za-z0-9]{8,}|AKIA[0-9A-Z]{12,}|-----BEGIN/,
      );
      expect(text).not.toMatch(/https?:\/\//);
    }
    expect(helpers).toMatch(/SENTINEL_ALLOWED = 'sentinelalpha'/);
    expect(helpers).toMatch(/SENTINEL_OTHER = 'sentinelbeta'/);
  });
});
