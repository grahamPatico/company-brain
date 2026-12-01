// The done test of SPEC-0020 (REQ-359), through the CLI on a temporary copy of the fixture in
// test/fixtures/render-scan, with today fixed at 2026-11-30 for every step. The render and the
// change fall on the same day; G6 still sees the change through the fact fingerprints the render
// records (REQ-332).
import { cp, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { run } from '../src/index.js';

const fixture = fileURLToPath(new URL('./fixtures/render-scan/', import.meta.url));
let cwd: string;

async function brain(today: string, ...argv: string[]) {
  let stdout = '';
  let stderr = '';
  const code = await run(['--today', today, '--ledger', 'ledger', ...argv], {
    cwd,
    env: {},
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
  });
  return { code, stdout, stderr };
}
const at = (...argv: string[]) => brain('2026-11-30', ...argv);
const read = (path: string): Promise<string> => readFile(join(cwd, path), 'utf8');

async function tree(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (rel: string): Promise<void> => {
    for (const entry of await readdir(join(cwd, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(path);
      else out[path] = `${await read(path)}|${String((await stat(join(cwd, path))).mtimeMs)}`;
    }
  };
  await walk('');
  return out;
}

beforeAll(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'brain-render-done-'));
  await cp(fixture, cwd, { recursive: true });
});
afterAll(async () => {
  await rm(cwd, { recursive: true, force: true });
});

describe('SPEC-0020 done test', () => {
  it('REQ-359 render, change the price, render again, then scan for the old price', async () => {
    // 1. brain render writes both outputs holding $1,200; --check and check pass.
    const first = await at('render');
    expect(first.code, first.stderr).toBe(0);
    expect(first.stdout).toMatch(/SURF-0001 {2}written/);
    expect(first.stdout).toMatch(/SURF-0002 {2}written/);
    expect(await read('docs/product-sheet.md')).toContain('$1,200');
    expect(await read('docs/support/price.md')).toContain('The trail camera costs $1,200.');
    expect((await at('render', '--check')).code).toBe(0);
    expect((await at('check')).code).toBe(0);

    // 2. brain change lists both surfaces with brain render as the next step; G6 and --check fail.
    const change = await at(
      'change',
      'FACT-0001',
      '--title',
      'The trail camera costs $1,400',
      '--set',
      'value=$1,400',
      '--reason',
      'supplier price rise',
    );
    expect(change.code, change.stderr).toBe(0);
    expect(change.stdout).toMatch(/SURF-0001 {2}OUT OF SYNC.*run "brain render SURF-0001"/);
    expect(change.stdout).toMatch(/SURF-0002 {2}OUT OF SYNC.*run "brain render SURF-0002"/);
    const failing = await at('check');
    expect(failing.code).toBe(1);
    expect(failing.stderr).toMatch(/\[G6 in sync\] SURF-0001 .*run "brain render SURF-0001"/);
    expect(failing.stderr).toMatch(/\[G6 in sync\] SURF-0002 .*run "brain render SURF-0002"/);
    expect((await at('render', '--check')).code).toBe(1);
    // The fixture is verified 2026-11-01, so on 2026-11-30 SURF-0001 has no freshness warning yet.
    // Read the warning on a later day, before and after the render: a render must not move it.
    const later = (...argv: string[]) => brain('2027-01-15', ...argv);
    const freshBefore = (await later('check', '--json')).stdout;

    // 3. brain render rewrites both with $1,400, sets rendered and leaves verified.
    const second = await at('render');
    expect(second.code, second.stderr).toBe(0);
    for (const out of ['docs/product-sheet.md', 'docs/support/price.md']) {
      const text = await read(out);
      expect(text).toContain('$1,400');
      expect(text).not.toContain('$1,200');
    }
    for (const id of ['SURF-0001', 'SURF-0002']) {
      const record = await read(`ledger/surfaces/${id}.md`);
      expect(record).toMatch(/^rendered: 2026-11-30$/m);
      expect(record).toMatch(/^verified: 2026-11-01$/m);
    }
    expect((await at('check')).code).toBe(0);
    expect((await at('render', '--check')).code).toBe(0);
    const freshAfter = (await later('check', '--json')).stdout;
    const surfWarnings = (json: string) =>
      (JSON.parse(json) as { warnings: { id?: string; message: string }[] }).warnings.filter(
        (w) => w.id === 'SURF-0001',
      );
    const warned = surfWarnings(freshBefore);
    expect(warned).toHaveLength(1);
    expect(warned[0]?.message).toContain('last verified on 2026-11-01');
    expect(surfWarnings(freshAfter)).toEqual(surfWarnings(freshBefore));

    // 4. brain scan site exits 1 and reports the two unlinked files, and changes nothing.
    const before = await tree();
    const scan = await at('scan', 'site');
    expect(scan.code).toBe(1);
    const lines = scan.stdout.split('\n');
    expect(lines).toContainEqual(
      expect.stringMatching(/^site\/faq\.md:3: FACT-0001 old .* exact, unlinked$/),
    );
    expect(lines).toContainEqual(
      expect.stringMatching(/^site\/pricing\.txt:1: FACT-0001 old .* normalised, unlinked$/),
    );
    expect(scan.stdout).not.toContain('site/ok.md');
    expect(await tree()).toEqual(before);
  });
});
