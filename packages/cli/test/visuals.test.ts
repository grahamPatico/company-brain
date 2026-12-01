// SPEC-0026 through the CLI (REQ-481, REQ-482, REQ-488, REQ-489, and the done test), on
// temporary copies of examples/demo/ledger with today fixed at 2026-12-01. No git, no network.
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { EXIT, run } from '../src/index.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const demo = join(repo, 'examples/demo/ledger');
const dirs: string[] = [];

async function copy(): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'brain-visuals-'));
  dirs.push(cwd);
  await cp(demo, join(cwd, 'ledger'), { recursive: true });
  return cwd;
}
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

async function brain(cwd: string, argv: string[], answer?: string) {
  let stdout = '';
  let stderr = '';
  const code = await run(['--today', '2026-12-01', '--ledger', 'ledger', ...argv], {
    cwd,
    env: {},
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    ...(answer !== undefined ? { isTTY: true, ask: () => Promise.resolve(answer) } : {}),
  });
  return { code, stdout, stderr };
}

async function tree(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (rel: string): Promise<void> => {
    for (const e of await readdir(join(root, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(path);
      else {
        const text = await readFile(join(root, path), 'utf8');
        out[path] = `${text}|${String((await stat(join(root, path))).mtimeMs)}`;
      }
    }
  };
  await walk('');
  return out;
}

describe('SPEC-0026 done test', () => {
  it('REQ-481 REQ-482 REQ-488 goal-plan proposes only, a new goal is approved by a person, status-page writes outside the ledger', async () => {
    const cwd = await copy();
    const ledger = join(cwd, 'ledger');
    const before = await tree(ledger);

    // 1. A dry run prints the checkpoints and writes nothing.
    const dry = await brain(cwd, ['goal-plan', 'GOAL-0001', '--dry-run']);
    expect(dry.code, dry.stderr).toBe(0);
    expect(dry.stdout).toContain('(dry run, nothing written)');
    expect(dry.stdout).toMatch(/would propose {2}2026-12-30 {2}Checkpoint 1 of 3/);
    expect(dry.stdout).toContain('Wrote 0 milestones; a run would write 3.');
    expect(await tree(ledger)).toEqual(before);

    // 2. A run writes proposed milestones that pass check; a second run proposes nothing new.
    const real = await brain(cwd, ['goal-plan', 'GOAL-0001']);
    expect(real.code, real.stderr).toBe(0);
    expect(real.stdout).toContain('Wrote 3 proposed milestones.');
    for (const [file, text] of Object.entries(before)) {
      expect((await tree(ledger))[file]).toBe(text);
    }
    const ms = await readFile(join(ledger, 'work/WI-0014.md'), 'utf8');
    expect(ms).toContain('Proposed by brain goal-plan on 2026-12-01 for GOAL-0001');
    expect(ms).toMatch(/^status: proposed$/m);
    expect(ms).toMatch(/^kind: milestone$/m);
    expect(ms).toMatch(/^goal: GOAL-0001$/m);
    expect((await brain(cwd, ['check'])).code).toBe(0);
    const again = await brain(cwd, ['goal-plan', 'GOAL-0001', '--json']);
    const json = JSON.parse(again.stdout) as {
      written: number;
      checkpoints: { outcome: string }[];
    };
    expect(json.written).toBe(0);
    expect(json.checkpoints.every((c) => c.outcome === 'duplicate')).toBe(true);

    // 3. --new writes one goal proposal and no work item; a person approves it.
    const work = (await readdir(join(ledger, 'work'))).length;
    const neu = await brain(cwd, [
      'goal-plan',
      '--new',
      '--title',
      'Reach 40 dealers',
      '--metric',
      'Active retail dealers',
      '--target-date',
      '2027-03-31',
      '--as',
      'maya',
    ]);
    expect(neu.code, neu.stderr).toBe(0);
    expect(neu.stdout).toContain('Wrote proposals/GOAL-0002-1.md (GOAL-0002)');
    expect((await readdir(join(ledger, 'work'))).length).toBe(work);
    const proposal = await readFile(join(ledger, 'proposals/GOAL-0002-1.md'), 'utf8');
    expect(proposal).toContain('## Suggested milestones');
    expect(existsSync(join(ledger, 'goals/GOAL-0002.md'))).toBe(false);
    expect((await brain(cwd, ['check'])).code).toBe(0);
    const approved = await brain(cwd, ['approve', 'GOAL-0002-1', '--as', 'sam'], 'GOAL-0002');
    expect(approved.code, approved.stderr).toBe(0);
    expect(await readFile(join(ledger, 'goals/GOAL-0002.md'), 'utf8')).toMatch(/^status: active$/m);
    expect((await brain(cwd, ['check'])).code).toBe(0);

    // 4. The status page: default path, no script; a path in the ledger is refused.
    const inside = await tree(ledger);
    const page = await brain(cwd, ['status-page']);
    expect(page.code, page.stderr).toBe(0);
    expect(page.stdout).toContain('Wrote status-page/index.html (as of 2026-12-01');
    const html = await readFile(join(cwd, 'status-page/index.html'), 'utf8');
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain('<dt>As of</dt><dd>2026-12-01</dd>');
    expect(html).toMatch(/<dt>Commit<\/dt><dd>(no git commit|[0-9a-f]{7,64})<\/dd>/);
    const refused = await brain(cwd, ['status-page', '--out', 'ledger/out.html']);
    expect(refused.code).toBe(EXIT.refused);
    expect(refused.stderr).toContain('inside the ledger folder');
    expect(existsSync(join(ledger, 'out.html'))).toBe(false);
    expect(await tree(ledger)).toEqual(inside);
  });
});

describe('brain goal-plan', () => {
  it('REQ-481 exit codes: usage 2, refused 1', async () => {
    const cwd = await copy();
    const both = await brain(cwd, ['goal-plan', 'GOAL-0001', '--count', '2', '--cadence', 'week']);
    expect(both.code).toBe(EXIT.usage);
    expect((await brain(cwd, ['goal-plan', 'GOAL-0001', '--count', '7'])).code).toBe(EXIT.usage);
    expect((await brain(cwd, ['goal-plan', 'GOAL-0001', '--cadence', 'year'])).code).toBe(
      EXIT.usage,
    );
    expect((await brain(cwd, ['goal-plan'])).code).toBe(EXIT.usage);
    expect((await brain(cwd, ['goal-plan', 'GOAL-0001', '--as', 'zed'])).code).toBe(EXIT.usage);
    const missing = await brain(cwd, ['goal-plan', 'GOAL-0009']);
    expect(missing.code).toBe(EXIT.refused);
    expect(missing.stderr).toContain('GOAL-0009 not found');
    const notGoal = await brain(cwd, ['goal-plan', 'WI-0001']);
    expect(notGoal.code).toBe(EXIT.refused);
    const late = await run(
      ['--today', '2027-03-01', '--ledger', 'ledger', 'goal-plan', 'GOAL-0001'],
      { cwd, env: {}, stdout: () => undefined, stderr: () => undefined },
    );
    expect(late).toBe(EXIT.refused);
  });

  it('REQ-481 --count and --as shape the plan', async () => {
    const cwd = await copy();
    const out = await brain(cwd, [
      'goal-plan',
      'GOAL-0001',
      '--count',
      '2',
      '--as',
      'sam',
      '--json',
    ]);
    expect(out.code, out.stderr).toBe(0);
    const json = JSON.parse(out.stdout) as {
      plan: { owner: string; checker: string };
      checkpoints: { date: string }[];
    };
    expect(json.checkpoints.map((c) => c.date)).toEqual(['2027-01-14', '2027-02-26']);
    expect(json.plan.owner).toBe('sam');
    expect(json.plan.checker).not.toBe('sam');
  });
});

describe('brain status-page', () => {
  it('REQ-488 --project narrows, a non-project is refused, --as-of sets the date', async () => {
    const cwd = await copy();
    const ok = await brain(cwd, [
      'status-page',
      '--project',
      'WI-0007',
      '--as-of',
      '2026-12-05',
      '--out',
      'out/page.html',
    ]);
    expect(ok.code, ok.stderr).toBe(0);
    const html = await readFile(join(cwd, 'out/page.html'), 'utf8');
    expect(html).toContain('<dt>Project</dt><dd>WI-0007 only</dd>');
    expect(html).toContain('<dt>As of</dt><dd>2026-12-05</dd>');
    const bad = await brain(cwd, ['status-page', '--project', 'WI-0001', '--out', 'x.html']);
    expect(bad.code).toBe(EXIT.refused);
    expect(existsSync(join(cwd, 'x.html'))).toBe(false);
    expect((await brain(cwd, ['status-page', '--as-of', 'soon'])).code).toBe(EXIT.usage);
  });
});

describe('REQ-489 docs', () => {
  it('REQ-489 the guide, README, AGENTS.md and .gitignore describe the new commands', async () => {
    const read = (f: string) => readFile(join(repo, f), 'utf8');
    const agents = await read('AGENTS.md');
    expect(agents).toContain('brain goal-plan');
    expect(agents).toMatch(/never accepts? a milestone/i);
    const readme = await read('README.md');
    for (const text of ['`goal-plan`', '`status-page`', 'milestone', 'SPEC-0026']) {
      expect(readme).toContain(text);
    }
    const guide = await read('docs/guide/workspace.md');
    expect(guide).toContain('brain goal-plan');
    expect(guide).toContain('brain status-page');
    expect(await read('.gitignore')).toMatch(/^\/?status-page\/$/m);
  });
});
