import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkLedger,
  DIGEST_HEADINGS,
  loadLedger,
  recordFile,
  REVIEW_HEADINGS,
  stringifyRecord,
  type RecordType,
} from '@company-brain/ledger';
import { parse as parseYaml } from 'yaml';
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

async function brainOn(today: string, ...argv: string[]): Promise<Result> {
  let stdout = '';
  let stderr = '';
  const code = await run(['--today', today, ...argv], {
    cwd,
    env: {},
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
  });
  return { code, stdout, stderr };
}

const brain = (...argv: string[]): Promise<Result> => brainOn(TODAY, ...argv);

async function write(data: Record<string, unknown>, body = ''): Promise<void> {
  const file = join(root, recordFile(data.type as RecordType, data.id as string));
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, stringifyRecord(data, body));
}

/** Every task is risk_class standard with the other person as checker unless said otherwise. */
function wi(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const owner = (extra.owner as string | undefined) ?? 'ana';
  return {
    id,
    type: 'work_item',
    title: `Work ${id}`,
    owner,
    status: 'ready',
    kind: 'task',
    created: '2026-11-01',
    updated: '2026-11-01',
    next_action: 'do it',
    due: '2026-12-20',
    risk_class: 'standard',
    checker: owner === 'ana' ? 'ben' : 'ana',
    ...extra,
  };
}

/** The fixture ledger of the SPEC-0017 done test. */
async function seed(): Promise<void> {
  await mkdir(root, { recursive: true });
  await writeFile(
    join(root, 'config.yaml'),
    'owners:\n  - handle: ana\n    wip_cap: 1\n  - handle: ben\n    wip_cap: 3\ndefault_wip_cap: 3\n',
  );
  const project = { kind: 'project', exit: 'stop if nobody uses it', review_date: '2026-12-20' };
  await write(wi('WI-0001', { status: 'active', due: '2026-11-25', updated: '2026-11-28' }));
  await write(wi('WI-0002', { status: 'active', updated: '2026-11-23' }));
  await write(wi('WI-0003', { owner: 'ben', status: 'blocked', updated: '2026-11-20' }));
  await write(wi('WI-0004', { owner: 'ben', status: 'ready', updated: '2026-11-01' }));
  await write(wi('WI-0005', { owner: 'ben', status: 'active', updated: '2026-11-24' }));
  await write(wi('WI-0006', { owner: 'ben', status: 'active', updated: '2026-11-10', ...project }));
  await write(wi('WI-0007', { owner: 'ben', parent: 'WI-0006', updated: '2026-11-27' }));
  await write(
    wi('WI-0008', {
      owner: 'ben',
      status: 'blocked',
      updated: '2026-11-29',
      ...project,
      review_date: '2026-11-20',
    }),
  );
  await write(wi('WI-0009', { owner: 'ben', status: 'done', updated: TODAY, risk_class: 'low' }));
  await write(wi('WI-0010', { status: 'proposed', created: '2026-11-29', updated: '2026-11-29' }));
  await write(
    wi('WI-0011', { owner: 'ben', status: 'done', updated: '2026-11-26', risk_class: 'low' }),
    '## Verification 2026-11-26\n\nVerdict: pass\nVerified by: ana\n\nEvidence:\n\nChecked.\n',
  );
  await write(wi('WI-0012', { status: 'stopped', updated: '2026-11-18' }));
  await mkdir(join(root, 'proposals'), { recursive: true });
  await writeFile(
    join(root, 'proposals/WI-0001-1.md'),
    stringifyRecord(
      wi('WI-0001', { status: 'active', due: '2026-11-25', updated: '2026-11-26' }),
      '',
    ).replace('---\n', '---\n# proposed-by: helper agent\n'),
  );
}

/** A hash of every file under the ledger, keyed by its path relative to the ledger. */
async function hashes(dir = root): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const walk = async (d: string): Promise<void> => {
    for (const entry of await readdir(d, { withFileTypes: true })) {
      const path = join(d, entry.name);
      if (entry.isDirectory()) await walk(path);
      else
        out.set(
          relative(dir, path),
          createHash('sha256')
            .update(await readFile(path))
            .digest('hex'),
        );
    }
  };
  await walk(dir);
  return out;
}

function changed(before: Map<string, string>, after: Map<string, string>): string[] {
  const keys = new Set([...before.keys(), ...after.keys()]);
  return [...keys].filter((k) => before.get(k) !== after.get(k)).sort();
}

async function metricsLines(): Promise<string[]> {
  try {
    return (await readFile(join(root, 'metrics.jsonl'), 'utf8')).split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'brain-digest-'));
  root = join(cwd, 'ledger');
});
afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

describe('brain digest', () => {
  it('REQ-272 prints the nine sections in order, Proposals waiting first, and exits 0', async () => {
    await seed();
    const result = await brain('digest');
    expect(result.code).toBe(EXIT.ok);
    const lines = result.stdout.split('\n');
    expect(lines[0]).toBe(`Digest for ledger on ${TODAY}`);
    const heads = lines
      .filter((l) => /^[A-Z].* \(\d+\)$/.test(l))
      .map((l) => l.replace(/ \(\d+\)$/, ''));
    expect(heads).toEqual([...DIGEST_HEADINGS]);
    expect(result.stdout).toContain(`\n\nProposals waiting (2)\n`);
  });

  it('REQ-272 an empty ledger prints every section as empty', async () => {
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'config.yaml'), 'owners:\n  - handle: ana\n    wip_cap: 1\n');
    const result = await brain('digest');
    expect(result.code).toBe(EXIT.ok);
    for (const heading of DIGEST_HEADINGS.slice(0, 8))
      expect(result.stdout).toContain(`${heading} (0)\n  None.`);
    expect(result.stdout).toContain('Weekly review (0)\n  No review was ever held.');
  });

  it('REQ-272 an unknown handle is a usage error; a ledger that cannot load exits 1', async () => {
    await seed();
    const unknown = await brain('digest', '--person', 'zed');
    expect(unknown.code).toBe(EXIT.usage);
    expect(unknown.stderr).toContain('zed is not an owner');
    const missing = await brain('--ledger', 'nowhere', 'digest');
    expect(missing.code).toBe(EXIT.refused);
    // Problems found do not fail the digest.
    expect(checkLedger(await loadLedger(root), TODAY).length).toBeGreaterThan(0);
    expect((await brain('digest')).code).toBe(EXIT.ok);
  });

  it('REQ-273 --json prints the fixed key set with the right types', async () => {
    await seed();
    const json = JSON.parse((await brain('digest', '--json')).stdout) as Record<string, unknown>;
    expect(Object.keys(json)).toEqual([
      'date',
      'proposals',
      'problems',
      'late',
      'stalled',
      'outOfSync',
      'warnings',
      'wip',
      'closed',
      'review',
    ]);
    expect(json.date).toBe(TODAY);
    expect(Object.keys(json.proposals as object)).toEqual([
      'count',
      'oldestDays',
      'allOwners',
      'entries',
    ]);
    for (const key of ['problems', 'late', 'stalled', 'outOfSync', 'warnings', 'wip', 'closed'])
      expect(Array.isArray(json[key])).toBe(true);
    expect(json.review).toEqual({ overdue: true, prepared: [] });
    // Issues are printed as brain check --json prints them.
    const check = JSON.parse((await brain('check', '--json')).stdout) as {
      issues: unknown[];
      warnings: unknown[];
    };
    expect(json.problems).toEqual(check.issues);
    expect(json.warnings).toEqual(check.warnings);
    const filtered = JSON.parse((await brain('digest', '--json', '--person', 'ben')).stdout) as {
      person: string;
    };
    expect(filtered.person).toBe('ben');
  });

  it('REQ-274 writes nothing, with and without --json and --person', async () => {
    await seed();
    const before = await hashes();
    for (const args of [[], ['--json'], ['--person', 'ana'], ['--json', '--person', 'ben']])
      expect((await brain('digest', ...args)).code).toBe(EXIT.ok);
    expect(changed(before, await hashes())).toEqual([]);
  });
});

describe('brain review', () => {
  it('REQ-277 writes one valid prepared review and brain check still passes for it', async () => {
    await seed();
    const result = await brain('review', '--as', 'ana', '--successor', 'ben');
    expect(result.code).toBe(EXIT.ok);
    expect(result.stdout).toContain('Prepared REV-0001 (reviews/REV-0001.md)');
    const ledger = await loadLedger(root);
    const review = ledger.records.find((r) => r.id === 'REV-0001');
    expect(review?.data).toMatchObject({ status: 'prepared', owner: 'ana', successor: 'ben' });
    expect(checkLedger(ledger, TODAY).filter((i) => i.id === 'REV-0001')).toEqual([]);
  });

  it('REQ-277 the owner defaults like brain today, G1 applies, and --since is checked', async () => {
    await seed();
    expect((await brain('review', '--as', 'zed')).code).toBe(EXIT.usage);
    expect((await brain('review', '--since', '2026-12-01')).code).toBe(EXIT.usage);
    expect((await brain('review', '--since', 'soon')).code).toBe(EXIT.usage);
    const same = await brain('review', '--as', 'ana', '--successor', 'ana');
    expect(same.code).toBe(EXIT.refused);
    expect(same.stderr).toContain('successor ana is the owner');
    const ok = await brain('review', '--since', '2026-11-01', '--json');
    expect(ok.code).toBe(EXIT.ok);
    const text = await readFile(join(root, 'reviews/REV-0001.md'), 'utf8');
    expect(text).toContain('owner: ana');
    expect(text).toContain('Window: 2026-11-01 to 2026-11-30.');
    expect(text).toContain('WI-0012'); // stopped on 2026-11-18, inside the longer window
  });

  it('REQ-278 refuses a second review in the week and --force never touches the first', async () => {
    await seed();
    await brain('review', '--as', 'ana');
    const first = await readFile(join(root, 'reviews/REV-0001.md'));
    const before = await hashes();
    const again = await brainOn('2026-12-06', 'review', '--as', 'ben');
    expect(again.code).toBe(EXIT.refused);
    expect(again.stderr).toContain('REV-0001');
    expect(changed(before, await hashes())).toEqual([]);
    const forced = await brain('review', '--as', 'ana', '--force');
    expect(forced.code).toBe(EXIT.ok);
    expect(forced.stdout).toContain('REV-0002');
    expect(await readFile(join(root, 'reviews/REV-0001.md'))).toEqual(first);
  });

  it('REQ-279 one metrics line a week, counting a line from brain metrics --record', async () => {
    await seed();
    expect((await brainOn('2026-12-01', 'metrics', '--record')).code).toBe(EXIT.ok);
    const result = await brain('review', '--as', 'ana', '--json');
    expect(JSON.parse(result.stdout)).toMatchObject({
      metrics: 'skipped',
      metricsDate: '2026-12-01',
    });
    expect(await metricsLines()).toHaveLength(1);
    const next = await brainOn('2026-12-07', 'review', '--as', 'ana', '--json');
    expect(JSON.parse(next.stdout)).toMatchObject({ metrics: 'appended' });
    expect(await metricsLines()).toHaveLength(2);
    // brain metrics --record still appends every time.
    await brain('metrics', '--record');
    expect(await metricsLines()).toHaveLength(3);
  });

  it('REQ-279 when the record cannot be written, nothing is appended', async () => {
    await seed();
    const refused = await brain('review', '--as', 'ana', '--successor', 'ana');
    expect(refused.code).toBe(EXIT.refused);
    expect(await metricsLines()).toEqual([]);
  });

  it('REQ-279 a metrics line that is null, an array or not JSON is skipped, not fatal', async () => {
    await seed();
    await writeFile(
      join(root, 'metrics.jsonl'),
      'null\n[1,2]\nnot json\n{"date":"2026-11-23","work":{"open":"x"}}\n',
    );
    const result = await brain('review', '--as', 'ana', '--json');
    expect(result.stderr).toBe('');
    expect(result.code).toBe(EXIT.ok);
    expect(JSON.parse(result.stdout)).toMatchObject({ id: 'REV-0001', metrics: 'appended' });
    expect(await metricsLines()).toHaveLength(5);
    const text = await readFile(join(root, 'reviews/REV-0001.md'), 'utf8');
    expect(text).toContain('- Change since 2026-11-23: open unknown');
    expect(text).not.toMatch(/NaN/);
    expect((await brain('metrics', '--history', '--json')).code).toBe(EXIT.ok);
  });

  it('REQ-278 two runs started together write one review and one metrics line', async () => {
    await seed();
    const results = await Promise.all([
      brain('review', '--as', 'ana'),
      brain('review', '--as', 'ben'),
    ]);
    expect(results.map((r) => r.code).sort()).toEqual([EXIT.ok, EXIT.refused].sort());
    expect((await readdir(join(root, 'reviews'))).filter((f) => f.endsWith('.md'))).toEqual([
      'REV-0001.md',
    ]);
    expect(await metricsLines()).toHaveLength(1);
    expect((await readdir(root)).includes('.review.lock')).toBe(false);
  });

  it('REQ-278 a review lock left behind refuses and writes nothing', async () => {
    await seed();
    await writeFile(join(root, '.review.lock'), '2026-11-29\n');
    const before = await hashes();
    const result = await brain('review', '--as', 'ana');
    expect(result.code).toBe(EXIT.refused);
    expect(result.stderr).toContain('.review.lock');
    expect(changed(before, await hashes())).toEqual([]);
  });

  it('REQ-280 changes no other record, and its code imports no status changer', async () => {
    await seed();
    const before = await hashes();
    expect((await brain('review', '--as', 'ana')).code).toBe(EXIT.ok);
    expect(changed(before, await hashes())).toEqual(['metrics.jsonl', 'reviews/REV-0001.md']);
    const text = await readFile(join(root, 'reviews/REV-0001.md'), 'utf8');
    expect(text).not.toMatch(/^status: (held|accepted|approved|done|stopped)$/m);
    const forbidden = [
      'closeRecord',
      'stopRecord',
      'activateWorkItem',
      'approveProposal',
      'rejectProposal',
      'acceptProposed',
      'verifyRecord',
      'changeFact',
    ];
    const reviewSrc = await readFile(join(repoRoot, 'packages/ledger/src/review.ts'), 'utf8');
    const program = await readFile(join(repoRoot, 'packages/cli/src/program.ts'), 'utf8');
    const start = program.indexOf(".command('review')");
    const action = program.slice(start, program.indexOf('program\n', start));
    expect(start).toBeGreaterThan(-1);
    for (const name of forbidden) {
      expect(reviewSrc).not.toMatch(new RegExp(`\\b${name}\\b`));
      expect(action).not.toMatch(new RegExp(`\\b${name}\\b`));
    }
    expect(reviewSrc).not.toMatch(/status: 'held'/);
  });

  it('REQ-282 --json prints id, file, week and metrics', async () => {
    await seed();
    const json = JSON.parse((await brain('review', '--as', 'ana', '--json')).stdout) as object;
    expect(json).toEqual({
      id: 'REV-0001',
      file: 'reviews/REV-0001.md',
      week: '2026-11-30',
      metrics: 'appended',
    });
  });
});

describe('the sample schedule', () => {
  it('REQ-285 only reads: contents read, no push, commit, secrets, issue, curl or mail', async () => {
    const text = await readFile(join(repoRoot, 'examples/schedule/digest.yml'), 'utf8');
    const flow = parseYaml(text) as {
      on: Record<string, unknown>;
      permissions: Record<string, string>;
      jobs: Record<string, { steps: { run?: string; uses?: string }[] }>;
    };
    expect(flow.permissions).toEqual({ contents: 'read' });
    expect(Object.keys(flow.on).sort()).toEqual(['schedule', 'workflow_dispatch']);
    const steps = Object.values(flow.jobs).flatMap((j) => j.steps);
    expect(steps.some((s) => s.run?.includes('digest'))).toBe(true);
    expect(steps.some((s) => s.uses?.startsWith('actions/upload-artifact'))).toBe(true);
    expect(steps.some((s) => s.run?.includes('brain') && s.run.includes('review'))).toBe(false);
    for (const word of [
      'git push',
      'git commit',
      'secrets.',
      'issues:',
      'pull-requests:',
      'curl',
      'mail',
    ])
      expect(text).not.toContain(word);
    const readme = await readFile(join(repoRoot, 'examples/schedule/README.md'), 'utf8');
    expect(readme).toMatch(/sample to copy/);
    expect(readme).toMatch(/inactive where it sits/);
    // Nothing is added under .github/workflows.
    expect((await readdir(join(repoRoot, '.github/workflows'))).sort()).toEqual([
      'ci.yml',
      'codeql.yml',
      'dco.yml',
      'site.yml',
    ]);
  });
});

describe('words', () => {
  it('REQ-286 the guide and AGENTS.md describe both commands and who holds the review', async () => {
    for (const file of ['docs/guide/ledger-and-gates.md', 'AGENTS.md']) {
      const text = await readFile(join(repoRoot, file), 'utf8');
      for (const words of [
        'brain digest',
        'brain review',
        'prepared',
        'only reads',
        'never sets a review to `held`',
      ])
        expect(text).toContain(words);
      expect(text).not.toMatch(/[\u2013\u2014]/);
    }
    // The site renders the paragraph (built into a temporary folder, not site/docs).
    const out = join(cwd, 'site-docs');
    const built = spawnSync(
      process.execPath,
      [join(repoRoot, 'scripts/build-docs.mjs'), '--out', out],
      { encoding: 'utf8' },
    );
    expect(built.status).toBe(0);
    const page = await readFile(join(out, 'ledger-and-gates.html'), 'utf8');
    expect(page).toContain('The daily digest and the weekly review');
    expect(page).toContain('<code>brain digest</code>');
    expect(page).toContain('An agent never sets a review to <code>held</code>');
  });
});

describe('done test', () => {
  it('REQ-287 REQ-268 REQ-271 REQ-276 the fixture ledger and its five steps, with today fixed', async () => {
    await seed();
    // The digest, as text and as JSON.
    const text = (await brain('digest')).stdout;
    expect(text).toContain('Proposals waiting (2)\n  2 waiting, oldest 4 days');
    expect(text).toContain(
      'Late (1)\n  WI-0001 Work WI-0001 (owner ana, due 2026-11-25, 5 days late)',
    );
    expect(text).toMatch(
      /Stalled \(2\)\n {2}WI-0003 .*10 days ago\)\n {2}WI-0002 .*7 days ago\)\n/,
    );
    expect(text).toContain(
      'Work in progress against the cap (2)\n  ana 2 of 1, over cap\n  ben 2 of 3\n',
    );
    expect(text).toMatch(
      /Check problems \(\d+\)\n(?: {2}.*\n)*? {2}\[G3 WIP cap\] config\.yaml: ana has 2/,
    );
    expect(text).toMatch(/Date warnings \(1\)\n {2}\[exit clock\] WI-0008/);
    expect(text).toContain('Closed (1)\n  WI-0009 Work WI-0009 (done, owner ben, 2026-11-30)');
    expect(text).toContain('Weekly review (0)\n  No review was ever held.');
    const stalledSection = text.split('\nStalled (')[1]?.split('\n\n')[0] ?? '';
    for (const id of ['WI-0004', 'WI-0005', 'WI-0006']) expect(stalledSection).not.toContain(id);
    const json = JSON.parse((await brain('digest', '--json')).stdout) as {
      proposals: { count: number; oldestDays: number };
      late: { id: string; daysLate: number }[];
      stalled: { id: string; daysSince: number }[];
      wip: unknown[];
      warnings: { gate: string; id: string }[];
      closed: { id: string }[];
      problems: { gate: string }[];
    };
    expect(json.proposals).toMatchObject({ count: 2, oldestDays: 4 });
    expect(json.late.map((l) => [l.id, l.daysLate])).toEqual([['WI-0001', 5]]);
    expect(json.stalled.map((s) => [s.id, s.daysSince])).toEqual([
      ['WI-0003', 10],
      ['WI-0002', 7],
    ]);
    expect(json.wip).toEqual([
      { person: 'ana', active: 2, cap: 1, overCap: true },
      { person: 'ben', active: 2, cap: 3, overCap: false },
    ]);
    expect(json.problems.filter((p) => p.gate === 'G3')).toHaveLength(1);
    expect(json.warnings.map((w) => [w.gate, w.id])).toEqual([['clock', 'WI-0008']]);
    expect(json.closed.map((c) => c.id)).toEqual(['WI-0009']);

    // 1. The person filter.
    const ana = (await brain('digest', '--person', 'ana')).stdout;
    expect(ana.split('\n')[0]).toBe(`Digest for ledger on ${TODAY} for ana`);
    expect(ana).toContain('  WI-0001 Work WI-0001 (owner ana');
    expect(ana).toContain('  WI-0002 Work WI-0002 (owner ana');
    expect(ana).toContain('  ana 2 of 1, over cap');
    expect(ana).toContain('Proposals waiting (2)');
    for (const id of [
      'WI-0003',
      'WI-0004',
      'WI-0005',
      'WI-0006',
      'WI-0007',
      'WI-0008',
      'WI-0009',
      'WI-0011',
    ])
      expect(ana).not.toContain(id);
    expect(ana).not.toContain('ben');

    // 2. The first review.
    const before = await hashes();
    expect((await brain('review', '--as', 'ana', '--successor', 'ben')).code).toBe(EXIT.ok);
    expect(changed(before, await hashes())).toEqual(['metrics.jsonl', 'reviews/REV-0001.md']);
    const rev = await readFile(join(root, 'reviews/REV-0001.md'), 'utf8');
    expect(rev).toContain('status: prepared');
    expect(rev).toMatch(/closed:\n {2}- WI-0009\n {2}- WI-0011\n/);
    expect(rev.split('\n').filter((l) => l.startsWith('## '))).toEqual(
      REVIEW_HEADINGS.map((h, i) => `## ${String(i + 1)}. ${h}`),
    );
    const lowRisk = rev.split('## 6. ')[1]?.split('\n## ')[0] ?? '';
    expect(lowRisk).toContain('- WI-0009');
    expect(lowRisk).not.toContain('WI-0011');
    expect(rev).toContain('- Late: WI-0001');
    expect(rev).toContain('- Stalled: WI-0003');
    expect(rev).toContain('- ana 2 of 1, over cap');
    expect(rev).toContain('[exit clock] WI-0008');
    expect(await metricsLines()).toHaveLength(1);

    // 3. Refused in the same week.
    const mid = await hashes();
    const again = await brain('review', '--as', 'ana');
    expect(again.code).toBe(EXIT.refused);
    expect(again.stderr).toContain('REV-0001');
    expect(changed(mid, await hashes())).toEqual([]);

    // 4. --force writes a second record and no second metrics line.
    const first = await readFile(join(root, 'reviews/REV-0001.md'));
    expect((await brain('review', '--as', 'ana', '--force')).code).toBe(EXIT.ok);
    expect(await readFile(join(root, 'reviews/REV-0002.md'), 'utf8')).toContain('status: prepared');
    expect(await readFile(join(root, 'reviews/REV-0001.md'))).toEqual(first);
    expect(await metricsLines()).toHaveLength(1);

    // 5. The next week.
    expect((await brainOn('2026-12-07', 'review', '--as', 'ana')).code).toBe(EXIT.ok);
    expect(await readFile(join(root, 'reviews/REV-0003.md'), 'utf8')).toContain('date: 2026-12-07');
    expect(await metricsLines()).toHaveLength(2);
    const later = (await brainOn('2026-12-07', 'digest')).stdout;
    expect(later).toContain('Still prepared, not held: REV-0001, REV-0002, REV-0003.');
    expect(later).toContain('No review was ever held.');
  });

  it('REQ-274 REQ-287 brain digest exits 0 on ./ledger and on examples/demo/ledger and changes no file', async () => {
    for (const dir of ['ledger', 'examples/demo/ledger']) {
      const path = join(repoRoot, dir);
      const before = await hashes(path);
      const result = await brain('--ledger', path, 'digest');
      expect(result.code).toBe(EXIT.ok);
      expect(result.stdout).toMatch(/^Digest for /);
      expect(changed(before, await hashes(path))).toEqual([]);
    }
  });
});
