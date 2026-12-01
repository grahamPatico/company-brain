// SPEC-0021 (draft): the brain retro command, REQ-372 to REQ-375, REQ-383 and REQ-385.
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GATES_NOTE } from '@company-brain/ledger';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXIT, run } from '../src/index.js';

const fixture = fileURLToPath(new URL('./fixtures/retro/', import.meta.url));
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const TODAY = '2026-12-01';
let cwd: string;

async function brainIn(dir: string, ...argv: string[]) {
  let stdout = '';
  let stderr = '';
  const code = await run(['--today', TODAY, ...argv], {
    cwd: dir,
    env: {},
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
  });
  return { code, stdout, stderr };
}
const brain = (...argv: string[]) => brainIn(cwd, '--ledger', 'ledger', ...argv);

async function hashes(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (rel: string): Promise<void> => {
    for (const entry of await readdir(join(dir, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(path);
      else
        out[path] = createHash('sha256')
          .update(await readFile(join(dir, path)))
          .digest('hex');
    }
  };
  await walk('');
  return out;
}

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'brain-retro-cli-'));
  await cp(fixture, cwd, { recursive: true });
});

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

describe('brain retro', () => {
  it('REQ-372 defaults the window to 14 days and the owner to the first owner; --since moves it', async () => {
    const r = await brain('retro', '--dry-run');
    expect(r.code).toBe(EXIT.ok);
    expect(r.stdout.split('\n')[0]).toBe(
      'Retro for ledger, 2026-11-17 to 2026-12-01 (dry run, nothing written)',
    );
    const narrow = await brain('retro', '--dry-run', '--since', '2026-11-28');
    expect(narrow.stdout).toMatch(/2026-11-28 to 2026-12-01/);
    expect(narrow.stdout).not.toMatch(/sent-back:WI-0001/);
    await brain('retro', '--as', 'ben');
    const text = await readFile(join(cwd, 'ledger/work/WI-0006.md'), 'utf8');
    // The evidence owner (ana) is present, so --as is only the fallback.
    expect(text).toMatch(/^owner: ana$/m);
    expect(text).toMatch(/^checker: ben$/m);
  });

  it('REQ-372 REQ-375 a bad --since, an unknown --as or an approving flag is a usage error', async () => {
    const before = await hashes(join(cwd, 'ledger'));
    for (const argv of [
      ['retro', '--since', '2026-12-02'],
      ['retro', '--since', 'yesterday'],
      ['retro', '--as', 'nobody'],
      ['retro', '--approve'],
      ['retro', '--reject'],
      ['retro', '--close'],
      ['retro', '--status', 'ready'],
    ]) {
      expect((await brain(...argv)).code, argv.join(' ')).toBe(EXIT.usage);
    }
    expect(await hashes(join(cwd, 'ledger'))).toEqual(before);
  });

  it('REQ-372 REQ-375 a first-listed owner who has left is never the default; a named one who has left is a usage error', async () => {
    await writeFile(
      join(cwd, 'ledger/config.yaml'),
      'owners:\n  - handle: zed\n    wip_cap: 3\n    left: 2026-11-01\n  - handle: ana\n    wip_cap: 3\n  - handle: ben\n    wip_cap: 3\ndefault_wip_cap: 3\n',
    );
    await writeFile(
      join(cwd, 'ledger/misses/MISS-0007.md'),
      '---\nid: MISS-0007\ntype: miss\ntitle: "M"\nowner: zed\nstatus: open\ncreated: 2026-11-30\nupdated: 2026-11-30\nwhat_happened: "x"\n---\n',
    );
    const before = await hashes(join(cwd, 'ledger'));
    const dry = await brain('retro', '--dry-run');
    expect(dry.code, dry.stderr).toBe(EXIT.ok);
    expect(dry.stdout).toMatch(/would propose {2}no-check {2}no-check:MISS-0007/);
    for (const argv of [
      ['--as', 'zed'],
      ['--dry-run', '--as', 'zed'],
    ]) {
      const r = await brain('retro', ...argv);
      expect(r.code, argv.join(' ')).toBe(EXIT.usage);
      expect(r.stderr).toMatch(/^Error: zed left on 2026-11-01/);
    }
    const viaEnv = await run(['--today', TODAY, '--ledger', 'ledger', 'retro', '--dry-run'], {
      cwd,
      env: { BRAIN_AS: 'zed' },
      stdout: () => undefined,
      stderr: () => undefined,
    });
    expect(viaEnv).toBe(EXIT.usage);
    expect(await hashes(join(cwd, 'ledger'))).toEqual(before);
    expect((await brain('retro')).code).toBe(EXIT.ok);
    const text = await readFile(join(cwd, 'ledger/work/WI-0008.md'), 'utf8');
    expect(text).toMatch(/Retro-key: no-check:MISS-0007/);
    // The evidence owner left, so the first owner who has not left owns it.
    expect(text).toMatch(/^owner: ana$/m);
  });

  it('REQ-385 a work item that does not load is printed; a run refuses and writes nothing', async () => {
    await writeFile(
      join(cwd, 'ledger/work/WI-0014.md'),
      '---\nid: WI-0014\ntype: work_item\nstatus: [broken\n---\n\n## Retro 2026-11-30\n\nRetro-key: repeat:MISS-0001\nEvidence: MISS-0001, MISS-0002\n',
    );
    const before = await hashes(join(cwd, 'ledger'));
    const dry = await brain('retro', '--dry-run');
    expect(dry.code).toBe(EXIT.ok);
    expect(dry.stdout).toMatch(
      /^ {2}cannot read: work\/WI-0014\.md .*writes nothing until it is fixed$/m,
    );
    const json = JSON.parse((await brain('retro', '--dry-run', '--json')).stdout) as {
      loadProblems: { file: string; message: string }[];
    };
    expect(json.loadProblems.map((p) => p.file)).toEqual(['work/WI-0014.md']);
    const r = await brain('retro');
    expect(r.code).toBe(EXIT.refused);
    expect(r.stderr).toMatch(/^Refused: retro cannot read work\/WI-0014\.md;.*nothing written/);
    expect(await hashes(join(cwd, 'ledger'))).toEqual(before);
  });

  it('REQ-373 prints each kind of line in order', async () => {
    await writeFile(
      join(cwd, 'ledger/work/WI-0009.md'),
      '---\nid: WI-0009\ntype: work_item\ntitle: "Odd"\nowner: ana\nstatus: blocked\ncreated: 2026-11-01\nupdated: 2026-11-01\nkind: task\nnext_action: "x"\ndue: 2026-12-20\nrisk_class: standard\nchecker: ben\n---\n\n## Retro 2026-11-20\n\nRetro-key: nonsense\nEvidence: MISS-0001\n',
    );
    const r = await brain('retro');
    expect(r.code).toBe(EXIT.ok);
    const lines = r.stdout.trimEnd().split('\n');
    expect(lines[0]).toBe('Retro for ledger, 2026-11-17 to 2026-12-01');
    expect(lines[1]).toBe(
      'Open misses: 2 in the window, 2 outside it. Repeat chains: 1. Failed verifications: 3.',
    );
    expect(lines[2]).toMatch(
      /^ {2}proposed WI-0010 {2}repeat {2}repeat:MISS-0001 {2}evidence MISS-0001, MISS-0002$/,
    );
    expect(lines[3]).toMatch(/^ {2}proposed WI-0011 {2}sent-back .*\(after WI-0004/);
    expect(lines[4]).toMatch(/^ {2}rejected as WI-0005, no new evidence {2}no-check/);
    expect(lines[5]).toMatch(/^ {2}below the threshold: WI-0002 /);
    expect(lines[6]).toMatch(/^ {2}unreadable: WI-0009 /);
    expect(lines[7]).toBe(GATES_NOTE);
    expect(lines[8]).toBe('Repeat rate, all time (brain repeats): 1 of 5 (20%).');
    expect(lines[9]).toMatch(
      /^Repeat rate, last 28 days \(2026-11-04 to 2026-12-01\): 1 of 4 .*too few misses to compare\.$/,
    );
    expect(lines[10]).toBe('Wrote 2 proposals.');
    expect(lines[11]).toBe('Review them with: brain proposals --in-place');
    const again = await brain('retro');
    expect(again.stdout).toMatch(/already proposed as WI-0010/);
    // done as: close the sent-back one by hand in the fixture copy.
    const path = join(cwd, 'ledger/work/WI-0011.md');
    await writeFile(
      path,
      (await readFile(path, 'utf8')).replace('status: proposed', 'status: done'),
    );
    expect((await brain('retro', '--dry-run')).stdout).toMatch(/done as WI-0011, no new evidence/);
  });

  it('REQ-373 held back findings past the cap are printed as held back', async () => {
    for (let i = 7; i <= 12; i++) {
      const id = `MISS-${String(i).padStart(4, '0')}`;
      await writeFile(
        join(cwd, `ledger/misses/${id}.md`),
        `---\nid: ${id}\ntype: miss\ntitle: "M"\nowner: ana\nstatus: open\ncreated: 2026-11-30\nupdated: 2026-11-30\nwhat_happened: "x"\n---\n`,
      );
    }
    const r = await brain('retro', '--dry-run');
    expect(r.stdout.match(/^ {2}would propose /gm)).toHaveLength(5);
    expect(r.stdout.match(/^ {2}held back /gm)).toHaveLength(3);
  });

  it('REQ-374 --json prints the keys and types', async () => {
    const r = await brain('retro', '--json', '--dry-run');
    expect(r.code).toBe(EXIT.ok);
    const json = JSON.parse(r.stdout) as Record<string, unknown>;
    expect(json).toMatchObject({ since: '2026-11-17', today: TODAY, dryRun: true, written: 0 });
    expect(json.gatesNote).toBe(GATES_NOTE);
    const findings = json.findings as Record<string, unknown>[];
    expect(findings[0]).toEqual({
      rule: 'repeat',
      key: 'repeat:MISS-0001',
      evidence: ['MISS-0001', 'MISS-0002'],
      title: 'Retro: put the fix for MISS-0001 where it runs (repeated 2 times)',
      outcome: 'would propose',
    });
    expect(findings[1]).toMatchObject({ outcome: 'would propose', earlier: 'WI-0004' });
    expect(findings[2]).toMatchObject({ outcome: 'rejected', id: 'WI-0005' });
    expect(json.counts).toEqual({
      openInWindow: 2,
      openOutside: 2,
      chains: 1,
      failedVerifications: 3,
    });
    expect(Array.isArray(json.belowThreshold)).toBe(true);
    expect(Array.isArray(json.unreadable)).toBe(true);
    const rate = json.repeatRate as Record<string, Record<string, number>>;
    expect(rate.allTime).toEqual({ misses: 5, repeats: 1, rate: 0.2 });
    expect(typeof rate.last28?.rate).toBe('number');
  });

  it('REQ-375 exits 1 on a held lock and on a ledger with no config; a dry run ignores the lock', async () => {
    await writeFile(join(cwd, 'ledger/.retro.lock'), 'held\n');
    const locked = await brain('retro');
    expect(locked.code).toBe(EXIT.refused);
    expect(locked.stderr).toMatch(/^Refused: another "brain retro" is running/);
    expect((await brain('retro', '--dry-run')).code).toBe(EXIT.ok);
    await rm(join(cwd, 'ledger/config.yaml'));
    expect((await brain('retro', '--dry-run')).code).toBe(EXIT.refused);
  });

  it('REQ-375 --dry-run exits 0 on ./ledger and examples/demo/ledger and changes neither', async () => {
    for (const ledger of ['ledger', 'examples/demo/ledger']) {
      const before = await hashes(join(repo, ledger));
      const r = await brainIn(repo, '--ledger', ledger, 'retro', '--dry-run');
      expect(r.code, `${ledger}: ${r.stderr}`).toBe(EXIT.ok);
      expect(await hashes(join(repo, ledger))).toEqual(before);
    }
  });
});

describe('REQ-383 the words', () => {
  it('REQ-383 the guide and AGENTS.md describe brain retro; the roadmap keeps WI-0031 planned', async () => {
    const guide = await readFile(join(repo, 'docs/guide/retro.md'), 'utf8');
    for (const re of [
      /brain retro/,
      /proposed work item/,
      /agent may run it/,
      /person accepts or rejects/,
      /cannot (tell|judge)/,
    ]) {
      expect(guide).toMatch(re);
    }
    const agents = await readFile(join(repo, 'AGENTS.md'), 'utf8');
    expect(agents).toMatch(/brain retro/);
    expect(agents).toMatch(/SPEC-0021/);
    const site = await readFile(join(repo, 'site/index.html'), 'utf8');
    expect(site).toMatch(/PLANNED<\/span> <span class="wi">WI-0031<\/span>/);
    const item = await readFile(join(repo, 'ledger/work/WI-0031.md'), 'utf8');
    expect(item).toMatch(/^status: proposed$/m);
  });
});
