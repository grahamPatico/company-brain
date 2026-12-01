import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  changeFact,
  checkLedger,
  formatIssue,
  impactOf,
  loadLedger,
  metricsHistory,
  metricsSnapshot,
  recordMetrics,
  timeline,
  validateRecordData,
  verifySurface,
} from '../src/index.js';
import { tempLedger, TODAY, type TempLedger } from './helpers.js';

let ledger: TempLedger;
beforeEach(async () => {
  ledger = await tempLedger();
});
afterEach(async () => {
  await ledger.cleanup();
});

const dates = { created: '2026-11-01', updated: '2026-11-01' };

function fact(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    type: 'fact',
    title: 'Supplier lead time for the main board is 3 weeks',
    owner: 'alice',
    status: 'current',
    source: 'supplier email',
    source_date: '2026-11-01',
    grade: 'own_account',
    ...dates,
    ...extra,
  };
}

function surface(id: string, owner: string, location: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    type: 'surface',
    title: location,
    owner,
    status: 'active',
    location,
    cites: ['FACT-0001'],
    verified: '2026-11-01',
    ...dates,
    ...extra,
  };
}

async function seed(): Promise<void> {
  await ledger.write(fact('FACT-0001'));
  await ledger.write(surface('SURF-0001', 'alice', 'website: shipping page'));
  await ledger.write(surface('SURF-0002', 'bob', 'store: product page, ships-in line'));
  await ledger.write(surface('SURF-0003', 'bob', 'policy: shipping and returns'));
}

describe('surface records', () => {
  it('REQ-060 accepts a surface and requires location, cites and verified', () => {
    expect(validateRecordData(surface('SURF-0001', 'alice', 'website')).ok).toBe(true);
    expect(validateRecordData({ ...surface('SURF-0001', 'alice', 'website'), cites: [] }).ok).toBe(
      false,
    );
    const noVerified: Record<string, unknown> = surface('SURF-0001', 'alice', 'website');
    delete noVerified.verified;
    expect(validateRecordData(noVerified).ok).toBe(false);
  });

  it('REQ-060 reports a cite that is missing or not a fact', async () => {
    await ledger.write(surface('SURF-0001', 'alice', 'website', { cites: ['FACT-0009'] }));
    const issues = checkLedger(await loadLedger(ledger.root));
    expect(issues.map((i) => `${i.gate} ${i.id ?? '-'}`)).toEqual(['link SURF-0001']);
  });
});

describe('G6 in sync', () => {
  it('REQ-061 passes when every surface was verified after its facts changed', async () => {
    await seed();
    expect(checkLedger(await loadLedger(ledger.root), TODAY)).toEqual([]);
  });

  it('REQ-061 REQ-067 fails each surface after the fact changes, naming the days out of sync', async () => {
    await seed();
    await ledger.write(fact('FACT-0001', { updated: '2026-11-20', title: '8 weeks' }));
    const issues = checkLedger(await loadLedger(ledger.root), TODAY);
    expect(issues.map((i) => `${i.gate} ${i.id ?? '-'}`)).toEqual([
      'G6 SURF-0001',
      'G6 SURF-0002',
      'G6 SURF-0003',
    ]);
    expect(issues[0] && formatIssue(issues[0])).toBe(
      '[G6 in sync] SURF-0001 (surfaces/SURF-0001.md): website: shipping page: FACT-0001 changed on 2026-11-20, after this surface was verified on 2026-11-01 (9 days out of sync); update it, then run "brain verify SURF-0001"',
    );
  });

  it('REQ-061 fails a surface citing a retired fact', async () => {
    await seed();
    await ledger.write(fact('FACT-0001', { status: 'retired' }));
    const issues = checkLedger(await loadLedger(ledger.root), TODAY);
    expect(issues[0]?.message).toMatch(/FACT-0001 is retired/);
  });
});

describe('the supplier lead time case', () => {
  it('REQ-062 REQ-063 REQ-064 REQ-065 changes a fact, tells each owner, verifies each surface and keeps a timeline', async () => {
    await seed();
    const { impact } = await changeFact(
      ledger.root,
      'FACT-0001',
      {
        title: 'Supplier lead time for the main board is 8 weeks',
        reason: 'supplier notice of 2026-11-25',
      },
      { today: '2026-11-26' },
    );
    expect(impact.notify).toEqual([
      { person: 'alice', surfaces: ['SURF-0001'] },
      { person: 'bob', surfaces: ['SURF-0002', 'SURF-0003'] },
    ]);
    const body = await readFile(join(ledger.root, 'facts/FACT-0001.md'), 'utf8');
    expect(body).toContain(
      '## Changed 2026-11-26\n\nWas: Supplier lead time for the main board is 3 weeks\nNow: Supplier lead time for the main board is 8 weeks\nReason: supplier notice of 2026-11-25',
    );

    expect(
      checkLedger(await loadLedger(ledger.root), TODAY).filter((i) => i.gate === 'G6'),
    ).toHaveLength(3);
    await verifySurface(ledger.root, 'SURF-0001', 'shipping page now says 8 to 9 weeks', {
      today: '2026-11-27',
    });
    await verifySurface(ledger.root, 'SURF-0002', '', { today: '2026-11-28' });
    let after = await loadLedger(ledger.root);
    expect(impactOf(after, 'FACT-0001', TODAY).notify).toEqual([
      { person: 'bob', surfaces: ['SURF-0003'] },
    ]);
    expect(
      impactOf(after, 'FACT-0001', TODAY).surfaces.find((s) => s.id === 'SURF-0003')?.daysOutOfSync,
    ).toBe(3);
    await verifySurface(ledger.root, 'SURF-0003', '', { today: TODAY });
    after = await loadLedger(ledger.root);
    expect(checkLedger(after, TODAY)).toEqual([]);

    const events = timeline(after, { since: '2026-11-26' }).map(
      (e) => `${e.date} ${e.id} ${e.kind}`,
    );
    expect(events).toEqual([
      '2026-11-26 FACT-0001 changed',
      '2026-11-27 SURF-0001 verified',
      '2026-11-28 SURF-0002 verified',
      '2026-11-29 SURF-0003 verified',
    ]);
    expect(timeline(after, { id: 'FACT-0001' })[1]?.text).toBe(
      'now: Supplier lead time for the main board is 8 weeks',
    );
  });

  it('REQ-065 timeline shows the title a fact was created with, not its current title', async () => {
    await seed();
    await changeFact(
      ledger.root,
      'FACT-0001',
      { title: 'Supplier lead time for the main board is 8 weeks', reason: 'first notice' },
      { today: '2026-11-26' },
    );
    await changeFact(
      ledger.root,
      'FACT-0001',
      { title: 'Supplier lead time for the main board is 10 weeks', reason: 'second notice' },
      { today: '2026-11-28' },
    );
    const events = timeline(await loadLedger(ledger.root), { id: 'FACT-0001' }).map(
      (e) => `${e.kind}: ${e.text}`,
    );
    expect(events).toEqual([
      'created: Supplier lead time for the main board is 3 weeks',
      'changed: now: Supplier lead time for the main board is 8 weeks',
      'changed: now: Supplier lead time for the main board is 10 weeks',
    ]);
  });

  it('REQ-062 refuses a change with no reason, and a change to a retired fact', async () => {
    await seed();
    await expect(changeFact(ledger.root, 'FACT-0001', { title: 'x', reason: ' ' })).rejects.toThrow(
      /needs a reason/,
    );
    await ledger.write(fact('FACT-0001', { status: 'retired' }));
    await expect(changeFact(ledger.root, 'FACT-0001', { title: 'x', reason: 'y' })).rejects.toThrow(
      /retired/,
    );
  });

  it('REQ-064 refuses to verify something that is not an active surface', async () => {
    await seed();
    await expect(verifySurface(ledger.root, 'FACT-0001')).rejects.toThrow(/not a surface/);
  });
});

describe('metrics', () => {
  it('REQ-066 snapshots work, surfaces and problems, and records history', async () => {
    await seed();
    await ledger.write({
      id: 'WI-0001',
      type: 'work_item',
      title: 'Update the shipping page',
      owner: 'alice',
      status: 'active',
      kind: 'ticket',
      next_action: 'edit the page',
      due: '2026-11-20',
      risk_class: 'low',
      checker: 'alice',
      ...dates,
    });
    await ledger.write(fact('FACT-0001', { updated: '2026-11-20' }));
    const snap = metricsSnapshot(await loadLedger(ledger.root), TODAY);
    expect(snap.work).toEqual({ open: 1, active: 1, overdue: 1, overdueIds: ['WI-0001'] });
    expect(snap.wip).toEqual([{ person: 'alice', active: 1, cap: 2 }]);
    expect(snap.surfaces).toEqual({ active: 3, outOfSync: 3, oldestDaysOutOfSync: 9 });
    expect(snap.issues).toEqual({ G6: 3 });
    await recordMetrics(ledger.root, snap);
    await recordMetrics(ledger.root, { ...snap, date: '2026-11-30' });
    const history = await metricsHistory(ledger.root);
    expect(history.map((h) => h.date)).toEqual([TODAY, '2026-11-30']);
    expect(checkLedger(await loadLedger(ledger.root), TODAY).every((i) => i.gate === 'G6')).toBe(
      true,
    );
  });
});
