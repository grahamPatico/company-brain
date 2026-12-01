// SPEC-0027 (draft) through the CLI: the find and refusal hooks (REQ-491), brain flag (REQ-492),
// brain signals (REQ-493), the done test of retro --with-signals (REQ-494, REQ-495), the digest
// line (REQ-496) and the docs (REQ-498). Each ledger is `<tmp>/ledger`, so the signal file lands
// in `<tmp>/.brain` and never in the repository.
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkLedger,
  loadLedger,
  readSignals,
  recordSignal,
  signalsPath,
  stringifyRecord,
} from '@company-brain/ledger';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXIT, run } from '../src/index.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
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
      else
        out[path] = createHash('sha256')
          .update(await readFile(join(root, path)))
          .digest('hex');
    }
  };
  await walk('');
  return out;
}

function fact(id: string, title: string, updated: string): Record<string, unknown> {
  return {
    id,
    type: 'fact',
    title,
    owner: 'ana',
    status: 'current',
    created: '2026-06-01',
    updated,
    source: 'the price list',
    source_date: updated,
    grade: 'own_account',
  };
}

async function put(folder: string, data: Record<string, unknown>): Promise<void> {
  await mkdir(join(root, folder), { recursive: true });
  await writeFile(join(root, folder, `${String(data.id)}.md`), stringifyRecord(data, ''));
}

beforeEach(async () => {
  vi.stubEnv('BRAIN_NO_SIGNALS', '0');
  cwd = await mkdtemp(join(tmpdir(), 'brain-cli-signals-'));
  root = join(cwd, 'ledger');
  await mkdir(root);
  await writeFile(
    join(root, 'config.yaml'),
    'owners:\n  - handle: ana\n    wip_cap: 3\n  - handle: ben\n    wip_cap: 3\ndefault_wip_cap: 3\n',
  );
  await put('facts', fact('FACT-0001', 'Dealer margin is 30 percent', '2026-06-01')); // stale
  await put('facts', fact('FACT-0002', 'Returns are accepted for 30 days', '2026-11-20'));
  await put('facts', fact('FACT-0003', 'Warranty covers two years', '2026-11-20'));
  await put('surfaces', {
    id: 'SURF-0001',
    type: 'surface',
    title: 'Dealer price sheet',
    owner: 'ana',
    status: 'active',
    created: '2026-06-01',
    updated: '2026-11-20',
    location: 'docs/dealers.md',
    cites: ['FACT-0001'],
    verified: '2026-11-20',
  });
});

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

describe('hooks (REQ-491)', () => {
  it('REQ-491 a zero-hit brain find is recorded; a hit is not; output and ledger are unchanged', async () => {
    const before = await hashes();
    const miss = await brain('find', 'cargo bike mount');
    expect(miss.code).toBe(0);
    const hit = await brain('find', 'warranty');
    expect(hit.code).toBe(0);
    expect(hit.stdout).toContain('FACT-0003');
    expect(await hashes()).toEqual(before);
    expect(await readSignals(root)).toEqual([
      {
        ts: `${TODAY}T00:00:00.000Z`,
        kind: 'search_zero',
        source: 'cli',
        query: 'cargo bike mount',
      },
    ]);
  });

  it('REQ-491 BRAIN_NO_SIGNALS=1 records nothing and prints the same', async () => {
    const on = await brain('find', 'cargo bike mount');
    vi.stubEnv('BRAIN_NO_SIGNALS', '1');
    await rm(join(cwd, '.brain'), { recursive: true, force: true });
    const off = await brain('find', 'cargo bike mount');
    expect(off).toEqual(on);
    expect(await readSignals(root)).toEqual([]);
  });

  it('REQ-491 a gate refusal in the CLI records the gate and the record type, nothing more', async () => {
    const before = await hashes();
    const r = await brain(
      'new',
      'work_item',
      '--title',
      'secret plan ghp_abcdefghijklmnop1234',
      '--owner',
      'ana',
      '--status',
      'active',
      '--set',
      'kind=task',
      '--set',
      'next_action=x',
      '--set',
      'due=2026-12-30',
      '--set',
      'risk_class=low',
      '--set',
      'checker=ben',
    );
    expect(r.code).toBe(EXIT.refused);
    expect(r.stderr).toMatch(/^Refused: .*G2/s);
    expect(await hashes()).toEqual(before);
    const events = await readSignals(root);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'gate_refusal', source: 'cli', gate: 'G2' });
    expect(JSON.stringify(events)).not.toMatch(/secret|ghp_/);
  });
});

describe('brain flag (REQ-492)', () => {
  it('REQ-492 flags a current fact or active surface, writes only a signal, and refuses the rest', async () => {
    const before = await hashes();
    const r = await brain(
      'flag',
      'FACT-0002',
      '--reason',
      'outdated',
      '--note',
      'new policy in Jan',
    );
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toMatch(
      /Flagged FACT-0002 \(outdated\) on this machine\. FACT-0002 is unchanged/,
    );
    expect((await brain('flag', 'SURF-0001', '--reason', 'contradicted')).code).toBe(0);
    expect(await hashes()).toEqual(before);
    expect(
      (await readSignals(root)).map((e) => e.kind === 'fact_flag' && [e.id, e.reason_code, e.note]),
    ).toEqual([
      ['FACT-0002', 'outdated', 'new policy in Jan'],
      ['SURF-0001', 'contradicted', undefined],
    ]);
    const bad = await brain('flag', 'FACT-0002', '--reason', 'approve-it');
    expect(bad.code).toBe(EXIT.usage);
    expect(bad.stderr).toMatch(/--reason must be one of/);
    const missing = await brain('flag', 'FACT-0999', '--reason', 'unclear');
    expect(missing.code).toBe(EXIT.usage);
    const notFact = await brain('flag', 'GOAL-0001', '--reason', 'unclear');
    expect(notFact.code).toBe(EXIT.usage);
    expect(await readSignals(root)).toHaveLength(2);
  });

  it('REQ-492 with signals off it says so and records nothing', async () => {
    vi.stubEnv('BRAIN_NO_SIGNALS', '1');
    const r = await brain('flag', 'FACT-0002', '--reason', 'unclear');
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/Signals are off/);
    await expect(readFile(signalsPath(root))).rejects.toThrow();
  });
});

describe('brain signals (REQ-493)', () => {
  it('REQ-493 lists, summarizes, prints JSON and clears, without touching the ledger', async () => {
    const before = await hashes();
    await brain('find', 'cargo bike mount');
    await brain('flag', 'FACT-0002', '--reason', 'outdated');
    const all = await brain('signals');
    expect(all.code).toBe(0);
    expect(all.stdout).toMatch(
      /^Local signals in \.brain\/signals\.jsonl \(recording\), 2026-11-18 to 2026-12-01$/m,
    );
    expect(all.stdout).toMatch(/search_zero +"cargo bike mount"/);
    expect(all.stdout).toMatch(/fact_flag +FACT-0002 outdated/);
    const summary = await brain('signals', '--summary');
    expect(summary.stdout).not.toMatch(/search_zero/);
    expect(summary.stdout).toMatch(/Zero-hit searches: 1/);
    expect(summary.stdout).toMatch(/Flagged records: 1: FACT-0002 \(outdated\)/);
    expect(summary.stdout).toMatch(/never a reason to change a gate/);
    const json = JSON.parse((await brain('signals', '--json')).stdout) as {
      file: string;
      recording: boolean;
      events: unknown[];
    };
    expect(json.file).toBe('.brain/signals.jsonl');
    expect(json.recording).toBe(true);
    expect(json.events).toHaveLength(2);
    expect((await brain('signals', '--summary', '--clear')).code).toBe(EXIT.usage);
    expect((await brain('signals', '--clear')).stdout).toMatch(
      /^Cleared \.brain\/signals\.jsonl\./,
    );
    expect((await brain('signals', '--clear')).stdout).toMatch(/nothing to clear/);
    expect(await readSignals(root)).toEqual([]);
    expect(await hashes()).toEqual(before);
  });
});

describe('the SPEC-0027 done test (REQ-494, REQ-495)', () => {
  it('REQ-494 REQ-495 a dry run plans four, a run writes four proposed items, a second run writes none', async () => {
    const opts = { today: TODAY };
    for (let n = 0; n < 5; n += 1) {
      await recordSignal(
        root,
        { kind: 'record_open', source: 'app', id: 'FACT-0001', stale: true, out_of_sync: false },
        opts,
      );
    }
    for (let n = 0; n < 3; n += 1) expect((await brain('find', 'cargo bike mount')).code).toBe(0);
    expect((await brain('flag', 'FACT-0002', '--reason', 'outdated')).code).toBe(0);
    for (let n = 0; n < 50; n += 1) {
      await recordSignal(root, { kind: 'gate_refusal', source: 'app', gate: 'G2' }, opts);
    }
    const archive = join(root, 'proposals', 'archive');
    await mkdir(archive, { recursive: true });
    for (const [n, on] of [
      [1, '2026-11-10'],
      [2, '2026-11-20'],
      [3, '2026-11-28'],
    ] as const) {
      await writeFile(
        join(archive, `FACT-0003-${String(n)}.md`),
        `---\n# outcome: rejected\n# by: ana\n# on: ${on}\n# reason: not yet\nid: FACT-0003\ntype: fact\ntitle: Warranty covers three years\n---\n`,
      );
    }

    const first = await hashes();
    const dry = await brain('retro', '--with-signals', '--dry-run');
    expect(dry.code, dry.stderr).toBe(0);
    expect(dry.stdout.match(/^ {2}would propose /gm)).toHaveLength(4);
    for (const key of [
      'hot-stale:FACT-0001',
      'missing-topic:cargo-bike-mount',
      'flagged-fact:FACT-0002',
      'proposal-churn:FACT-0003',
    ]) {
      expect(dry.stdout).toContain(key);
    }
    expect(dry.stdout).toMatch(
      /Gate refusals \(local signals, \d+ events in the window\): G2 50\./,
    );
    expect(dry.stdout).toMatch(/never proposes changing a gate/);
    expect(dry.stdout).not.toContain('refused gate attempts are not logged');
    expect(dry.stdout).toContain('refused gate attempts are counted only on this machine');
    expect(dry.stdout).not.toMatch(/would propose .*G2/);
    expect(dry.stdout).toMatch(/Wrote 0 proposals; a run would write 4\./);
    expect(await hashes()).toEqual(first);

    const plain = await brain('retro', '--dry-run');
    expect(plain.stdout).not.toMatch(/hot-stale|missing-topic|flagged-fact|proposal-churn/);
    expect(plain.stdout).toContain('refused gate attempts are not logged');

    const wrote = await brain('retro', '--with-signals');
    expect(wrote.code, wrote.stderr).toBe(0);
    expect(wrote.stdout).toMatch(/Wrote 4 proposals\./);
    const after = await hashes();
    const added = Object.keys(after)
      .filter((k) => !(k in first))
      .sort();
    expect(added).toEqual([
      'work/WI-0001.md',
      'work/WI-0002.md',
      'work/WI-0003.md',
      'work/WI-0004.md',
    ]);
    for (const [path, hash] of Object.entries(first)) expect(after[path], path).toBe(hash);
    const ledger = await loadLedger(root);
    for (const file of added) {
      const record = ledger.records.find((r) => r.file === file);
      expect(record?.data.status).toBe('proposed');
      expect(record?.body).toMatch(/^Source: /m);
      expect(record?.body).not.toMatch(/gate|G2/i);
    }
    expect(checkLedger(ledger, TODAY)).toEqual([]);

    const again = await brain('retro', '--with-signals');
    expect(again.code, again.stderr).toBe(0);
    expect(again.stdout).toMatch(/Wrote 0 proposals\./);
    expect(again.stdout.match(/already proposed as WI-000\d/g)).toHaveLength(4);
    expect(await hashes()).toEqual(after);
  });
});

describe('brain digest (REQ-496)', () => {
  it('REQ-496 shows the local friction line when signals exist and writes nothing', async () => {
    const quiet = await brain('digest');
    expect(quiet.code).toBe(0);
    expect(quiet.stdout).not.toMatch(/Local friction/);
    await brain('find', 'cargo bike mount');
    const before = await hashes();
    const signalsBefore = await readFile(signalsPath(root), 'utf8');
    const loud = await brain('digest');
    expect(loud.code).toBe(0);
    expect(loud.stdout).toMatch(/Local friction \(14 days, this machine\)/);
    expect(await hashes()).toEqual(before);
    expect(await readFile(signalsPath(root), 'utf8')).toBe(signalsBefore);
    vi.stubEnv('BRAIN_NO_SIGNALS', '1');
    expect((await brain('digest')).stdout).not.toMatch(/Local friction/);
  });
});

describe('docs and repository (REQ-498)', () => {
  it('REQ-498 .gitignore ignores .brain/, and the docs name the commands and the agent rule', async () => {
    const read = (path: string): Promise<string> => readFile(join(repo, path), 'utf8');
    expect(await read('.gitignore')).toMatch(/^\.brain\/$/m);
    const readme = await read('README.md');
    expect(readme).toMatch(/brain flag/);
    expect(readme).toMatch(/brain signals/);
    expect(readme).toMatch(/SPEC-0027.*Built, spec draft/);
    expect(readme).toMatch(/Flag suspect/);
    const agents = await read('AGENTS.md');
    expect(agents).toMatch(/signals/i);
    expect(agents).toMatch(/never clear/i);
    const guide = await read('docs/guide/retro.md');
    expect(guide).toMatch(/--with-signals/);
    expect(await read('docs/specs/local-signals.md')).toMatch(/2026-12-01-neon-improvement\.md/);
  });
});
