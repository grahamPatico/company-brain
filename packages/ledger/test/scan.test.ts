// Tests for brain scan in the library (SPEC-0020, REQ-349 to REQ-353, REQ-356). Every test
// works in its own temporary folder outside the repo.
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify } from 'yaml';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  loadLedger,
  matchLine,
  recordFile,
  SCAN_EXTENSIONS,
  SCAN_LIMITS,
  scanPath,
  ScanPathError,
  staleNeedles,
  stringifyRecord,
  type RecordType,
} from '../src/index.js';

let base: string;
let root: string;

async function put(path: string, text: string | Buffer): Promise<void> {
  await mkdir(dirname(join(base, path)), { recursive: true });
  await writeFile(join(base, path), text);
}
async function write(data: Record<string, unknown>, body = ''): Promise<void> {
  await put(
    join('ledger', recordFile(data.type as RecordType, data.id as string)),
    stringifyRecord(data, body),
  );
}

function fact(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    type: 'fact',
    title: 'The trail camera costs $1,400',
    owner: 'alice',
    status: 'current',
    source: 'price list',
    source_date: '2026-11-01',
    grade: 'own_account',
    value: '$1,400',
    created: '2026-11-01',
    updated: '2026-11-30',
    ...extra,
  };
}

const changed = (date: string, was: string, now: string, value?: [string, string]): string =>
  `## Changed ${date}\n\nWas: ${was}\nNow: ${now}${
    value ? `\nWas value: ${value[0]}\nNow value: ${value[1]}` : ''
  }\nReason: r`;

async function seedPrice(): Promise<void> {
  await write(
    fact('FACT-0001'),
    changed('2026-11-30', 'The trail camera costs $1,200', 'The trail camera costs $1,400', [
      '$1,200',
      '$1,400',
    ]),
  );
}

const scan = async (path = 'site', options = {}) =>
  scanPath(await loadLedger(root), join(base, path), path, options);

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'brain-scan-'));
  root = join(base, 'ledger');
  await put('ledger/config.yaml', stringify({ owners: [{ handle: 'alice', wip_cap: 3 }] }));
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe('staleNeedles (SPEC-0020)', () => {
  it('REQ-349 reads old claims and values with fact, kind, date and current text', async () => {
    await seedPrice();
    const { needles, skipped } = staleNeedles(await loadLedger(root));
    expect(skipped).toEqual([]);
    expect(needles).toEqual([
      {
        fact: 'FACT-0001',
        kind: 'claim',
        text: 'The trail camera costs $1,200',
        date: '2026-11-30',
        current: 'The trail camera costs $1,400',
      },
      {
        fact: 'FACT-0001',
        kind: 'value',
        text: '$1,200',
        date: '2026-11-30',
        current: '$1,400',
      },
    ]);
  });

  it('REQ-349 since and fact filter; retired facts give nothing', async () => {
    await write(
      fact('FACT-0001'),
      [
        changed('2026-10-01', 'Camera costs $1,000 today', 'Camera costs $1,200 today'),
        changed('2026-11-30', 'Camera costs $1,200 today', 'The trail camera costs $1,400'),
      ].join('\n\n'),
    );
    await write(
      fact('FACT-0002', { status: 'retired' }),
      changed('2026-11-30', 'Lead time 8 weeks', 'Lead time 6 weeks'),
    );
    const ledger = await loadLedger(root);
    expect(staleNeedles(ledger).needles.map((n) => n.text)).toEqual([
      'Camera costs $1,000 today',
      'Camera costs $1,200 today',
    ]);
    expect(staleNeedles(ledger, { since: '2026-11-01' }).needles.map((n) => n.text)).toEqual([
      'Camera costs $1,200 today',
    ]);
    expect(staleNeedles(ledger, { fact: 'FACT-0002' }).needles).toEqual([]);
  });

  it('REQ-349 a needle too short or still true is skipped with the reason; duplicates merge', async () => {
    await write(
      fact('FACT-0001', { title: 'Camera ships in 8 weeks, price $1,400', value: '8 weeks' }),
      [
        changed('2026-10-01', 'Ships in 8 weeks', 'x', ['$12', '8 weeks']),
        changed('2026-11-01', 'Ships in 8 weeks', 'y'),
        changed('2026-11-30', 'Camera costs $1,400', 'Camera ships in 8 weeks, price $1,400'),
      ].join('\n\n'),
    );
    const { needles, skipped } = staleNeedles(await loadLedger(root));
    expect(needles.map((n) => [n.text, n.date])).toEqual([['Camera costs $1,400', '2026-11-30']]);
    // The two "Ships in 8 weeks" lines merge into one, kept with the later date.
    expect(skipped.map((s) => [s.text, s.date, s.reason])).toEqual([
      ['$12', '2026-10-01', 'shorter than 4 characters'],
      ['Ships in 8 weeks', '2026-11-01', 'still in the current claim or value'],
    ]);
  });
});

describe('matchLine (SPEC-0020)', () => {
  it('REQ-350 exact and normalised matches', () => {
    expect(matchLine('The camera is $1,200 with free shipping.', '$1,200')).toBe('exact');
    expect(matchLine('THE   Camera\tCOSTS $1,200', 'the camera costs $1,200')).toBe('exact');
    expect(matchLine('Trail camera: 1200 USD', '$1,200')).toBe('normalised');
    expect(matchLine('Now only $ 1,200.00!', '$1,200')).toBe('normalised');
    expect(matchLine('USD 1200', '$1,200')).toBe('normalised');
    expect(matchLine('price 1200', '1200')).toBe('exact');
    expect(matchLine('€1.200', '1200')).toBeUndefined();
  });

  it('REQ-350 a match never starts or ends inside a longer number', () => {
    for (const line of ['11200', '12000', '1200.50', '1,200,000', '$1,200,000', 'x1200.5']) {
      expect(matchLine(line, '1200'), line).toBeUndefined();
      expect(matchLine(line, '$1,200'), line).toBeUndefined();
    }
    expect(matchLine('ships in 18 weeks', '8 weeks')).toBeUndefined();
    expect(matchLine('1200.', '1200')).toBe('exact');
  });
});

describe('scanPath (SPEC-0020)', () => {
  it('REQ-351 reads the text types, skips other types, .git, node_modules and the ledger', async () => {
    await seedPrice();
    for (const ext of SCAN_EXTENSIONS) await put(`site/a${ext}`, 'old $1,200\n');
    await put('site/b.pdf', 'old $1,200\n');
    await put('site/.git/c.md', 'old $1,200\n');
    await put('site/node_modules/d.md', 'old $1,200\n');
    const result = await scan();
    expect(result.files.read).toBe(SCAN_EXTENSIONS.length);
    expect(result.matches.map((m) => m.file)).toEqual(
      [...SCAN_EXTENSIONS].map((e) => `site/a${e}`).sort(),
    );
    expect(result.files.skipped).toEqual({
      'not a text type': 1,
      '.git or node_modules folder': 2,
    });
    // Scanning the folder that holds the ledger never reads the ledger, which holds every old value.
    const whole = await scanPath(await loadLedger(root), base, '.');
    expect(whole.matches.some((m) => m.file.startsWith('ledger/'))).toBe(false);
    expect(whole.files.skipped['inside the ledger folder']).toBe(1);
    const only = await scan('site', { extensions: ['.pdf'] });
    expect(only.matches.map((m) => m.file)).toEqual(['site/b.pdf']);
  });

  it('REQ-352 a symbolic link is skipped, and a link to a folder outside is not read', async () => {
    await seedPrice();
    const away = await mkdtemp(join(tmpdir(), 'brain-scan-away-'));
    try {
      await writeFile(join(away, 'secret.md'), 'old $1,200\n');
      await put('site/real.md', 'nothing\n');
      await symlink(away, join(base, 'site/linked'));
      await symlink(join(away, 'secret.md'), join(base, 'site/file-link.md'));
      const result = await scan();
      expect(result.matches).toEqual([]);
      expect(result.files.read).toBe(1);
      expect(result.files.skipped['symbolic link']).toBe(2);
    } finally {
      await rm(away, { recursive: true, force: true });
    }
  });

  it('REQ-352 binary, large and non UTF-8 files are skipped and counted', async () => {
    await seedPrice();
    await put('site/bin.md', Buffer.concat([Buffer.from('$1,200 '), Buffer.from([0, 1, 2])]));
    await put('site/big.md', `$1,200\n${'x'.repeat(SCAN_LIMITS.fileBytes)}`);
    await put('site/latin.md', Buffer.from([0x24, 0x31, 0x32, 0x30, 0x30, 0xe9]));
    const result = await scan();
    expect(result.files).toEqual({
      read: 0,
      skipped: { binary: 1, 'over 1 MiB': 1, 'not UTF-8': 1 },
    });
    expect(result.matches).toEqual([]);
  });

  it('REQ-352 the path may be one file, outside any repository', async () => {
    await seedPrice();
    await put('site/one.txt', 'a\nprice 1200\n');
    const result = await scan('site/one.txt');
    expect(result.matches.map((m) => [m.file, m.line, m.match])).toEqual([
      ['site/one.txt', 2, 'normalised'],
    ]);
    await expect(scan('nowhere')).rejects.toBeInstanceOf(ScanPathError);
  });

  it('REQ-353 at most 20 matches per file, and it says so', async () => {
    await seedPrice();
    await put('site/many.md', '$1,200\n'.repeat(25));
    const result = await scan();
    expect(result.matches).toHaveLength(SCAN_LIMITS.perFile);
    expect(result.notes.join(' ')).toContain('more than 20 matches');
    expect(result.incomplete).toBe(false);
  });

  it('REQ-353 the scan stops after 1,000 matches and is incomplete', async () => {
    await seedPrice();
    for (let n = 0; n < 51; n += 1) {
      await put(`site/f${String(n).padStart(3, '0')}.md`, '$1,200\n'.repeat(20));
    }
    const result = await scan();
    expect(result.matches).toHaveLength(SCAN_LIMITS.matches);
    expect(result.incomplete).toBe(true);
    expect(result.notes.join(' ')).toContain('stopped after 1,000 matches');
  });

  it('REQ-353 the scan stops after 5,000 files read and is incomplete', async () => {
    await seedPrice();
    await mkdir(join(base, 'site'));
    const names = Array.from({ length: SCAN_LIMITS.files + 1 }, (_, n) =>
      join(base, 'site', `f${String(n).padStart(5, '0')}.txt`),
    );
    await Promise.all(names.map((name) => writeFile(name, 'nothing here\n')));
    const result = await scan();
    expect(result.files.read).toBe(SCAN_LIMITS.files);
    expect(result.incomplete).toBe(true);
    expect(result.notes.join(' ')).toContain('stopped after 5,000 files read');
  }, 60_000);

  it('REQ-354 a rendered output is linked; other files are unlinked', async () => {
    await seedPrice();
    await write({
      id: 'SURF-0001',
      type: 'surface',
      title: 'Sheet',
      owner: 'alice',
      status: 'active',
      created: '2026-11-01',
      updated: '2026-11-01',
      location: 'site/sheet.md',
      cites: ['FACT-0001'],
      verified: '2026-11-01',
      template: 'sheet.md',
      output: 'site/sheet.md',
    });
    await put('site/sheet.md', '$1,200\n');
    await put('site/other.md', '$1,200\n');
    const result = await scan();
    expect(result.matches.map((m) => [m.file, m.linked])).toEqual([
      ['site/other.md', null],
      ['site/sheet.md', 'SURF-0001'],
    ]);
  });

  it('REQ-356 a scan changes no byte or modified time and creates no file; scan.ts imports no write', async () => {
    await seedPrice();
    await put('site/a.md', 'The trail camera costs $1,200\n');
    const before = await tree(base);
    const result = await scan('.');
    expect(result.matches.length).toBeGreaterThan(0);
    expect(await tree(base)).toEqual(before);
    const text = await readFile(fileURLToPath(new URL('../src/scan.ts', import.meta.url)), 'utf8');
    const imports = [...text.matchAll(/import\s*\{([^}]*)\}\s*from/g)].map((m) => m[1] ?? '');
    for (const forbidden of [
      'writeFile',
      'appendFile',
      'rename',
      'unlink',
      'mkdir',
      'rm',
      'copyFile',
      'open',
      'writeFileAtomic',
      'writeLedgerFile',
      'writeRecord',
      'symlink',
      'chmod',
      'utimes',
    ]) {
      for (const list of imports) {
        expect(
          list.split(',').map((s) => s.trim()),
          forbidden,
        ).not.toContain(forbidden);
      }
    }
  });
});

async function tree(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (rel: string): Promise<void> => {
    for (const entry of await readdir(join(dir, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(path);
      else {
        const full = join(dir, path);
        out[path] =
          `${(await readFile(full)).toString('base64')}|${String((await stat(full)).mtimeMs)}`;
      }
    }
  };
  await walk('');
  return out;
}
