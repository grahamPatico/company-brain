import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  approveProposal,
  checkFreshness,
  checkLedger,
  checkWarnings,
  closeRecord,
  contextBrief,
  factFreshLimit,
  formatIssue,
  GATE_NAMES,
  gateChange,
  GateError,
  loadLedger,
  metricsSnapshot,
  proposeRecord,
  startNext,
  stopRecord,
  surfaceFreshLimit,
  validateRecordData,
  verifyFact,
  verifyRecord,
  type Fact,
  type Issue,
  type IssueGate,
  type Ledger,
  type Surface,
} from '../src/index.js';
import { spec, tempLedger, workItem, type TempLedger } from './helpers.js';

const TODAY = '2026-11-30';
const src = fileURLToPath(new URL('../src/', import.meta.url));

let ledger: TempLedger;

function fact(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    type: 'fact',
    title: `Claim ${id}`,
    owner: 'alice',
    status: 'current',
    source: 'a test',
    source_date: '2026-01-01',
    grade: 'tested',
    created: '2026-09-01',
    updated: '2026-10-01',
    ...extra,
  };
}

function surface(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    type: 'surface',
    title: `Page ${id}`,
    owner: 'alice',
    status: 'active',
    location: 'site/pricing.html',
    cites: ['FACT-0002'],
    verified: '2026-10-01',
    created: '2026-09-01',
    updated: '2026-10-01',
    ...extra,
  };
}

function decision(id: string, status: string): Record<string, unknown> {
  return {
    id,
    type: 'decision',
    title: `Decision ${id}`,
    owner: 'alice',
    status,
    decided_by: 'alice',
    date: '2026-11-15',
    created: '2026-11-15',
    updated: '2026-11-15',
  };
}

function step(id: string, created: string, extra: Record<string, unknown> = {}) {
  return workItem(id, {
    parent: 'WI-0001',
    spec: 'SPEC-0001',
    estimate_minutes: 30,
    done_test: 'a test passes',
    created,
    updated: created,
    ...extra,
  });
}

/**
 * The three fixtures of the SPEC-0016 done test. With `quiet` the same records are written with
 * the dates that trigger nothing: a future review date, an approval after every step and a fresh
 * price fact.
 */
async function writeFixtures(t: TempLedger, quiet = false): Promise<void> {
  await t.write(
    workItem('WI-0001', {
      kind: 'project',
      status: 'active',
      spec: 'SPEC-0001',
      exit: 'stop if nobody uses it by March',
      review_date: quiet ? '2026-12-31' : '2026-11-20',
      created: '2026-11-01',
      updated: '2026-11-01',
    }),
  );
  await t.write({
    ...spec('SPEC-0001', 'WI-0001'),
    approved_on: quiet ? '2026-11-20' : '2026-11-10',
  });
  await t.write(step('WI-0002', '2026-11-08'));
  await t.write(step('WI-0003', '2026-11-15', { scope_decision: 'DEC-0001' }));
  await t.write(step('WI-0004', '2026-11-15'));
  await t.write(decision('DEC-0001', 'accepted'));
  await t.write(
    fact('FACT-0001', { subject: 'price', ...(quiet ? { updated: '2026-11-29' } : {}) }),
  );
  await t.write(fact('FACT-0002'));
}

const load = (): Promise<Ledger> => loadLedger(ledger.root);
const warningsOf = async (today = TODAY): Promise<Issue[]> => checkWarnings(await load(), today);
const keys = (issues: Issue[]): string[] => issues.map((i) => `${i.gate} ${i.id ?? ''}`);

beforeEach(async () => {
  ledger = await tempLedger();
});
afterEach(async () => {
  await ledger.cleanup();
});

describe('severity', () => {
  it('REQ-250 an issue without level is a problem, and the new gates have names, not G numbers', () => {
    const problem: Issue = { gate: 'G1', file: 'x', message: 'm' };
    expect(problem.level).toBeUndefined();
    const gates: IssueGate[] = ['fresh', 'clock', 'scope'];
    expect(gates.map((g) => GATE_NAMES[g])).toEqual(['freshness', 'exit clock', 'scope lock']);
    expect(formatIssue({ gate: 'fresh', id: 'FACT-0001', file: 'f', message: 'm' })).toBe(
      '[freshness] FACT-0001 (f): m',
    );
    expect(formatIssue({ gate: 'clock', file: 'f', message: 'm' })).toBe('[exit clock] f: m');
    expect(formatIssue({ gate: 'scope', file: 'f', message: 'm' })).toBe('[scope lock] f: m');
    expect(formatIssue({ gate: 'G6', file: 'f', message: 'm' })).toBe('[G6 in sync] f: m');
  });

  it('REQ-251 checkWarnings orders freshness, exit clock, scope lock and marks each a warning', async () => {
    await writeFixtures(ledger);
    const warnings = await warningsOf();
    expect(keys(warnings)).toEqual(['fresh FACT-0001', 'clock WI-0001', 'scope WI-0004']);
    expect(warnings.every((w) => w.level === 'warning')).toBe(true);
  });

  it('REQ-251 orders by record id inside one gate', async () => {
    await ledger.write(fact('FACT-0003', { subject: 'price' }));
    await ledger.write(fact('FACT-0001', { subject: 'lead_time' }));
    await ledger.write(surface('SURF-0001', { cites: ['FACT-0001'] }));
    expect(keys(await warningsOf())).toEqual([
      'fresh FACT-0001',
      'fresh FACT-0003',
      'fresh SURF-0001',
    ]);
  });

  it('REQ-251 checkLedger is unchanged on the fixture ledger and never returns a warning', async () => {
    await writeFixtures(ledger);
    const issues = checkLedger(await load(), TODAY);
    expect(issues).toEqual([]);
    expect(issues.some((i) => i.level !== undefined)).toBe(false);
  });

  it('REQ-252 no write path reads warnings: gateChange is quiet and approve is not refused', async () => {
    await writeFixtures(ledger);
    const loaded = await load();
    for (const id of ['FACT-0001', 'WI-0001', 'WI-0004']) {
      const record = loaded.records.find((r) => r.id === id);
      if (!record) throw new Error(id);
      const data = { ...record.data, title: `${record.data.title} edited` };
      expect(gateChange(loaded, data, record.body)).toEqual([]);
    }
    for (const id of ['FACT-0001', 'WI-0001', 'WI-0004']) {
      const { file } = await proposeRecord(
        ledger.root,
        { id, fields: { title: `Renamed ${id}` } },
        { today: TODAY },
      );
      const name = file.split('/').pop() ?? '';
      const done = await approveProposal(ledger.root, name, 'bob', { today: TODAY });
      expect(done.written).toContain(id);
    }
  });

  it('REQ-252 next, close and stop give the same outcome with and without the warnings', async () => {
    const outcome = (r: unknown): string =>
      r instanceof GateError
        ? `refused: ${r.message}`
        : r instanceof Error
          ? `error: ${r.message}`
          : JSON.stringify(r);
    const run = async (t: TempLedger): Promise<string[]> => {
      const settle = (p: Promise<unknown>): Promise<string> => p.then(outcome, outcome);
      const next = await settle(
        startNext(t.root, { today: TODAY }).then((n) => ({
          started: n.started?.id ?? null,
          status: n.started?.data.status ?? null,
          refused: n.refused,
        })),
      );
      const close = await settle(
        closeRecord(t.root, 'WI-0001', { today: TODAY }).then((c) => c.data.status),
      );
      const stop = await settle(
        stopRecord(t.root, 'WI-0004', 'out of scope', { today: TODAY }).then((c) => c.data.status),
      );
      const closeAgain = await settle(
        closeRecord(t.root, 'WI-0001', { today: TODAY }).then((c) => c.data.status),
      );
      return [next, close, stop, closeAgain];
    };
    const quiet = await tempLedger();
    try {
      await writeFixtures(ledger);
      await writeFixtures(quiet, true);
      expect(keys(await warningsOf())).toEqual([
        'fresh FACT-0001',
        'clock WI-0001',
        'scope WI-0004',
      ]);
      expect(checkWarnings(await loadLedger(quiet.root), TODAY)).toEqual([]);
      const loud = await run(ledger);
      expect(loud).toEqual(await run(quiet));
      // The operations really ran: next started a step and stop stopped WI-0004.
      expect(loud[0]).toContain('"status":"active"');
      expect(loud[2]).toBe(JSON.stringify('stopped'));
    } finally {
      await quiet.cleanup();
    }
  });

  it('REQ-252 write modules do not import checkWarnings, and metrics count problems only', async () => {
    for (const file of [
      'operations.ts',
      'proposals.ts',
      'agenda.ts',
      'learning.ts',
      'project.ts',
    ]) {
      expect(await readFile(join(src, file), 'utf8')).not.toContain('checkWarnings');
    }
    await writeFixtures(ledger);
    expect(metricsSnapshot(await load(), TODAY).issues).toEqual({});
  });
});

describe('freshness', () => {
  it('REQ-253 old records stay valid and bad values are refused', () => {
    expect(validateRecordData(fact('FACT-0001')).ok).toBe(true);
    expect(validateRecordData(surface('SURF-0001')).ok).toBe(true);
    expect(
      validateRecordData(
        fact('FACT-0001', { subject: 'lead_time', verified: '2026-11-01', fresh_days: 365 }),
      ).ok,
    ).toBe(true);
    expect(validateRecordData(fact('FACT-0001', { subject: 'colour' })).ok).toBe(false);
    expect(validateRecordData(fact('FACT-0001', { verified: '2026-13-01' })).ok).toBe(false);
    for (const bad of [0, 366, 1.5, 'ten'])
      expect(validateRecordData(fact('FACT-0001', { fresh_days: bad })).ok).toBe(false);
    expect(validateRecordData(surface('SURF-0001', { fresh_days: 0 })).ok).toBe(false);
  });

  it('REQ-253 FIELD_ORDER writes the new fields after grade and after verified', async () => {
    const file = await ledger.write(
      fact('FACT-0001', { fresh_days: 10, verified: '2026-11-01', subject: 'price' }),
    );
    const text = await readFile(join(ledger.root, file), 'utf8');
    const at = (k: string): number => text.indexOf(`\n${k}:`);
    expect(at('grade')).toBeLessThan(at('subject'));
    expect(at('subject')).toBeLessThan(at('verified'));
    expect(at('verified')).toBeLessThan(at('fresh_days'));
  });

  it('REQ-254 uses 30 days for product subjects and 90 otherwise, with fresh_days overriding', async () => {
    expect(factFreshLimit(fact('FACT-0001', { subject: 'price' }) as unknown as Fact)).toBe(30);
    expect(factFreshLimit(fact('FACT-0001', { subject: 'product_spec' }) as unknown as Fact)).toBe(
      30,
    );
    expect(factFreshLimit(fact('FACT-0001', { subject: 'other' }) as unknown as Fact)).toBe(90);
    expect(factFreshLimit(fact('FACT-0001') as unknown as Fact)).toBe(90);
    await ledger.write(fact('FACT-0001', { subject: 'price' }));
    await ledger.write(fact('FACT-0002'));
    await ledger.write(fact('FACT-0003', { fresh_days: 45 }));
    await ledger.write(fact('FACT-0004', { subject: 'price', fresh_days: 90 }));
    const warnings = await warningsOf();
    expect(keys(warnings)).toEqual(['fresh FACT-0001', 'fresh FACT-0003']);
    expect(warnings[0]?.message).toContain('price fact last confirmed on 2026-10-01, 60 days ago');
    expect(warnings[0]?.message).toContain('limit of 30 days');
    expect(warnings[0]?.message).toContain('brain verify FACT-0001');
    expect(warnings[0]?.message).toContain('brain change FACT-0001');
    expect(warnings[0]?.message).toContain('retire it');
  });

  it('REQ-254 and REQ-257 say "1 day" for a count of one', async () => {
    await ledger.write(fact('FACT-0001', { updated: '2026-11-28', fresh_days: 1 }));
    await ledger.write(
      workItem('WI-0001', {
        kind: 'project',
        status: 'active',
        spec: 'SPEC-0001',
        exit: 'x',
        review_date: '2026-11-29',
      }),
    );
    await ledger.write(spec('SPEC-0001', 'WI-0001'));
    const warnings = await warningsOf();
    expect(warnings[0]?.message).toContain('2 days ago, over its limit of 1 day;');
    expect(warnings[1]?.message).toContain('1 day overdue;');
    expect(warnings.map((w) => w.message).join(' ')).not.toMatch(/\b1 days\b/);
  });

  it('REQ-254 counts from the later of verified and updated, flags only past the limit, skips retired', async () => {
    await ledger.write(fact('FACT-0001', { subject: 'price', updated: '2026-10-31' }));
    await ledger.write(fact('FACT-0002', { subject: 'price', updated: '2026-10-30' }));
    await ledger.write(fact('FACT-0003', { subject: 'price', verified: '2026-11-20' }));
    await ledger.write(fact('FACT-0004', { subject: 'price', status: 'retired' }));
    // 30 days exactly is still fresh; 31 is not.
    expect(keys(await warningsOf())).toEqual(['fresh FACT-0002']);
  });

  it('REQ-255 a surface uses 90 days, 30 when it cites a current short-subject fact, or fresh_days', async () => {
    await ledger.write(fact('FACT-0002', { updated: '2026-11-29' }));
    await ledger.write(fact('FACT-0003', { subject: 'price', updated: '2026-11-29' }));
    await ledger.write(
      fact('FACT-0004', { subject: 'price', status: 'retired', updated: '2026-09-01' }),
    );
    await ledger.write(surface('SURF-0001', { verified: '2026-08-30', updated: '2026-11-29' }));
    await ledger.write(surface('SURF-0002', { updated: '2026-11-29' }));
    await ledger.write(surface('SURF-0003', { cites: ['FACT-0003'], updated: '2026-11-29' }));
    await ledger.write(
      surface('SURF-0004', { cites: ['FACT-0003'], fresh_days: 120, updated: '2026-11-29' }),
    );
    await ledger.write(
      surface('SURF-0005', { cites: ['FACT-0004'], status: 'retired', updated: '2026-11-29' }),
    );
    // Active, 60 days old, citing only the retired price fact: the limit stays 90.
    await ledger.write(surface('SURF-0006', { cites: ['FACT-0004'], updated: '2026-11-29' }));
    const loaded = await load();
    const surf6 = loaded.records.find((r) => r.id === 'SURF-0006');
    expect(surfaceFreshLimit(loaded, surf6?.data as Surface)).toBe(90);
    const warnings = checkFreshness(loaded, TODAY);
    expect(keys(warnings)).toEqual(['fresh SURF-0001', 'fresh SURF-0003']);
    expect(warnings[0]?.message).toContain('limit of 90 days');
    expect(warnings[1]?.message).toContain('limit of 30 days');
    expect(warnings[1]?.message).toContain('site/pricing.html');
  });

  it('REQ-255 a surface that fails G6 still gets its own freshness warning', async () => {
    await ledger.write(fact('FACT-0002', { updated: '2026-11-29' }));
    await ledger.write(surface('SURF-0001', { verified: '2026-08-01' }));
    const loaded = await load();
    expect(checkLedger(loaded, TODAY).map((i) => i.gate)).toContain('G6');
    expect(keys(checkWarnings(loaded, TODAY))).toEqual(['fresh SURF-0001']);
  });

  it('REQ-256 verify on a fact sets verified, keeps updated, and G6 still passes', async () => {
    await ledger.write(fact('FACT-0002', { subject: 'price' }), 'Notes.');
    await ledger.write(surface('SURF-0001', { verified: '2026-11-29' }));
    expect(keys(await warningsOf())).toEqual(['fresh FACT-0002']);
    const result = await verifyRecord(ledger.root, 'FACT-0002', 'checked the list', {
      today: TODAY,
    });
    expect(result.data).toMatchObject({ verified: TODAY, updated: '2026-10-01' });
    const text = await readFile(join(ledger.root, 'facts/FACT-0002.md'), 'utf8');
    expect(text).toContain('## Verified 2026-11-30');
    expect(text).toContain('Note: checked the list');
    const loaded = await load();
    expect(checkLedger(loaded, TODAY)).toEqual([]);
    expect(checkWarnings(loaded, TODAY)).toEqual([]);
  });

  it('REQ-256 verify writes a note as one line without control characters', async () => {
    await ledger.write(fact('FACT-0002', { subject: 'price' }));
    await ledger.write(surface('SURF-0001', { verified: '2026-11-29' }));
    await verifyRecord(ledger.root, 'FACT-0002', 'line one\n## Forged\u0007 bell', {
      today: TODAY,
    });
    await verifyRecord(ledger.root, 'SURF-0001', 'a\r\nb\u001b[31m', { today: TODAY });
    const factText = await readFile(join(ledger.root, 'facts/FACT-0002.md'), 'utf8');
    expect(factText).toContain('Note: line one ## Forged bell');
    expect(factText).not.toContain('\n## Forged');
    const surfText = await readFile(join(ledger.root, 'surfaces/SURF-0001.md'), 'utf8');
    expect(surfText).toContain('Note: a b[31m');
    expect(surfText).not.toContain('\u001b');
  });

  it('REQ-256 verify refuses a retired fact and a surface still verifies as before', async () => {
    await ledger.write(fact('FACT-0001', { status: 'retired' }));
    await ledger.write(fact('FACT-0002', { updated: '2026-11-29' }));
    await ledger.write(surface('SURF-0001'));
    await expect(verifyFact(ledger.root, 'FACT-0001', '', { today: TODAY })).rejects.toThrow(
      /retired/,
    );
    const done = await verifyRecord(ledger.root, 'SURF-0001', '', { today: TODAY });
    expect(done.data).toMatchObject({ verified: TODAY, updated: TODAY });
  });
});

describe('exit clock', () => {
  const project = (extra: Record<string, unknown> = {}) =>
    workItem('WI-0001', {
      kind: 'project',
      status: 'active',
      spec: 'SPEC-0001',
      exit: 'stop if nobody uses it',
      review_date: '2026-11-20',
      ...extra,
    });

  it('REQ-257 flags an overdue open project with days overdue, its exit and how to clear it', async () => {
    await ledger.write(project());
    await ledger.write(spec('SPEC-0001', 'WI-0001'));
    const [warning] = await warningsOf();
    expect(warning).toMatchObject({ gate: 'clock', id: 'WI-0001', level: 'warning' });
    expect(warning?.message).toContain('due on 2026-11-20, 10 days overdue');
    expect(warning?.message).toContain('exit: "stop if nobody uses it"');
    expect(warning?.message).toContain('set the next review_date, or close or stop the project');
  });

  it('REQ-257 a review date of today is not flagged, nor triage, proposed, done or stopped projects', async () => {
    await ledger.write(project({ review_date: TODAY }));
    await ledger.write(spec('SPEC-0001', 'WI-0001'));
    for (const [n, status] of ['triage', 'proposed', 'done', 'stopped'].entries()) {
      await ledger.write(
        workItem(`WI-001${String(n)}`, {
          kind: 'project',
          status,
          exit: 'x',
          review_date: '2026-11-01',
        }),
      );
    }
    for (const [n, status] of ['ready', 'blocked'].entries()) {
      await ledger.write(
        workItem(`WI-002${String(n)}`, {
          kind: 'project',
          status,
          exit: 'x',
          review_date: '2026-11-01',
        }),
      );
    }
    expect(keys(await warningsOf())).toEqual(['clock WI-0020', 'clock WI-0021']);
  });

  it('REQ-258 a new review date or a stop clears it with no decision record', async () => {
    await ledger.write(project());
    await ledger.write(spec('SPEC-0001', 'WI-0001'));
    expect(await warningsOf()).toHaveLength(1);
    await ledger.write(project({ review_date: '2026-12-30' }));
    expect(await warningsOf()).toEqual([]);
    await ledger.write(project());
    await stopRecord(ledger.root, 'WI-0001', 'not worth it', { today: TODAY });
    expect(await warningsOf()).toEqual([]);
  });
});

describe('scope lock', () => {
  it('REQ-259 old records stay valid, a draft spec with approved_on is refused, and scope_decision is link-checked', async () => {
    expect(validateRecordData(spec('SPEC-0001', 'WI-0001')).ok).toBe(true);
    expect(
      validateRecordData({ ...spec('SPEC-0001', 'WI-0001', 'draft'), approved_on: TODAY }).ok,
    ).toBe(false);
    expect(validateRecordData({ ...spec('SPEC-0001', 'WI-0001'), approved_on: TODAY }).ok).toBe(
      true,
    );
    expect(validateRecordData(workItem('WI-0001', { scope_decision: 'WI-0002' })).ok).toBe(false);
    await ledger.write(workItem('WI-0001', { scope_decision: 'DEC-0009' }));
    const issues = checkLedger(await load(), TODAY);
    expect(issues.map(formatIssue)).toContain(
      '[broken link] WI-0001 (work/WI-0001.md): scope_decision points at DEC-0009, which does not exist',
    );
  });

  it('REQ-259 FIELD_ORDER writes approved_on after work_item and scope_decision after spec', async () => {
    const specFile = await ledger.write({ ...spec('SPEC-0001', 'WI-0001'), approved_on: TODAY });
    const wiFile = await ledger.write(
      workItem('WI-0002', { scope_decision: 'DEC-0001', spec: 'SPEC-0001' }),
    );
    const specText = await readFile(join(ledger.root, specFile), 'utf8');
    expect(specText.indexOf('work_item:')).toBeLessThan(specText.indexOf('approved_on:'));
    const wiText = await readFile(join(ledger.root, wiFile), 'utf8');
    expect(wiText.indexOf('\nspec:')).toBeLessThan(wiText.indexOf('scope_decision:'));
  });

  it('REQ-260 flags a step added after approval; same day, accepted decision and stopped pass', async () => {
    await writeFixtures(ledger);
    await ledger.write(step('WI-0005', '2026-11-10'));
    await ledger.write(step('WI-0006', '2026-11-20', { status: 'stopped' }));
    await ledger.write(step('WI-0007', '2026-11-20', { scope_decision: 'DEC-0002' }));
    await ledger.write(decision('DEC-0002', 'proposed'));
    const scope = (await warningsOf()).filter((w) => w.gate === 'scope');
    expect(keys(scope)).toEqual(['scope WI-0004', 'scope WI-0007']);
    expect(scope[0]?.message).toContain('added to project WI-0001 on 2026-11-15');
    expect(scope[0]?.message).toContain('spec SPEC-0001 was approved on 2026-11-10');
    expect(scope[0]?.message).toContain('link an accepted decision with scope_decision, or stop');
    expect(scope[1]?.message).toContain('scope_decision DEC-0002 is proposed, not accepted');
  });

  it('REQ-260 names a missing scope_decision as missing and a non-decision as not a decision', async () => {
    await writeFixtures(ledger);
    await ledger.write(step('WI-0005', '2026-11-20', { scope_decision: 'DEC-0099' }));
    const scope = (await warningsOf()).filter((w) => w.id === 'WI-0005');
    expect(scope[0]?.message).toContain('scope_decision DEC-0099 does not exist');
    expect(scope[0]?.message).not.toContain('is not a decision');
  });

  it('REQ-260 stopping the added step clears its warning', async () => {
    await writeFixtures(ledger);
    await stopRecord(ledger.root, 'WI-0004', 'out of scope', { today: TODAY });
    expect((await warningsOf()).filter((w) => w.gate === 'scope')).toEqual([]);
  });

  it('REQ-261 an approved spec without approved_on gives one warning per project with children', async () => {
    await writeFixtures(ledger);
    await ledger.write(spec('SPEC-0001', 'WI-0001'));
    await ledger.write(
      workItem('WI-0010', {
        kind: 'project',
        status: 'active',
        spec: 'SPEC-0002',
        exit: 'x',
        review_date: '2026-12-31',
      }),
    );
    await ledger.write(spec('SPEC-0002', 'WI-0010'));
    const scope = (await warningsOf()).filter((w) => w.gate === 'scope');
    expect(keys(scope)).toEqual(['scope WI-0001']);
    expect(scope[0]?.message).toContain('SPEC-0001 has no approved_on');
  });
});

describe('where it shows', () => {
  it('REQ-264 the brief lists warnings after problems under Needs attention', async () => {
    await writeFixtures(ledger);
    const brief = contextBrief(await load(), TODAY);
    const attention = brief.slice(brief.indexOf('## Needs attention'), brief.indexOf('## Goals'));
    const lines = attention.split('\n').filter((l) => l.startsWith('- warning: '));
    expect(lines).toEqual([
      expect.stringContaining('[freshness] FACT-0001'),
      expect.stringContaining('[exit clock] WI-0001'),
      expect.stringContaining('[scope lock] WI-0004'),
    ]);
    expect(attention).not.toContain('- Nothing.');
  });

  it('REQ-264 the brief caps warnings at 10 with a count of the rest', async () => {
    for (let n = 1; n <= 12; n++)
      await ledger.write(fact(`FACT-${String(n).padStart(4, '0')}`, { subject: 'price' }));
    const brief = contextBrief(await load(), TODAY);
    expect(brief.match(/^- warning: /gm)).toHaveLength(10);
    expect(brief).toContain('- and 2 more warnings');
  });
});
