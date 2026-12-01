import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { workspaceState } from '@company-brain/app';
import {
  checkLedger,
  checkWarnings,
  contextBrief,
  formatIssue,
  loadLedger,
  recordFile,
  stringifyRecord,
  type RecordType,
} from '@company-brain/ledger';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXIT, run } from '../src/index.js';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const TODAY = '2026-11-30';

let cwd: string;
let root: string;

interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

async function brain(...argv: string[]): Promise<Result> {
  let stdout = '';
  let stderr = '';
  const code = await run(['--today', TODAY, ...argv], {
    cwd,
    env: {},
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
  });
  return { code, stdout, stderr };
}

async function write(data: Record<string, unknown>): Promise<void> {
  const file = join(root, recordFile(data.type as RecordType, data.id as string));
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, stringifyRecord(data, ''));
}

const base = { owner: 'alice', created: '2026-11-01', updated: '2026-11-01' };

function work(id: string, extra: Record<string, unknown>): Record<string, unknown> {
  return {
    id,
    type: 'work_item',
    title: `Work ${id}`,
    status: 'ready',
    kind: 'task',
    next_action: 'start it',
    due: '2026-12-20',
    risk_class: 'standard',
    checker: 'bob',
    ...base,
    ...extra,
  };
}

function step(id: string, created: string, extra: Record<string, unknown> = {}) {
  return work(id, {
    parent: 'WI-0001',
    spec: 'SPEC-0001',
    estimate_minutes: 30,
    done_test: 'a test passes',
    created,
    updated: created,
    ...extra,
  });
}

function fact(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    type: 'fact',
    title: `Claim ${id}`,
    status: 'current',
    source: 'a test',
    source_date: '2026-01-01',
    grade: 'tested',
    ...base,
    updated: '2026-10-01',
    ...extra,
  };
}

/** The three fixtures of the SPEC-0016 done test. */
async function seedFixtures(): Promise<void> {
  await mkdir(root, { recursive: true });
  await writeFile(
    join(root, 'config.yaml'),
    'owners:\n  - handle: alice\n    wip_cap: 3\n  - handle: bob\n    wip_cap: 3\ndefault_wip_cap: 3\n',
  );
  await write(
    work('WI-0001', {
      kind: 'project',
      status: 'active',
      spec: 'SPEC-0001',
      exit: 'stop if nobody uses it by March',
      review_date: '2026-11-20',
    }),
  );
  await write({
    id: 'SPEC-0001',
    type: 'spec',
    title: 'The plan',
    status: 'approved',
    work_item: 'WI-0001',
    approved_on: '2026-11-10',
    in_order_to: 'learn',
    done_test: 'it works',
    ...base,
  });
  await write(step('WI-0002', '2026-11-08'));
  await write(step('WI-0003', '2026-11-15', { scope_decision: 'DEC-0001' }));
  await write(step('WI-0004', '2026-11-15'));
  await write({
    id: 'DEC-0001',
    type: 'decision',
    title: 'Add step three',
    status: 'accepted',
    decided_by: 'alice',
    date: '2026-11-15',
    ...base,
  });
  await write(fact('FACT-0001', { subject: 'price' }));
  await write(fact('FACT-0002'));
}

const EXPECTED = [
  ['fresh', 'FACT-0001', '[freshness] FACT-0001'],
  ['clock', 'WI-0001', '[exit clock] WI-0001'],
  ['scope', 'WI-0004', '[scope lock] WI-0004'],
] as const;

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'brain-fresh-'));
  root = join(cwd, 'ledger');
});
afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

describe('brain check with date warnings', () => {
  it('REQ-262 prints warnings on standard error after the OK line count and exits 0', async () => {
    await seedFixtures();
    const result = await brain('check');
    expect(result.code).toBe(EXIT.ok);
    expect(result.stdout).toBe(
      'OK: 8 records in ledger pass schema, links and gates G1 to G6. 3 warning(s).\n',
    );
    const lines = result.stderr.split('\n').filter(Boolean);
    expect(lines).toHaveLength(3);
    expect(lines.every((l) => l.startsWith('warning: ['))).toBe(true);
  });

  it('REQ-262 exits 1 with --strict, and problems still exit 1 before the warnings', async () => {
    await seedFixtures();
    const strict = await brain('check', '--strict');
    expect(strict.code).toBe(EXIT.refused);
    expect(strict.stderr).toContain('--strict: 3 warning(s) in ledger');
    await write(work('WI-0009', { status: 'active' }));
    const failed = await brain('check');
    expect(failed.code).toBe(EXIT.refused);
    const lines = failed.stderr.split('\n').filter(Boolean);
    expect(lines[0]).toMatch(/^\[G2 spec first\] WI-0009/);
    expect(lines.slice(1, 4).every((l) => l.startsWith('warning: '))).toBe(true);
    expect(lines.at(-1)).toBe('1 problem(s) and 3 warning(s) in ledger');
  });

  it('REQ-262 the command description says warnings exit 0 unless --strict', async () => {
    const help = await brain('check', '--help');
    expect(help.stdout).toContain('--strict');
    expect(help.stdout).toMatch(/warnings/i);
  });

  it('REQ-263 --json prints ok, records, issues and warnings', async () => {
    await seedFixtures();
    const plain = JSON.parse((await brain('check', '--json')).stdout) as {
      ok: boolean;
      records: number;
      issues: unknown[];
      warnings: { level: string; gate: string; id: string }[];
    };
    expect(plain.ok).toBe(true);
    expect(plain.records).toBe(8);
    expect(plain.issues).toEqual([]);
    expect(plain.warnings.map((w) => [w.gate, w.id, w.level])).toEqual(
      EXPECTED.map(([g, id]) => [g, id, 'warning']),
    );
    const strict = await brain('check', '--json', '--strict');
    expect(strict.code).toBe(EXIT.refused);
    expect((JSON.parse(strict.stdout) as { ok: boolean }).ok).toBe(false);
  });

  it('REQ-256 brain verify accepts a fact id and leaves updated alone', async () => {
    await seedFixtures();
    const result = await brain('verify', 'FACT-0001', '--note', 'price list checked');
    expect(result.code).toBe(EXIT.ok);
    expect(result.stdout).toContain('Verified FACT-0001');
    const text = await readFile(join(root, 'facts/FACT-0001.md'), 'utf8');
    expect(text).toContain('verified: 2026-11-30');
    expect(text).toContain('updated: 2026-10-01');
    const after = await brain('check', '--json');
    const warnings = (JSON.parse(after.stdout) as { warnings: { id: string }[] }).warnings;
    expect(warnings.map((w) => w.id)).toEqual(['WI-0001', 'WI-0004']);
  });
});

describe('done test', () => {
  it('REQ-267 REQ-251 the three fixtures give exactly three warnings in all five places', async () => {
    await seedFixtures();
    const ledger = await loadLedger(root);
    expect(checkLedger(ledger, TODAY)).toEqual([]);

    // 1. checkWarnings
    const warnings = checkWarnings(ledger, TODAY);
    expect(warnings.map((w) => [w.gate, w.id])).toEqual(EXPECTED.map(([g, id]) => [g, id]));
    expect(warnings[0]?.message).toContain('60 days ago, over its limit of 30 days');
    expect(warnings[1]?.message).toContain('10 days overdue');

    // 2. brain check text, exit 0, and exit 1 under --strict
    const text = await brain('check');
    expect(text.code).toBe(EXIT.ok);
    expect(text.stderr.split('\n').filter(Boolean)).toEqual(
      warnings.map((w) => `warning: ${formatIssue(w)}`),
    );
    expect((await brain('check', '--strict')).code).toBe(EXIT.refused);

    // 3. brain check --json
    const json = JSON.parse((await brain('check', '--json')).stdout) as { warnings: unknown[] };
    expect(json.warnings).toEqual(warnings);

    // 4. contextBrief (also ledger://context and /context.md)
    const brief = contextBrief(ledger, TODAY);
    const briefLines = brief.split('\n').filter((l) => l.startsWith('- warning: '));
    expect(briefLines).toEqual(warnings.map((w) => `- warning: ${formatIssue(w)}`));

    // 5. the workspace state
    const state = workspaceState(ledger, 'alice', TODAY) as {
      warnings: { id: string; gate: string; text: string }[];
      issues: unknown[];
    };
    expect(state.issues).toEqual([]);
    expect(state.warnings).toEqual(
      warnings.map((w) => ({ id: w.id, gate: w.gate, text: formatIssue(w) })),
    );
    for (const [, id, label] of EXPECTED) {
      expect(state.warnings.some((w) => w.id === id && w.text.startsWith(label))).toBe(true);
    }
  });

  it('REQ-266 REQ-267 brain check exits 0 on ./ledger and on examples/demo/ledger', async () => {
    for (const dir of ['ledger', 'examples/demo/ledger']) {
      const result = await brain('--ledger', join(repoRoot, dir), 'check');
      expect(result.code).toBe(EXIT.ok);
      expect(result.stdout).toMatch(/^OK: /);
      expect(
        result.stderr
          .split('\n')
          .filter(Boolean)
          .every((l) => l.startsWith('warning: ')),
      ).toBe(true);
    }
  });

  it('REQ-266 pnpm check:ledger stays without --strict', async () => {
    const pkg = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts['check:ledger']).toBe('node packages/cli/dist/bin.js check --ledger ledger');
    expect(pkg.scripts['check:ledger']).not.toContain('--strict');
  });

  it('REQ-266 the guide and AGENTS.md describe the three checks and how to clear each', async () => {
    for (const file of ['docs/guide/ledger-and-gates.md', 'AGENTS.md']) {
      const text = await readFile(join(repoRoot, file), 'utf8');
      for (const words of ['freshness', 'exit clock', 'scope lock', '--strict', 'brain verify'])
        expect(text).toContain(words);
      expect(text).not.toMatch(/[\u2013\u2014]/);
    }
  });
});
