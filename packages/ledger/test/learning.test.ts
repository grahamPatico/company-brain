import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkLedger,
  formatIssue,
  GateError,
  handoffRecords,
  loadLedger,
  repeatReport,
  validateRecordData,
  type Issue,
} from '../src/index.js';
import { goal, spec, tempLedger, TODAY, workItem, type TempLedger } from './helpers.js';

let ledger: TempLedger;

beforeEach(async () => {
  ledger = await tempLedger();
});
afterEach(async () => {
  await ledger.cleanup();
});

async function config(extra: Record<string, unknown>): Promise<void> {
  await ledger.writeRaw(
    'config.yaml',
    stringify({
      owners: [
        { handle: 'alice', wip_cap: 2 },
        { handle: 'bob', wip_cap: 3 },
        { handle: 'carol', wip_cap: 1 },
      ],
      default_wip_cap: 3,
      ...extra,
    }),
  );
}

async function issues(): Promise<Issue[]> {
  return checkLedger(await loadLedger(ledger.root));
}

async function gates(): Promise<string[]> {
  return (await issues()).map((i) => `${i.gate} ${i.id ?? '-'}`);
}

function miss(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    type: 'miss',
    title: `Miss ${id}`,
    owner: 'alice',
    status: 'open',
    created: TODAY,
    updated: TODAY,
    what_happened: 'the parts list and the drawing disagreed',
    ...extra,
  };
}

describe('miss repeat fields', () => {
  it('REQ-050 accepts repeat_of and a check of a known kind', () => {
    const result = validateRecordData(
      miss('MISS-0002', { repeat_of: 'MISS-0001', check: 'gate: release needs a matching BOM' }),
    );
    expect(result.ok).toBe(true);
  });

  it('REQ-050 refuses a check with no kind', () => {
    const result = validateRecordData(miss('MISS-0002', { check: 'remember to compare' }));
    expect(result.ok).toBe(false);
  });

  it('REQ-050 reports repeat_of pointing at a missing miss as a broken link', async () => {
    await ledger.write(miss('MISS-0002', { repeat_of: 'MISS-0001' }));
    expect(await gates()).toEqual(['link MISS-0002']);
  });
});

describe('G4 fix in place', () => {
  it('REQ-051 refuses a closed miss that only has a rule_change', async () => {
    await ledger.write(
      miss('MISS-0001', { status: 'closed', rule_change: 'compare before release' }),
    );
    expect(await gates()).toEqual(['G4 MISS-0001']);
  });

  it('REQ-051 passes a closed miss that names its check', async () => {
    await ledger.write(miss('MISS-0001', { status: 'closed', check: 'ci: bom-matches-drawing' }));
    expect(await issues()).toEqual([]);
  });

  it('REQ-051 does not need a check while the miss is open', async () => {
    await ledger.write(miss('MISS-0001', { rule_change: 'compare before release' }));
    expect(await issues()).toEqual([]);
  });

  it('REQ-057 names the record, file and gate in plain language', async () => {
    await ledger.write(miss('MISS-0001', { status: 'closed' }));
    const [issue] = await issues();
    expect(issue && formatIssue(issue)).toMatch(
      /^\[G4 fix in place\] MISS-0001 \(misses\/MISS-0001\.md\): a closed miss must name its check/,
    );
  });
});

describe('repeat report', () => {
  it('REQ-052 counts repeats and groups them into chains, longest first', async () => {
    await ledger.write(miss('MISS-0001'));
    await ledger.write(miss('MISS-0002', { repeat_of: 'MISS-0001' }));
    await ledger.write(miss('MISS-0003', { repeat_of: 'MISS-0002' }));
    await ledger.write(miss('MISS-0004', { check: 'test: payroll-totals' }));
    await ledger.write(miss('MISS-0005', { repeat_of: 'MISS-0004' }));
    await ledger.write(miss('MISS-0006'));
    const report = repeatReport(await loadLedger(ledger.root));
    expect(report.misses).toBe(6);
    expect(report.repeats).toBe(3);
    expect(report.rate).toBeCloseTo(0.5);
    expect(report.chains).toEqual([
      {
        root: 'MISS-0001',
        ids: ['MISS-0001', 'MISS-0002', 'MISS-0003'],
        length: 3,
        latest: 'MISS-0003',
        rootHasCheck: false,
      },
      {
        root: 'MISS-0004',
        ids: ['MISS-0004', 'MISS-0005'],
        length: 2,
        latest: 'MISS-0005',
        rootHasCheck: true,
      },
    ]);
  });
});

describe('role owners', () => {
  it('REQ-053 accepts a record owned by a role listed in config', async () => {
    await config({ roles: [{ name: 'finance-lead', holder: 'bob' }] });
    await ledger.write(goal('GOAL-0001', { owner: 'role:finance-lead' }));
    expect(await issues()).toEqual([]);
  });

  it('REQ-053 REQ-054 fails G1 for a role that is not in config', async () => {
    await config({});
    await ledger.write(goal('GOAL-0001', { owner: 'role:finance-lead' }));
    const found = await issues();
    expect(found.map((i) => `${i.gate} ${i.id ?? '-'}`)).toEqual(['G1 GOAL-0001']);
    expect(found[0]?.message).toMatch(/not a role listed/);
  });

  it('REQ-053 fails G1 when a role holder is not an owner', async () => {
    await config({ roles: [{ name: 'finance-lead', holder: 'mallory' }] });
    expect(await gates()).toEqual(['G1 -']);
  });

  it('REQ-054 counts a role owner against its holder for the WIP cap', async () => {
    await config({ roles: [{ name: 'ops', holder: 'carol' }] });
    await ledger.write(workItem('WI-0001', { owner: 'carol', status: 'active', kind: 'ticket' }));
    await ledger.write(
      workItem('WI-0002', { owner: 'role:ops', status: 'active', kind: 'ticket' }),
    );
    expect(await gates()).toEqual(['G3 -']);
  });

  it('REQ-054 treats a role checker held by the owner as the owner checking their own work', async () => {
    await config({ roles: [{ name: 'qa', holder: 'alice' }] });
    await ledger.write(workItem('WI-0001', { checker: 'role:qa' }));
    const found = await issues();
    expect(found[0]?.message).toMatch(/checker who is not the owner \(alice\)/);
  });
});

describe('G5 no orphans', () => {
  it('REQ-055 fails a live record owned or checked by someone who left', async () => {
    await ledger.writeRaw(
      'config.yaml',
      stringify({
        owners: [
          { handle: 'alice', wip_cap: 2, left: '2026-11-15' },
          { handle: 'bob', wip_cap: 3 },
        ],
        default_wip_cap: 3,
      }),
    );
    await ledger.write(workItem('WI-0001'));
    await ledger.write(workItem('WI-0002', { owner: 'bob', checker: 'alice' }));
    await ledger.write(workItem('WI-0003', { status: 'stopped' }));
    expect(await gates()).toEqual(['G5 WI-0001', 'G5 WI-0002']);
  });

  it('REQ-055 fails a role whose holder left, once, on config', async () => {
    await ledger.writeRaw(
      'config.yaml',
      stringify({
        owners: [
          { handle: 'alice', wip_cap: 2, left: '2026-11-15' },
          { handle: 'bob', wip_cap: 3 },
        ],
        default_wip_cap: 3,
        roles: [{ name: 'finance-lead', holder: 'alice' }],
      }),
    );
    await ledger.write(goal('GOAL-0001', { owner: 'role:finance-lead' }));
    const found = await issues();
    expect(found.map((i) => `${i.gate} ${i.file}`)).toEqual(['G5 config.yaml']);
    expect(found[0] && formatIssue(found[0])).toMatch(
      /^\[G5 no orphans\] config\.yaml: role finance-lead/,
    );
  });
});

describe('handoff', () => {
  async function leftAlice(capBob = 3): Promise<void> {
    await ledger.writeRaw(
      'config.yaml',
      stringify({
        owners: [
          { handle: 'alice', wip_cap: 2, left: '2026-11-15' },
          { handle: 'bob', wip_cap: capBob },
          { handle: 'carol', wip_cap: 3 },
        ],
        default_wip_cap: 3,
      }),
    );
  }

  it('REQ-056 moves every live record and leaves the ledger clean', async () => {
    await leftAlice();
    await ledger.write(goal());
    await ledger.write(
      workItem('WI-0001', { checker: 'carol', spec: 'SPEC-0001', status: 'active' }),
    );
    await ledger.write(spec('SPEC-0001', 'WI-0001'));
    await ledger.write(workItem('WI-0002', { owner: 'carol', checker: 'alice' }));
    await ledger.write(
      workItem('WI-0003', { status: 'done', checker: 'carol', spec: 'SPEC-0001' }),
    );
    expect((await issues()).length).toBeGreaterThan(0);
    const moved = await handoffRecords(ledger.root, 'alice', 'bob', { today: TODAY });
    expect(moved.map((r) => r.id).sort()).toEqual(['GOAL-0001', 'SPEC-0001', 'WI-0001', 'WI-0002']);
    expect(await issues()).toEqual([]);
    const body = await readFile(join(ledger.root, 'work/WI-0001.md'), 'utf8');
    expect(body).toContain(`## Handed off ${TODAY}\n\nFrom alice to bob.`);
    const done = await readFile(join(ledger.root, 'work/WI-0003.md'), 'utf8');
    expect(done).toContain('owner: alice');
  });

  it('REQ-056 refuses and writes nothing when the new owner would pass their WIP cap', async () => {
    await leftAlice(0);
    await ledger.write(workItem('WI-0001', { kind: 'ticket', status: 'active', checker: 'carol' }));
    const before = await readFile(join(ledger.root, 'work/WI-0001.md'), 'utf8');
    await expect(handoffRecords(ledger.root, 'alice', 'bob', { today: TODAY })).rejects.toThrow(
      GateError,
    );
    expect(await readFile(join(ledger.root, 'work/WI-0001.md'), 'utf8')).toBe(before);
  });

  it('REQ-056 refuses a handoff that would make someone check their own work', async () => {
    await leftAlice();
    await ledger.write(workItem('WI-0001', { checker: 'bob' }));
    await expect(handoffRecords(ledger.root, 'alice', 'bob', { today: TODAY })).rejects.toThrow(
      /checker who is not the owner/,
    );
  });

  it('REQ-056 refuses a target who is unknown or has left', async () => {
    await leftAlice();
    await ledger.write(workItem('WI-0001', { owner: 'bob', checker: 'carol' }));
    await expect(handoffRecords(ledger.root, 'bob', 'mallory')).rejects.toThrow(/not listed/);
    await expect(handoffRecords(ledger.root, 'bob', 'alice')).rejects.toThrow(/left on/);
  });
});
