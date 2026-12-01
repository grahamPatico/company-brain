// The done test of SPEC-0024 (REQ-460) and the CLI requirements REQ-458 and REQ-459, through the
// CLI on temporary copies of the fixture in test/fixtures/lineage, with today fixed at 2026-12-01.
// The fixture is a chain FACT-0001 -> FACT-0002 -> FACT-0003 -> SURF-0001 (each depends on the one
// before; the surface cites FACT-0003).
import { cp, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { run } from '../src/index.js';

const fixture = fileURLToPath(new URL('./fixtures/lineage/', import.meta.url));
const dirs: string[] = [];

async function copy(from = fixture): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'brain-lineage-'));
  dirs.push(cwd);
  await cp(from, cwd, { recursive: true });
  return cwd;
}
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

async function brain(cwd: string, ...argv: string[]) {
  let stdout = '';
  let stderr = '';
  const code = await run(['--today', '2026-12-01', '--ledger', 'ledger', ...argv], {
    cwd,
    env: {},
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
  });
  return { code, stdout, stderr };
}

async function tree(cwd: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (rel: string): Promise<void> => {
    for (const entry of await readdir(join(cwd, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(path);
      else {
        const text = await readFile(join(cwd, path), 'utf8');
        out[path] = `${text}|${String((await stat(join(cwd, path))).mtimeMs)}`;
      }
    }
  };
  await walk('');
  return out;
}

const changeFirst = (cwd: string) =>
  brain(
    cwd,
    'change',
    'FACT-0001',
    '--title',
    'Supplier unit cost is $370',
    '--set',
    'value=$370',
    '--reason',
    'Q1 factory quote',
  );

describe('SPEC-0024 done test', () => {
  it('REQ-460 a change flags the direct dependent; verify is a firewall; change cascades one step at a time', async () => {
    const cwd = await copy();
    // 1. A clean check.
    const clean = await brain(cwd, 'check');
    expect(clean.code, clean.stderr).toBe(0);

    // 2. Change FACT-0001: FACT-0002 out of sync, FACT-0003 and SURF-0001 at risk.
    const change = await changeFirst(cwd);
    expect(change.code, change.stderr).toBe(0);
    expect(change.stdout).toContain('No active surface cites FACT-0001.');
    expect(change.stdout).toMatch(/FACT-0002 {2}OUT OF SYNC 0 day\(s\) +bob +direct/);
    expect(change.stdout).toMatch(/FACT-0003 {2}at risk +cy +via FACT-0002/);
    expect(change.stdout).toMatch(/SURF-0001 {2}at risk +cy +via FACT-0002 -> FACT-0003/);
    expect(change.stdout).toMatch(/Tell:\n {2}bob: FACT-0002\n$/);
    const failing = await brain(cwd, 'check');
    expect(failing.code).toBe(1);
    expect(failing.stderr.match(/\[G7 upstream in sync\]/g)).toHaveLength(1);
    expect(failing.stderr).toMatch(/\[G7 upstream in sync\] FACT-0002 .*brain verify FACT-0002/);
    const impact = await brain(cwd, 'impact', 'FACT-0001');
    expect(impact.stdout).toMatch(/FACT-0002.*\n.*FACT-0003.*\n.*\n.*SURF-0001/);
    const trace = await brain(cwd, 'trace', 'FACT-0002');
    expect(trace.code).toBe(0);
    expect(trace.stdout).toContain('sync: OUT OF SYNC (G7: FACT-0001)');
    expect(trace.stdout).toMatch(/- FACT-0001 {2}Supplier unit cost is \$370 .* STALE/);
    expect(trace.stdout).toMatch(/- FACT-0003 .*\n {4}- SURF-0001 {2}store: pricing page/);

    // 3. The firewall branch, on its own copy: verify clears G7 and nothing further down moves.
    const firewall = await copy(cwd);
    const facts3 = await readFile(join(firewall, 'ledger/facts/FACT-0003.md'), 'utf8');
    const surf = await readFile(join(firewall, 'ledger/surfaces/SURF-0001.md'), 'utf8');
    const verify = await brain(firewall, 'verify', 'FACT-0002', '--note', 'absorbed in margin');
    expect(verify.code, verify.stderr).toBe(0);
    const fact2 = await readFile(join(firewall, 'ledger/facts/FACT-0002.md'), 'utf8');
    expect(fact2).toMatch(/^updated: 2026-11-15$/m);
    expect(fact2).toMatch(/^verified: 2026-12-01$/m);
    expect(fact2).toMatch(
      /^Upstream: FACT-0001 \(updated 2026-12-01, fingerprint [0-9a-f]{16}\)$/m,
    );
    const afterVerify = await brain(firewall, 'check');
    expect(afterVerify.code, afterVerify.stderr).toBe(0);
    expect(await readFile(join(firewall, 'ledger/facts/FACT-0003.md'), 'utf8')).toBe(facts3);
    expect(await readFile(join(firewall, 'ledger/surfaces/SURF-0001.md'), 'utf8')).toBe(surf);

    // 4. The cascade branch: change FACT-0002, then FACT-0003, and G6 trips on SURF-0001.
    const second = await brain(
      cwd,
      'change',
      'FACT-0002',
      '--title',
      'Trail camera landed cost is $420 per unit',
      '--set',
      'value=$420',
      '--reason',
      'supplier cost rise',
    );
    expect(second.code, second.stderr).toBe(0);
    expect(second.stdout).toMatch(/FACT-0003 {2}OUT OF SYNC 0 day\(s\) +cy +direct/);
    const moved = await brain(cwd, 'check');
    expect(moved.stderr).toMatch(/\[G7 upstream in sync\] FACT-0003 /);
    expect(moved.stderr).not.toMatch(/\] FACT-0002 /);
    const third = await brain(
      cwd,
      'change',
      'FACT-0003',
      '--title',
      'Retail price is $840 at 50% margin',
      '--set',
      'value=$840',
      '--reason',
      'landed cost rise',
    );
    expect(third.code, third.stderr).toBe(0);
    expect(third.stdout).toMatch(/SURF-0001 {2}OUT OF SYNC 0 day\(s\) +cy +store: pricing page/);
    const last = await brain(cwd, 'check');
    expect(last.code).toBe(1);
    expect(last.stderr).not.toMatch(/G7/);
    expect(last.stderr).toMatch(/\[G6 in sync\] SURF-0001 /);

    // 5. brain trace writes nothing.
    const before = await tree(cwd);
    expect((await brain(cwd, 'trace', 'FACT-0003')).code).toBe(0);
    expect((await brain(cwd, 'trace', 'FACT-0003', '--json')).code).toBe(0);
    expect(await tree(cwd)).toEqual(before);
  });
});

describe('REQ-458 brain trace', () => {
  it('REQ-458 prints the summary, the source chain, upstream and downstream', async () => {
    const cwd = await copy();
    const { code, stdout } = await brain(cwd, 'trace', 'FACT-0002');
    expect(code).toBe(0);
    expect(stdout).toBe(
      [
        'FACT-0002  Trail camera landed cost is $400 per unit',
        '  status: current  grade: worked_out  owner: bob  value: $400',
        '  updated: 2026-11-15  verified: never  sync: in sync',
        '',
        'Sources:',
        '  summary: Q4 unit economics sheet (2026-11-15)',
        '  - docs/finance/q4-unit-economics.md (2026-11-15)',
        '    via Factory quote 441 (2026-11-10) [table 2]',
        '  - Freight forwarder rate card (2026-11-12)',
        '',
        'Upstream (depends_on):',
        '  - FACT-0001  Supplier unit cost is $350  [value: $350, updated: 2026-11-15]  in sync',
        '',
        'Downstream:',
        '  - FACT-0003  Retail price is $800 at 50% margin  (owner: cy, value: $800)  in sync',
        '    - SURF-0001  store: pricing page  (owner: cy, verified: 2026-11-15)  in sync',
        '',
      ].join('\n'),
    );
  });

  it('REQ-458 --json prints the trace object', async () => {
    const cwd = await copy();
    const { code, stdout } = await brain(cwd, 'trace', 'FACT-0003', '--json');
    expect(code).toBe(0);
    const trace = JSON.parse(stdout) as Record<string, unknown>;
    expect(Object.keys(trace)).toEqual([
      'fact',
      'inSync',
      'stale',
      'upstream',
      'surfaces',
      'downstream',
      'truncated',
    ]);
    expect(trace.upstream).toMatchObject([
      { id: 'FACT-0002', inSync: true, upstream: [{ id: 'FACT-0001', inSync: true }] },
    ]);
    expect(trace.surfaces).toMatchObject([{ id: 'SURF-0001', inSync: true }]);
  });

  it('REQ-458 a control character in a source ref is not printed', async () => {
    const cwd = await copy();
    const file = join(cwd, 'ledger/facts/FACT-0001.md');
    const text = await readFile(file, 'utf8');
    // A YAML escape gets a control character past the file; the schema refuses it in `sources`,
    // so put it in the title, which the trace prints through oneLine.
    await writeFile(file, text.replace(/^title: .*$/m, 'title: "Cost\\e[31m is red"'));
    const { stdout } = await brain(cwd, 'trace', 'FACT-0002');
    expect(stdout).not.toContain('\u001b');
    expect(stdout).toContain('FACT-0001  Cost[31m is red');
  });

  it('REQ-458 a missing id, a surface id and a broken fact exit 1', async () => {
    const cwd = await copy();
    const missing = await brain(cwd, 'trace', 'FACT-0099');
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain('FACT-0099 not found');
    const surf = await brain(cwd, 'trace', 'SURF-0001');
    expect(surf.code).toBe(1);
    expect(surf.stderr).toContain('SURF-0001 is a surface, not a fact');
    await writeFile(
      join(cwd, 'ledger/facts/FACT-0004.md'),
      '---\nid: FACT-0004\ntype: fact\ntitle: x\n---\n',
    );
    const broken = await brain(cwd, 'trace', 'FACT-0004');
    expect(broken.code).toBe(1);
    expect(broken.stderr).toContain('FACT-0004 has schema errors');
  });
});

describe('REQ-459 change, impact, check and metrics', () => {
  it('REQ-459 impact --json keeps the old fields and adds the lineage ones', async () => {
    const cwd = await copy();
    await changeFirst(cwd);
    const { stdout } = await brain(cwd, 'impact', 'FACT-0001', '--json');
    const impact = JSON.parse(stdout) as Record<string, unknown>;
    expect(Object.keys(impact)).toEqual([
      'fact',
      'surfaces',
      'notify',
      'dependents',
      'downstreamSurfaces',
      'truncated',
    ]);
    expect(impact.notify).toEqual([{ person: 'bob', surfaces: [], facts: ['FACT-0002'] }]);
  });

  it('REQ-459 check exits 1 on G7 and 0 once resolved; metrics counts G7', async () => {
    const cwd = await copy();
    await changeFirst(cwd);
    expect((await brain(cwd, 'check')).code).toBe(1);
    const metrics = await brain(cwd, 'metrics');
    expect(metrics.stdout).toContain('check problems: G7 1');
    const json = JSON.parse((await brain(cwd, 'metrics', '--json')).stdout) as {
      issues: Record<string, number>;
    };
    expect(json.issues).toEqual({ G7: 1 });
    await brain(cwd, 'verify', 'FACT-0002');
    expect((await brain(cwd, 'check')).code).toBe(0);
  });

  it('REQ-459 a fact with no dependents prints exactly as before', async () => {
    const cwd = await copy();
    const { stdout } = await brain(cwd, 'impact', 'FACT-0003');
    expect(stdout).toBe(
      '1 surface(s) cite FACT-0003:\n  SURF-0001  in sync                cy             store: pricing page\n',
    );
  });
});
