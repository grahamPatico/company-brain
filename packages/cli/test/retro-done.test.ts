// The done test of SPEC-0021 (REQ-384), through the CLI on a temporary copy of the fixture in
// test/fixtures/retro, with today fixed at 2026-12-01 for every step.
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkLedger,
  listProposals,
  loadLedger,
  rejectProposed,
  reviewPage,
  stringifyRecord,
} from '@company-brain/ledger';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { run } from '../src/index.js';

const fixture = fileURLToPath(new URL('./fixtures/retro/', import.meta.url));
const TODAY = '2026-12-01';
let cwd: string;
let root: string;

async function brain(...argv: string[]) {
  let stdout = '';
  let stderr = '';
  const code = await run(['--today', TODAY, '--ledger', 'ledger', ...argv], {
    cwd,
    env: {},
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
  });
  return { code, stdout, stderr };
}

/** Every file under the ledger with the SHA-256 of its text. */
async function hashes(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (rel: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(path);
      else {
        const text = await readFile(join(root, path));
        out[path] = createHash('sha256').update(text).digest('hex');
      }
    }
  };
  await walk('');
  return out;
}

const added = (before: Record<string, string>, after: Record<string, string>): string[] =>
  Object.keys(after)
    .filter((k) => !(k in before))
    .sort();

beforeAll(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'brain-retro-done-'));
  await cp(fixture, cwd, { recursive: true });
  root = join(cwd, 'ledger');
});

afterAll(async () => {
  await rm(cwd, { recursive: true, force: true });
});

describe('REQ-384 the SPEC-0021 done test', () => {
  let first: Record<string, string>;
  let written: string[] = [];

  it('REQ-384 step 1: a dry run prints two would propose lines and one skipped line, and changes no file', async () => {
    first = await hashes();
    const r = await brain('retro', '--dry-run');
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout.match(/^ {2}would propose /gm)).toHaveLength(2);
    expect(r.stdout).toMatch(
      /would propose {2}repeat {2}repeat:MISS-0001 {2}evidence MISS-0001, MISS-0002/,
    );
    expect(r.stdout).toMatch(/would propose {2}sent-back {2}sent-back:WI-0001 .*WI-0004/);
    expect(r.stdout).toMatch(
      /rejected as WI-0005, no new evidence {2}no-check {2}no-check:MISS-0003/,
    );
    expect(await hashes()).toEqual(first);
  });

  it('REQ-384 step 2: a run writes exactly two proposed work items and changes nothing else', async () => {
    const r = await brain('retro');
    expect(r.code, r.stderr).toBe(0);
    const after = await hashes();
    written = added(first, after);
    expect(written).toEqual(['work/WI-0006.md', 'work/WI-0007.md']);
    for (const [path, hash] of Object.entries(first)) expect(after[path], path).toBe(hash);
    const ledger = await loadLedger(root);
    const keys: string[] = [];
    for (const file of written) {
      const id = file.slice('work/'.length, -'.md'.length);
      const record = ledger.records.find((x) => x.id === id);
      expect(record?.data.status).toBe('proposed');
      const key = /^Retro-key: (.+)$/m.exec(record?.body ?? '')?.[1];
      expect(record?.body).toMatch(/^Evidence: .+$/m);
      keys.push(key ?? '');
    }
    expect(keys.sort()).toEqual(['repeat:MISS-0001', 'sent-back:WI-0001']);
    expect(r.stdout).toMatch(/proposed WI-0006 {2}repeat/);
    expect(r.stdout).toMatch(/proposed WI-0007 {2}sent-back/);
    expect(checkLedger(ledger, TODAY)).toEqual([]);
    expect((await brain('check')).code).toBe(0);
  });

  it('REQ-384 step 3: a second run writes nothing and names both as already proposed', async () => {
    const before = await hashes();
    const r = await brain('retro');
    expect(r.code, r.stderr).toBe(0);
    expect(await hashes()).toEqual(before);
    expect(r.stdout).toMatch(/already proposed as WI-0006 {2}repeat/);
    expect(r.stdout).toMatch(/already proposed as WI-0007 {2}sent-back/);
    expect(r.stdout).toMatch(/Wrote 0 proposals/);
  });

  it('REQ-384 step 4: the inbox and the review page list both, with their evidence', async () => {
    const r = await brain('proposals', '--in-place');
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/WI-0006 +Retro: put the fix for MISS-0001/);
    expect(r.stdout).toMatch(/WI-0007 +Retro: WI-0001 failed verification 2 times/);
    const shown = await brain('proposal', 'WI-0006');
    expect(shown.code).toBe(0);
    expect(shown.stdout).toMatch(/Retro-key: repeat:MISS-0001/);
    const ledger = await loadLedger(root);
    const page = reviewPage(ledger, await listProposals(ledger, TODAY), [], TODAY, {
      owner: 'ana',
    });
    const item8 = page.body.slice(page.body.indexOf('## 8.'), page.body.indexOf('## 9.'));
    expect(item8).toContain(
      'Retro: WI-0006 Retro: put the fix for MISS-0001 where it runs (repeated 2 times) (repeat:MISS-0001; evidence MISS-0001, MISS-0002)',
    );
    expect(item8).toContain('(sent-back:WI-0001; evidence WI-0001@2026-11-24, WI-0001@2026-11-27)');
  });

  it('REQ-384 step 5: new evidence on a live proposal writes nothing; after a rejection it is proposed again', async () => {
    const miss = {
      id: 'MISS-0006',
      type: 'miss',
      title: 'Miss MISS-0006',
      owner: 'ana',
      status: 'open',
      created: TODAY,
      updated: TODAY,
      what_happened: 'It happened a third time',
      repeat_of: 'MISS-0002',
    };
    await writeFile(join(root, 'misses/MISS-0006.md'), stringifyRecord(miss, ''));
    const before = await hashes();
    const live = await brain('retro');
    expect(live.code, live.stderr).toBe(0);
    expect(await hashes()).toEqual(before);
    expect(live.stdout).toMatch(/already proposed as WI-0006/);

    await rejectProposed(root, 'WI-0006', 'ben', 'try again with the third miss', {
      today: TODAY,
    });
    const again = await brain('retro');
    expect(again.code, again.stderr).toBe(0);
    expect(again.stdout).toMatch(/proposed WI-0008 {2}repeat .*MISS-0006 \(after WI-0006/);
    const text = await readFile(join(root, 'work/WI-0008.md'), 'utf8');
    expect(text).toMatch(/^Evidence: MISS-0001, MISS-0002, MISS-0006$/m);
    expect(text).toContain('WI-0006');
  });

  it('REQ-384 step 6: --json prints the keys of REQ-374 and the windowed repeat rate as counts', async () => {
    // The step 3 ledger: copy the fixture again and run once.
    const other = await mkdtemp(join(tmpdir(), 'brain-retro-json-'));
    try {
      await cp(fixture, other, { recursive: true });
      const at = async (...argv: string[]) => {
        let stdout = '';
        const code = await run(['--today', TODAY, '--ledger', 'ledger', ...argv], {
          cwd: other,
          env: {},
          stdout: (t) => (stdout += t),
          stderr: () => undefined,
        });
        return { code, stdout };
      };
      expect((await at('retro')).code).toBe(0);
      const r = await at('retro', '--json');
      expect(r.code).toBe(0);
      const json = JSON.parse(r.stdout) as Record<string, unknown>;
      expect(Object.keys(json).sort()).toEqual(
        [
          'belowThreshold',
          'counts',
          'dryRun',
          'findings',
          'gatesNote',
          'loadProblems',
          'repeatRate',
          'since',
          'today',
          'unreadable',
          'written',
        ].sort(),
      );
      const rate = json.repeatRate as Record<string, Record<string, unknown>>;
      expect(Object.keys(rate).sort()).toEqual(['allTime', 'last28', 'prior28']);
      // The fixture holds four misses created from 2026-11-04 to 2026-12-01 (MISS-0001, 0002,
      // 0003 and 0005), one of which repeats: step 6 of the spec, "1 repeat of 4".
      expect(rate.last28).toMatchObject({ from: '2026-11-04', to: TODAY, repeats: 1, misses: 4 });
      expect(rate.prior28).toMatchObject({ repeats: 0, misses: 0 });
      expect(json.written).toBe(0);
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });
});
