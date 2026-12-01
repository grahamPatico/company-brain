// Tests for SPEC-0020 records, templates, output files and renderSurface (REQ-329 to REQ-343,
// REQ-348, REQ-357, REQ-358). Every test works in its own temporary folder outside the repo.
import {
  chmod,
  mkdir,
  mkdtemp,
  open,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify } from 'yaml';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  changeFact,
  checkInSync,
  factFingerprint,
  checkLedger,
  checkWarnings,
  composeOutput,
  escapeFactText,
  formatIssue,
  impactOf,
  loadLedger,
  parseTemplate,
  readMarker,
  recordFile,
  renderSurface,
  renderSurfaces,
  requireSameTrail,
  staleCites,
  stringifyRecord,
  timeline,
  TRAIL_HEADINGS,
  updateRecord,
  recordDigest,
  validateRecordData,
  RenderError,
  type Fact,
  type RecordType,
  type Surface,
  type LedgerRecord,
} from '../src/index.js';

/** The bytes and modified time of one file, read through one handle so both describe the same file. */
async function snapshot(path: string): Promise<{ bytes: Buffer; mtimeMs: number }> {
  const handle = await open(path, 'r');
  try {
    return { bytes: await handle.readFile(), mtimeMs: (await handle.stat()).mtimeMs };
  } finally {
    await handle.close();
  }
}

const TODAY = '2026-11-30';

/** A copy of a record without some fields. */
function omit(data: Record<string, unknown>, ...keys: string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(data).filter(([k]) => !keys.includes(k)));
}
let base: string;
let root: string;

async function writeRaw(file: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), text);
}
async function write(data: Record<string, unknown>, body = ''): Promise<void> {
  await writeRaw(
    recordFile(data.type as RecordType, data.id as string),
    stringifyRecord(data, body),
  );
}
const read = (file: string): Promise<string> => readFile(join(root, file), 'utf8');
const readOut = (file: string): Promise<string> => readFile(join(base, file), 'utf8');

const dates = { created: '2026-11-01', updated: '2026-11-01' };

function fact(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    type: 'fact',
    title: 'The trail camera costs $1,200',
    owner: 'alice',
    status: 'current',
    source: 'price list',
    source_date: '2026-11-01',
    grade: 'own_account',
    subject: 'price',
    value: '$1,200',
    ...dates,
    ...extra,
  };
}

function surface(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    type: 'surface',
    title: `Page ${id}`,
    owner: 'bob',
    status: 'active',
    location: `docs/${id}.md`,
    cites: ['FACT-0001'],
    verified: '2026-11-01',
    template: 'sheet.md',
    output: `docs/${id}.md`,
    ...dates,
    ...extra,
  };
}

async function seed(template = 'Price: {{FACT-0001.value}}\n'): Promise<void> {
  await write(fact('FACT-0001'));
  await write(surface('SURF-0001'));
  await writeRaw('templates/sheet.md', template);
}

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'brain-render-'));
  root = join(base, 'ledger');
  await mkdir(root);
  await writeRaw(
    'config.yaml',
    stringify({
      owners: [
        { handle: 'alice', wip_cap: 3 },
        { handle: 'bob', wip_cap: 3 },
      ],
      default_wip_cap: 3,
    }),
  );
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

const opts = { today: TODAY };
const surfaceOf = async (id: string): Promise<LedgerRecord<Surface>> =>
  (await loadLedger(root)).records.find((r) => r.id === id) as LedgerRecord<Surface>;

async function refusal(act: () => Promise<unknown>): Promise<string> {
  try {
    await act();
  } catch (error) {
    expect(error).toBeInstanceOf(RenderError);
    return (error as Error).message;
  }
  throw new Error('expected a refusal');
}

describe('records (SPEC-0020)', () => {
  it('REQ-329 a fact takes an optional one-line value of 1 to 200 characters', () => {
    expect(validateRecordData(fact('FACT-0001')).ok).toBe(true);
    const noValue = omit(fact('FACT-0001'), 'value');
    expect(validateRecordData(noValue).ok).toBe(true);
    for (const bad of ['', 'a\nb', ' padded', 'x'.repeat(201), 'tab\tinside']) {
      expect(validateRecordData(fact('FACT-0001', { value: bad })).ok, bad).toBe(false);
    }
    expect(validateRecordData(fact('FACT-0001', { value: 'x'.repeat(200) })).ok).toBe(true);
  });

  it('REQ-329 changeFact writes Was value and Now value only when the value changes or goes', async () => {
    await write(fact('FACT-0001'));
    await changeFact(
      root,
      'FACT-0001',
      { title: 'The trail camera costs $1,400', reason: 'price rise', fields: { value: '$1,400' } },
      opts,
    );
    expect(await read('facts/FACT-0001.md')).toContain(
      'Was: The trail camera costs $1,200\nNow: The trail camera costs $1,400\nWas value: $1,200\nNow value: $1,400\nReason: price rise',
    );
    // Unchanged value: the section is exactly as before SPEC-0020.
    await changeFact(root, 'FACT-0001', { title: 'Camera: $1,400', reason: 'shorter' }, opts);
    expect(await read('facts/FACT-0001.md')).toContain(
      'Was: The trail camera costs $1,400\nNow: Camera: $1,400\nReason: shorter',
    );
    // Removed value.
    await changeFact(
      root,
      'FACT-0001',
      { title: 'Camera price on request', reason: 'no list price', fields: { value: '' } },
      opts,
    );
    const text = await read('facts/FACT-0001.md');
    expect(text).toContain('Was value: $1,400\nNow value: (none)\nReason: no list price');
    expect(text).not.toMatch(/^value:/m);
  });

  it('REQ-329 a value set for the first time leaves the section as today', async () => {
    const noValue = omit(fact('FACT-0002'), 'value');
    await write(noValue);
    await changeFact(
      root,
      'FACT-0002',
      { title: 'Camera costs $1,300', reason: 'r', fields: { value: '  $1,300\n' } },
      opts,
    );
    const text = await read('facts/FACT-0002.md');
    expect(text).toMatch(/^value: \$1,300$/m);
    expect(text).not.toContain('Was value');
  });

  it('REQ-329 a value is text kept as given; a number is refused, never rewritten', async () => {
    await write(fact('FACT-0001'));
    await expect(
      changeFact(root, 'FACT-0001', { title: 'Camera', reason: 'r', fields: { value: 8.5 } }, opts),
    ).rejects.toThrow(/value must be one line of text/);
    await expect(
      changeFact(
        root,
        'FACT-0001',
        { title: 'Camera', reason: 'r', fields: { value: null } },
        opts,
      ),
    ).rejects.toThrow(/value must be one line of text/);
    await changeFact(
      root,
      'FACT-0001',
      { title: 'Camera costs 8.50', reason: 'r', fields: { value: '8.50' } },
      opts,
    );
    const record = (await loadLedger(root)).records.find((r) => r.id === 'FACT-0001');
    expect((record?.data as Fact | undefined)?.value).toBe('8.50');
  });

  it('REQ-330 template, output and rendered: accepted and refused shapes', () => {
    const ok = (extra: Record<string, unknown>): boolean =>
      validateRecordData(surface('SURF-0001', extra)).ok;
    expect(ok({})).toBe(true);
    expect(ok({ rendered: '2026-11-30' })).toBe(true);
    expect(ok({ template: 'a/b_c-1.md', output: 'site/x.y.md' })).toBe(true);
    // A surface valid before SPEC-0020 stays valid.
    const plain = omit(surface('SURF-0001'), 'template', 'output');
    expect(validateRecordData(plain).ok).toBe(true);
    expect(validateRecordData({ ...plain, rendered: '2026-11-30' }).ok).toBe(false);
    expect(validateRecordData({ ...plain, template: 'a.md' }).ok).toBe(false);
    expect(validateRecordData({ ...plain, output: 'a.md' }).ok).toBe(false);
    for (const bad of [
      '../x.md',
      'a/../x.md',
      '/abs.md',
      '.hidden.md',
      'x.txt',
      'sp ace.md',
      'a\\b.md',
    ]) {
      expect(ok({ template: bad }), `template ${bad}`).toBe(false);
      expect(ok({ output: bad }), `output ${bad}`).toBe(false);
    }
    expect(ok({ output: 'node_modules/x.md' })).toBe(false);
    expect(ok({ template: 'node_modules/x.md' })).toBe(true);
  });

  it('REQ-331 check reports two outputs that are the same without case, and an output in the ledger', async () => {
    await seed();
    await write(surface('SURF-0002', { output: 'DOCS/surf-0001.md' }));
    await write(surface('SURF-0003', { output: 'ledger/facts/x.md' }));
    await write(surface('SURF-0004', { output: 'docs/SURF-0004.md', status: 'retired' }));
    const issues = checkLedger(await loadLedger(root), TODAY).filter((i) => i.gate === 'link');
    expect(issues.map((i) => i.id)).toEqual(['SURF-0002', 'SURF-0003']);
    expect(issues[0]?.message).toContain('also the output of SURF-0001');
    expect(issues[1]?.message).toContain('inside the ledger folder');
  });

  it('REQ-332 a rendered surface is in sync after a render; a plain surface is unchanged; the message names brain render', async () => {
    await seed();
    await write(fact('FACT-0001', { updated: '2026-11-20' }));
    const plainData = omit(surface('SURF-0002'), 'template', 'output');
    await write(plainData);
    let ledger = await loadLedger(root);
    const g6 = checkInSync(ledger, TODAY);
    expect(g6.map((i) => i.id)).toEqual(['SURF-0001', 'SURF-0002']);
    expect(g6[0]?.message).toMatch(/run "brain render SURF-0001"$/);
    expect(g6[1]?.message).toMatch(/run "brain verify SURF-0002"$/);
    const print = factFingerprint(fact('FACT-0001', { updated: '2026-11-20' }) as unknown as Fact);
    await write(
      surface('SURF-0001', { rendered: '2026-11-20' }),
      `## Rendered 2026-11-20\n\nFrom templates/sheet.md to docs/SURF-0001.md, using FACT-0001 (updated 2026-11-20, fingerprint ${print}).`,
    );
    ledger = await loadLedger(root);
    expect(staleCites(ledger, (await surfaceOf('SURF-0001')) as never)).toEqual([]);
    expect(checkInSync(ledger, TODAY).map((i) => i.id)).toEqual(['SURF-0002']);
    // A retired cite is stale as before.
    await write(fact('FACT-0001', { status: 'retired', updated: '2026-11-20' }));
    ledger = await loadLedger(root);
    const retired = checkInSync(ledger, TODAY);
    expect(retired.map((i) => i.id)).toEqual(['SURF-0001', 'SURF-0002']);
    // A retired cite cannot be fixed by a render, so the hint does not send the person there.
    expect(retired[0]?.message).toMatch(
      /remove or replace the retired cite; brain render cannot fix it$/,
    );
  });

  it('REQ-332 a fact changed after a render on the same day is out of sync (fingerprint)', async () => {
    await seed();
    await renderSurface(root, 'SURF-0001', opts);
    expect(checkInSync(await loadLedger(root), TODAY)).toEqual([]);
    await changeFact(
      root,
      'FACT-0001',
      { title: 'The trail camera costs $1,400', reason: 'price rise', fields: { value: '$1,400' } },
      opts,
    );
    const g6 = checkInSync(await loadLedger(root), TODAY);
    expect(g6.map((i) => i.id)).toEqual(['SURF-0001']);
    expect(g6[0]?.message).toMatch(/run "brain render SURF-0001"$/);
    expect((await renderSurface(root, 'SURF-0001', { ...opts, check: true })).state).toBe(
      'out of date',
    );
    expect((await renderSurface(root, 'SURF-0001', opts)).state).toBe('written');
    expect(checkInSync(await loadLedger(root), TODAY)).toEqual([]);
    expect(await readOut('docs/SURF-0001.md')).toContain('Price: $1,400');
    // A cited fact the template does not use, changed the same day, cannot be in the output.
    await write(fact('FACT-0002', { updated: TODAY }));
    const s = await surfaceOf('SURF-0001');
    await write({ ...s.data, cites: ['FACT-0001', 'FACT-0002'] }, s.body);
    expect(checkInSync(await loadLedger(root), TODAY)).toEqual([]);
  });

  it('REQ-332 a rendered date in the future or with no Rendered section is a G6 problem, and render repairs it', async () => {
    await seed();
    await write(fact('FACT-0001', { updated: '2026-11-20' }));
    await write(surface('SURF-0001', { rendered: '2099-01-01' }));
    let g6 = checkInSync(await loadLedger(root), TODAY);
    expect(g6.map((i) => i.message)).toEqual([
      expect.stringMatching(
        /rendered 2099-01-01 is later than today \(2026-11-30\).*run "brain render SURF-0001"$/,
      ),
    ]);
    await write(surface('SURF-0001', { rendered: '2026-11-25' }));
    g6 = checkInSync(await loadLedger(root), TODAY);
    expect(g6.map((i) => i.message)).toEqual([
      expect.stringMatching(/rendered 2026-11-25 has no "## Rendered 2026-11-25" section/),
    ]);
    expect((await renderSurface(root, 'SURF-0001', { ...opts, check: true })).state).toBe(
      'out of date',
    );
    expect((await renderSurface(root, 'SURF-0001', opts)).state).toBe('written');
    expect(checkInSync(await loadLedger(root), TODAY)).toEqual([]);
  });

  it('REQ-332 freshness still counts from verified only', async () => {
    await seed();
    await write(surface('SURF-0001', { verified: '2026-09-01', rendered: '2026-11-29' }));
    const warnings = checkWarnings(await loadLedger(root), TODAY).filter(
      (w) => w.id === 'SURF-0001',
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toContain('last verified on 2026-09-01');
  });
});

describe('templates and placeholders (SPEC-0020)', () => {
  it('REQ-333 each field renders, \\{{ is a literal, and substitution is one pass', async () => {
    await write(
      fact('FACT-0001', {
        title: 'Claim {{FACT-0002}}',
        verified: '2026-11-15',
      }),
    );
    await write(fact('FACT-0002', { title: 'Other' }));
    await write(surface('SURF-0001'));
    await writeRaw(
      'templates/sheet.md',
      'T {{FACT-0001}}|{{FACT-0001.title}}\nV {{FACT-0001.value}} S {{FACT-0001.source}} D {{FACT-0001.source_date}} U {{FACT-0001.updated}} R {{FACT-0001.verified}}\nL \\{{FACT-0001}}\n',
    );
    await renderSurface(root, 'SURF-0001', opts);
    const out = await readOut('docs/SURF-0001.md');
    expect(out).toContain('T Claim {{FACT-0002}}|Claim {{FACT-0002}}\n');
    expect(out).toContain(
      'V $1,200 S price list D 2026-11-01 U 2026-11-01 R 2026-11-15\nL {{FACT-0001}}\n',
    );
    expect(out).not.toContain('Other');
  });

  it('REQ-334 any other {{ refuses the render, naming the template line and the text', async () => {
    await seed();
    for (const [text, why] of [
      ['ok\n{{FACT-0001.colour}}', 'unknown field'],
      ['{{ FACT-0001 }}', 'space inside'],
      ['{{FACT-0001', 'unclosed'],
      ['{{WI-0001}}', 'not a placeholder'],
      ['{{fact-0001}}', 'not a placeholder'],
    ] as const) {
      await writeRaw('templates/sheet.md', text);
      const message = await refusal(() => renderSurface(root, 'SURF-0001', opts));
      expect(message, text).toContain(why);
      expect(message).toContain(text.startsWith('ok') ? 'line 2' : 'line 1');
    }
    expect(parseTemplate('a {{FACT-0001}} b')).toHaveLength(3);
  });

  it('REQ-335 a missing, retired or field-less fact refuses; nothing is rendered blank', async () => {
    await seed('{{FACT-0009}}');
    expect(await refusal(() => renderSurface(root, 'SURF-0001', opts))).toContain(
      'FACT-0009 does not exist',
    );
    await writeRaw('templates/sheet.md', '{{FACT-0001.verified}}');
    expect(await refusal(() => renderSurface(root, 'SURF-0001', opts))).toContain(
      'FACT-0001 has no verified',
    );
    const noValue = omit(fact('FACT-0001'), 'value');
    await write(noValue);
    await writeRaw('templates/sheet.md', '{{FACT-0001.value}}');
    expect(await refusal(() => renderSurface(root, 'SURF-0001', opts))).toContain(
      'FACT-0001 has no value',
    );
    await write(fact('FACT-0001', { status: 'retired' }));
    expect(await refusal(() => renderSurface(root, 'SURF-0001', opts))).toContain('retired');
    await expect(stat(join(base, 'docs/SURF-0001.md'))).rejects.toThrow();
  });

  it('REQ-336 a fact the surface does not cite refuses; an extra cite is fine; cites unchanged', async () => {
    await seed('{{FACT-0001.value}} {{FACT-0002}}');
    await write(fact('FACT-0002', { title: 'Two' }));
    expect(await refusal(() => renderSurface(root, 'SURF-0001', opts))).toContain(
      'uses FACT-0002, which SURF-0001 does not cite; add it to cites',
    );
    await write(fact('FACT-0003', { title: 'Three' }));
    await write(surface('SURF-0001', { cites: ['FACT-0001', 'FACT-0002', 'FACT-0003'] }));
    await renderSurface(root, 'SURF-0001', opts);
    expect((await surfaceOf('SURF-0001')).data.cites).toEqual([
      'FACT-0001',
      'FACT-0002',
      'FACT-0003',
    ]);
  });

  it('REQ-337 fact text holding <script>, a link and a pipe renders inert', async () => {
    await seed('| a | {{FACT-0001}} |\n');
    await write(
      fact('FACT-0001', {
        title: 'Buy <script>alert(1)</script> [x](http://a) `c` a|b \\ &',
      }),
    );
    await renderSurface(root, 'SURF-0001', opts);
    const out = await readOut('docs/SURF-0001.md');
    expect(out).toContain(
      '| a | Buy &lt;script&gt;alert(1)&lt;/script&gt; \\[x\\](http://a) \\`c\\` a\\|b \\\\ &amp; |',
    );
    expect(out).not.toContain('<script>');
    expect(escapeFactText('a\nb')).toBe('a b');
  });

  it('REQ-338 a template through a symbolic link, outside the folder or too large is refused', async () => {
    await seed();
    const outside = join(base, 'outside.md');
    await writeFile(outside, 'secret {{FACT-0001}}');
    await rm(join(root, 'templates/sheet.md'));
    await symlink(outside, join(root, 'templates/sheet.md'));
    expect(await refusal(() => renderSurface(root, 'SURF-0001', opts))).toContain('symbolic link');
    await rm(join(root, 'templates/sheet.md'));
    await mkdir(join(base, 'elsewhere'));
    await writeFile(join(base, 'elsewhere/sheet.md'), 'x');
    await write(surface('SURF-0001', { template: 'sub/sheet.md' }));
    await symlink(join(base, 'elsewhere'), join(root, 'templates/sub'));
    expect(await refusal(() => renderSurface(root, 'SURF-0001', opts))).toContain('symbolic link');
    await write(surface('SURF-0001', { template: 'big.md' }));
    await writeRaw('templates/big.md', 'x'.repeat(256 * 1024 + 1));
    expect(await refusal(() => renderSurface(root, 'SURF-0001', opts))).toContain('over the limit');
    await write(surface('SURF-0001', { template: 'bad.md' }));
    await writeFile(join(root, 'templates/bad.md'), Buffer.from([0xff, 0xfe, 0x41]));
    expect(await refusal(() => renderSurface(root, 'SURF-0001', opts))).toContain('UTF-8');
    await write(surface('SURF-0001', { template: 'none.md' }));
    expect(await refusal(() => renderSurface(root, 'SURF-0001', opts))).toContain('does not exist');
  });
});

describe('output files (SPEC-0020)', () => {
  it('REQ-339 a nested folder is created; an escape by symbolic link is refused', async () => {
    await seed();
    await write(surface('SURF-0001', { output: 'a/b/c/page.md' }));
    await renderSurface(root, 'SURF-0001', opts);
    expect(await readOut('a/b/c/page.md')).toContain('Price: $1,200');
    const away = await mkdtemp(join(tmpdir(), 'brain-render-away-'));
    try {
      await symlink(away, join(base, 'linked'));
      await write(surface('SURF-0001', { output: 'linked/page.md' }));
      expect(await refusal(() => renderSurface(root, 'SURF-0001', opts))).toContain(
        'symbolic link',
      );
      await expect(stat(join(away, 'page.md'))).rejects.toThrow();
    } finally {
      await rm(away, { recursive: true, force: true });
    }
  });

  it('REQ-339 an output inside the ledger folder is refused', async () => {
    await seed();
    await write(surface('SURF-0001', { output: 'ledger/out.md' }));
    expect(await refusal(() => renderSurface(root, 'SURF-0001', opts))).toContain(
      'inside the ledger folder',
    );
  });

  it('REQ-340 the marker is the first line, or after front matter, with the digest of the rest', () => {
    const plain = composeOutput('# Hi\r\n\r\nthere\n\n\n', 'a.md', 'SURF-0001');
    const lines = plain.split('\n');
    expect(lines[0]).toMatch(
      /^<!-- Generated by brain render from templates\/a\.md for SURF-0001\. Do not edit this file: change the fact or the template\. sha256:[0-9a-f]{64} -->$/,
    );
    expect(plain.endsWith('there\n')).toBe(true);
    expect(plain).not.toContain('\r');
    expect(readMarker(plain)).toMatchObject({ surface: 'SURF-0001', intact: true });
    const fm = composeOutput('---\ntitle: x\n---\nBody\n', 'a.md', 'SURF-0001');
    expect(fm.split('\n').slice(0, 4)).toEqual([
      '---',
      'title: x',
      '---',
      expect.stringMatching(/^<!-- Generated/),
    ]);
    expect(readMarker(fm)?.intact).toBe(true);
    expect(readMarker(fm.replace('Body', 'Edited'))?.intact).toBe(false);
  });

  it('REQ-341 each refusal leaves the existing file byte for byte; a missing output is created', async () => {
    await seed();
    const path = join(base, 'docs/SURF-0001.md');
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, 'hand written\n');
    expect(await refusal(() => renderSurface(root, 'SURF-0001', opts))).toContain(
      'not generated by brain render',
    );
    expect(await readFile(path, 'utf8')).toBe('hand written\n');
    await writeFile(path, composeOutput('Price: $1,200', 'sheet.md', 'SURF-0009'));
    const other = await readFile(path, 'utf8');
    expect(await refusal(() => renderSurface(root, 'SURF-0001', opts))).toContain(
      'generated for SURF-0009',
    );
    expect(await readFile(path, 'utf8')).toBe(other);
    await rm(path);
    await renderSurface(root, 'SURF-0001', opts);
    const edited = (await readFile(path, 'utf8')).replace('$1,200', '$999');
    await writeFile(path, edited);
    expect(await refusal(() => renderSurface(root, 'SURF-0001', opts))).toContain('edited by hand');
    expect(await readFile(path, 'utf8')).toBe(edited);
  });

  it('REQ-342 the same facts and template give the same bytes, and the second run writes nothing', async () => {
    await seed();
    const first = await renderSurface(root, 'SURF-0001', opts);
    expect(first.state).toBe('written');
    const path = join(base, 'docs/SURF-0001.md');
    const { bytes, mtimeMs: before } = await snapshot(path);
    const record = await read('surfaces/SURF-0001.md');
    const second = await renderSurface(root, 'SURF-0001', { today: '2026-12-05' });
    expect(second.state).toBe('unchanged');
    const after = await snapshot(path);
    expect(after.bytes).toEqual(bytes);
    expect(after.mtimeMs).toBe(before);
    expect(await read('surfaces/SURF-0001.md')).toBe(record);
    expect(bytes.toString()).not.toContain(TODAY);
  });
});

describe('renderSurface (SPEC-0020)', () => {
  it('REQ-343 sets rendered and updated, appends Rendered, leaves verified, status and the fact', async () => {
    await seed();
    await write(fact('FACT-0001', { updated: '2026-11-20' }));
    const factBefore = await read('facts/FACT-0001.md');
    const result = await renderSurface(root, 'SURF-0001', opts);
    expect(result).toMatchObject({
      state: 'written',
      facts: [{ id: 'FACT-0001', updated: '2026-11-20' }],
    });
    const s = await surfaceOf('SURF-0001');
    expect(s.data).toMatchObject({
      rendered: TODAY,
      updated: TODAY,
      verified: '2026-11-01',
      status: 'active',
    });
    expect(s.body).toContain(
      `## Rendered 2026-11-30\n\nFrom templates/sheet.md to docs/SURF-0001.md, using FACT-0001 (updated 2026-11-20, fingerprint ${factFingerprint(fact('FACT-0001', { updated: '2026-11-20' }) as unknown as Fact)}).`,
    );
    expect(await read('facts/FACT-0001.md')).toBe(factBefore);
    expect(checkLedger(await loadLedger(root), TODAY)).toEqual([]);
  });

  it('REQ-343 an out of sync surface with unchanged bytes still records the render', async () => {
    await seed();
    await renderSurface(root, 'SURF-0001', { today: '2026-11-10' });
    await write(fact('FACT-0001', { updated: '2026-11-20', source: 'new list' }));
    const path = join(base, 'docs/SURF-0001.md');
    const bytes = await readFile(path);
    const result = await renderSurface(root, 'SURF-0001', opts);
    expect(result.state).toBe('written');
    expect(await readFile(path)).toEqual(bytes);
    expect((await surfaceOf('SURF-0001')).data.rendered).toBe(TODAY);
  });

  it('REQ-343 the output is written before the record, so a failed record write is repaired next run', async () => {
    await seed();
    await write(fact('FACT-0001', { updated: '2026-11-20' }));
    // A read-only surfaces folder makes the record write fail after the output is written.
    await chmod(join(root, 'surfaces'), 0o555);
    try {
      await expect(renderSurface(root, 'SURF-0001', opts)).rejects.toThrow();
    } finally {
      await chmod(join(root, 'surfaces'), 0o755);
    }
    expect(await readOut('docs/SURF-0001.md')).toContain('Price: $1,200');
    expect((await surfaceOf('SURF-0001')).data.rendered).toBeUndefined();
    const again = await renderSurface(root, 'SURF-0001', opts);
    expect(again.state).toBe('written');
    expect((await surfaceOf('SURF-0001')).data.rendered).toBe(TODAY);
    expect(checkLedger(await loadLedger(root), TODAY)).toEqual([]);
  });

  it('REQ-343 check mode writes nothing and says current or out of date', async () => {
    await seed();
    expect((await renderSurface(root, 'SURF-0001', { ...opts, check: true })).state).toBe(
      'out of date',
    );
    await expect(stat(join(base, 'docs'))).rejects.toThrow();
    await renderSurface(root, 'SURF-0001', opts);
    expect((await renderSurface(root, 'SURF-0001', { ...opts, check: true })).state).toBe(
      'current',
    );
  });

  it('REQ-344 renderSurfaces keeps going after a refusal and rejects a non-rendered id', async () => {
    await seed();
    await write(surface('SURF-0002', { template: 'missing.md' }));
    const results = await renderSurfaces(root, undefined, opts);
    expect(results.map((r) => [r.id, r.state])).toEqual([
      ['SURF-0001', 'written'],
      ['SURF-0002', 'refused'],
    ]);
    const plain = omit(surface('SURF-0003'), 'template', 'output');
    await write(plain);
    await expect(renderSurfaces(root, ['SURF-0003'], opts)).rejects.toThrow('no template');
    await expect(renderSurfaces(root, ['FACT-0001'], opts)).rejects.toThrow('not a surface');
  });

  it('REQ-348 a refusal names record, file and rule, and fact text is one line', async () => {
    await seed('{{FACT-0001.verified}}');
    await write(fact('FACT-0001', { title: 'bad \u001b[31mred' }));
    const [result] = await renderSurfaces(root, undefined, opts);
    expect(result?.reason).toMatch(
      /^\[render\] SURF-0001 \(surfaces\/SURF-0001\.md\): templates\/sheet\.md: line 1: FACT-0001 has no verified$/,
    );
    await writeRaw('templates/sheet.md', 'x {{FACT-0001.a\u001b[31m}}');
    const [again] = await renderSurfaces(root, undefined, opts);
    expect(again?.reason).not.toContain('\u001b');
    expect(again?.reason).toContain('templates/sheet.md: line 1:');
  });

  it('REQ-336 a retired cite the template does not use refuses the render and writes nothing', async () => {
    await seed();
    await write(fact('FACT-0002', { status: 'retired' }));
    await write(surface('SURF-0001', { cites: ['FACT-0001', 'FACT-0002'] }));
    const before = await read('surfaces/SURF-0001.md');
    const [result] = await renderSurfaces(root, undefined, opts);
    expect(result?.state).toBe('refused');
    expect(result?.reason).toMatch(
      /cites FACT-0002, which is retired; remove or replace the retired cite/,
    );
    expect(await read('surfaces/SURF-0001.md')).toBe(before);
    await expect(stat(join(base, 'docs'))).rejects.toThrow();
    const [checked] = await renderSurfaces(root, undefined, { ...opts, check: true });
    expect(checked?.state).toBe('refused');
  });

  it('REQ-341 an output whose line ends became CRLF is not called hand-written; render rewrites it with LF', async () => {
    await seed();
    await renderSurface(root, 'SURF-0001', opts);
    const path = join(base, 'docs/SURF-0001.md');
    const lf = await readFile(path, 'utf8');
    await writeFile(path, lf.replace(/\n/g, '\r\n'));
    const checked = await renderSurface(root, 'SURF-0001', { ...opts, check: true });
    expect(checked.state).toBe('out of date');
    expect(checked.reason).toMatch(/CRLF line ends/);
    expect((await renderSurface(root, 'SURF-0001', opts)).state).toBe('written');
    expect(await readFile(path, 'utf8')).toBe(lf);
  });

  it('REQ-344 an invalid surface record is reported as invalid, not as not found', async () => {
    await seed();
    await renderSurface(root, 'SURF-0001', opts);
    await write(surface('SURF-0002', { output: '../x.md' }));
    await expect(renderSurfaces(root, ['SURF-0002'], opts)).rejects.toThrow(
      /SURF-0002 \(surfaces\/SURF-0002\.md\) is not a valid record .*brain check/,
    );
    const all = await renderSurfaces(root, undefined, opts);
    expect(all.map((r) => [r.id, r.state])).toEqual([
      ['SURF-0001', 'unchanged'],
      ['SURF-0002', 'refused'],
    ]);
  });
});

describe('the rest of the system (SPEC-0020)', () => {
  it('REQ-347 impact rows carry template and output when set', async () => {
    await seed();
    const impact = impactOf(await loadLedger(root), 'FACT-0001', TODAY);
    expect(impact.surfaces[0]).toMatchObject({
      template: 'sheet.md',
      output: 'docs/SURF-0001.md',
    });
  });

  it('REQ-357 a form edit keeps value, template, output and rendered; a forged Rendered section is refused', async () => {
    await seed();
    await renderSurface(root, 'SURF-0001', opts);
    expect(TRAIL_HEADINGS).toContain('Rendered');
    const sBase = await recordDigest(root, 'SURF-0001');
    await updateRecord(
      root,
      'SURF-0001',
      { fields: { title: 'Renamed page' }, base: sBase },
      { today: '2026-12-01' },
    );
    expect((await surfaceOf('SURF-0001')).data).toMatchObject({
      title: 'Renamed page',
      template: 'sheet.md',
      output: 'docs/SURF-0001.md',
      rendered: TODAY,
    });
    const fBase = await recordDigest(root, 'FACT-0001');
    await updateRecord(root, 'FACT-0001', { fields: { source: 'new' }, base: fBase });
    expect((await loadLedger(root)).records.find((r) => r.id === 'FACT-0001')?.data).toMatchObject({
      value: '$1,200',
      source: 'new',
    });
    for (const key of ['value', 'template', 'output', 'rendered']) {
      const type = key === 'value' ? 'FACT-0001' : 'SURF-0001';
      await expect(
        updateRecord(root, type, {
          fields: { [key]: 'x.md' },
          base: await recordDigest(root, type),
        }),
      ).rejects.toThrow('cannot be set from the');
    }
    expect(() => {
      requireSameTrail('SURF-0001', 'Notes.', 'Notes.\n\n## Rendered 2026-11-30\n\nFrom x.');
    }).toThrow('dated sections');
  });

  it('REQ-358 timeline lists a Rendered section as kind rendered', async () => {
    await seed();
    await renderSurface(root, 'SURF-0001', opts);
    const events = timeline(await loadLedger(root), { id: 'SURF-0001' });
    expect(events.map((e) => e.kind)).toEqual(['created', 'rendered']);
    expect(events[1]?.text).toContain('From templates/sheet.md');
  });

  it('REQ-358 render.ts and scan.ts import only node: modules and this library', async () => {
    const src = fileURLToPath(new URL('../src/', import.meta.url));
    for (const name of ['render.ts', 'scan.ts']) {
      const text = await readFile(join(src, name), 'utf8');
      const sources = [...text.matchAll(/from '([^']+)'/g)].map((m) => m[1] ?? '');
      expect(sources.length).toBeGreaterThan(0);
      for (const s of sources) expect(s, `${name}: ${s}`).toMatch(/^(node:|\.\/)/);
      expect(text).not.toMatch(/\bfetch\(|node:https?|node:net|node:child_process/);
    }
  });

  it('REQ-332 formatIssue shows a G6 render hint as one line', async () => {
    await seed();
    await write(fact('FACT-0001', { updated: '2026-11-20' }));
    const [issue] = checkInSync(await loadLedger(root), TODAY);
    expect(issue && formatIssue(issue)).toMatch(
      /^\[G6 in sync\] SURF-0001 \(surfaces\/SURF-0001\.md\): docs\/SURF-0001\.md: FACT-0001 changed on 2026-11-20, after this surface was last verified or rendered on 2026-11-01 \(10 days out of sync\); run "brain render SURF-0001"$/,
    );
  });
});
