// Tests for brain render, brain scan and brain change --render (SPEC-0020, REQ-344 to REQ-348,
// REQ-351, REQ-354 to REQ-356). Each test copies the fixture to a temporary folder outside the repo.
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRecordText } from '@company-brain/ledger';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXIT, run } from '../src/index.js';

const fixture = fileURLToPath(new URL('./fixtures/render-scan/', import.meta.url));
let cwd: string;

async function brain(...argv: string[]) {
  let stdout = '';
  let stderr = '';
  const code = await run(['--today', '2026-11-30', '--ledger', 'ledger', ...argv], {
    cwd,
    env: {},
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
  });
  return { code, stdout, stderr };
}
const read = (path: string): Promise<string> => readFile(join(cwd, path), 'utf8');
const put = (path: string, text: string): Promise<void> => writeFile(join(cwd, path), text);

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

const changePrice = (...extra: string[]) =>
  brain(
    'change',
    'FACT-0001',
    '--title',
    'The trail camera costs $1,400',
    '--set',
    'value=$1,400',
    '--reason',
    'supplier price rise',
    ...extra,
  );

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'brain-render-cli-'));
  await cp(fixture, cwd, { recursive: true });
});
afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

describe('brain render (SPEC-0020)', () => {
  it('REQ-344 renders all, then one, with one line per surface', async () => {
    const all = await brain('render');
    expect(all.code).toBe(EXIT.ok);
    expect(all.stdout.trimEnd().split('\n')).toEqual([
      '  SURF-0001  written     templates/product-sheet.md -> docs/product-sheet.md',
      '  SURF-0002  written     templates/support-answer.md -> docs/support/price.md',
    ]);
    const one = await brain('render', 'SURF-0002');
    expect(one.code).toBe(EXIT.ok);
    expect(one.stdout.trim()).toBe(
      'SURF-0002  unchanged   templates/support-answer.md -> docs/support/price.md',
    );
  });

  it('REQ-344 a mixed result exits 1 and still renders the others', async () => {
    await put('ledger/templates/product-sheet.md', 'Bad {{FACT-0001.colour}}\n');
    const result = await brain('render');
    expect(result.code).toBe(EXIT.refused);
    expect(result.stdout).toMatch(
      /SURF-0001 {2}refused: \[render\] SURF-0001 \(surfaces\/SURF-0001\.md\): templates\/product-sheet\.md: line 1: /,
    );
    expect(result.stdout).toMatch(/SURF-0002 {2}written/);
    expect(await read('docs/support/price.md')).toContain('$1,200');
  });

  it('REQ-344 an id that is not an active rendered surface, and a ledger with none', async () => {
    const bad = await brain('render', 'FACT-0001');
    expect(bad.code).toBe(EXIT.refused);
    expect(bad.stderr).toContain('FACT-0001 is a fact, not a surface');
    const missing = await brain('render', 'SURF-0042');
    expect(missing.code).toBe(EXIT.refused);
    expect(missing.stderr).toContain('SURF-0042 not found');
    for (const id of ['SURF-0001', 'SURF-0002']) {
      const text = await read(`ledger/surfaces/${id}.md`);
      await put(
        `ledger/surfaces/${id}.md`,
        text.replace(/^template: .*\n/m, '').replace(/^output: .*\n/m, ''),
      );
    }
    const none = await brain('render');
    expect(none.code).toBe(EXIT.ok);
    expect(none.stdout).toContain('No rendered surface in ledger');
  });

  it('REQ-345 --check reports each state and changes no file', async () => {
    let before = await tree();
    const missing = await brain('render', '--check');
    expect(missing.code).toBe(EXIT.refused);
    expect(missing.stdout).toMatch(/SURF-0001 {2}out of date/);
    expect(await tree()).toEqual(before);
    await brain('render');
    before = await tree();
    const current = await brain('render', '--check');
    expect(current.code).toBe(EXIT.ok);
    expect(current.stdout).toMatch(/SURF-0001 {2}current/);
    expect(await tree()).toEqual(before);
    await put('docs/product-sheet.md', `${await read('docs/product-sheet.md')}edit\n`);
    before = await tree();
    const refused = await brain('render', '--check');
    expect(refused.code).toBe(EXIT.refused);
    expect(refused.stdout).toMatch(/SURF-0001 {2}refused: .*edited by hand/);
    expect(refused.stdout).toMatch(/SURF-0002 {2}current/);
    expect(await tree()).toEqual(before);
  });

  it('REQ-346 --json prints the surfaces and nothing else, with the same exit codes', async () => {
    const result = await brain('render', '--json');
    expect(result.code).toBe(EXIT.ok);
    const parsed = JSON.parse(result.stdout) as { surfaces: Record<string, unknown>[] };
    expect(Object.keys(parsed)).toEqual(['surfaces']);
    expect(parsed.surfaces[0]).toEqual({
      id: 'SURF-0001',
      template: 'product-sheet.md',
      output: 'docs/product-sheet.md',
      state: 'written',
      facts: [
        {
          id: 'FACT-0001',
          updated: '2026-11-01',
          fingerprint: expect.stringMatching(/^[0-9a-f]{16}$/) as unknown,
        },
      ],
    });
    await put('ledger/templates/support-answer.md', '{{FACT-0009}}');
    const check = await brain('render', '--check', '--json');
    expect(check.code).toBe(EXIT.refused);
    const states = (JSON.parse(check.stdout) as { surfaces: { state: string; reason?: string }[] })
      .surfaces;
    expect(states.map((s) => s.state)).toEqual(['current', 'refused']);
    expect(states[1]?.reason).toContain('FACT-0009 does not exist');
  });

  it('REQ-347 change --render renders the citing surfaces; plain change hints brain render', async () => {
    await brain('render', '--today', '2026-11-29');
    const plain = await changePrice();
    expect(plain.code).toBe(EXIT.ok);
    expect(plain.stdout).toContain('run "brain render SURF-0001"');
    const impact = await brain('impact', 'FACT-0001');
    expect(impact.stdout).toContain('run "brain render SURF-0002"');
    const json = JSON.parse((await brain('impact', 'FACT-0001', '--json')).stdout) as {
      surfaces: Record<string, unknown>[];
    };
    expect(json.surfaces[0]).toMatchObject({
      template: 'product-sheet.md',
      output: 'docs/product-sheet.md',
    });
    const flagged = await brain(
      'change',
      'FACT-0001',
      '--title',
      'The trail camera costs $1,500',
      '--set',
      'value=$1,500',
      '--reason',
      'again',
      '--render',
    );
    expect(flagged.code).toBe(EXIT.ok);
    expect(flagged.stdout).toMatch(/Rendered:\n {2}SURF-0001 {2}written/);
    expect(await read('docs/product-sheet.md')).toContain('$1,500');
    expect((await brain('check')).code).toBe(EXIT.ok);
  });

  it('REQ-347 a change after a render on the same day still fails G6 and names brain render', async () => {
    expect((await brain('render')).code).toBe(EXIT.ok);
    const change = await changePrice();
    expect(change.stdout).toMatch(/SURF-0001 {2}OUT OF SYNC.*run "brain render SURF-0001"/);
    const check = await brain('check');
    expect(check.code).toBe(EXIT.refused);
    expect(check.stderr).toMatch(/\[G6 in sync\] SURF-0001 .*run "brain render SURF-0001"/);
    expect((await brain('render', '--check')).code).toBe(EXIT.refused);
    expect((await brain('render')).code).toBe(EXIT.ok);
    expect((await brain('check')).code).toBe(EXIT.ok);
    expect(await read('docs/product-sheet.md')).toContain('$1,400');
  });

  it('REQ-329 --set value=... keeps the value exactly as typed', async () => {
    for (const typed of ['8.50', '1200.00', '010', '0x10', '1e3', '~', 'true', '{{x}}']) {
      const result = await brain(
        'change',
        'FACT-0001',
        '--title',
        `The trail camera costs ${typed}`,
        '--set',
        `value=${typed}`,
        '--reason',
        'test',
      );
      expect(result.code, result.stderr).toBe(EXIT.ok);
      const { data } = parseRecordText(await read('ledger/facts/FACT-0001.md')) as {
        data: { value?: unknown };
      };
      expect(data.value).toBe(typed);
    }
  });

  it('REQ-347 a refused render after change --render exits 1 and keeps the change', async () => {
    await put('ledger/templates/product-sheet.md', '{{FACT-0001.verified}}');
    const result = await changePrice('--render');
    expect(result.code).toBe(EXIT.refused);
    expect(result.stdout).toMatch(/SURF-0001 {2}refused/);
    expect(await read('ledger/facts/FACT-0001.md')).toContain(
      'title: The trail camera costs $1,400',
    );
  });

  it('REQ-348 an escape sequence in a fact is not printed', async () => {
    const fact = await read('ledger/facts/FACT-0001.md');
    await put(
      'ledger/facts/FACT-0001.md',
      fact.replace('title: The trail camera costs $1,200', 'title: "The camera \\e[31mred"'),
    );
    await put('ledger/templates/product-sheet.md', '{{FACT-0001}} {{FACT-0001.verified}}');
    const result = await brain('render');
    expect(result.stdout + result.stderr).not.toContain('\u001b');
    expect(result.stdout).toContain('[render] SURF-0001 (surfaces/SURF-0001.md)');
  });
});

describe('brain scan (SPEC-0020)', () => {
  it('REQ-354 prints file:line with fact, needle, date, current, kind and link, never the line', async () => {
    await brain('render', '--today', '2026-11-29');
    await changePrice();
    await put('site/faq.md', '# Questions\n\nThe camera is $1,200 with SECRET-TOKEN-XYZ.\n');
    const result = await brain('scan', 'site');
    expect(result.code).toBe(EXIT.refused);
    expect(result.stdout).toContain(
      'site/faq.md:3: FACT-0001 old value "$1,200" (changed 2026-11-30, now "$1,400") exact, unlinked',
    );
    expect(result.stdout).toContain(
      'site/pricing.txt:1: FACT-0001 old value "$1,200" (changed 2026-11-30, now "$1,400") normalised, unlinked',
    );
    expect(result.stdout).not.toContain('SECRET-TOKEN-XYZ');
    expect(result.stdout).toMatch(
      /Scanned site: 3 file\(s\) read, 0 skipped; 2 needle\(s\) used, 0 skipped; 2 match\(es\)\.$/m,
    );
  });

  it('REQ-354 a match in a rendered output is linked to its surface', async () => {
    await brain('render');
    await changePrice();
    const result = await brain('scan', 'docs');
    expect(result.code).toBe(EXIT.refused);
    expect(result.stdout).toMatch(/^docs\/product-sheet\.md:\d+: .* exact, SURF-0001$/m);
  });

  it('REQ-351 --ext replaces the list of file types', async () => {
    await changePrice();
    const md = await brain('scan', 'site', '--ext', 'md');
    expect(md.stdout).toContain('site/faq.md:3');
    expect(md.stdout).not.toContain('pricing.txt');
    expect(md.stdout).toContain('not a text type 1');
    expect((await brain('scan', 'site', '--ext', ',')).code).toBe(EXIT.usage);
  });

  it('REQ-355 exit codes: 0 clean, 1 on a match, 2 for a missing path or a bad option', async () => {
    const clean = await brain('scan', 'site');
    expect(clean.code).toBe(EXIT.ok);
    expect(clean.stdout).toContain('No old claim or value to look for');
    await changePrice();
    expect((await brain('scan', 'site/ok.md')).code).toBe(EXIT.ok);
    expect((await brain('scan', 'site')).code).toBe(EXIT.refused);
    expect((await brain('scan', 'nowhere')).code).toBe(EXIT.usage);
    expect((await brain('scan', 'site', '--since', 'soon')).code).toBe(EXIT.usage);
    expect((await brain('scan', 'site', '--fact', 'WI-0001')).code).toBe(EXIT.usage);
    // A fact that does not exist is a usage error, never a clean result.
    const typo = await brain('scan', 'site', '--fact', 'FACT-0999');
    expect(typo.code).toBe(EXIT.usage);
    expect(typo.stderr).toContain('FACT-0999 does not exist');
    expect((await brain('scan', 'site', '--fact', 'FACT-0001')).code).toBe(EXIT.refused);
    expect((await brain('scan', 'site', '--since', '2026-12-01')).code).toBe(EXIT.ok);
    expect((await brain('scan', 'site', '--since', '2026-11-30')).code).toBe(EXIT.refused);
  });

  it('REQ-355 an incomplete scan with no match exits 2', async () => {
    await changePrice();
    await mkdir(join(cwd, 'many'));
    for (let k = 0; k <= 5_000; k += 1) {
      await put(`many/f${String(k).padStart(5, '0')}.md`, 'nothing old here\n');
    }
    const result = await brain('scan', 'many', '--json');
    expect(result.code).toBe(EXIT.usage);
    const parsed = JSON.parse(result.stdout) as { incomplete: boolean; matches: unknown[] };
    expect(parsed.incomplete).toBe(true);
    expect(parsed.matches).toEqual([]);
    expect(result.stderr).toContain('a clean result cannot be claimed');
  }, 60_000);

  it('REQ-355 --json prints the scan shape', async () => {
    await changePrice();
    const result = await brain('scan', 'site', '--json');
    expect(result.code).toBe(EXIT.refused);
    const parsed = JSON.parse(result.stdout) as Record<string, unknown>;
    expect(Object.keys(parsed)).toEqual([
      'root',
      'needles',
      'skipped',
      'files',
      'matches',
      'incomplete',
    ]);
    expect(parsed.root).toBe('site');
    expect(parsed.files).toEqual({ read: 3, skipped: {} });
    expect(parsed.incomplete).toBe(false);
    expect((parsed.matches as unknown[])[0]).toEqual({
      file: 'site/faq.md',
      line: 3,
      fact: 'FACT-0001',
      kind: 'value',
      needle: '$1,200',
      match: 'exact',
      linked: null,
    });
  });

  it('REQ-356 a scan through the CLI changes no file under the path or the ledger', async () => {
    await changePrice();
    const before = await tree();
    expect((await brain('scan', '.')).code).toBe(EXIT.refused);
    expect(await tree()).toEqual(before);
  });
});
