// The done test of SPEC-0022 ("Done test", steps 1 to 10), through the CLI in one temporary git
// repository with no remote. Every adapter runs the fake adapter script; nothing calls a model or
// the network. The step record is put back between worker steps, since a worker run refuses a
// step whose Step report waits for a Verification (REQ-395). Steps run in the order 1, 2, 3, 4, 6,
// 9, 5, 7, 8, 10, so that step 5 is the worker run the verifier of step 7 checks.
import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeRecord, stepProof, type RunEndLine } from '@company-brain/ledger';
import {
  alive,
  expectClean,
  fingerprint,
  lastPids,
  makeRepo,
  SENTINEL_ALLOWED,
  SENTINEL_OTHER,
  TODAY,
  type Repo,
  type Result,
} from './runner-helpers.js';

let r: Repo;
let original: string;
const outputs: string[] = [];

/** The front matter of a record, without the `updated` line. */
const head = (text: string): string =>
  (/^---\n[\s\S]*?\n---\n/.exec(text)?.[0] ?? '').replace(/^updated: .*$/m, '');

const reports = (text: string): number => (text.match(/^## Step report /gm) ?? []).length;

async function brain(...argv: string[]): Promise<Result> {
  const result = await r.brain(...argv);
  outputs.push(result.stdout, result.stderr);
  return result;
}

beforeAll(async () => {
  r = await makeRepo();
  original = r.stepText();
});

afterAll(async () => {
  await r.cleanup();
});

describe('REQ-386 to REQ-415 the SPEC-0022 done test', () => {
  it('REQ-404 REQ-405 the test repository has no remote', () => {
    expect(r.git('remote').trim()).toBe('');
  });

  it('REQ-396 REQ-397 REQ-402 REQ-404 REQ-412 step 1: a run that succeeds writes one Step report and leaves its commit on the branch', async () => {
    const res = await brain('run', 'WI-0002', '--json');
    expect(res.code, res.stderr).toBe(0);
    const end = JSON.parse(res.stdout) as RunEndLine;
    expect(end).toMatchObject({
      run: 'WI-0002-1',
      role: 'worker',
      adapter: 'worker-ok',
      outcome: 'ok',
      cost_usd: 0.25,
      cost: 'reported',
      report: 'written',
      branch: 'brain-run/WI-0002-1',
      snapshot: false,
      cleanup: 'removed',
      exit: 0,
    });
    expect(end.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(r.git('rev-parse', 'brain-run/WI-0002-1').trim()).toBe(end.commit);
    expect(r.git('rev-list', '--count', `${end.base}..brain-run/WI-0002-1`).trim()).toBe('1');
    const text = r.stepText();
    expect(reports(text)).toBe(1);
    expect(head(text)).toBe(head(original));
    // The child ran in the run worktree, on the run branch, with the brief and the runner note.
    expect(text).toContain('branch: brain-run/WI-0002-1');
    expect(text).toContain('folder: run-WI-0002-1');
    expect(text).toContain('brief has runner note: yes');
    expect(text).toContain('brief first line: # Brief for WI-0002 (2026-12-01)');
    await expectClean(r, expect, 'WI-0002-1');
  });

  it('REQ-400 REQ-402 step 2: a run that times out is killed with its whole process group', async () => {
    await r.writeStep(original);
    const res = await brain('run', 'WI-0002', '--adapter', 'worker-hang');
    expect(res.code).toBe(1);
    const end = r.lastEnd();
    expect(end.outcome).toBe('timeout');
    expect(end.signal).not.toBeNull();
    expect(end.wall_seconds).toBeGreaterThanOrEqual(2.9);
    for (const pid of lastPids(r)) expect(alive(pid), `process ${String(pid)}`).toBe(false);
    expect(reports(r.stepText())).toBe(0);
    expect(r.git('branch', '--list', 'brain-run/WI-0002-2').trim()).toBe('');
    expect(end.commit).toBeNull();
    expect(res.stdout).toMatch(/wall clock limit/);
    await expectClean(r, expect, 'WI-0002-2');
  }, 20_000);

  it('REQ-401 step 3: a run that reports a cost over the limit is killed before the wall clock limit', async () => {
    await r.writeStep(original);
    const res = await brain('run', 'WI-0002', '--adapter', 'worker-spend');
    expect(res.code).toBe(1);
    const end = r.lastEnd();
    expect(end).toMatchObject({ outcome: 'over_cost', cost_usd: 1.5, cost: 'reported' });
    expect(end.wall_seconds).toBeLessThan(2.9);
    expect(reports(r.stepText())).toBe(0);
    expect(res.stdout).toMatch(/first cost report past the limit/);
    expect(res.stdout).toMatch(/only as true as the adapter's own report/);
    await expectClean(r, expect, 'WI-0002-3');
  }, 20_000);

  it('REQ-402 step 4: a run that crashes is recorded as failed and its leftover work is one snapshot commit', async () => {
    await r.writeStep(original);
    const res = await brain('run', 'WI-0002', '--adapter', 'worker-crash');
    expect(res.code).toBe(1);
    const end = r.lastEnd();
    expect(end).toMatchObject({ outcome: 'failed', exit: 3, snapshot: true, report: 'none' });
    expect(r.git('rev-list', '--count', `${end.base}..brain-run/WI-0002-4`).trim()).toBe('1');
    expect(r.git('log', '-1', '--format=%s', 'brain-run/WI-0002-4').trim()).toBe(
      'brain run WI-0002-4: uncommitted work at exit (failed)',
    );
    expect(r.git('show', '--name-only', '--format=', 'brain-run/WI-0002-4').trim()).toBe(
      'crash-leftover.txt',
    );
    expect(reports(r.stepText())).toBe(0);
    await expectClean(r, expect, 'WI-0002-4');
  }, 20_000);

  it('REQ-402 REQ-412 step 6: an interrupted run kills the group and exits 130', async () => {
    await r.writeStep(original);
    const before = readFileSync(r.pids, 'utf8');
    const running = r.start('run', 'WI-0002', '--adapter', 'worker-hang');
    while (readFileSync(r.pids, 'utf8') === before) await new Promise((d) => setTimeout(d, 20));
    r.signals.emit('SIGINT');
    const res = await running.done;
    outputs.push(res.stdout, res.stderr);
    expect(res.code).toBe(130);
    expect(r.lastEnd().outcome).toBe('interrupted');
    for (const pid of lastPids(r)) expect(alive(pid), `process ${String(pid)}`).toBe(false);
    expect(reports(r.stepText())).toBe(0);
    expect(r.signals.listenerCount('SIGINT')).toBe(0);
    await expectClean(r, expect, 'WI-0002-5');
  }, 20_000);

  it('REQ-398 REQ-415 step 9: the child sees the allowlisted name only, and no sentinel value reaches a file or the output', async () => {
    await r.writeStep(original);
    const res = await brain('run', 'WI-0002', '--adapter', 'worker-env');
    expect(res.code, res.stderr).toBe(0);
    const names = /env names: (.*)$/m.exec(r.stepText())?.[1]?.split(' ') ?? [];
    expect(names).toContain('FAKE_ALLOWED');
    expect(names).not.toContain('FAKE_OTHER');
    // macOS adds __CF_USER_TEXT_ENCODING to every process it starts; the runner does not pass it.
    expect(names.filter((n) => !n.startsWith('__CF_')).sort()).toEqual(
      [
        'BRAIN_RUN_ID',
        'BRAIN_RUN_OUT',
        'BRAIN_RUN_STEP',
        'FAKE_ALLOWED',
        'GIT_CONFIG_GLOBAL',
        'GIT_CONFIG_NOSYSTEM',
        'HOME',
        'PATH',
      ].sort(),
    );
    expect(res.stderr).toContain('FAKE_MISSING is not set');
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(dir, e.name));
        else files.push(readFileSync(join(dir, e.name), 'utf8'));
      }
    };
    walk(r.ledger);
    for (const sentinel of [SENTINEL_ALLOWED, SENTINEL_OTHER]) {
      expect(r.runsText()).not.toContain(sentinel);
      for (const text of [...outputs, ...files]) expect(text).not.toContain(sentinel);
    }
    expect(r.runsText()).not.toContain('FAKE_');
    await expectClean(r, expect, 'WI-0002-6');
  });

  it('REQ-401 step 5: a run that reports no cost is marked unknown and says the limit was not enforced', async () => {
    await r.writeStep(original);
    const res = await brain('run', 'WI-0002', '--adapter', 'worker-silent');
    expect(res.code, res.stderr).toBe(0);
    const end = r.lastEnd();
    expect(end).toMatchObject({ outcome: 'ok', cost_usd: null, cost: 'unknown', run: 'WI-0002-7' });
    expect(res.stdout).toContain('cost unknown');
    expect(res.stdout).toContain('not enforced');
    expect(res.stdout).toContain(
      'cost unknown: the adapter reported none, so max_cost_usd was not enforced',
    );
    expect(reports(r.stepText())).toBe(1);
    await expectClean(r, expect, 'WI-0002-7');
  });

  it('REQ-406 REQ-407 REQ-408 step 7: the worker adapter may not verify, and a second adapter writes one Verification', async () => {
    const before = fingerprint(r);
    const refused = await brain('run', 'WI-0002', '--verify', '--adapter', 'worker-silent');
    expect(refused.code).toBe(1);
    expect(refused.stderr).toMatch(/^Refused: adapter worker-silent ran the worker/);
    expect(fingerprint(r)).toBe(before);

    const workerCommit = r.lastEnd().commit;
    const res = await brain('run', 'WI-0002', '--verify');
    expect(res.code, res.stderr).toBe(0);
    const end = r.lastEnd();
    expect(end).toMatchObject({
      run: 'WI-0002-8',
      role: 'verifier',
      adapter: 'checker-b',
      outcome: 'ok',
      verdict: 'pass',
      branch: null,
      commit: null,
      base: workerCommit,
    });
    const text = r.stepText();
    expect((text.match(/^## Verification /gm) ?? []).length).toBe(1);
    expect(text).toContain('Verified by: checker-b (brain run WI-0002-8)');
    expect(text).toContain(`head: ${workerCommit ?? 'none'}`);
    expect(text).toContain('branch: HEAD');
    expect(text).toContain('brief has verdict format: yes');
    expect(stepProof(text.split('\n---\n').slice(1).join('\n---\n')).verified).toBe(true);
    await expectClean(r, expect, 'WI-0002-8');
  });

  it('REQ-410 REQ-411 step 8: an orphan blocks new runs until the sweep removes it', async () => {
    const dead = spawnSync(process.execPath, ['-e', '0']).pid;
    expect(alive(dead)).toBe(false);
    const base = r.git('rev-parse', 'HEAD').trim();
    const startLine = {
      v: 1,
      event: 'start',
      run: 'WI-0003-1',
      role: 'worker',
      step: 'WI-0003',
      adapter: 'worker-ok',
      start: '2026-12-01T09:00:00.000Z',
      branch: 'brain-run/WI-0003-1',
      base,
      budget: { max_wall_clock_minutes: 1, max_cost_usd: 1 },
      pid: dead,
    };
    await writeFile(join(r.ledger, 'runs.jsonl'), `${r.runsText()}${JSON.stringify(startLine)}\n`);
    r.git('worktree', 'add', '-q', '-b', 'brain-run/WI-0003-1', '.worktrees/run-WI-0003-1', base);
    await mkdir(join(r.repo, '.worktrees/run-WI-0003-1.io'));

    const before = fingerprint(r);
    const refused = await brain('run', 'WI-0002');
    expect(refused.code).toBe(1);
    expect(refused.stderr).toMatch(/orphan run exists \(WI-0003-1\).*brain runs --sweep/);
    expect(fingerprint(r)).toBe(before);

    const listed = await brain('runs');
    expect(listed.code).toBe(0);
    expect(listed.stdout).toMatch(/Orphans \(1\)\n {2}WI-0003-1: runner gone/);

    const dry = await brain('runs', '--sweep', '--dry-run');
    expect(dry.code).toBe(0);
    expect(dry.stdout).toMatch(/would sweep WI-0003-1/);
    expect(fingerprint(r)).toBe(before);

    const swept = await brain('runs', '--sweep');
    expect(swept.code, swept.stdout).toBe(0);
    const end = r.lastEnd();
    expect(end).toMatchObject({ run: 'WI-0003-1', outcome: 'crashed', cleanup: 'removed' });
    expect(Date.parse(end.end)).toBeGreaterThan(Date.parse(startLine.start));
    expect(r.git('branch', '--list', 'brain-run/WI-0003-1').trim()).toBe('');
    await expectClean(r, expect, 'WI-0003-1');
  });

  it('REQ-393 REQ-413 step 10: metrics count the closed step under unknown, and without step 5 report cost per closed step', async () => {
    await closeRecord(r.ledger, 'WI-0002', { today: TODAY });
    const res = await brain('metrics', '--json');
    expect(res.code).toBe(0);
    const snap = JSON.parse(res.stdout) as { runs: Record<string, unknown> };
    expect(snap.runs).toMatchObject({ closedSteps: 0, unknown: 1, perClosedStepUsd: null });

    const full = r.runsText();
    const kept = full
      .split('\n')
      .filter((l) => l.length > 0 && !l.includes('"run":"WI-0002-7"'))
      .join('\n');
    await writeFile(join(r.ledger, 'runs.jsonl'), `${kept}\n`);
    const sum = r
      .runs()
      .filter((l): l is RunEndLine => l.event === 'end' && l.step === 'WI-0002')
      .reduce((n, l) => n + (l.cost_usd ?? 0), 0);
    const again = await brain('metrics', '--json');
    const runs = (JSON.parse(again.stdout) as { runs: Record<string, number> }).runs;
    expect(runs.closedSteps).toBe(1);
    expect(runs.unknown).toBe(0);
    expect(runs.perClosedStepUsd).toBeCloseTo(sum, 6);
    expect(sum).toBeCloseTo(0.25 + 0.1 + 1.5 + 0.05 + 0.1 + 0.1 + 0.1, 6);
    const text = await brain('metrics');
    expect(text.stdout).toMatch(/runs: 1 closed step\(s\) with known cost/);
    await writeFile(join(r.ledger, 'runs.jsonl'), full);
    await expectClean(r, expect);
  });

  it('REQ-402 after the done test no run worktree or folder is left', () => {
    const listed = execFileSync('git', ['worktree', 'list'], { cwd: r.repo, encoding: 'utf8' });
    expect(listed.trim().split('\n')).toHaveLength(1);
    let left: string[] = [];
    try {
      left = statSync(join(r.repo, '.worktrees')).isDirectory()
        ? readdirSync(join(r.repo, '.worktrees'))
        : [];
    } catch {
      left = [];
    }
    expect(left).toEqual([]);
  });
});
