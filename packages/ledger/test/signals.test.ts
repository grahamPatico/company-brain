// SPEC-0027 (draft): the local signal store and the signal rules in the library, REQ-490 and
// REQ-494 to REQ-497. Every ledger here sits in a temporary folder as `<tmp>/ledger`, so the
// signal file lands in `<tmp>/.brain`, never in the repository.
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import {
  buildDigest,
  formatDigest,
  loadLedger,
  readRejections,
  readSignals,
  recordSignal,
  RETRO_SIGNAL_RULES,
  retroPlan,
  sanitizeSignal,
  signalEvidence,
  signalsEnabled,
  signalsPath,
  SIGNALS_MAX_LINES,
  stringifyRecord,
  summarizeSignals,
  type Signal,
} from '../src/index.js';

const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
const TODAY = '2026-12-01';
const SINCE = '2026-11-17';

let dir: string;
let root: string;

async function write(data: Record<string, unknown>, body = ''): Promise<void> {
  const folder = { fact: 'facts', surface: 'surfaces', work_item: 'work' }[data.type as string];
  await mkdir(join(root, folder ?? ''), { recursive: true });
  await writeFile(join(root, folder ?? '', `${String(data.id)}.md`), stringifyRecord(data, body));
}

function fact(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    type: 'fact',
    title: `Claim ${id}`,
    owner: 'ana',
    status: 'current',
    created: '2026-06-01',
    updated: '2026-06-01',
    source: 'a contract',
    source_date: '2026-06-01',
    grade: 'own_account',
    ...extra,
  };
}

async function hashes(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (d: string): Promise<void> => {
    for (const entry of await readdir(d, { withFileTypes: true })) {
      const path = join(d, entry.name);
      if (entry.isDirectory()) await walk(path);
      else
        out[relative(root, path)] = createHash('sha256')
          .update(await readFile(path))
          .digest('hex');
    }
  };
  await walk(root);
  return out;
}

const on = (): void => {
  vi.stubEnv('BRAIN_NO_SIGNALS', '0');
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'brain-signals-'));
  root = join(dir, 'ledger');
  await mkdir(root, { recursive: true });
  await writeFile(
    join(root, 'config.yaml'),
    stringify({
      owners: [
        { handle: 'ana', wip_cap: 2 },
        { handle: 'ben', wip_cap: 2 },
      ],
      default_wip_cap: 2,
    }),
  );
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('the signal store (REQ-490)', () => {
  it('REQ-490 lives in .brain beside the ledger folder, never inside it', () => {
    expect(signalsPath(root)).toBe(join(dir, '.brain', 'signals.jsonl'));
    expect(relative(root, signalsPath(root)).startsWith('..')).toBe(true);
  });

  it('REQ-490 is off in the test suite, and BRAIN_NO_SIGNALS=1 in the given env turns it off', async () => {
    expect(signalsEnabled()).toBe(false);
    expect(await recordSignal(root, { kind: 'search_zero', source: 'cli', query: 'zebra' })).toBe(
      false,
    );
    on();
    expect(signalsEnabled()).toBe(true);
    expect(
      await recordSignal(
        root,
        { kind: 'search_zero', source: 'cli', query: 'zebra' },
        { env: { BRAIN_NO_SIGNALS: '1' } },
      ),
    ).toBe(false);
    await expect(readFile(signalsPath(root))).rejects.toThrow();
    expect(
      await recordSignal(
        root,
        { kind: 'search_zero', source: 'cli', query: 'zebra' },
        { today: TODAY },
      ),
    ).toBe(true);
    expect(await readSignals(root)).toEqual([
      { ts: `${TODAY}T00:00:00.000Z`, kind: 'search_zero', source: 'cli', query: 'zebra' },
    ]);
  });

  it('REQ-490 drops secret-like and email queries, and short ones; keeps a plain long phrase', () => {
    const ts = `${TODAY}T00:00:00.000Z`;
    for (const query of [
      'ghp_abcdefghijklmnop1234',
      'github_pat_11ABCDEFG_xyz',
      'sk-live1234567890abcd',
      'xoxb-1234-5678-abcdefgh',
      'AKIAABCDEFGHIJKLMNOP',
      'Bearer abcdef123456789',
      'eyJhbGciOiJ.eyJzdWIiOiIx.sig',
      '-----BEGIN RSA PRIVATE KEY-----',
      'password=hunter22',
      'api_key: 12345678',
      'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8',
      'someone@example.org',
      'ab',
    ]) {
      expect(sanitizeSignal({ kind: 'search_zero', source: 'cli', query }, ts), query).toBe(
        undefined,
      );
    }
    const kept = sanitizeSignal(
      {
        kind: 'search_zero',
        source: 'cli',
        query: `winter-lights-shipping-cutoff-policy-for-dealers\n${'x'.repeat(80)}`,
      },
      ts,
    );
    expect(kept?.kind === 'search_zero' && kept.query.length).toBe(64);
    expect(kept?.kind === 'search_zero' && kept.query).not.toMatch(/\n/);
    const flag = sanitizeSignal(
      {
        kind: 'fact_flag',
        source: 'cli',
        id: 'FACT-0001',
        reason_code: 'outdated',
        note: 'ask someone@example.org',
      },
      ts,
    );
    expect(flag).toEqual({
      ts,
      kind: 'fact_flag',
      source: 'cli',
      id: 'FACT-0001',
      reason_code: 'outdated',
    });
    expect(
      sanitizeSignal(
        { kind: 'fact_flag', source: 'cli', id: 'FACT-0001', reason_code: 'nope' as 'unclear' },
        ts,
      ),
    ).toBe(undefined);
  });

  it('REQ-490 a zero-hit query typed letter by letter is recorded once; a repeat search is kept', async () => {
    on();
    const t0 = new Date('2026-12-01T10:00:00.000Z');
    const at = (s: number): Date => new Date(t0.getTime() + s * 1000);
    for (const [q, s] of [
      ['zeb', 0],
      ['zebr', 1],
      ['zebra', 2],
      ['zebra', 30],
      ['zebrafish', 200],
    ] as const) {
      await recordSignal(root, { kind: 'search_zero', source: 'app', query: q }, { now: at(s) });
    }
    const queries = (await readSignals(root)).map((e) => (e.kind === 'search_zero' ? e.query : ''));
    expect(queries).toEqual(['zebra', 'zebra', 'zebrafish']);
  });

  it('REQ-490 keeps at most 10,000 lines and none older than 90 days', async () => {
    on();
    await mkdir(join(dir, '.brain'));
    const line = (day: string, n: number): string =>
      JSON.stringify({
        ts: `${day}T00:00:00.000Z`,
        kind: 'record_open',
        source: 'cli',
        id: `FACT-${String(n).padStart(4, '0')}`,
        stale: false,
        out_of_sync: false,
      });
    const lines = [line('2026-08-01', 1)];
    for (let n = 0; n < SIGNALS_MAX_LINES + 5; n += 1) lines.push(line('2026-11-30', n));
    await writeFile(signalsPath(root), `${lines.join('\n')}\nnot json\n`);
    await recordSignal(root, { kind: 'gate_refusal', source: 'cli', gate: 'G2' }, { today: TODAY });
    const text = await readFile(signalsPath(root), 'utf8');
    const kept = text.trim().split('\n');
    expect(kept).toHaveLength(SIGNALS_MAX_LINES);
    expect(text).not.toContain('2026-08-01');
    expect(text).not.toContain('not json');
    expect(JSON.parse(kept.at(-1) ?? '{}')).toMatchObject({ kind: 'gate_refusal', gate: 'G2' });
  });

  it('REQ-490 writes nothing without a config.yaml, or through a symlinked .brain', async () => {
    on();
    const bare = join(dir, 'not-a-ledger', 'inner');
    await mkdir(bare, { recursive: true });
    expect(await recordSignal(bare, { kind: 'search_zero', source: 'cli', query: 'zebra' })).toBe(
      false,
    );
    await mkdir(join(root, 'facts'), { recursive: true });
    await symlink(join(root, 'facts'), join(dir, '.brain'));
    const before = await hashes();
    expect(await recordSignal(root, { kind: 'search_zero', source: 'cli', query: 'zebra' })).toBe(
      false,
    );
    expect(await hashes()).toEqual(before);
    expect(await readdir(join(root, 'facts'))).toEqual([]);
  });

  it('REQ-490 recording writes nothing under the ledger folder', async () => {
    on();
    await write(fact('FACT-0001'));
    const before = await hashes();
    await recordSignal(root, {
      kind: 'record_open',
      source: 'cli',
      id: 'FACT-0001',
      stale: true,
      out_of_sync: false,
    });
    await recordSignal(root, {
      kind: 'fact_flag',
      source: 'cli',
      id: 'FACT-0001',
      reason_code: 'unclear',
    });
    expect(await hashes()).toEqual(before);
    expect(await readSignals(root)).toHaveLength(2);
  });
});

// ---------- the signal rules ----------

const ev = (day: string, e: Record<string, unknown>): Signal =>
  ({ ts: `${day}T00:00:00.000Z`, source: 'app', ...e }) as unknown as Signal;
const opens = (id: string, n: number, day = '2026-11-28'): Signal[] =>
  Array.from({ length: n }, () =>
    ev(day, { kind: 'record_open', id, stale: true, out_of_sync: false }),
  );
const zero = (query: string, n: number): Signal[] =>
  Array.from({ length: n }, (_, i) =>
    ev(`2026-11-2${String(i + 1)}`, { kind: 'search_zero', query }),
  );

async function rulesLedger(): Promise<void> {
  await write(fact('FACT-0001')); // stale: last confirmed 2026-06-01
  await write(fact('FACT-0002', { updated: '2026-11-25' })); // fresh
  await write(fact('FACT-0003', { status: 'retired' }));
  await write(fact('FACT-0004')); // stale, opened only 4 times
  await write(fact('FACT-0005', { title: 'Winter lights ship within 5 business days' }));
}

describe('the signal rules (REQ-494, REQ-495)', () => {
  it('REQ-494 hot-stale needs 5 stale opens of a current fact that is still stale', async () => {
    await rulesLedger();
    const ledger = await loadLedger(root);
    const events = [
      ...opens('FACT-0001', 5),
      ...opens('FACT-0002', 6), // opened while stale, verified since: not proposed
      ...opens('FACT-0003', 6), // retired
      ...opens('FACT-0004', 4), // one short
      ...opens('FACT-0001', 3, '2026-10-01'), // outside the window
    ];
    const out = signalEvidence(ledger, events, [], SINCE, TODAY);
    expect(out.findings.map((f) => f.key)).toEqual(['hot-stale:FACT-0001']);
    expect(out.findings[0]).toMatchObject({
      rule: 'hot-stale',
      owner: 'ana',
      count: 5,
      title: 'Retro: verify or update FACT-0001 (opened 5 times while stale)',
      evidence: [
        'FACT-0001@2026-11-28',
        'FACT-0001@2026-11-28#2',
        'FACT-0001@2026-11-28#3',
        'FACT-0001@2026-11-28#4',
        'FACT-0001@2026-11-28#5',
      ],
    });
  });

  it('REQ-494 missing-topic needs 3 zero-hit searches of the same words that still find nothing', async () => {
    await rulesLedger();
    const ledger = await loadLedger(root);
    const events = [
      ...zero('Cargo  Bike Mount', 2),
      ...zero('cargo bike mount', 1),
      ...zero('pedal torque', 2), // one short
      ...zero('winter lights', 3), // finds FACT-0005 now
    ];
    const out = signalEvidence(ledger, events, [], SINCE, TODAY);
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]).toMatchObject({
      rule: 'missing-topic',
      key: 'missing-topic:cargo-bike-mount',
      title: 'Retro: add a record or alias for "cargo bike mount" (3 zero-hit searches)',
      evidence: ['search@2026-11-21', 'search@2026-11-21#2', 'search@2026-11-22'],
      count: 3,
    });
    expect(out.findings[0]?.owner).toBeUndefined();
  });

  it('REQ-494 flagged-fact needs one flag on a current fact or active surface', async () => {
    await rulesLedger();
    const ledger = await loadLedger(root);
    const events = [
      ev('2026-11-29', { kind: 'fact_flag', id: 'FACT-0002', reason_code: 'outdated' }),
      ev('2026-11-30', { kind: 'fact_flag', id: 'FACT-0002', reason_code: 'unclear' }),
      ev('2026-11-30', { kind: 'fact_flag', id: 'FACT-0003', reason_code: 'unclear' }),
    ];
    const out = signalEvidence(ledger, events, [], SINCE, TODAY);
    expect(out.findings.map((f) => [f.key, f.title])).toEqual([
      ['flagged-fact:FACT-0002', 'Retro: check flagged record FACT-0002 (outdated, unclear)'],
    ]);
  });

  it('REQ-494 proposal-churn needs 3 rejected proposals for one record in 30 days', async () => {
    await rulesLedger();
    const ledger = await loadLedger(root);
    const rej = (target: string, n: number, on: string) => ({
      name: `${target}-${String(n)}`,
      target,
      on,
    });
    const out = signalEvidence(
      ledger,
      [],
      [
        rej('FACT-0002', 1, '2026-11-05'),
        rej('FACT-0002', 2, '2026-11-10'),
        rej('FACT-0002', 3, '2026-11-20'),
        rej('FACT-0001', 1, '2026-10-01'), // older than 30 days
        rej('FACT-0001', 2, '2026-11-20'),
        rej('FACT-0001', 3, '2026-11-21'),
      ],
      SINCE,
      TODAY,
    );
    expect(out.findings.map((f) => [f.key, f.evidence])).toEqual([
      [
        'proposal-churn:FACT-0002',
        ['FACT-0002@2026-11-05', 'FACT-0002@2026-11-10', 'FACT-0002@2026-11-20'],
      ],
    ]);
  });

  it('REQ-494 the new keys and tokens dedup through retroPlan like the old ones', async () => {
    await rulesLedger();
    const findings = signalEvidence(
      await loadLedger(root),
      [...opens('FACT-0001', 5), ...zero('cargo bike mount', 3)],
      [],
      SINCE,
      TODAY,
    ).findings;
    await write(
      {
        id: 'WI-0001',
        type: 'work_item',
        title: 'Retro: earlier',
        owner: 'ana',
        status: 'proposed',
        kind: 'task',
        next_action: 'review',
        due: '2026-12-15',
        risk_class: 'standard',
        checker: 'ben',
        created: TODAY,
        updated: TODAY,
      },
      `## Retro ${TODAY}\n\nRetro-key: missing-topic:cargo-bike-mount\nEvidence: search@2026-11-21, search@2026-11-21#2, search@2026-11-22\n`,
    );
    const plan = retroPlan(await loadLedger(root), findings, TODAY);
    expect(plan.unreadable).toEqual([]);
    expect(plan.entries.map((e) => [e.finding.key, e.mark])).toEqual([
      ['hot-stale:FACT-0001', 'new'],
      ['missing-topic:cargo-bike-mount', 'already proposed'],
    ]);
  });

  it('REQ-495 fifty gate refusals are counted and never become a finding', async () => {
    await rulesLedger();
    const events = [
      ...Array.from({ length: 40 }, () => ev('2026-11-30', { kind: 'gate_refusal', gate: 'G2' })),
      ...Array.from({ length: 10 }, () => ev('2026-11-30', { kind: 'gate_refusal', gate: 'G3' })),
    ];
    const out = signalEvidence(await loadLedger(root), events, [], SINCE, TODAY);
    expect(out.findings).toEqual([]);
    expect(out.signals.gateRefusals).toEqual({ G2: 40, G3: 10 });
    expect(out.signals.caveat).toMatch(/this machine only/);
    expect(out.signals.caveat).toMatch(/never proposes changing a gate/);
    for (const rule of RETRO_SIGNAL_RULES) expect(rule).not.toMatch(/gate|G\d/i);
  });

  it('REQ-494 readRejections reads only rejected entries of the archive', async () => {
    const archive = join(root, 'proposals', 'archive');
    await mkdir(archive, { recursive: true });
    const text = (outcome: string, on: string): string =>
      `---\n# outcome: ${outcome}\n# by: ana\n# on: ${on}\n# reason: no\nid: FACT-0002\ntitle: x\n---\n`;
    await writeFile(join(archive, 'FACT-0002-1.md'), text('rejected', '2026-11-20'));
    await writeFile(join(archive, 'FACT-0002-2.md'), text('approved', '2026-11-21'));
    await writeFile(join(archive, 'notes.md'), text('rejected', '2026-11-21'));
    expect(await readRejections(root)).toEqual([
      { name: 'FACT-0002-1', target: 'FACT-0002', on: '2026-11-20' },
    ]);
  });
});

describe('the digest line (REQ-496)', () => {
  it('REQ-496 buildDigest shows a passed summary and omits it otherwise', async () => {
    await rulesLedger();
    const ledger = await loadLedger(root);
    const summary = summarizeSignals(
      [
        ...zero('cargo bike mount', 3),
        ...opens('FACT-0001', 5),
        ev('2026-11-30', { kind: 'gate_refusal', gate: 'G1' }),
      ],
      TODAY,
    );
    const withLine = formatDigest(buildDigest(ledger, [], TODAY, { signals: summary }), 'ledger');
    expect(withLine).toContain('Local friction (14 days, this machine)');
    expect(withLine).toContain('3 zero-hit searches (1 repeated 3 or more times)');
    expect(withLine).toContain('5 opens while stale or out of sync (1 records 5 or more times)');
    expect(withLine).toContain('1 gate refusals');
    const plain = formatDigest(buildDigest(ledger, [], TODAY), 'ledger');
    expect(plain).not.toContain('Local friction');
    const empty = formatDigest(
      buildDigest(ledger, [], TODAY, { signals: summarizeSignals([], TODAY) }),
      'ledger',
    );
    expect(empty).not.toContain('Local friction');
  });

  it('REQ-496 REQ-274 digest.ts still reads no file: it imports only a type from signals', async () => {
    const text = await readFile(join(srcDir, 'digest.ts'), 'utf8');
    expect(text).toContain("import type { SignalSummary } from './signals.js';");
    expect(text).not.toMatch(/from 'node:fs/);
    expect(text).not.toMatch(/\breadSignals\b|\brecordSignal\b/);
  });
});

describe('safety (REQ-497)', () => {
  it('REQ-497 signals.ts imports only node: modules and this library, and no write function', async () => {
    const text = await readFile(join(srcDir, 'signals.ts'), 'utf8');
    const froms = [...text.matchAll(/from '([^']+)'/g)].map((m) => m[1] ?? '');
    for (const from of froms) expect(from, from).toMatch(/^(node:|\.\/)/);
    for (const name of [
      'writeRecord',
      'writeLedgerFile',
      'updateRecord',
      'proposeRecord',
      'approveProposal',
      'rejectProposal',
      'closeRecord',
      'stopRecord',
      'applyStatus',
      'verifyRecord',
      'changeFact',
    ]) {
      expect(text).not.toMatch(new RegExp(`\\b${name}\\b`));
    }
    expect(text).not.toMatch(/fetch\(|https?:/);
  });

  it('REQ-497 a hostile query reaches a retro title only as one line', async () => {
    await rulesLedger();
    const ledger = await loadLedger(root);
    const q = 'zork <script>alert(1)</script> "x"';
    const events = Array.from({ length: 3 }, () =>
      sanitizeSignal(
        { kind: 'search_zero', source: 'app', query: `${q}\u0007\n` },
        `${TODAY}T00:00:00.000Z`,
      ),
    ).filter((e): e is Signal => e !== undefined);
    const [finding] = signalEvidence(ledger, events, [], SINCE, TODAY).findings;
    expect(finding?.title).not.toContain('\n');
    expect(finding?.title).not.toContain(String.fromCharCode(7));
    expect(finding?.key).toBe('missing-topic:zork-script-alert-1-script-x');
    expect(dirname(signalsPath(root))).toBe(join(dir, '.brain'));
  });
});
