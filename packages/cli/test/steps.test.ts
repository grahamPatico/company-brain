import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXIT, run } from '../src/index.js';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const demo = join(repoRoot, 'examples/demo/ledger');

let cwd: string;

async function brain(...argv: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = '';
  let stderr = '';
  const code = await run(['--today', '2026-11-30', ...argv], {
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
  cwd = await mkdtemp(join(tmpdir(), 'brain-steps-'));
  await cp(demo, join(cwd, 'ledger'), { recursive: true });
});
afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

const REPORT = [
  '### What changed',
  '',
  'Retook the helmet photo.',
  '',
  '### Evidence',
  '',
  'Photo is 2000 pixels wide and the clamp shows.',
  '',
  '### Done test result',
  '',
  'pass',
  '',
  '### Left over',
  '',
  'Nothing.',
].join('\n');

describe('brain step', () => {
  it('REQ-168 proposes a step with the project fields and the next free number', async () => {
    const out = await ok(
      'step',
      'WI-0009',
      'Announce the guide on the blog',
      '--done-test',
      'The Friday post links the guide',
      '--estimate',
      '45',
    );
    expect(out).toMatch(/^Proposed step WI-0014 \(work\/WI-0014.md\): status proposed/);
    const text = await readFile(join(cwd, 'ledger/work/WI-0014.md'), 'utf8');
    for (const line of [
      'parent: WI-0009',
      'step: 4',
      'spec: SPEC-0002',
      'goal: GOAL-0001',
      'checker: sam',
      'risk_class: standard',
      'estimate_minutes: 45',
    ]) {
      expect(text).toContain(line);
    }
    // The demo project's spec has no approved_on, so check warns (REQ-261) and still passes.
    const check = await brain('check');
    expect(check.code).toBe(EXIT.ok);
    expect(check.stdout).toMatch(/^OK/);
    expect(
      check.stderr
        .split('\n')
        .filter(Boolean)
        .every((l) => l.startsWith('warning: ')),
    ).toBe(true);
  });

  it('REQ-168 refuses a non-project parent, an empty done test and an oversized estimate', async () => {
    const base = ['--done-test', 'x', '--estimate', '30'];
    expect((await brain('step', 'WI-0010', 'x', ...base)).stderr).toMatch(/not a project/);
    const empty = await brain('step', 'WI-0009', 'x', '--done-test', ' ', '--estimate', '30');
    expect(empty.code).toBe(EXIT.refused);
    expect(empty.stderr).toMatch(/needs a done test/);
    const big = await brain('step', 'WI-0009', 'x', '--done-test', 'x', '--estimate', '300');
    expect(big.code).toBe(EXIT.refused);
    expect(big.stderr).toMatch(/split this step/);
    expect(
      (await brain('step', 'WI-0009', 'x', '--done-test', 'x', '--estimate', 'lots')).code,
    ).toBe(EXIT.usage);
  });
});

describe('brain brief, project, step-report and step-verify', () => {
  it('REQ-169 brain project prints done and total, then each list', async () => {
    const out = await ok('project', 'WI-0009');
    expect(out).toContain('1 of 4 steps done');
    expect(out).toMatch(/Next ready \(1\)\n {2}WI-0012 step 2: Photograph each mount on a bike/);
    expect(out).toMatch(/Waiting on verification \(1\)\n {2}WI-0011 step 2/);
    expect(out).toMatch(/Sent back \(1\)\n {2}WI-0012 step 2/);
    expect(out).toMatch(/Blocked \(0\)/);
    const json = JSON.parse(await ok('project', 'WI-0009', '--json')) as { total: number };
    expect(json.total).toBe(4);
    expect((await brain('project', 'WI-0010')).code).toBe(EXIT.refused);
  });

  it('REQ-169 brain brief prints or writes the brief', async () => {
    const out = await ok('brief', 'WI-0012');
    expect(out).toMatch(/^# Brief for WI-0012 \(2026-11-30\)/);
    expect(out).toContain('## Last verification failed (2026-11-28)');
    expect(await ok('brief', 'WI-0012', '--out', 'brief.md')).toBe(
      'Wrote the brief for WI-0012 to brief.md\n',
    );
    expect(await readFile(join(cwd, 'brief.md'), 'utf8')).toBe(out);
  });

  it('REQ-169 step-report and step-verify append sections, and close needs a pass', async () => {
    await writeFile(join(cwd, 'report.md'), REPORT);
    expect(await ok('step-report', 'WI-0012', '--file', 'report.md')).toMatch(
      /^Added a Step report to WI-0012/,
    );
    const close = await brain('close', 'WI-0012');
    expect(close.code).toBe(EXIT.refused);
    expect(close.stderr).toMatch(/no Verification after it/);
    expect(
      await ok('step-verify', 'WI-0012', '--verdict', 'pass', '--by', 'verifier', '--note', 'ok'),
    ).toMatch(/Added a Verification \(pass\) to WI-0012/);
    const text = await readFile(join(cwd, 'ledger/work/WI-0012.md'), 'utf8');
    expect(text).toContain('status: active');
    expect(text).toMatch(/## Step report 2026-11-30[\s\S]*## Verification 2026-11-30/);
    expect(await ok('close', 'WI-0012')).toMatch(/^Closed WI-0012/);
    expect((await brain('step-verify', 'WI-0012', '--verdict', 'maybe', '--by', 'v')).code).toBe(
      EXIT.usage,
    );
    expect((await brain('step-report', 'WI-0013', '--file', 'missing.md')).code).toBe(EXIT.usage);
    await writeFile(join(cwd, 'bad.md'), '### What changed\n\nx\n');
    expect((await brain('step-report', 'WI-0013', '--file', 'bad.md')).stderr).toMatch(/missing/);
  });
});

describe('the demo project', () => {
  it('REQ-175 the demo has a project of at least 4 steps in mixed states and passes check', async () => {
    const progress = JSON.parse(await ok('project', 'WI-0009', '--json')) as {
      steps: { status: string; verified: boolean; waiting: boolean; sentBack: boolean }[];
    };
    expect(progress.steps.length).toBeGreaterThanOrEqual(4);
    expect(progress.steps.some((s) => s.status === 'done' && s.verified)).toBe(true);
    expect(progress.steps.some((s) => s.waiting)).toBe(true);
    expect(progress.steps.some((s) => s.sentBack)).toBe(true);
    expect(progress.steps.some((s) => s.status === 'ready')).toBe(true);
    expect((await brain('--ledger', demo, 'check')).code).toBe(EXIT.ok);
  });
});
