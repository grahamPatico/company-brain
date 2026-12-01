// SPEC-0021 (draft): brain retro in the library, REQ-360 to REQ-371, REQ-376 to REQ-379, REQ-382 and REQ-385.
import { createHash } from 'node:crypto';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  acceptProposed,
  buildDigest,
  createRecord,
  GATES_NOTE,
  GateError,
  InputError,
  listProposedInPlace,
  loadLedger,
  failTokens,
  readRetroSection,
  rejectProposed,
  repeatRateBetween,
  repeatReport,
  RETRO_FAIL_THRESHOLD,
  RETRO_LOCK_FILE,
  RETRO_MAX_PROPOSALS,
  RETRO_NOT_RUN_LINE,
  retroEvidence,
  retroPlan,
  REVIEW_HEADINGS,
  reviewPage,
  runRetro,
  timeline,
  TRAIL_HEADINGS,
  updateRecord,
  recordDigest,
  type Ledger,
} from '../src/index.js';
import { tempLedger, workItem, type TempLedger } from './helpers.js';

const TODAY = '2026-12-01';
const SINCE = '2026-11-17';
const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
let t: TempLedger;

function miss(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    type: 'miss',
    title: `Miss ${id}`,
    owner: 'alice',
    status: 'open',
    created: '2026-11-20',
    updated: '2026-11-20',
    what_happened: 'it went wrong',
    ...extra,
  };
}

const fails = (...dates: string[]): string =>
  dates.map((d) => `## Verification ${d}\n\nVerdict: fail\n\nNo.`).join('\n\n');

const retroBody = (key: string, evidence: string, date = '2026-11-20'): string =>
  `## Retro ${date}\n\nRetro-key: ${key}\nEvidence: ${evidence}\nWindow: x\nProposed by: brain retro\n\nText.`;

const load = (): Promise<Ledger> => loadLedger(t.root);

beforeEach(async () => {
  t = await tempLedger();
});

afterEach(async () => {
  await t.cleanup();
});

describe('retroEvidence', () => {
  it('REQ-360 returns each rule with key, evidence, title and owner, and is pure', async () => {
    await t.write(miss('MISS-0001', { created: '2026-11-10', updated: '2026-11-10' }));
    await t.write(miss('MISS-0002', { created: '2026-11-25', repeat_of: 'MISS-0001' }));
    await t.write(miss('MISS-0003', { owner: 'bob' }));
    await t.write(workItem('WI-0001', { status: 'blocked' }), fails('2026-11-24', '2026-11-27'));
    const ledger = await load();
    const ev = retroEvidence(ledger, SINCE, TODAY);
    expect(ev.findings.map((f) => [f.rule, f.key, f.evidence, f.owner])).toEqual([
      ['repeat', 'repeat:MISS-0001', ['MISS-0001', 'MISS-0002'], 'alice'],
      ['sent-back', 'sent-back:WI-0001', ['WI-0001@2026-11-24', 'WI-0001@2026-11-27'], 'alice'],
      ['no-check', 'no-check:MISS-0003', ['MISS-0003'], 'bob'],
    ]);
    expect(ev.findings.every((f) => f.title.startsWith('Retro: '))).toBe(true);
    expect(ev.counts).toEqual({
      openInWindow: 2,
      openOutside: 1,
      chains: 1,
      failedVerifications: 2,
    });
    const text = await readFile(join(srcDir, 'retro.ts'), 'utf8');
    const fn = text.slice(
      text.indexOf('export function retroEvidence'),
      text.indexOf('function optionalOwner'),
    );
    expect(fn).not.toMatch(/\bawait\b|readFile|writeFile|writeLedgerFile|proposeRecord/);
  });

  it('REQ-360 both window edges are inside the window, the day before is not', async () => {
    await t.write(miss('MISS-0001', { created: SINCE, updated: SINCE }));
    await t.write(miss('MISS-0002', { created: TODAY, updated: TODAY }));
    await t.write(miss('MISS-0003', { created: '2026-11-16', updated: '2026-11-16' }));
    const keys = retroEvidence(await load(), SINCE, TODAY).findings.map((f) => f.key);
    expect(keys).toEqual(['no-check:MISS-0001', 'no-check:MISS-0002']);
    expect(() => retroEvidence({ records: [] } as unknown as Ledger, TODAY, SINCE)).toThrow(
      GateError,
    );
  });

  it('REQ-361 a chain counts when its latest miss is in the window, with a title for each root', async () => {
    await t.write(miss('MISS-0001', { created: '2026-10-01', updated: '2026-10-01' }));
    await t.write(
      miss('MISS-0002', {
        created: '2026-11-25',
        status: 'closed',
        check: 'test: x',
        repeat_of: 'MISS-0001',
      }),
    );
    await t.write(
      miss('MISS-0003', { created: '2026-10-01', updated: '2026-10-01', check: 'ci: y' }),
    );
    await t.write(
      miss('MISS-0004', { created: '2026-10-05', updated: '2026-10-05', repeat_of: 'MISS-0003' }),
    );
    const ledger = await load();
    const ev = retroEvidence(ledger, SINCE, TODAY);
    expect(ev.findings.map((f) => f.key)).toEqual(['repeat:MISS-0001']);
    expect(ev.findings[0]?.title).toBe(
      'Retro: put the fix for MISS-0001 where it runs (repeated 2 times)',
    );
    expect(repeatReport(ledger).chains.map((c) => c.root)).toEqual(['MISS-0001', 'MISS-0003']);
    // The other chain, moved into the window: its root has a check.
    await t.write(miss('MISS-0004', { created: '2026-11-30', repeat_of: 'MISS-0003' }));
    const titles = retroEvidence(await load(), SINCE, TODAY).findings.map((f) => f.title);
    expect(titles).toContain(
      'Retro: the check for MISS-0003 did not stop a repeat; fix or replace it',
    );
  });

  it('REQ-362 no-check: open and touched counts; closed, checked or chained does not', async () => {
    await t.write(miss('MISS-0001', { created: '2026-10-01', updated: '2026-11-30' }));
    await t.write(miss('MISS-0002', { status: 'closed', check: 'test: a' }));
    await t.write(miss('MISS-0003', { check: 'form: b' }));
    await t.write(miss('MISS-0004'));
    await t.write(miss('MISS-0005', { repeat_of: 'MISS-0004' }));
    const keys = retroEvidence(await load(), SINCE, TODAY).findings.map((f) => f.key);
    expect(keys).toEqual(['repeat:MISS-0004', 'no-check:MISS-0001']);
  });

  it('REQ-363 sent-back: two fails yes, one fail below, old fails and no verdict no, retro items never', async () => {
    expect(RETRO_FAIL_THRESHOLD).toBe(2);
    await t.write(workItem('WI-0001'), fails('2026-11-24', '2026-11-27'));
    await t.write(workItem('WI-0002'), fails('2026-11-29'));
    await t.write(workItem('WI-0003'), fails('2026-11-01', '2026-11-03'));
    await t.write(
      workItem('WI-0004'),
      '## Verification 2026-11-24\n\nNo verdict.\n\n## Verification 2026-11-25\n\nVerdict: fail',
    );
    await t.write(
      workItem('WI-0005', { status: 'proposed' }),
      `${retroBody('sent-back:WI-0009', 'WI-0009@2026-11-20')}\n\n${fails('2026-11-24', '2026-11-25')}`,
    );
    const ev = retroEvidence(await load(), SINCE, TODAY);
    expect(ev.findings.map((f) => f.key)).toEqual(['sent-back:WI-0001']);
    expect(ev.belowThreshold.map((b) => [b.id, b.dates])).toEqual([
      ['WI-0002', ['2026-11-29']],
      ['WI-0004', ['2026-11-25']],
    ]);
  });

  it('REQ-364 there is no gate rule, and the gates line is exported', async () => {
    expect(GATES_NOTE).toMatch(/not logged/);
    expect(GATES_NOTE).toMatch(/decision/);
    const text = await readFile(join(srcDir, 'retro.ts'), 'utf8');
    expect(text).toMatch(/RETRO_RULES = \['repeat', 'no-check', 'sent-back'\] as const/);
    expect(text).not.toMatch(/metricsHistory|metrics\.jsonl'|issues\[/);
  });
});

describe('the Retro section and the plan', () => {
  it('REQ-366 reads the key and evidence, and marks two sections or a bad line unreadable', () => {
    expect(readRetroSection('no section')).toBeUndefined();
    expect(readRetroSection(retroBody('repeat:MISS-0001', 'MISS-0001, MISS-0002'))).toEqual({
      ok: true,
      date: '2026-11-20',
      key: 'repeat:MISS-0001',
      evidence: ['MISS-0001', 'MISS-0002'],
    });
    expect(readRetroSection(retroBody('repeat:MISS-0001', 'MISS-0001,MISS-0002'))?.ok).toBe(false);
    expect(readRetroSection(retroBody('repeat: MISS-0001', 'MISS-0001'))?.ok).toBe(false);
    expect(readRetroSection(retroBody('other:MISS-0001', 'MISS-0001'))?.ok).toBe(false);
    const two = `${retroBody('repeat:MISS-0001', 'MISS-0001')}\n\n${retroBody('repeat:MISS-0001', 'MISS-0001')}`;
    expect(readRetroSection(two)).toEqual({
      ok: false,
      reason: 'it has more than one Retro section',
    });
    // A key line outside the section is not read.
    expect(readRetroSection('Retro-key: repeat:MISS-0001\nEvidence: MISS-0001')).toBeUndefined();
  });

  it('REQ-365 marks new, already proposed, rejected and done, and re-proposes only on new evidence', async () => {
    await t.write(miss('MISS-0001', { created: '2026-11-10', updated: '2026-11-10' }));
    await t.write(miss('MISS-0002', { repeat_of: 'MISS-0001' }));
    await t.write(miss('MISS-0003'));
    await t.write(miss('MISS-0004'));
    await t.write(miss('MISS-0005'));
    await t.write(
      workItem('WI-0001', { status: 'stopped' }),
      retroBody('repeat:MISS-0001', 'MISS-0001'),
    );
    await t.write(
      workItem('WI-0002', { status: 'stopped' }),
      retroBody('no-check:MISS-0003', 'MISS-0003'),
    );
    await t.write(
      workItem('WI-0003', { status: 'done' }),
      retroBody('no-check:MISS-0004', 'MISS-0004'),
    );
    await t.write(
      workItem('WI-0004', { status: 'proposed' }),
      retroBody('no-check:MISS-0005', 'MISS-0005'),
    );
    await t.write(workItem('WI-0005', { status: 'blocked' }), retroBody('bad', 'MISS-0005'));
    const ledger = await load();
    const plan = retroPlan(ledger, retroEvidence(ledger, SINCE, TODAY).findings, TODAY);
    expect(plan.today).toBe(TODAY);
    expect(plan.entries.map((e) => [e.finding.key, e.mark, e.id, e.earlier])).toEqual([
      ['repeat:MISS-0001', 'new', undefined, 'WI-0001'],
      ['no-check:MISS-0003', 'rejected', 'WI-0002', undefined],
      ['no-check:MISS-0004', 'done', 'WI-0003', undefined],
      ['no-check:MISS-0005', 'already proposed', 'WI-0004', undefined],
    ]);
    expect(plan.unreadable).toEqual([{ id: 'WI-0005', reason: 'the Retro-key line is malformed' }]);
  });

  it('REQ-363 same-day fails give distinct tokens in date order, and the Retro section reads them', async () => {
    expect(failTokens('WI-0012', ['2026-11-28', '2026-11-20', '2026-11-28', '2026-11-28'])).toEqual(
      ['WI-0012@2026-11-20', 'WI-0012@2026-11-28', 'WI-0012@2026-11-28#2', 'WI-0012@2026-11-28#3'],
    );
    await t.write(workItem('WI-0012'), fails('2026-11-28', '2026-11-20', '2026-11-28'));
    const [finding] = retroEvidence(await load(), SINCE, TODAY).findings;
    expect(finding?.evidence).toEqual([
      'WI-0012@2026-11-20',
      'WI-0012@2026-11-28',
      'WI-0012@2026-11-28#2',
    ]);
    expect(new Set(finding?.evidence).size).toBe(3);
    const read = readRetroSection(
      retroBody('sent-back:WI-0012', finding?.evidence.join(', ') ?? ''),
    );
    expect(read).toMatchObject({ ok: true, evidence: finding?.evidence });
    for (const bad of ['WI-0012@2026-11-28#1', 'WI-0012@2026-11-28#', 'WI-0012#2']) {
      expect(readRetroSection(retroBody('sent-back:WI-0012', bad))).toMatchObject({ ok: false });
    }
  });

  it('REQ-365 a third same-day fail is new evidence after a rejection; widening --since to older evidence is not', async () => {
    await t.write(workItem('WI-0012'), fails('2026-11-02', '2026-11-28', '2026-11-28'));
    await t.write(
      workItem('WI-0020', { status: 'stopped' }),
      retroBody('sent-back:WI-0012', 'WI-0012@2026-11-28, WI-0012@2026-11-28#2', '2026-11-29'),
    );
    const planFor = async (since: string) => {
      const ledger = await load();
      return retroPlan(ledger, retroEvidence(ledger, since, TODAY).findings, TODAY).entries.map(
        (e) => [e.finding.key, e.mark, e.id ?? e.earlier],
      );
    };
    expect(await planFor(SINCE)).toEqual([['sent-back:WI-0012', 'rejected', 'WI-0020']]);
    // The 2026-11-02 fail predates the rejection, so a wider window does not bring it back.
    expect(await planFor('2026-11-01')).toEqual([['sent-back:WI-0012', 'rejected', 'WI-0020']]);
    // A third fail on 2026-11-28 recorded after the rejection is a new, distinct token.
    await t.write(
      workItem('WI-0012'),
      fails('2026-11-02', '2026-11-28', '2026-11-28', '2026-11-30'),
    );
    expect(await planFor(SINCE)).toEqual([['sent-back:WI-0012', 'new', 'WI-0020']]);
  });

  it('REQ-365 a miss linked into a rejected chain counts as new only when created on or after the rejection', async () => {
    const at = (created: string, extra: Record<string, unknown> = {}) => ({
      created,
      updated: created,
      ...extra,
    });
    await t.write(miss('MISS-0001', at('2026-11-10')));
    await t.write(miss('MISS-0002', at('2026-11-25', { repeat_of: 'MISS-0001' })));
    await t.write(
      workItem('WI-0020', { status: 'stopped' }),
      retroBody('repeat:MISS-0001', 'MISS-0001, MISS-0002', '2026-11-26'),
    );
    // A miss from before the rejection, linked into the chain afterwards.
    await t.write(miss('MISS-0003', at('2026-11-12', { repeat_of: 'MISS-0001' })));
    const marks = async () => {
      const ledger = await load();
      const findings = retroEvidence(ledger, '2026-11-01', TODAY).findings;
      return retroPlan(ledger, findings, TODAY).entries.map((e) => [e.finding.key, e.mark]);
    };
    expect(await marks()).toEqual([['repeat:MISS-0001', 'rejected']]);
    await t.write(miss('MISS-0004', at('2026-11-26', { repeat_of: 'MISS-0002' })));
    expect(await marks()).toEqual([['repeat:MISS-0001', 'new']]);
  });

  it('REQ-367 seven findings give five new and two held back, most evidence first', async () => {
    expect(RETRO_MAX_PROPOSALS).toBe(5);
    for (let i = 1; i <= 6; i++) await t.write(miss(`MISS-000${String(i)}`));
    await t.write(workItem('WI-0001'), fails('2026-11-24', '2026-11-25', '2026-11-26'));
    const ledger = await load();
    const plan = retroPlan(ledger, retroEvidence(ledger, SINCE, TODAY).findings, TODAY);
    expect(plan.entries.map((e) => [e.finding.key, e.mark])).toEqual([
      ['sent-back:WI-0001', 'new'],
      ['no-check:MISS-0001', 'new'],
      ['no-check:MISS-0002', 'new'],
      ['no-check:MISS-0003', 'new'],
      ['no-check:MISS-0004', 'new'],
      ['no-check:MISS-0005', 'held back'],
      ['no-check:MISS-0006', 'held back'],
    ]);
  });
});

async function snapshot(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (rel: string): Promise<void> => {
    for (const entry of await readdir(join(root, rel), { withFileTypes: true })) {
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

describe('runRetro', () => {
  beforeEach(async () => {
    await t.write(miss('MISS-0001'));
    await t.writeRaw('metrics.jsonl', '{"date":"2026-11-20"}\n');
    await t.writeRaw('proposals/archive/FACT-0099-1.md', 'archived\n');
  });

  it('REQ-368 writes each proposal with the fields of the proposal record; a dry run writes nothing', async () => {
    const before = await snapshot(t.root);
    const dry = await runRetro(t.root, { today: TODAY, dryRun: true, as: 'bob' });
    expect(dry.findings.map((f) => f.outcome)).toEqual(['would propose']);
    expect(await snapshot(t.root)).toEqual(before);
    const result = await runRetro(t.root, { today: TODAY, as: 'bob' });
    expect(result.written).toBe(1);
    expect(result.findings[0]).toMatchObject({ outcome: 'proposed', id: 'WI-0001' });
    const record = (await load()).records.find((r) => r.id === 'WI-0001');
    expect(record?.data).toMatchObject({
      status: 'proposed',
      kind: 'task',
      owner: 'alice',
      checker: 'bob',
      risk_class: 'standard',
      due: '2026-12-15',
      next_action: 'A person accepts or rejects this retro proposal in the inbox',
      title: 'Retro: turn the lesson of MISS-0001 into a check',
    });
    expect(record?.body).toMatch(
      /^## Retro 2026-12-01\n\nRetro-key: no-check:MISS-0001\nEvidence: MISS-0001\nWindow: 2026-11-17 to 2026-12-01\nProposed by: brain retro\n\n/,
    );
  });

  it('REQ-368 a refused record writes nothing and names the finding', async () => {
    // The owner left, so the fallback owner is the person it runs as; an unknown person fails G1.
    await t.writeRaw(
      'config.yaml',
      'owners:\n  - handle: alice\n    wip_cap: 2\n    left: 2026-11-01\n  - handle: bob\n    wip_cap: 2\n',
    );
    await t.write(miss('MISS-0002'));
    const before = await snapshot(t.root);
    await expect(runRetro(t.root, { today: TODAY, as: 'nobody' })).rejects.toThrow(
      /no-check:MISS-0001/,
    );
    expect(await snapshot(t.root)).toEqual(before);
  });

  it('REQ-368 with one person listed, the owner checks and the risk class is low', async () => {
    await t.writeRaw('config.yaml', 'owners:\n  - handle: alice\n    wip_cap: 2\n');
    await runRetro(t.root, { today: TODAY });
    const record = (await load()).records.find((r) => r.id === 'WI-0001');
    expect(record?.data).toMatchObject({ owner: 'alice', checker: 'alice', risk_class: 'low' });
    expect(record?.body.split('\n')[0]).toMatch(/lists one person/);
  });

  it('REQ-369 writes only new files in work/ and imports nothing that approves or changes', async () => {
    const before = await snapshot(t.root);
    await runRetro(t.root, { today: TODAY });
    const after = await snapshot(t.root);
    for (const [path, hash] of Object.entries(before)) expect(after[path], path).toBe(hash);
    expect(Object.keys(after).filter((k) => !(k in before))).toEqual(['work/WI-0001.md']);
    const text = await readFile(join(srcDir, 'retro.ts'), 'utf8');
    for (const name of [
      'approveProposal',
      'rejectProposal',
      'acceptProposed',
      'rejectProposed',
      'closeRecord',
      'stopRecord',
      'applyStatus',
      'updateRecord',
      'writeRecord',
    ]) {
      expect(text).not.toMatch(new RegExp(`\\b${name}\\b`));
    }
  });

  it('REQ-368 with no as, an owner who has left is never the fallback', async () => {
    await t.writeRaw(
      'config.yaml',
      'owners:\n  - handle: zed\n    wip_cap: 2\n    left: 2026-11-01\n  - handle: alice\n    wip_cap: 2\n  - handle: bob\n    wip_cap: 2\n',
    );
    await t.write(miss('MISS-0002', { owner: 'zed' }));
    const dry = await runRetro(t.root, { today: TODAY, dryRun: true });
    expect(dry.findings.map((f) => f.outcome)).toEqual(['would propose', 'would propose']);
    await runRetro(t.root, { today: TODAY });
    const owners = (await load()).records.flatMap((r) =>
      r.data.type === 'work_item' ? [[r.data.owner, r.data.checker]] : [],
    );
    expect(owners).toEqual([
      ['alice', 'bob'],
      ['alice', 'bob'],
    ]);
  });

  it('REQ-385 a work item or miss that does not load refuses a run and is listed by a dry run', async () => {
    await t.writeRaw(
      'work/WI-0014.md',
      '---\nid: WI-0014\ntype: work_item\nstatus: [broken\n---\n\n## Retro 2026-11-30\n\nRetro-key: no-check:MISS-0001\nEvidence: MISS-0001\n',
    );
    await t.writeRaw('misses/MISS-0009.md', '---\nid: MISS-0009\ntype: miss\n---\n');
    const before = await snapshot(t.root);
    const dry = await runRetro(t.root, { today: TODAY, dryRun: true });
    expect(dry.loadProblems.map((p) => p.file)).toEqual(
      expect.arrayContaining(['misses/MISS-0009.md', 'work/WI-0014.md']),
    );
    expect(dry.loadProblems.every((p) => p.message.length > 0)).toBe(true);
    await expect(runRetro(t.root, { today: TODAY })).rejects.toThrow(
      /retro cannot read misses\/MISS-0009\.md, work\/WI-0014\.md;.*nothing written/,
    );
    expect(await snapshot(t.root)).toEqual(before);
    // A broken record elsewhere in the ledger does not stop the run.
    await rm(join(t.root, 'misses/MISS-0009.md'));
    await rm(join(t.root, 'work/WI-0014.md'));
    await t.writeRaw('facts/FACT-0001.md', '---\nid: FACT-0001\n---\n');
    const result = await runRetro(t.root, { today: TODAY });
    expect(result.loadProblems).toEqual([]);
  });

  it('REQ-370 two runs at once: one writes, the other is refused; a held lock refuses a run', async () => {
    const results = await Promise.allSettled([
      runRetro(t.root, { today: TODAY }),
      runRetro(t.root, { today: TODAY }),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    expect(ok).toHaveLength(1);
    expect(listProposedInPlace(await load(), TODAY)).toHaveLength(1);
    await writeFile(join(t.root, RETRO_LOCK_FILE), 'held\n');
    await t.write(miss('MISS-0002'));
    await expect(runRetro(t.root, { today: TODAY })).rejects.toThrow(/\.retro\.lock/);
    // A dry run takes no lock.
    expect((await runRetro(t.root, { today: TODAY, dryRun: true })).dryRun).toBe(true);
  });

  it('REQ-370 the lock files are gitignored, so a lock left by a killed run is never committed', async () => {
    const ignore = await readFile(new URL('../../../.gitignore', import.meta.url), 'utf8');
    const lines = ignore.split('\n').map((l) => l.trim());
    expect(lines).toContain(RETRO_LOCK_FILE);
    expect(lines).toContain('.review.lock');
  });
});

describe('repeat rate and where retro shows', () => {
  it('REQ-371 repeatRateBetween counts misses created in the window', async () => {
    await t.write(miss('MISS-0001', { created: '2026-11-01' }));
    await t.write(miss('MISS-0002', { created: '2026-11-20', repeat_of: 'MISS-0001' }));
    await t.write(miss('MISS-0003', { created: '2026-11-21' }));
    const ledger = await load();
    expect(repeatRateBetween(ledger, '2026-11-04', TODAY)).toEqual({
      from: '2026-11-04',
      to: TODAY,
      misses: 2,
      repeats: 1,
      rate: 0.5,
    });
    expect(repeatRateBetween(ledger, '2026-01-01', '2026-01-31')).toMatchObject({
      misses: 0,
      repeats: 0,
      rate: 0,
    });
    expect(repeatReport(ledger).rate).toBeCloseTo(1 / 3);
  });

  it('REQ-376 a retro proposal is listed and reviewed like any work item proposed in place', async () => {
    await t.write(miss('MISS-0001'));
    await t.write(miss('MISS-0002'));
    await runRetro(t.root, { today: TODAY });
    const ledger = await load();
    expect(listProposedInPlace(ledger, TODAY).map((p) => p.id)).toEqual(['WI-0001', 'WI-0002']);
    expect(buildDigest(ledger, [], TODAY).proposals.count).toBe(2);
    expect((await acceptProposed(t.root, 'WI-0001', 'bob', { today: TODAY })).data.status).toBe(
      'ready',
    );
    expect(
      (await rejectProposed(t.root, 'WI-0002', 'bob', 'not now', { today: TODAY })).data.status,
    ).toBe('stopped');
  });

  it('REQ-377 agenda item 8 lists retro proposals first, or says no retro proposal was written', async () => {
    await t.write(miss('MISS-0001'));
    const empty = reviewPage(await load(), [], [], TODAY, { owner: 'alice' });
    expect(empty.body).toContain(
      `## 8. Proposals and proposed rule changes\n\n- ${RETRO_NOT_RUN_LINE}`,
    );
    await runRetro(t.root, { today: TODAY });
    const page = reviewPage(await load(), [], [], TODAY, { owner: 'alice' });
    const item8 = page.body.slice(page.body.indexOf('## 8.'), page.body.indexOf('## 9.'));
    expect(item8.split('\n')[2]).toBe(
      '- Retro: WI-0001 Retro: turn the lesson of MISS-0001 into a check (no-check:MISS-0001; evidence MISS-0001)',
    );
    expect(item8).not.toContain(RETRO_NOT_RUN_LINE);
    expect(REVIEW_HEADINGS).toHaveLength(11);
    const text = await readFile(join(srcDir, 'digest.ts'), 'utf8');
    expect(text).not.toMatch(/\brunRetro\b/);
  });

  it('REQ-378 agenda item 7 ends with the windowed repeat rate, also on an empty ledger', async () => {
    const empty = reviewPage(await load(), [], [], TODAY, { owner: 'alice' });
    const line = 'Repeat rate, last 28 days: 0 of 0; the 28 days before: 0 of 0.';
    expect(empty.body).toContain(`## 7. Misses\n\n- ${line}\n\n## 8.`);
    await t.write(miss('MISS-0001', { created: '2026-10-20' }));
    await t.write(miss('MISS-0002', { created: '2026-11-20', repeat_of: 'MISS-0001' }));
    const page = reviewPage(await load(), [], [], TODAY, { owner: 'alice' });
    expect(page.body).toContain(
      '- Repeat rate, last 28 days: 1 of 1; the 28 days before: 0 of 1.\n\n## 8.',
    );
  });

  it('REQ-379 a form cannot forge or remove a Retro section, and the timeline lists it', async () => {
    expect(TRAIL_HEADINGS).toContain('Retro');
    await t.write(miss('MISS-0001'));
    await runRetro(t.root, { today: TODAY });
    const base = await recordDigest(t.root, 'WI-0001');
    await expect(
      updateRecord(t.root, 'WI-0001', { body: 'Gone.', base }, { today: TODAY }),
    ).rejects.toThrow(InputError);
    const record = (await load()).records.find((r) => r.id === 'WI-0001');
    const changed = (record?.body ?? '').replace('Evidence: MISS-0001', 'Evidence: MISS-0009');
    await expect(
      updateRecord(t.root, 'WI-0001', { body: changed, base }, { today: TODAY }),
    ).rejects.toThrow(InputError);
    const events = timeline(await load(), { id: 'WI-0001' });
    expect(events.map((e) => e.kind)).toEqual(['created', 'retro']);
    expect(events[1]?.text).toBe('Retro-key: no-check:MISS-0001');
    // createRecord is not a form; the form route checks with requireSameTrail against ''.
    expect(typeof createRecord).toBe('function');
  });

  it('REQ-382 retro.ts imports only node: modules and this library', async () => {
    const text = await readFile(join(srcDir, 'retro.ts'), 'utf8');
    const froms = [...text.matchAll(/from '([^']+)'/g)].map((m) => m[1] ?? '');
    expect(froms.length).toBeGreaterThan(0);
    for (const from of froms) expect(from, from).toMatch(/^(node:|\.\/)/);
    expect(text).not.toMatch(/fetch\(|http|https/);
  });
});
