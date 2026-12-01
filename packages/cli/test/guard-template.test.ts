// The sample workflow and the docs of SPEC-0018 (REQ-300, REQ-303, REQ-304).
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { loadLedger, checkerMode } from '@company-brain/ledger';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const read = (file: string): Promise<string> => readFile(join(repoRoot, file), 'utf8');

interface Workflow {
  on: Record<string, unknown>;
  permissions: unknown;
  jobs: Record<string, { steps: { run?: string; with?: Record<string, unknown> }[] }>;
}

describe('the sample guard workflow (REQ-300)', () => {
  it('REQ-300 runs on pull_request_target only, reads only and runs the guard', async () => {
    const text = await read('examples/guard/guard.yml');
    const flow = parse(text) as Workflow;
    expect(Object.keys(flow.on)).toEqual(['pull_request_target']);
    expect(flow.permissions).toEqual({ contents: 'read' });
    const steps = Object.values(flow.jobs).flatMap((job) => job.steps);
    const guard = steps.find((s) => s.run?.includes(' guard '));
    expect(guard?.run).toMatch(/--base "\$BASE_SHA"/);
    expect(guard?.run).toMatch(/--head "\$HEAD_SHA"/);
    expect(guard?.run).toMatch(/--actor "\$PR_AUTHOR"/);
    for (const banned of [
      'git push',
      'git commit',
      'secrets.',
      'issues:',
      'pull-requests:',
      'curl',
      'mail',
    ]) {
      expect(text).not.toContain(banned);
    }
    for (const step of steps) {
      if (step.run !== undefined) expect(step.run).not.toContain('${{');
    }
    const checkout = steps.find((s) => s.with?.['persist-credentials'] !== undefined);
    expect(checkout?.with?.['persist-credentials']).toBe(false);
  });

  it('REQ-300 the README says what the sample is and what it is not', async () => {
    const text = await read('examples/guard/README.md');
    for (const words of [
      'sample to copy',
      'inactive where it sits',
      'required check',
      'only reports',
    ]) {
      expect(text).toContain(words);
    }
  });

  it('REQ-300 nothing is added under .github/: no workflow runs the guard', async () => {
    const dir = join(repoRoot, '.github/workflows');
    if (!existsSync(dir)) return;
    for (const name of await readdir(dir)) {
      const text = await readFile(join(dir, name), 'utf8');
      expect(text).not.toMatch(/\bguard --base\b/);
      expect(text).not.toContain('Ledger guard');
    }
  });
});

describe('this repository is unchanged by the build (REQ-303)', () => {
  it('REQ-303 checker mode stays off in ./ledger and the demo ledger, and DEC-0012 stays proposed', async () => {
    for (const dir of ['ledger', 'examples/demo/ledger']) {
      const ledger = await loadLedger(join(repoRoot, dir));
      expect(ledger.config?.checker_mode).toBeUndefined();
      expect(ledger.config?.guard).toBeUndefined();
      expect(checkerMode(ledger).on).toBe(false);
      expect(
        ledger.records.some((r) => r.data.type === 'work_item' && r.data.checker === 'proof'),
      ).toBe(false);
    }
    const dec = await read('ledger/decisions/DEC-0012.md');
    expect(dec).toMatch(/^status: proposed$/m);
    expect(dec).not.toContain('gate_change');
    expect(await read('ledger/work/WI-0027.md')).toMatch(/^status: proposed$/m);
    expect(await read('ledger/specs/SPEC-0018.md')).toMatch(/^status: draft$/m);
  });
});

describe('the docs (REQ-304)', () => {
  it('REQ-304 the guide, AGENTS.md and README.md each describe checker mode and the guard', async () => {
    for (const file of ['docs/guide/ledger-and-gates.md', 'AGENTS.md', 'README.md']) {
      const text = await read(file);
      expect(text, file).toContain('a speed bump, not a lock');
      expect(text, file).toMatch(/only an accepted decision/i);
      expect(text, file).toMatch(/a person still closes/i);
      expect(text, file).toContain('brain guard --base');
    }
    const agents = await read('AGENTS.md');
    expect(agents).toContain('Run `brain guard --base <main>` before you hand work back');
    expect(agents).toContain('Never edit `checker_mode` or `guard`');
    expect(agents).toContain("never change a decision's status");
  });
});
