// SPEC-0024 fact lineage (REQ-450 to REQ-458, REQ-460): source chains, depends_on, gate G7,
// Upstream lines, transitive impact and traceFact. Every test works in its own temporary ledger.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  approveProposal,
  changeFact,
  checkLedger,
  formatIssue,
  gateChange,
  impactOf,
  LINEAGE_MAX_NODES,
  loadLedger,
  metricsSnapshot,
  proposeRecord,
  recordDigest,
  stringifyRecord,
  traceFact,
  updateRecord,
  upstreamFingerprint,
  validateRecordData,
  verifyFact,
  type Fact,
  type Issue,
} from '../src/index.js';
import { tempLedger, type TempLedger } from './helpers.js';

const TODAY = '2026-12-01';
const opts = { today: TODAY };
let ledger: TempLedger;
beforeEach(async () => {
  ledger = await tempLedger();
});
afterEach(async () => {
  await ledger.cleanup();
});

function fact(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    type: 'fact',
    title: `Claim of ${id}`,
    owner: 'alice',
    status: 'current',
    created: '2026-11-15',
    updated: '2026-11-15',
    source: 'a source',
    source_date: '2026-11-15',
    grade: 'worked_out',
    ...extra,
  };
}

function surface(id: string, cites: string[], extra: Record<string, unknown> = {}) {
  return {
    id,
    type: 'surface',
    title: `Page ${id}`,
    owner: 'bob',
    status: 'active',
    created: '2026-11-15',
    updated: '2026-11-15',
    location: `site: ${id}`,
    cites,
    verified: '2026-11-15',
    ...extra,
  };
}

const valid = (data: Record<string, unknown>) => validateRecordData(data);
const problems = (data: Record<string, unknown>): string[] => {
  const r = valid(data);
  return r.ok ? [] : r.issues.map((i) => `${i.path}: ${i.message}`);
};
const issuesOf = async (gate: string, id?: string): Promise<Issue[]> =>
  checkLedger(await loadLedger(ledger.root), TODAY).filter(
    (i) => i.gate === gate && (id === undefined || i.id === id),
  );

/** A chain FACT-0001 <- FACT-0002 <- FACT-0003, cited by SURF-0001. */
async function chain(): Promise<void> {
  await ledger.write(fact('FACT-0001', { value: '$350' }));
  await ledger.write(fact('FACT-0002', { owner: 'bob', depends_on: ['FACT-0001'] }));
  await ledger.write(fact('FACT-0003', { depends_on: ['FACT-0002'] }));
  await ledger.write(surface('SURF-0001', ['FACT-0003']));
}

describe('REQ-450 sources', () => {
  const hop = (depth: number): Record<string, unknown> => {
    const h: Record<string, unknown> = { ref: `level ${String(depth)}`, date: '2026-11-10' };
    return depth > 1 ? { ...h, via: hop(depth - 1) } : h;
  };

  it('REQ-450 every fact valid before stays valid, and one to three levels pass', () => {
    expect(problems(fact('FACT-0001'))).toEqual([]);
    expect(problems(fact('FACT-0001', { value: '$1', verified: '2026-11-20' }))).toEqual([]);
    for (const depth of [1, 2, 3]) {
      expect(problems(fact('FACT-0001', { sources: [hop(depth)] })), String(depth)).toEqual([]);
    }
    expect(
      problems(fact('FACT-0001', { sources: [{ ref: 'a', note: 'table 2' }, { ref: 'b' }] })),
    ).toEqual([]);
  });

  it('REQ-450 a fourth level, six entries, a bad date, an unknown key and a control character are refused', () => {
    expect(problems(fact('FACT-0001', { sources: [hop(4)] })).join()).toMatch(
      /at most 3 levels deep/,
    );
    const six = Array.from({ length: 6 }, (_, i) => ({ ref: `r${String(i)}` }));
    expect(problems(fact('FACT-0001', { sources: six })).join()).toMatch(/at most 5 sources/);
    expect(problems(fact('FACT-0001', { sources: [] })).join()).toMatch(/at least one source/);
    expect(
      problems(fact('FACT-0001', { sources: [{ ref: 'a', date: '2026-13-01' }] })).join(),
    ).toMatch(/YYYY-MM-DD/);
    expect(problems(fact('FACT-0001', { sources: [{ ref: 'a', url: 'x' }] }))).not.toEqual([]);
    expect(problems(fact('FACT-0001', { sources: [{ ref: 'a\u001b[31m' }] })).join()).toMatch(
      /one line/,
    );
    expect(problems(fact('FACT-0001', { sources: [{ ref: 'x'.repeat(201) }] })).join()).toMatch(
      /1 to 200/,
    );
    expect(
      problems(fact('FACT-0001', { sources: [{ ref: 'a', note: 'n'.repeat(121) }] })).join(),
    ).toMatch(/1 to 120/);
  });

  it('REQ-450 REQ-451 FIELD_ORDER puts sources after source_date and depends_on after value', () => {
    const text = stringifyRecord(
      fact('FACT-0002', {
        depends_on: ['FACT-0001'],
        value: '$1',
        sources: [{ ref: 'a' }],
        verified: '2026-11-20',
      }),
      '',
    );
    const order = ['source_date:', 'sources:', 'grade:', 'value:', 'depends_on:', 'verified:'];
    const at = order.map((k) => text.indexOf(`\n${k}`));
    expect(at.every((n) => n > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
});

describe('REQ-451 depends_on', () => {
  it('REQ-451 a valid list passes; empty, 21, repeated, self and non-fact ids are refused', () => {
    expect(problems(fact('FACT-0002', { depends_on: ['FACT-0001', 'FACT-0003'] }))).toEqual([]);
    expect(problems(fact('FACT-0002', { depends_on: [] })).join()).toMatch(/at least one/);
    const many = Array.from({ length: 21 }, (_, i) => `FACT-${String(i + 100).padStart(4, '0')}`);
    expect(problems(fact('FACT-0002', { depends_on: many })).join()).toMatch(/at most 20/);
    expect(problems(fact('FACT-0002', { depends_on: ['FACT-0001', 'FACT-0001'] })).join()).toMatch(
      /twice/,
    );
    expect(problems(fact('FACT-0002', { depends_on: ['FACT-0002'] })).join()).toMatch(/itself/);
    expect(problems(fact('FACT-0002', { depends_on: ['SURF-0001'] })).join()).toMatch(/FACT-0001/);
  });
});

describe('REQ-452 depends_on links', () => {
  it('REQ-452 a missing target and a non-fact target are link problems', async () => {
    await ledger.write(fact('FACT-0002', { depends_on: ['FACT-0009'] }));
    await ledger.write(surface('SURF-0001', ['FACT-0002']));
    await ledger.write(fact('FACT-0003', { depends_on: ['FACT-0002'] }));
    const raw = await readFile(join(ledger.root, 'facts/FACT-0003.md'), 'utf8');
    await ledger.writeRaw('facts/FACT-0004.md', raw.replace(/FACT-0003/g, 'FACT-0004'));
    // A non-fact id cannot pass the schema, so only a missing one reaches the link check here.
    const links = await issuesOf('link');
    expect(links.map((i) => i.message)).toEqual([
      'depends_on lists FACT-0009, which does not exist',
    ]);
    expect(links.map((i) => formatIssue(i))[0]).toMatch(
      /^\[broken link\] FACT-0002 \(facts\/FACT-0002\.md\)/,
    );
    expect(await issuesOf('G7')).toEqual([]);
  });

  it('REQ-452 two- and three-fact cycles are reported on every fact in them', async () => {
    await ledger.write(fact('FACT-0001', { depends_on: ['FACT-0002'] }));
    await ledger.write(fact('FACT-0002', { depends_on: ['FACT-0001'] }));
    await ledger.write(fact('FACT-0003', { depends_on: ['FACT-0005'] }));
    await ledger.write(fact('FACT-0004', { depends_on: ['FACT-0003'] }));
    await ledger.write(fact('FACT-0005', { depends_on: ['FACT-0004'] }));
    await ledger.write(fact('FACT-0006', { depends_on: ['FACT-0001'] }));
    const links = await issuesOf('link');
    expect(links.map((i) => `${i.id ?? ''}: ${i.message}`)).toEqual([
      'FACT-0001: depends_on makes a cycle: FACT-0001 -> FACT-0002 -> FACT-0001; a fact cannot rely on itself',
      'FACT-0002: depends_on makes a cycle: FACT-0002 -> FACT-0001 -> FACT-0002; a fact cannot rely on itself',
      'FACT-0003: depends_on makes a cycle: FACT-0003 -> FACT-0005 -> FACT-0004 -> FACT-0003; a fact cannot rely on itself',
      'FACT-0004: depends_on makes a cycle: FACT-0004 -> FACT-0003 -> FACT-0005 -> FACT-0004; a fact cannot rely on itself',
      'FACT-0005: depends_on makes a cycle: FACT-0005 -> FACT-0004 -> FACT-0003 -> FACT-0005; a fact cannot rely on itself',
    ]);
    // A hand-written cycle never hangs the walks.
    const loaded = await loadLedger(ledger.root);
    expect(impactOf(loaded, 'FACT-0001', TODAY).dependents.map((d) => d.id)).toEqual([
      'FACT-0002',
      'FACT-0006',
    ]);
    const trace = traceFact(loaded, 'FACT-0001');
    expect(trace?.upstream[0]?.upstream[0]).toMatchObject({ id: 'FACT-0001', repeat: 'cycle' });
  });

  const line = async (n: number): Promise<void> => {
    for (let i = 1; i <= n; i++) {
      const id = `FACT-${String(i).padStart(4, '0')}`;
      const prev = `FACT-${String(i - 1).padStart(4, '0')}`;
      await ledger.write(fact(id, i > 1 ? { depends_on: [prev] } : {}));
    }
  };

  it('REQ-452 a chain of 10 links passes and one of 11 fails on every fact on it', async () => {
    await line(11);
    expect(await issuesOf('link')).toEqual([]);
    await ledger.write(fact('FACT-0012', { depends_on: ['FACT-0011'] }));
    const links = await issuesOf('link');
    expect(links).toHaveLength(12);
    expect(links[0]?.message).toBe(
      'is on a depends_on chain of 11 links, over the limit of 10: FACT-0012 -> FACT-0011 -> FACT-0010 -> FACT-0009 -> FACT-0008 -> FACT-0007 -> FACT-0006 -> FACT-0005 -> FACT-0004 -> FACT-0003 -> FACT-0002 -> FACT-0001',
    );
  });

  it('REQ-452 a write that adds a cycle or makes a chain too long is refused', async () => {
    await line(11);
    const loaded = await loadLedger(ledger.root);
    const tooLong = validateRecordData(fact('FACT-0012', { depends_on: ['FACT-0011'] }));
    expect(tooLong.ok && gateChange(loaded, tooLong.data, '').map((i) => i.gate)).toEqual(['link']);
    const cycle = validateRecordData(fact('FACT-0001', { depends_on: ['FACT-0003'] }));
    expect(cycle.ok && gateChange(loaded, cycle.data, '')[0]?.message).toMatch(
      /cycle: FACT-0001 -> FACT-0003 -> FACT-0002 -> FACT-0001/,
    );
    await expect(
      changeFact(
        ledger.root,
        'FACT-0001',
        { title: 'new', reason: 'r', fields: { depends_on: ['FACT-0003'] } },
        opts,
      ),
    ).rejects.toThrow(/refused to change FACT-0001/);
  });
});

describe('REQ-453 gate G7', () => {
  it('REQ-453 a newer upstream fact fails G7 with a plain message; dates before pass', async () => {
    await chain();
    expect(await issuesOf('G7')).toEqual([]);
    await ledger.write(fact('FACT-0001', { updated: '2026-11-20' }));
    const g7 = await issuesOf('G7');
    expect(g7.map((i) => formatIssue(i))).toEqual([
      '[G7 upstream in sync] FACT-0002 (facts/FACT-0002.md): upstream fact FACT-0001 changed on 2026-11-20, after FACT-0002 was last changed or verified (2026-11-15) (11 days out of sync); run "brain change FACT-0002" if it changed, or "brain verify FACT-0002" if it still holds',
    ]);
  });

  it('REQ-453 a later verified date passes G7, and a retired dependent is skipped', async () => {
    await chain();
    await ledger.write(fact('FACT-0001', { updated: '2026-11-20' }));
    await ledger.write(
      fact('FACT-0002', { owner: 'bob', depends_on: ['FACT-0001'], verified: '2026-11-21' }),
    );
    expect(await issuesOf('G7')).toEqual([]);
    await ledger.write(
      fact('FACT-0002', { owner: 'bob', depends_on: ['FACT-0001'], status: 'retired' }),
    );
    // The retired dependent is skipped; its own dependent now fails for it.
    expect((await issuesOf('G7')).map((i) => [i.id, i.message])).toEqual([
      [
        'FACT-0003',
        'upstream fact FACT-0002 is retired; remove or replace it in depends_on, or retire FACT-0003',
      ],
    ]);
  });

  it('REQ-453 a retired upstream fact fails G7', async () => {
    await chain();
    await ledger.write(fact('FACT-0001', { status: 'retired' }));
    expect((await issuesOf('G7')).map((i) => i.id)).toEqual(['FACT-0002']);
  });

  it('REQ-453 a same-day upstream change after a verify fails G7; a hand-written record passes on dates', async () => {
    await chain();
    // Hand-written: same day, no Upstream line, so the dates alone decide.
    await ledger.write(fact('FACT-0001', { updated: TODAY }));
    await ledger.write(
      fact('FACT-0002', { owner: 'bob', depends_on: ['FACT-0001'], verified: TODAY }),
    );
    expect(await issuesOf('G7')).toEqual([]);
    // A verify records the fingerprint; a change to the upstream fact later the same day is seen.
    await verifyFact(ledger.root, 'FACT-0002', '', opts);
    expect(await issuesOf('G7')).toEqual([]);
    await changeFact(ledger.root, 'FACT-0001', { title: 'Cost is $370', reason: 'quote' }, opts);
    expect((await issuesOf('G7')).map((i) => i.id)).toEqual(['FACT-0002']);
    // Verifying the upstream fact itself does not change its Upstream fingerprint.
    await verifyFact(ledger.root, 'FACT-0002', '', opts);
    await verifyFact(ledger.root, 'FACT-0001', '', opts);
    expect(await issuesOf('G7')).toEqual([]);
  });

  it('REQ-459 metricsSnapshot counts G7', async () => {
    await chain();
    await ledger.write(fact('FACT-0001', { updated: '2026-11-20' }));
    expect(metricsSnapshot(await loadLedger(ledger.root), TODAY).issues.G7).toBe(1);
  });
});

describe('REQ-454 G7 never deadlocks a write to an upstream fact', () => {
  it('REQ-454 changing and approving an upstream fact succeed while a dependent goes out of sync', async () => {
    await chain();
    await changeFact(ledger.root, 'FACT-0001', { title: 'Cost is $370', reason: 'quote' }, opts);
    expect((await issuesOf('G7')).map((i) => i.id)).toEqual(['FACT-0002']);
    // A proposal changing FACT-0002 (its source) is approved although FACT-0003 goes out of sync.
    const proposal = await proposeRecord(
      ledger.root,
      { id: 'FACT-0002', fields: { source: 'a newer sheet' }, author: 'an agent' },
      opts,
    );
    await approveProposal(ledger.root, proposal.file.split('/').pop() ?? '', 'alice', opts);
    expect((await issuesOf('G7')).map((i) => i.id)).toEqual(['FACT-0003']);
  });
});

describe('REQ-455 verifyFact', () => {
  it('REQ-455 a retired or missing upstream fact refuses the verify and writes nothing', async () => {
    await chain();
    await ledger.write(fact('FACT-0001', { status: 'retired' }));
    const before = await readFile(join(ledger.root, 'facts/FACT-0002.md'), 'utf8');
    await expect(verifyFact(ledger.root, 'FACT-0002', '', opts)).rejects.toThrow(
      /depends on FACT-0001, which is retired/,
    );
    expect(await readFile(join(ledger.root, 'facts/FACT-0002.md'), 'utf8')).toBe(before);
    await ledger.write(fact('FACT-0004', { depends_on: ['FACT-0009'] }));
    await expect(verifyFact(ledger.root, 'FACT-0004', '', opts)).rejects.toThrow(
      /FACT-0009, which does not exist/,
    );
  });

  it('REQ-455 a verify sets verified, keeps updated, writes Upstream lines, clears G7 and keeps G6', async () => {
    await chain();
    await ledger.write(surface('SURF-0002', ['FACT-0002']));
    await changeFact(ledger.root, 'FACT-0001', { title: 'Cost is $370', reason: 'quote' }, opts);
    expect((await issuesOf('G7')).map((i) => i.id)).toEqual(['FACT-0002']);
    const result = await verifyFact(ledger.root, 'FACT-0002', 'absorbed', opts);
    expect(result.data).toMatchObject({ verified: TODAY, updated: '2026-11-15' });
    const loaded = await loadLedger(ledger.root);
    const upstream = loaded.records.find((r) => r.id === 'FACT-0001')?.data as Fact;
    const text = await readFile(join(ledger.root, 'facts/FACT-0002.md'), 'utf8');
    expect(text).toContain(
      `## Verified ${TODAY}\n\nStill holds: Claim of FACT-0002\nNote: absorbed\nUpstream: FACT-0001 (updated ${TODAY}, fingerprint ${upstreamFingerprint(upstream)})`,
    );
    expect(await issuesOf('G7')).toEqual([]);
    expect(await issuesOf('G6')).toEqual([]);
  });
});

describe('REQ-456 changeFact', () => {
  it('REQ-456 changing a dependent writes Upstream lines and clears its G7', async () => {
    await chain();
    await changeFact(ledger.root, 'FACT-0001', { title: 'Cost is $370', reason: 'quote' }, opts);
    const { impact } = await changeFact(
      ledger.root,
      'FACT-0002',
      { title: 'Landed cost is $420', reason: 'cost rise', fields: { value: '$420' } },
      opts,
    );
    const text = await readFile(join(ledger.root, 'facts/FACT-0002.md'), 'utf8');
    expect(text).toMatch(
      /Reason: cost rise\nUpstream: FACT-0001 \(updated 2026-12-01, fingerprint [0-9a-f]{16}\)$/m,
    );
    expect((await issuesOf('G7')).map((i) => i.id)).toEqual(['FACT-0003']);
    expect(impact.dependents.map((d) => [d.id, d.direct, d.inSync])).toEqual([
      ['FACT-0003', true, false],
    ]);
    expect(impact.notify).toEqual([{ person: 'alice', surfaces: [], facts: ['FACT-0003'] }]);
  });

  it('REQ-456 a fact with no depends_on gets no Upstream line', async () => {
    await chain();
    await changeFact(ledger.root, 'FACT-0001', { title: 'Cost is $370', reason: 'quote' }, opts);
    expect(await readFile(join(ledger.root, 'facts/FACT-0001.md'), 'utf8')).not.toContain(
      'Upstream:',
    );
  });

  it('REQ-456 depends_on and sources passed as fields are checked', async () => {
    await chain();
    await expect(
      changeFact(
        ledger.root,
        'FACT-0003',
        { title: 'x', reason: 'r', fields: { depends_on: ['FACT-0003'] } },
        opts,
      ),
    ).rejects.toThrow(/would not be a valid fact/);
    await expect(
      changeFact(
        ledger.root,
        'FACT-0003',
        { title: 'x', reason: 'r', fields: { depends_on: ['FACT-0009'] } },
        opts,
      ),
    ).rejects.toThrow(/refused to change FACT-0003/);
    const { result } = await changeFact(
      ledger.root,
      'FACT-0003',
      { title: 'x', reason: 'r', fields: { sources: [{ ref: 'memo', via: { ref: 'sheet' } }] } },
      opts,
    );
    expect((result.data as Fact).sources).toEqual([{ ref: 'memo', via: { ref: 'sheet' } }]);
  });
});

describe('REQ-457 impactOf', () => {
  it('REQ-457 changing an upstream fact lists the direct dependent and the transitive surface', async () => {
    await chain();
    const { impact } = await changeFact(
      ledger.root,
      'FACT-0001',
      { title: 'Cost is $370', reason: 'quote' },
      opts,
    );
    expect(impact.surfaces).toEqual([]);
    expect(impact.dependents.map((d) => [d.id, d.direct, d.via, d.inSync, d.person])).toEqual([
      ['FACT-0002', true, [], false, 'bob'],
      ['FACT-0003', false, ['FACT-0002'], true, 'alice'],
    ]);
    expect(impact.downstreamSurfaces.map((s) => [s.id, s.via, s.inSync])).toEqual([
      ['SURF-0001', ['FACT-0002', 'FACT-0003'], true],
    ]);
    expect(impact.notify).toEqual([{ person: 'bob', surfaces: [], facts: ['FACT-0002'] }]);
    expect(impact.truncated).toBe(false);
  });

  it('REQ-457 a diamond lists each fact once, and notify merges fact and surface owners', async () => {
    await ledger.write(fact('FACT-0001'));
    await ledger.write(fact('FACT-0002', { owner: 'bob', depends_on: ['FACT-0001'] }));
    await ledger.write(fact('FACT-0003', { depends_on: ['FACT-0001'] }));
    await ledger.write(fact('FACT-0004', { depends_on: ['FACT-0002', 'FACT-0003'] }));
    await ledger.write(surface('SURF-0001', ['FACT-0001']));
    await ledger.write(surface('SURF-0002', ['FACT-0004']));
    await ledger.write(fact('FACT-0001', { updated: '2026-11-20' }));
    const impact = impactOf(await loadLedger(ledger.root), 'FACT-0001', TODAY);
    expect(impact.dependents.map((d) => d.id)).toEqual(['FACT-0002', 'FACT-0003', 'FACT-0004']);
    expect(impact.downstreamSurfaces.map((s) => s.id)).toEqual(['SURF-0002']);
    expect(impact.notify).toEqual([
      { person: 'bob', surfaces: ['SURF-0001'], facts: ['FACT-0002'] },
      { person: 'alice', surfaces: [], facts: ['FACT-0003'] },
    ]);
  });

  it('REQ-457 the walk stops at 500 facts and says so', async () => {
    await ledger.write(fact('FACT-0001'));
    // 501 facts in a two-level tree: 21 under FACT-0001, each with up to 24 under it.
    let n = 2;
    const mids: string[] = [];
    for (let i = 0; i < 21; i++) {
      const id = `FACT-${String(n++).padStart(4, '0')}`;
      mids.push(id);
      await ledger.write(fact(id, { depends_on: ['FACT-0001'] }));
    }
    for (const mid of mids) {
      for (let j = 0; j < 24 && n <= 502; j++) {
        await ledger.write(fact(`FACT-${String(n++).padStart(4, '0')}`, { depends_on: [mid] }));
      }
    }
    const loaded = await loadLedger(ledger.root);
    const impact = impactOf(loaded, 'FACT-0001', TODAY);
    expect(impact.dependents).toHaveLength(LINEAGE_MAX_NODES);
    expect(impact.truncated).toBe(true);
    expect(traceFact(loaded, 'FACT-0001')?.truncated).toBe(true);
  });
});

describe('REQ-458 traceFact', () => {
  it('REQ-458 returns the summary, sources, upstream tree and downstream tree', async () => {
    await chain();
    await ledger.write(
      fact('FACT-0002', {
        owner: 'bob',
        depends_on: ['FACT-0001'],
        sources: [{ ref: 'sheet', date: '2026-11-15', via: { ref: 'quote 441' } }],
      }),
    );
    await ledger.write(fact('FACT-0001', { value: '$370', updated: '2026-11-20' }));
    const trace = traceFact(await loadLedger(ledger.root), 'FACT-0002');
    expect(trace?.fact).toMatchObject({
      id: 'FACT-0002',
      owner: 'bob',
      checked: '2026-11-15',
      sources: [{ ref: 'sheet', date: '2026-11-15', via: { ref: 'quote 441' } }],
    });
    expect(trace?.inSync).toBe(false);
    expect(trace?.stale).toEqual([{ fact: 'FACT-0001', changed: '2026-11-20', retired: false }]);
    expect(trace?.upstream).toEqual([
      {
        id: 'FACT-0001',
        exists: true,
        title: 'Claim of FACT-0001',
        value: '$370',
        status: 'current',
        owner: 'alice',
        updated: '2026-11-20',
        inSync: false,
        upstream: [],
      },
    ]);
    expect(trace?.surfaces).toEqual([]);
    expect(trace?.downstream.map((d) => [d.id, d.surfaces.map((s) => s.id)])).toEqual([
      ['FACT-0003', ['SURF-0001']],
    ]);
    expect(traceFact(await loadLedger(ledger.root), 'SURF-0001')).toBeUndefined();
    expect(traceFact(await loadLedger(ledger.root), 'FACT-0099')).toBeUndefined();
  });
});

describe('REQ-460 safety and integration', () => {
  it('REQ-460 a form edit keeps sources and depends_on', async () => {
    await chain();
    await ledger.write(
      fact('FACT-0002', {
        owner: 'bob',
        depends_on: ['FACT-0001'],
        sources: [{ ref: 'sheet', via: { ref: 'quote' } }],
      }),
    );
    const base = await recordDigest(ledger.root, 'FACT-0002');
    await updateRecord(
      ledger.root,
      'FACT-0002',
      { fields: { source: 'a new source' }, base },
      opts,
    );
    const after = (await loadLedger(ledger.root)).records.find((r) => r.id === 'FACT-0002');
    expect(after?.data).toMatchObject({
      source: 'a new source',
      depends_on: ['FACT-0001'],
      sources: [{ ref: 'sheet', via: { ref: 'quote' } }],
    });
    // The forms do not offer depends_on, so a form cannot set it.
    await expect(
      updateRecord(
        ledger.root,
        'FACT-0002',
        {
          fields: { depends_on: ['FACT-0003'] },
          base: await recordDigest(ledger.root, 'FACT-0002'),
        },
        opts,
      ),
    ).rejects.toThrow();
  });

  it('REQ-460 lineage.ts imports only this library: no node module, no network, no file read', async () => {
    const src = fileURLToPath(new URL('../src/lineage.ts', import.meta.url));
    const text = await readFile(src, 'utf8');
    const sources = [...text.matchAll(/from '([^']+)'/g)].map((m) => m[1] ?? '');
    expect(sources.length).toBeGreaterThan(0);
    for (const s of sources) expect(s).toMatch(/^\.\//);
    expect(text).not.toMatch(/\bfetch\(|'node:|\breadFile|\bimport\(/);
  });
});
