import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildDigest,
  checkLedger,
  checkWarnings,
  DECISIONS_LINE,
  DIGEST_HEADINGS,
  formatDigest,
  listProposals,
  listProposedInPlace,
  loadLedger,
  LOW_RISK_CAVEAT,
  metricsSnapshot,
  NOT_TRACKED_LINES,
  REVIEW_HEADINGS,
  REVIEW_STATUSES,
  reviewPage,
  sameWeek,
  STALL_DAYS,
  stalledItems,
  TERMINAL_STATUSES,
  TYPE_INFO,
  validateRecordData,
  weekStart,
  FIELD_ORDER,
  type Ledger,
  type MetricsSnapshot,
} from '../src/index.js';
import { tempLedger, workItem, type TempLedger } from './helpers.js';

const TODAY = '2026-11-30';
const srcDir = fileURLToPath(new URL('../src/', import.meta.url));

let t: TempLedger;

function wi(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const owner = (extra.owner as string | undefined) ?? 'ana';
  return workItem(id, {
    owner,
    checker: owner === 'ana' ? 'ben' : 'ana',
    created: '2026-11-01',
    updated: '2026-11-01',
    due: '2026-12-20',
    ...extra,
  });
}

const VERIFIED_BY_ANA = [
  '## Step report 2026-11-25',
  '',
  'Did it.',
  '',
  '## Verification 2026-11-26',
  '',
  'Verdict: pass',
  'Verified by: ana',
  '',
  'Evidence:',
  '',
  'Looked at it.',
].join('\n');

/** The fixture ledger of the SPEC-0017 done test. */
async function seed(): Promise<void> {
  t = await tempLedger([
    { handle: 'ana', wip_cap: 1 },
    { handle: 'ben', wip_cap: 3 },
  ]);
  const project = { kind: 'project', exit: 'stop if nobody uses it', review_date: '2026-12-20' };
  await t.write(wi('WI-0001', { status: 'active', due: '2026-11-25', updated: '2026-11-28' }));
  await t.write(wi('WI-0002', { status: 'active', updated: '2026-11-23' }));
  await t.write(wi('WI-0003', { owner: 'ben', status: 'blocked', updated: '2026-11-20' }));
  await t.write(wi('WI-0004', { owner: 'ben', status: 'ready', updated: '2026-11-01' }));
  await t.write(wi('WI-0005', { owner: 'ben', status: 'active', updated: '2026-11-24' }));
  await t.write(
    wi('WI-0006', { owner: 'ben', status: 'active', updated: '2026-11-10', ...project }),
  );
  await t.write(wi('WI-0007', { owner: 'ben', parent: 'WI-0006', updated: '2026-11-27' }));
  await t.write(
    wi('WI-0008', {
      owner: 'ben',
      status: 'blocked',
      updated: '2026-11-29',
      ...project,
      review_date: '2026-11-20',
    }),
  );
  await t.write(
    wi('WI-0009', { owner: 'ben', status: 'done', updated: '2026-11-30', risk_class: 'low' }),
  );
  await t.write(
    wi('WI-0010', { status: 'proposed', created: '2026-11-29', updated: '2026-11-29' }),
  );
  await t.write(
    wi('WI-0011', { owner: 'ben', status: 'done', updated: '2026-11-26', risk_class: 'low' }),
    VERIFIED_BY_ANA,
  );
  await t.write(wi('WI-0012', { status: 'stopped', updated: '2026-11-18' }));
  const { stringifyRecord } = await import('../src/index.js');
  await t.writeRaw(
    'proposals/WI-0001-1.md',
    stringifyRecord(
      wi('WI-0001', {
        status: 'active',
        due: '2026-11-25',
        updated: '2026-11-26',
        next_action: 'finish it',
      }),
      '',
    ).replace('---\n', '---\n# proposed-by: helper agent\n'),
  );
}

async function load(): Promise<{ ledger: Ledger; digest: ReturnType<typeof buildDigest> }> {
  const ledger = await loadLedger(t.root);
  return { ledger, digest: buildDigest(ledger, await listProposals(ledger, TODAY), TODAY) };
}

beforeEach(seed);
afterEach(async () => {
  await t.cleanup();
});

describe('the digest', () => {
  it('REQ-268 each reused section equals its source on the fixture ledger', async () => {
    const { ledger, digest } = await load();
    const proposals = await listProposals(ledger, TODAY);
    const inPlace = listProposedInPlace(ledger, TODAY);
    expect(digest.date).toBe(TODAY);
    expect(digest.proposals.entries.map((e) => e.name)).toEqual([
      ...proposals.map((p) => p.name),
      ...inPlace.map((p) => p.id),
    ]);
    expect(digest.proposals.count).toBe(2);
    expect(digest.proposals.oldestDays).toBe(4);
    const issues = checkLedger(ledger, TODAY);
    expect(digest.problems).toEqual(issues.filter((i) => i.gate !== 'G6'));
    expect(digest.outOfSync).toEqual(issues.filter((i) => i.gate === 'G6'));
    expect(digest.warnings).toEqual(checkWarnings(ledger, TODAY));
    expect(digest.wip.map((w) => ({ person: w.person, active: w.active, cap: w.cap }))).toEqual(
      metricsSnapshot(ledger, TODAY).wip,
    );
    expect(digest.problems.filter((i) => i.gate === 'G3')).toHaveLength(1);
    expect(digest.warnings.map((w) => [w.gate, w.id])).toEqual([['clock', 'WI-0008']]);
  });

  it('REQ-268 the module defines no day limit or cap of its own for the reused sections', async () => {
    const text = await readFile(`${srcDir}digest.ts`, 'utf8');
    expect(text).not.toMatch(/wip_cap|wipCapFor|DEFAULT_FRESH_DAYS|SHORT_FRESH_DAYS/);
    expect(DIGEST_HEADINGS).toHaveLength(9);
  });

  it('REQ-269 stalled: 6 days no, 7 days yes; only active or blocked, not routines', async () => {
    expect(STALL_DAYS).toBe(7);
    const { ledger, digest } = await load();
    expect(digest.stalled.map((s) => [s.id, s.daysSince])).toEqual([
      ['WI-0003', 10],
      ['WI-0002', 7],
    ]);
    // WI-0005 is 6 days, WI-0004 is ready, WI-0006 has a recent step.
    const ids = stalledItems(ledger, TODAY).map((s) => s.id);
    for (const id of ['WI-0004', 'WI-0005', 'WI-0006']) expect(ids).not.toContain(id);
    const old = { updated: '2026-10-01' };
    const statuses = ['ready', 'proposed', 'triage', 'done', 'stopped'];
    for (const [i, status] of statuses.entries())
      await t.write(wi(`WI-002${String(i + 2)}`, { owner: 'ben', status, ...old }));
    await t.write(wi('WI-0020', { owner: 'ben', status: 'active', ...old }));
    await t.write(
      wi('WI-0021', { owner: 'ben', status: 'active', kind: 'routine', every: 'week', ...old }),
    );
    const after = stalledItems(await loadLedger(t.root), TODAY).map((s) => s.id);
    expect(after).toContain('WI-0020');
    for (const i of [1, 2, 3, 4, 5, 6]) expect(after).not.toContain(`WI-002${String(i)}`);
  });

  it('REQ-269 a project counts as moved when any of its steps moved', async () => {
    await t.write(wi('WI-0007', { owner: 'ben', parent: 'WI-0006', updated: '2026-11-20' }));
    const ledger = await loadLedger(t.root);
    expect(stalledItems(ledger, TODAY).find((s) => s.id === 'WI-0006')).toMatchObject({
      updated: '2026-11-20',
      daysSince: 10,
    });
  });

  it('REQ-270 late, closed and the review line at their boundaries', async () => {
    const { digest } = await load();
    expect(digest.late.map((l) => [l.id, l.daysLate])).toEqual([['WI-0001', 5]]);
    expect(digest.closed.map((c) => c.id)).toEqual(['WI-0009']);
    expect(digest.review).toEqual({ overdue: true, prepared: [] });
    // Closed yesterday counts; the day before does not.
    await t.write(wi('WI-0013', { status: 'done', updated: '2026-11-29', risk_class: 'low' }));
    await t.write(wi('WI-0014', { status: 'stopped', updated: '2026-11-28' }));
    // Due today is not late; triage is never late.
    await t.write(wi('WI-0015', { status: 'ready', due: TODAY }));
    await t.write(wi('WI-0016', { status: 'triage', due: '2026-11-01' }));
    const review = (id: string, status: string, date: string): Record<string, unknown> => ({
      id,
      type: 'review',
      title: `Review ${id}`,
      owner: 'ana',
      status,
      created: date,
      updated: date,
      date,
      attendees: [],
      closed: [],
    });
    await t.write(review('REV-0001', 'held', '2026-11-23'));
    await t.write(review('REV-0002', 'prepared', '2026-11-30'));
    const { digest: d2 } = await load();
    expect(d2.closed.map((c) => c.id)).toEqual(['WI-0009', 'WI-0013']);
    expect(d2.late.map((l) => l.id)).toEqual(['WI-0001']);
    expect(d2.review).toEqual({
      lastHeld: { id: 'REV-0001', date: '2026-11-23' },
      overdue: false,
      prepared: ['REV-0002'],
    });
    const ledger = await loadLedger(t.root);
    const later = buildDigest(ledger, [], '2026-12-01');
    expect(later.review.overdue).toBe(true);
  });

  it('REQ-271 the person filter keeps one person, and proposals stay for all owners', async () => {
    const ledger = await loadLedger(t.root);
    const proposals = await listProposals(ledger, TODAY);
    const d = buildDigest(ledger, proposals, TODAY, { person: 'ana' });
    expect(d.person).toBe('ana');
    expect(d.late.map((l) => l.id)).toEqual(['WI-0001']);
    expect(d.stalled.map((s) => s.id)).toEqual(['WI-0002']);
    expect(d.wip).toEqual([{ person: 'ana', active: 2, cap: 1, overCap: true }]);
    expect(d.warnings).toEqual([]);
    expect(d.closed).toEqual([]);
    expect(d.proposals.count).toBe(2);
    expect(d.proposals.allOwners).toBe(true);
    // The G3 issue has no record id, so it is kept.
    expect(d.problems.some((i) => i.gate === 'G3' && i.id === undefined)).toBe(true);
    expect(
      d.problems.every((i) => i.id === undefined || ['WI-0001', 'WI-0002'].includes(i.id)),
    ).toBe(true);
  });

  it('REQ-271 a role owner resolves to its holder', async () => {
    await t.writeRaw(
      'config.yaml',
      'owners:\n  - handle: ana\n    wip_cap: 1\n  - handle: ben\n    wip_cap: 3\nroles:\n  - name: ops\n    holder: ben\n',
    );
    await t.write(wi('WI-0003', { owner: 'role:ops', status: 'blocked', updated: '2026-11-20' }));
    const d = buildDigest(await loadLedger(t.root), [], TODAY, { person: 'ben' });
    expect(d.stalled.map((s) => [s.id, s.owner])).toEqual([['WI-0003', 'ben']]);
  });

  it('REQ-274 the digest module imports no write function', async () => {
    const text = await readFile(`${srcDir}digest.ts`, 'utf8');
    for (const name of [
      'writeRecord',
      'writeLedgerFile',
      'recordMetrics',
      'closeRecord',
      'stopRecord',
      'applyStatus',
      'approveProposal',
      'rejectProposal',
    ]) {
      expect(text).not.toMatch(new RegExp(`\\b${name}\\b`));
    }
    expect(text).not.toMatch(/from 'node:fs/);
  });

  it('REQ-272 the text has the nine headings in order with counts, and None. when empty', async () => {
    const { digest } = await load();
    const text = formatDigest(digest, 'ledger');
    expect(text.split('\n')[0]).toBe(`Digest for ledger on ${TODAY}`);
    let at = 0;
    for (const heading of DIGEST_HEADINGS) {
      const next = text.indexOf(`\n${heading} (`, at);
      expect(next).toBeGreaterThan(at - 1);
      at = next;
    }
    expect(text).toContain('Surfaces out of sync (0)\n  None.');
    expect(text).toContain('  ana 2 of 1, over cap');
    expect(text).toContain('  ben 2 of 3\n');
    expect(text).toContain('Weekly review (0)\n  No review was ever held.');
  });
});

describe('the review page', () => {
  it('REQ-275 the review type gains prepared and an optional successor', () => {
    expect(REVIEW_STATUSES).toEqual(['held', 'prepared']);
    expect(TYPE_INFO.review.defaultStatus).toBe('held');
    expect(TERMINAL_STATUSES.has('prepared')).toBe(false);
    expect(FIELD_ORDER.indexOf('successor')).toBe(FIELD_ORDER.indexOf('attendees') + 1);
    const base = {
      id: 'REV-0001',
      type: 'review',
      title: 'Weekly review',
      owner: 'ana',
      status: 'held',
      created: TODAY,
      updated: TODAY,
      date: TODAY,
      attendees: ['ana'],
      closed: [],
    };
    expect(validateRecordData(base).ok).toBe(true);
    expect(validateRecordData({ ...base, status: 'prepared', successor: 'ben' }).ok).toBe(true);
    expect(validateRecordData({ ...base, successor: 'not a handle' }).ok).toBe(false);
  });

  it('REQ-275 a successor equal to the owner or not in config is a problem', async () => {
    const review = (successor: string): Record<string, unknown> => ({
      id: 'REV-0001',
      type: 'review',
      title: 'Weekly review',
      owner: 'ana',
      status: 'prepared',
      created: TODAY,
      updated: TODAY,
      date: TODAY,
      attendees: [],
      closed: [],
      successor,
    });
    const g1 = async (): Promise<string[]> =>
      checkLedger(await loadLedger(t.root))
        .filter((i) => i.id === 'REV-0001')
        .map((i) => i.message);
    await t.write(review('ben'));
    expect(await g1()).toEqual([]);
    await t.write(review('ana'));
    expect(await g1()).toEqual(['successor ana is the owner; name someone else']);
    await t.write(review('zed'));
    expect(await g1()).toEqual(['successor zed is not listed in config.yaml owners']);
  });

  it('REQ-276 the eleven headings in order on an empty ledger and on the fixture ledger', async () => {
    const empty = await tempLedger([{ handle: 'ana', wip_cap: 1 }]);
    try {
      const ledger = await loadLedger(empty.root);
      const page = reviewPage(ledger, [], [], TODAY, { owner: 'ana' });
      const heads = page.body.split('\n').filter((l) => l.startsWith('## '));
      expect(heads).toEqual(REVIEW_HEADINGS.map((h, i) => `## ${String(i + 1)}. ${h}`));
      expect(page.body).toContain('Successor: not named. Name one.');
      expect(page.body).toContain('## 1. Closed this week\n\nNone.');
      expect(page.fields).toMatchObject({
        id: 'REV-0001',
        type: 'review',
        status: 'prepared',
        title: 'Weekly review, week of 2026-11-30',
        date: TODAY,
        attendees: [],
        closed: [],
      });
    } finally {
      await empty.cleanup();
    }
    const ledger = await loadLedger(t.root);
    const page = reviewPage(ledger, await listProposals(ledger, TODAY), [], TODAY, {
      owner: 'ana',
      successor: 'ben',
    });
    const heads = page.body.split('\n').filter((l) => l.startsWith('## '));
    expect(heads).toHaveLength(11);
    expect(page.fields.closed).toEqual(['WI-0009', 'WI-0011']);
    expect(page.fields.successor).toBe('ben');
    expect(page.window).toEqual({ from: '2026-11-24', to: TODAY });
    expect(page.body).toContain('Late: WI-0001');
    expect(page.body).toContain('Stalled: WI-0003');
    expect(page.body).toContain('[exit clock] WI-0008');
    expect(validateRecordData(page.fields).ok).toBe(true);
  });

  it('REQ-281 the low-risk list is WI-0009 only, under the fixed caveat', async () => {
    const ledger = await loadLedger(t.root);
    const page = reviewPage(ledger, [], [], TODAY, { owner: 'ana' });
    const section = page.body.split('## 6. ')[1]?.split('\n## ')[0] ?? '';
    expect(section).toContain(LOW_RISK_CAVEAT);
    expect(section).toContain('- WI-0009');
    expect(section).not.toContain('WI-0011');
    expect(LOW_RISK_CAVEAT).toMatch(/does not record who closed an item or when/);
  });

  it('REQ-282 items 9 and 10 are always their fixed lines', async () => {
    const ledger = await loadLedger(t.root);
    const page = reviewPage(ledger, [], [], TODAY, { owner: 'ana' });
    const item = (n: number): string =>
      (page.body.split(`## ${String(n)}. `)[1] ?? '').split('\n## ')[0]?.trim() ?? '';
    expect(item(9)).toBe(`Not tracked yet\n\n${NOT_TRACKED_LINES.join('\n')}`);
    expect(item(10)).toBe(`Decisions needed\n\n${DECISIONS_LINE}`);
  });

  it('REQ-276 Numbers compares with the latest earlier metrics line', async () => {
    const ledger = await loadLedger(t.root);
    const earlier: MetricsSnapshot = {
      ...metricsSnapshot(ledger, '2026-11-23'),
      date: '2026-11-23',
    };
    const page = reviewPage(ledger, [], [earlier], TODAY, { owner: 'ana' });
    expect(page.body).toContain('- Change since 2026-11-23:');
  });

  it('REQ-276 Numbers prints unknown, never NaN, for a hand-edited earlier line', async () => {
    const ledger = await loadLedger(t.root);
    const bad = [
      null,
      [1, 2],
      {
        date: '2026-11-23',
        work: { open: 'x', overdue: 2 },
        surfaces: null,
        misses: 5,
        issues: { schema: 'many' },
      },
    ] as unknown as MetricsSnapshot[];
    const page = reviewPage(ledger, [], bad, TODAY, { owner: 'ana' });
    const line = page.body.split('\n').find((l) => l.startsWith('- Change since 2026-11-23:'));
    expect(line).toBeDefined();
    expect(line).not.toMatch(/NaN/);
    expect(line).toContain('open unknown');
    expect(line).toContain('check problems unknown');
    expect(line).toMatch(/overdue -?\d+/);
    expect(line).toMatch(/pages out of date -?\d+/);
  });

  it('REQ-268 a proposal file name with control characters is printed without them', async () => {
    await t.writeRaw('proposals/WI-0001-2\u001b[31m.md', 'not front matter\n');
    const { ledger, digest } = await load();
    const unreadable = digest.proposals.entries.find((e) => e.name.includes('\u001b'));
    expect(unreadable?.kind).toBe('unreadable');
    const text = formatDigest(digest, 'ledger');
    // eslint-disable-next-line no-control-regex
    expect(text).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
    expect(text).toContain('WI-0001-2[31m');
    const page = reviewPage(ledger, await listProposals(ledger, TODAY), [], TODAY, {
      owner: 'ana',
    });
    // eslint-disable-next-line no-control-regex
    expect(page.body).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
  });

  it('REQ-278 weeks run Monday to Sunday', () => {
    expect(weekStart('2026-11-30')).toBe('2026-11-30');
    expect(weekStart('2026-12-06')).toBe('2026-11-30');
    expect(weekStart('2026-12-07')).toBe('2026-12-07');
    expect(sameWeek('2026-11-29', '2026-11-30')).toBe(false);
  });
});
