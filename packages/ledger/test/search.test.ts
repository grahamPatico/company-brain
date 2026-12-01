// SPEC-0025 fast find (REQ-470 to REQ-472): ranking, snippets, typo tolerance and speed. The
// ledgers here are built in memory: search reads no file.
import { describe, expect, it } from 'vitest';
import {
  buildSearchIndex,
  editDistance,
  searchIndex,
  searchLedger,
  tokenize,
  type Ledger,
  type LedgerRecord,
  type RecordData,
  type RecordType,
} from '../src/index.js';

const PREFIX: Record<string, RecordType> = {
  WI: 'work_item',
  FACT: 'fact',
  SURF: 'surface',
  GOAL: 'goal',
  DEC: 'decision',
};

function rec(id: string, fields: Record<string, unknown>, body = ''): LedgerRecord {
  const type = PREFIX[id.split('-')[0] ?? ''] ?? 'work_item';
  const data = {
    id,
    type,
    title: `Record ${id}`,
    owner: 'ana',
    status: type === 'fact' ? 'current' : 'ready',
    created: '2026-11-01',
    updated: '2026-11-01',
    ...fields,
  } as unknown as RecordData;
  return { id, type, file: `x/${id}.md`, data, body };
}

function ledgerOf(records: LedgerRecord[]): Ledger {
  return {
    root: '/nowhere',
    config: {
      owners: [
        { handle: 'ana', wip_cap: 3 },
        { handle: 'ben', wip_cap: 3 },
      ],
      default_wip_cap: 3,
      roles: [{ name: 'support', holder: 'ben' }],
    },
    records,
    invalidIds: [],
    proposals: [],
    loadIssues: [],
  };
}

const ids = (l: Ledger, q: string, o = {}): string[] => searchLedger(l, q, o).hits.map((h) => h.id);

describe('search ranking (REQ-470)', () => {
  it('REQ-470 tokenizes with NFKC, lowercase, whole ids and a few suffixes', () => {
    expect(tokenize('Shipping WI-0012 Ｌｉｇｈｔｓ boxes', true)).toEqual([
      'shipp',
      'wi-0012',
      '0012',
      'light',
      'box',
    ]);
    expect(tokenize('WI-0012')).toEqual(['wi-0012']);
  });

  it('REQ-470 an exact id is first, and records that name it follow', () => {
    const l = ledgerOf([
      rec('WI-0020', { title: 'Follow up', next_action: 'Wait for WI-0012 to land' }),
      rec('WI-0012', { title: 'Ship the mounts' }),
      rec('WI-0013', { title: 'Unrelated' }),
    ]);
    const r = searchLedger(l, 'wi-0012');
    expect(r.hits[0]).toMatchObject({ id: 'WI-0012', match: 'id' });
    expect(r.hits.map((h) => h.id)).toEqual(['WI-0012', 'WI-0020']);
  });

  it('REQ-470 a title match beats the same words in a body', () => {
    const l = ledgerOf([
      rec('WI-0001', { title: 'Weekly blog' }, 'We need the supplier price list soon.'),
      rec('WI-0002', { title: 'Supplier price list' }),
    ]);
    const r = searchLedger(l, 'supplier price');
    expect(r.hits.map((h) => h.id)).toEqual(['WI-0002', 'WI-0001']);
    expect(r.hits[0]?.match).toBe('title');
    expect(r.hits[1]?.match).toBe('body');
    expect(r.hits[1]?.snippet).toContain('supplier price list');
  });

  it('REQ-470 value, next_action and source matches carry a clean snippet of at most 140 characters', () => {
    const long = `${'Background words about the warehouse. '.repeat(6)}The pallet rate from the carrier is fixed. ${'More filler text after the match. '.repeat(6)}`;
    const l = ledgerOf([
      rec('FACT-0001', { title: 'Freight', value: '$1,200 per pallet', source: 'Quote' }),
      rec('WI-0001', { title: 'Call', next_action: 'Ring\u0007 the courier\nabout the mounts' }),
      rec('FACT-0002', { title: 'Shipping terms', source: long, value: '8 weeks' }),
    ]);
    const value = searchLedger(l, 'pallet').hits.find((h) => h.id === 'FACT-0001');
    expect(value).toMatchObject({ match: 'field', field: 'value', snippet: '$1,200 per pallet' });
    const next = searchLedger(l, 'courier').hits[0];
    expect(next).toMatchObject({ id: 'WI-0001', match: 'field', field: 'next_action' });
    expect(next?.snippet).toBe('Ring the courier about the mounts');
    const codes = Array.from({ length: next?.snippet.length ?? 0 }, (_, i) =>
      (next?.snippet ?? '').charCodeAt(i),
    );
    expect(codes.every((c) => c >= 32)).toBe(true);
    const source = searchLedger(l, 'carrier rate').hits.find((h) => h.id === 'FACT-0002');
    expect(source?.field).toBe('source');
    expect(source?.snippet.length).toBeLessThanOrEqual(140);
    expect(source?.snippet).toContain('pallet rate from the carrier');
    expect(source?.snippet.startsWith('...')).toBe(true);
  });

  it('REQ-470 a terminal record ranks below a live one unless the caller filters by status', () => {
    const l = ledgerOf([
      rec('FACT-0001', { title: 'Lead time is 8 weeks', status: 'retired' }),
      rec('FACT-0002', { title: 'Lead time is 6 weeks' }),
    ]);
    const all = searchLedger(l, 'lead time weeks');
    expect(all.hits.map((h) => h.id)).toEqual(['FACT-0002', 'FACT-0001']);
    const live = all.hits[0]?.score ?? 0;
    const retired = searchLedger(l, 'lead time weeks', { status: 'retired' });
    expect(retired.hits.map((h) => h.id)).toEqual(['FACT-0001']);
    expect(retired.hits[0]?.score).toBeCloseTo(live, 1);
  });

  it('REQ-470 filters by type and owner (a role counts for its holder), limits, and an empty query finds nothing', () => {
    const l = ledgerOf([
      rec('WI-0001', { title: 'Mount list', owner: 'role:support' }),
      rec('WI-0002', { title: 'Mount photos', owner: 'ana' }),
      rec('FACT-0001', { title: 'Mount sizes' }),
    ]);
    expect(ids(l, 'mount', { type: 'fact' })).toEqual(['FACT-0001']);
    expect(ids(l, 'mount', { owner: 'ben' })).toEqual(['WI-0001']);
    expect(ids(l, 'mount', { owner: 'role:support' })).toEqual(['WI-0001']);
    expect(searchLedger(l, 'mount', { limit: 1 })).toMatchObject({ total: 3 });
    expect(searchLedger(l, 'mount', { limit: 1 }).hits).toHaveLength(1);
    expect(searchLedger(l, '   ').hits).toEqual([]);
    expect(searchLedger(l, '!!!').total).toBe(0);
  });
});

describe('typo tolerance (REQ-471)', () => {
  const l = ledgerOf([
    rec('FACT-0001', { title: 'Supplier unit cost is $350' }),
    rec('FACT-0002', { title: 'Battery lead time is 8 weeks' }),
    rec('WI-0001', { title: 'Order cartons' }),
    rec('WI-0002', { title: 'Carbon frame quote' }),
    rec('WI-0003', { title: 'Check stock', next_action: 'See WI-0013 first' }),
  ]);

  it('REQ-471 suplier finds Supplier, marked fuzzy', () => {
    expect(searchLedger(l, 'suplier').hits[0]).toMatchObject({ id: 'FACT-0001', fuzzy: true });
  });

  it('REQ-471 leadtime finds "lead time", and "lead time" finds a compound', () => {
    expect(ids(l, 'leadtime')[0]).toBe('FACT-0002');
    const compound = ledgerOf([rec('WI-0001', { title: 'Check the leadtime table' })]);
    expect(ids(compound, 'lead time')).toEqual(['WI-0001']);
  });

  it('REQ-471 an exact match outranks a fuzzy one, and a prefix matches', () => {
    const r = searchLedger(l, 'carton');
    expect(r.hits.map((h) => h.id)).toEqual(['WI-0001', 'WI-0002']);
    expect(r.hits[0]?.fuzzy).toBe(false);
    expect(r.hits[1]?.fuzzy).toBe(true);
    expect(ids(l, 'batt')).toEqual(['FACT-0002']);
  });

  it('REQ-471 an id never matches fuzzily: WI-0012 does not find WI-0013', () => {
    expect(ids(l, 'WI-0012')).toEqual([]);
    expect(ids(l, 'WI-0013')).toEqual(['WI-0003']);
    expect(ids(l, '2026')).toEqual([]);
  });

  it('REQ-471 the edit distance counts a swap as one and stops past the bound', () => {
    expect(editDistance('suplier', 'supplier', 1)).toBe(1);
    expect(editDistance('recieve', 'receive', 1)).toBe(1);
    expect(editDistance('abcdefgh', 'zzzzzzzz', 2)).toBe(3);
  });
});

/** A small deterministic pseudo-random sequence, so the generated ledger is the same each run. */
function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

describe('speed (REQ-472)', () => {
  it('REQ-472 indexes 5,000 generated records and answers warm queries inside the budget', () => {
    const rand = prng(42);
    const words = Array.from({ length: 6000 }, (_, i) => {
      let w = '';
      const len = 4 + (i % 7);
      for (let k = 0; k < len; k++) w += String.fromCharCode(97 + Math.floor(rand() * 26));
      return w;
    });
    const pick = (): string => words[Math.floor(rand() * words.length)] ?? 'word';
    const sentence = (n: number): string => Array.from({ length: n }, pick).join(' ');
    const records: LedgerRecord[] = [];
    for (let i = 1; i <= 5000; i++) {
      const id = `WI-${String(i).padStart(4, '0')}`;
      const body = `## ${sentence(4)}\n\n${sentence(120)}\n\n## ${sentence(3)}\n\n${sentence(120)}`;
      records.push(
        rec(
          id,
          { title: sentence(6), next_action: sentence(10), owner: i % 2 ? 'ana' : 'ben' },
          body,
        ),
      );
    }
    const l = ledgerOf(records);
    const t0 = performance.now();
    const index = buildSearchIndex(l);
    const build = performance.now() - t0;
    const queries = Array.from({ length: 60 }, (_, i) =>
      i % 3 === 0 ? pick() : i % 3 === 1 ? `${pick()} ${pick()}` : `${pick().slice(0, -1)}x`,
    );
    searchIndex(index, queries[0] ?? 'x'); // warm up
    const times: number[] = [];
    for (const q of queries) {
      const start = performance.now();
      searchIndex(index, q);
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    const p95 = times[Math.floor(times.length * 0.95)] ?? 0;
    process.stdout.write(
      `REQ-472 5,000 records: index ${build.toFixed(0)} ms, warm query avg ${avg.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms (target p95 under 15 ms)\n`,
    );
    expect(build).toBeLessThan(5000);
    expect(avg).toBeLessThan(100);
  }, 30_000);
});
