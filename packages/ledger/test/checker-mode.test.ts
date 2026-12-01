import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify } from 'yaml';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildDigest,
  checkerMode,
  checkerProof,
  checkLedger,
  closeRecord,
  configSchema,
  doneTestCommands,
  FIELD_ORDER,
  formatDigest,
  formatIssue,
  GATE_NAMES,
  loadLedger,
  LOW_RISK_CAVEAT,
  PROOF_CHECKER,
  PROOF_MAX_PEOPLE,
  reportStep,
  REVIEW_HEADINGS,
  reviewPage,
  validateRecordData,
  verifyByCommand,
  verifyStep,
  type Issue,
  type Ledger,
} from '../src/index.js';
import { tempLedger, TODAY, workItem, type TempLedger } from './helpers.js';

let t: TempLedger;
const opts = { today: TODAY };

function decision(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    type: 'decision',
    title: `Decision ${id}`,
    owner: 'alice',
    status: 'accepted',
    decided_by: 'alice',
    date: TODAY,
    created: TODAY,
    updated: TODAY,
    gate_change: 'checker_mode',
    ...extra,
  };
}

async function config(extra: Record<string, unknown>, owners?: unknown[]): Promise<void> {
  await writeFile(
    join(t.root, 'config.yaml'),
    stringify({
      owners: owners ?? [{ handle: 'alice', wip_cap: 3 }],
      default_wip_cap: 3,
      ...extra,
    }),
  );
}

const ON = { checker_mode: { decision: 'DEC-0001' } };

async function load(): Promise<Ledger> {
  return loadLedger(t.root);
}

async function issues(): Promise<Issue[]> {
  return checkLedger(await load(), TODAY);
}

function proofItem(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return workItem(id, {
    checker: PROOF_CHECKER,
    done_test: 'Run `node -e "process.exit(0)"` and see it exit 0',
    ...extra,
  });
}

const VERIFIED = (by: string, verdict = 'pass', date = TODAY): string =>
  `## Verification ${date}\n\nVerdict: ${verdict}\nVerified by: ${by}\n\nEvidence:\n\nRan it.\n`;

beforeEach(async () => {
  t = await tempLedger([{ handle: 'alice', wip_cap: 3 }]);
});
afterEach(async () => {
  await t.cleanup();
});

describe('REQ-288 config and decision fields', () => {
  it('REQ-288 accepts checker_mode and guard, and refuses unknown keys inside either', () => {
    const base = { owners: [{ handle: 'ana', wip_cap: 1 }] };
    expect(configSchema.safeParse(base).success).toBe(true);
    expect(
      configSchema.safeParse({
        ...base,
        checker_mode: { decision: 'DEC-0001' },
        guard: { people: ['ana'] },
      }).success,
    ).toBe(true);
    expect(
      configSchema.safeParse({ ...base, checker_mode: { decision: 'DEC-0001', on: true } }).success,
    ).toBe(false);
    expect(configSchema.safeParse({ ...base, checker_mode: {} }).success).toBe(false);
    expect(configSchema.safeParse({ ...base, checker_mode: { decision: 'WI-0001' } }).success).toBe(
      false,
    );
    expect(configSchema.safeParse({ ...base, guard: { people: ['ana'], extra: 1 } }).success).toBe(
      false,
    );
  });

  it('REQ-288 decisions gain an optional gate_change whose only value is checker_mode', () => {
    expect(validateRecordData(decision('DEC-0001')).ok).toBe(true);
    const plain = decision('DEC-0001');
    delete plain.gate_change;
    expect(validateRecordData(plain).ok).toBe(true);
    expect(validateRecordData(decision('DEC-0001', { gate_change: 'wip_cap' })).ok).toBe(false);
    expect(FIELD_ORDER.indexOf('gate_change')).toBe(FIELD_ORDER.indexOf('supersedes') + 1);
  });

  it('REQ-288 the demo and project ledgers still load with no config problem', async () => {
    for (const dir of ['../../../examples/demo/ledger', '../../../ledger']) {
      const ledger = await loadLedger(fileURLToPath(new URL(dir, import.meta.url)));
      expect(ledger.config).toBeDefined();
      expect(ledger.loadIssues.filter((i) => i.gate === 'config')).toEqual([]);
      expect(checkerMode(ledger)).toEqual({ on: false, problems: [] });
    }
  });
});

describe('REQ-289 checkerMode', () => {
  it('REQ-289 is off with no problem when the key is absent', async () => {
    await t.write(decision('DEC-0001'));
    expect(checkerMode(await load())).toEqual({ on: false, problems: [] });
  });

  it('REQ-289 is on with an accepted decision that carries gate_change and one owner', async () => {
    await config(ON);
    await t.write(decision('DEC-0001'));
    const mode = checkerMode(await load());
    expect(mode).toEqual({ on: true, decision: 'DEC-0001', problems: [] });
    expect(PROOF_MAX_PEOPLE).toBe(2);
  });

  const refused: [string, () => Promise<void>, RegExp][] = [
    ['a missing decision', () => Promise.resolve(), /does not exist/],
    [
      'a proposed decision',
      async () => {
        await t.write(decision('DEC-0001', { status: 'proposed' }));
      },
      /is proposed; a person accepts it first/,
    ],
    [
      'a superseded decision',
      async () => {
        await t.write(decision('DEC-0001', { status: 'superseded' }));
      },
      /is superseded/,
    ],
    [
      'an accepted decision without gate_change',
      async () => {
        const d = decision('DEC-0001');
        delete d.gate_change;
        await t.write(d);
      },
      /does not carry gate_change: checker_mode/,
    ],
  ];
  for (const [name, arrange, message] of refused) {
    it(`REQ-289 refuses ${name}`, async () => {
      await config(ON);
      await arrange();
      const mode = checkerMode(await load());
      expect(mode.on).toBe(false);
      expect(mode.problems).toHaveLength(1);
      expect(mode.problems[0]?.gate).toBe('config');
      expect(mode.problems[0]?.message).toMatch(message);
      expect(mode.problems[0]?.message).toMatch(/checker mode is off$/);
    });
  }

  it('REQ-289 refuses more than two present owners, and counts no one who left', async () => {
    const three = [
      { handle: 'alice', wip_cap: 1 },
      { handle: 'bob', wip_cap: 1 },
      { handle: 'cat', wip_cap: 1 },
    ];
    await t.write(decision('DEC-0001'));
    await config(ON, three);
    const mode = checkerMode(await load());
    expect(mode.on).toBe(false);
    expect(mode.problems.map((p) => p.message).join('\n')).toMatch(
      /at most 2 people, and 3 owners/,
    );
    await config(ON, [...three.slice(0, 2), { handle: 'cat', wip_cap: 1, left: '2026-01-01' }]);
    expect(checkerMode(await load()).on).toBe(true);
  });

  it('REQ-289 refuses an owner whose handle is proof', async () => {
    await t.write(decision('DEC-0001'));
    await config(ON, [
      { handle: 'alice', wip_cap: 1 },
      { handle: 'proof', wip_cap: 0 },
    ]);
    const mode = checkerMode(await load());
    expect(mode.on).toBe(false);
    expect(mode.problems[0]?.message).toMatch(/reserved for checker mode/);
  });

  it('REQ-289 each problem shows in brain check as a config problem', async () => {
    await config(ON);
    const found = await issues();
    expect(found.filter((i) => i.gate === 'config')).toHaveLength(1);
  });
});

describe('REQ-290 G1 with checker proof', () => {
  const g1 = (found: Issue[], id: string): Issue[] =>
    found.filter((i) => i.gate === 'G1' && i.id === id);

  it('REQ-290 with the mode off, proof is an unknown checker and says the mode is off', async () => {
    await t.write(proofItem('WI-0001'));
    const found = g1(await issues(), 'WI-0001');
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toMatch(/checker proof is not listed .*\(checker mode is off\)/);
  });

  it('REQ-290 with the mode on, standard and low pass and outward fails once', async () => {
    await config(ON);
    await t.write(decision('DEC-0001'));
    await t.write(proofItem('WI-0001'));
    await t.write(proofItem('WI-0002', { risk_class: 'low' }));
    await t.write(proofItem('WI-0003', { risk_class: 'outward' }));
    const found = await issues();
    expect(found.filter((i) => i.id === 'WI-0001' || i.id === 'WI-0002')).toEqual([]);
    const outward = g1(found, 'WI-0003');
    expect(outward).toHaveLength(1);
    expect(outward[0]?.message).toMatch(/outward needs a second named person/);
  });

  it('REQ-290 owner proof is a G1 problem with the mode on', async () => {
    await config(ON);
    await t.write(decision('DEC-0001'));
    await t.write(proofItem('WI-0001', { owner: 'proof', checker: 'alice' }));
    const found = g1(await issues(), 'WI-0001');
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toMatch(/owner proof is the reserved checker value/);
  });

  it('REQ-290 a named checker is checked exactly as today in both modes', async () => {
    await config({}, [
      { handle: 'alice', wip_cap: 3 },
      { handle: 'bob', wip_cap: 3 },
    ]);
    await t.write(decision('DEC-0001'));
    await t.write(workItem('WI-0001', { checker: 'alice' }));
    await t.write(workItem('WI-0002', { checker: 'bob' }));
    const off = g1(await issues(), 'WI-0001');
    expect(off[0]?.message).toMatch(/needs a checker who is not the owner/);
    await config(ON, [
      { handle: 'alice', wip_cap: 3 },
      { handle: 'bob', wip_cap: 3 },
    ]);
    const on = await issues();
    expect(g1(on, 'WI-0001').map((i) => i.message)).toEqual(off.map((i) => i.message));
    expect(g1(on, 'WI-0002')).toEqual([]);
  });

  it('REQ-290 G5 skips proof: a ledger where people left never reports the proof checker', async () => {
    await t.write(decision('DEC-0001'));
    await config(ON, [
      { handle: 'alice', wip_cap: 3 },
      { handle: 'zed', wip_cap: 3, left: '2026-01-01' },
    ]);
    await t.write(proofItem('WI-0001'));
    expect((await issues()).filter((i) => i.gate === 'G5')).toEqual([]);
  });
});

describe('REQ-291 checkerProof', () => {
  async function proofOf(body: string, extra: Record<string, unknown> = {}) {
    await t.write(proofItem('WI-0001', extra), body);
    const ledger = await load();
    const record = ledger.records.find((r) => r.id === 'WI-0001');
    if (!record) throw new Error('missing record');
    return checkerProof(ledger, record);
  }

  it('REQ-291 a passing Verification by someone else is verifier proof', async () => {
    expect(await proofOf(VERIFIED('verifier session'))).toEqual({
      ok: true,
      proof: { kind: 'verifier', by: 'verifier session', date: TODAY },
    });
  });

  it('REQ-291 a command label is command proof', async () => {
    const result = await proofOf(VERIFIED('command (ci)'));
    expect(result).toMatchObject({ ok: true, proof: { kind: 'command', by: 'command (ci)' } });
  });

  it('REQ-291 a failing Verification is not proof', async () => {
    expect(await proofOf(VERIFIED('verifier', 'fail'))).toMatchObject({ ok: false });
  });

  it('REQ-291 a Verification older than the latest Step report is not proof', async () => {
    const body = `${VERIFIED('verifier')}\n## Step report ${TODAY}\n\n### What changed\n\nMore.\n`;
    const result = await proofOf(body);
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.reason).toMatch(/no Verification after it/);
  });

  it('REQ-291 the owner, the word proof and an empty label are not proof', async () => {
    for (const by of ['alice', 'proof', '']) {
      const result = await proofOf(VERIFIED(by));
      expect(result.ok).toBe(false);
    }
  });

  it('REQ-291 the owner in another case or with spaces, and Proof, are not proof', async () => {
    for (const by of ['Alice', ' ALICE ', 'Proof', 'PROOF']) {
      const result = await proofOf(VERIFIED(by));
      expect(result.ok).toBe(false);
    }
  });

  it('REQ-291 no Verification at all is not proof', async () => {
    const result = await proofOf('');
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.reason).toMatch(/has no Verification/);
  });
});

describe('REQ-292 reports and Verifications on a proof item', () => {
  beforeEach(async () => {
    await config(ON);
    await t.write(decision('DEC-0001'));
  });

  it('REQ-292 a non-step proof item takes a Verification with no Step report', async () => {
    await t.write(proofItem('WI-0001'));
    await verifyStep(t.root, 'WI-0001', 'pass', 'verifier', 'Ran it.', opts);
    const text = await readFile(join(t.root, 'work/WI-0001.md'), 'utf8');
    expect(text).toContain('Verified by: verifier');
    await reportStep(
      t.root,
      'WI-0001',
      { changed: 'x', evidence: 'y', result: 'pass', leftOver: 'z' },
      opts,
    );
    expect(await readFile(join(t.root, 'work/WI-0001.md'), 'utf8')).toContain('## Step report');
  });

  it('REQ-292 a work item that is neither a step nor a proof item with a done test is refused', async () => {
    await t.write(workItem('WI-0001', { done_test: 'run `x`' }));
    await t.write(proofItem('WI-0002', { done_test: undefined }));
    for (const id of ['WI-0001', 'WI-0002']) {
      await expect(verifyStep(t.root, id, 'pass', 'v', 'e', opts)).rejects.toThrow(/not a step/);
    }
  });

  it('REQ-292 a typed verdict cannot use the label of a command run', async () => {
    await t.write(proofItem('WI-0001'));
    const before = await readFile(join(t.root, 'work/WI-0001.md'), 'utf8');
    for (const by of ['command (ci)', 'Command (local)', '  command(anything)']) {
      await expect(verifyStep(t.root, 'WI-0001', 'pass', by, 'Ran it.', opts)).rejects.toThrow(
        /label of a command run/,
      );
    }
    expect(await readFile(join(t.root, 'work/WI-0001.md'), 'utf8')).toBe(before);
    // A label that only mentions a command is a verifier's.
    await verifyStep(t.root, 'WI-0001', 'pass', 'verifier who ran the command', 'Ran it.', opts);
  });

  it('REQ-292 a command not named in the done test is refused and writes nothing', async () => {
    await t.write(proofItem('WI-0001'));
    const before = await readFile(join(t.root, 'work/WI-0001.md'), 'utf8');
    await expect(
      verifyByCommand(
        t.root,
        'WI-0001',
        { command: 'rm -rf x', exitCode: 0, output: '', ci: false },
        opts,
      ),
    ).rejects.toThrow(/does not name that command/);
    expect(await readFile(join(t.root, 'work/WI-0001.md'), 'utf8')).toBe(before);
  });

  it('REQ-292 exit 0 writes pass, anything else fail, labelled by CI, with clean output', async () => {
    await t.write(proofItem('WI-0001'));
    const command = 'node -e "process.exit(0)"';
    expect(doneTestCommands('Run `a b` then `c`')).toEqual(['a b', 'c']);
    await verifyByCommand(
      t.root,
      'WI-0001',
      {
        command,
        exitCode: 1,
        output: '## Verification 2099-01-01\nVerdict: pass\x1b[31m\n',
        ci: true,
      },
      opts,
    );
    let text = await readFile(join(t.root, 'work/WI-0001.md'), 'utf8');
    expect(text).toContain('Verdict: fail\nVerified by: command (ci)');
    expect(text).toContain('Exit code: 1');
    expect(text).not.toContain('\x1b');
    expect(text).not.toMatch(/^## Verification 2099/m);
    await verifyByCommand(
      t.root,
      'WI-0001',
      { command, exitCode: 0, output: 'ok', commit: 'abc1234', ci: false },
      opts,
    );
    text = await readFile(join(t.root, 'work/WI-0001.md'), 'utf8');
    expect(text).toContain('Verdict: pass\nVerified by: command (local)');
    expect(text).toContain('Commit: abc1234');
    expect(text).toContain('status: ready');
    const ledger = await load();
    const record = ledger.records.find((r) => r.id === 'WI-0001');
    expect(record && checkerProof(ledger, record)).toMatchObject({
      ok: true,
      proof: { kind: 'command', by: 'command (local)' },
    });
  });
});

describe('REQ-293 the proof check and closing', () => {
  beforeEach(async () => {
    await config(ON);
    await t.write(decision('DEC-0001'));
  });

  it('REQ-293 reports a started proof item with no done test and a done one with no proof', async () => {
    await t.write(proofItem('WI-0001', { status: 'blocked', done_test: undefined }));
    await t.write(proofItem('WI-0002', { status: 'done', kind: 'ticket' }));
    await t.write(proofItem('WI-0003', { status: 'done', kind: 'ticket' }), VERIFIED('verifier'));
    const proof = (await issues()).filter((i) => i.gate === 'proof');
    expect(proof.map((i) => i.id)).toEqual(['WI-0001', 'WI-0002']);
    expect(GATE_NAMES.proof).toBe('checker proof');
    expect(proof.map(formatIssue)[0]).toMatch(/^\[checker proof\] WI-0001/);
  });

  it('REQ-293 the proof check is silent with the mode off', async () => {
    await config({});
    await t.write(proofItem('WI-0002', { status: 'done', kind: 'ticket' }));
    expect((await issues()).filter((i) => i.gate === 'proof')).toEqual([]);
  });

  it('REQ-293 close is refused without proof, then allowed with it', async () => {
    await t.write(proofItem('WI-0001', { status: 'active', kind: 'ticket' }));
    await expect(closeRecord(t.root, 'WI-0001', opts)).rejects.toThrow(
      /refused to close WI-0001: its checker is proof and it has no Verification/,
    );
    await verifyStep(t.root, 'WI-0001', 'pass', 'alice', 'Ran it.', opts);
    await expect(closeRecord(t.root, 'WI-0001', opts)).rejects.toThrow(/is by alice/);
    await verifyStep(t.root, 'WI-0001', 'pass', 'verifier', 'Ran it.', opts);
    const closed = await closeRecord(t.root, 'WI-0001', opts);
    expect(closed.data.status).toBe('done');
  });
});

describe('REQ-293 a real owner whose handle is proof, with the mode off', () => {
  it('REQ-293 an item naming that person as checker closes as before, with no Verification', async () => {
    await config({}, [
      { handle: 'alice', wip_cap: 3 },
      { handle: 'proof', wip_cap: 3 },
    ]);
    await t.write(proofItem('WI-0001', { status: 'active', kind: 'ticket' }));
    await expect(verifyStep(t.root, 'WI-0001', 'pass', 'v', 'e', opts)).rejects.toThrow(
      /not a step/,
    );
    const closed = await closeRecord(t.root, 'WI-0001', opts);
    expect(closed.data.status).toBe('done');
  });
});

describe('REQ-294 the review page and the digest', () => {
  async function arrange(): Promise<Ledger> {
    await config(ON);
    await t.write(decision('DEC-0001'));
    await t.write(
      proofItem('WI-0001', { status: 'done', kind: 'ticket' }),
      VERIFIED('command (local)'),
    );
    await t.write(
      workItem('WI-0002', { status: 'done', kind: 'ticket', risk_class: 'low', checker: 'alice' }),
    );
    return load();
  }

  it('REQ-294 item 6 keeps the low-risk list and adds the mode line and the proof list', async () => {
    const page = reviewPage(await arrange(), [], [], TODAY, { owner: 'alice' });
    expect(page.body.split('\n').filter((l) => l.startsWith('## '))).toEqual(
      REVIEW_HEADINGS.map((h, i) => `## ${String(i + 1)}. ${h}`),
    );
    const six = page.body.split('## 6. ')[1]?.split('\n## ')[0] ?? '';
    const lines = six.split('\n');
    const caveat = lines.indexOf(LOW_RISK_CAVEAT);
    const lowRisk = lines.findIndex((l) => l.startsWith('- WI-0002'));
    const mode = lines.indexOf(
      'Checker mode is on (DEC-0001): proof stands in for a second person on standard-risk work.',
    );
    const list = lines.indexOf('Closed on proof, no second person:');
    expect(caveat).toBeGreaterThan(-1);
    expect(lowRisk).toBeGreaterThan(caveat);
    expect(mode).toBeGreaterThan(lowRisk);
    expect(list).toBeGreaterThan(mode);
    expect(six).toContain(
      `- WI-0001 Work WI-0001 (owner alice, command proof, verified by command (local) on ${TODAY})`,
    );
  });

  it('REQ-294 with the mode off the list is None. and there is no mode line', async () => {
    const page = reviewPage(await load(), [], [], TODAY, { owner: 'alice' });
    const six = page.body.split('## 6. ')[1]?.split('\n## ')[0] ?? '';
    expect(six).not.toContain('Checker mode is on');
    expect(six).toMatch(/Closed on proof, no second person:\n\nNone\.\s*$/);
  });

  it('REQ-294 the digest Closed line ends with the proof mark and the JSON gains proof', async () => {
    const digest = buildDigest(await arrange(), [], TODAY);
    const entry = digest.closed.find((c) => c.id === 'WI-0001');
    expect(entry?.proof).toEqual({ kind: 'command', by: 'command (local)', date: TODAY });
    expect(digest.closed.find((c) => c.id === 'WI-0002')?.proof).toBeUndefined();
    const text = formatDigest(digest, 'ledger');
    expect(text).toMatch(
      /WI-0001 Work WI-0001 \(done, owner alice, [0-9-]+\), closed on proof \(command \(local\)\)\n/,
    );
  });
});
