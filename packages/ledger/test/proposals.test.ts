import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  acceptProposed,
  allIds,
  approveProposal,
  checkLedger,
  diffProposal,
  GateError,
  listProposals,
  listProposedInPlace,
  loadLedger,
  proposalName,
  proposeRecord,
  rejectProposal,
  rejectProposed,
  type ProposeResult,
} from '../src/index.js';
import { goal, spec, TODAY, tempLedger, workItem, type TempLedger } from './helpers.js';

let ledger: TempLedger;
const LATER = '2026-11-30';

beforeEach(async () => {
  ledger = await tempLedger();
  await ledger.write(goal());
  await ledger.write(workItem('WI-0001', { goal: 'GOAL-0001' }), 'First notes.');
  await ledger.write(
    workItem('WI-0002', { goal: 'GOAL-0001', status: 'active', spec: 'SPEC-0001' }),
  );
  await ledger.write(spec('SPEC-0001', 'WI-0002'));
});
afterEach(async () => {
  await ledger.cleanup();
});

const propose = (
  input: Parameters<typeof proposeRecord>[1],
  today = TODAY,
): Promise<ProposeResult> => proposeRecord(ledger.root, input, { today });

const read = (file: string): Promise<string> => readFile(join(ledger.root, file), 'utf8');

async function refusal(work: Promise<unknown>): Promise<GateError> {
  try {
    await work;
  } catch (error) {
    expect(error).toBeInstanceOf(GateError);
    return error as GateError;
  }
  throw new Error('expected a refusal');
}

async function snapshot(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(join(ledger.root, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(rel);
      else out[rel] = await read(rel);
    }
  };
  await walk('');
  return out;
}

describe('proposal inbox library (SPEC-0015)', () => {
  it('REQ-230 lists waiting proposals oldest first with their fields, and an unreadable file', async () => {
    await propose({ id: 'WI-0001', fields: { title: 'Renamed' }, author: 'worker agent' }, LATER);
    await propose({
      type: 'fact',
      fields: { title: 'A fact', owner: 'alice', source: 's', source_date: TODAY, grade: 'tested' },
    });
    await ledger.writeRaw('proposals/WI-0002-1.md', 'no front matter here');
    await ledger.writeRaw('proposals/archive/WI-0001-9.md', '---\nid: WI-0001\n---\n');
    const list = await listProposals(await loadLedger(ledger.root), LATER);
    expect(list.map((p) => p.name)).toEqual(['WI-0002-1', 'FACT-0001-1', 'WI-0001-1']);
    const [bad, fact, change] = list;
    expect(bad?.kind).toBe('unreadable');
    expect(bad?.reason).toContain('---');
    expect(fact).toMatchObject({
      target: 'FACT-0001',
      kind: 'new',
      type: 'fact',
      title: 'A fact',
      author: 'unknown',
      ageDays: 1,
      stale: false,
      warnings: [],
    });
    expect(change).toMatchObject({
      file: 'proposals/WI-0001-1.md',
      target: 'WI-0001',
      kind: 'change',
      author: 'worker agent',
      ageDays: 0,
    });
  });

  it('REQ-230 lists a file whose id does not match its name as unreadable', async () => {
    await ledger.writeRaw('proposals/WI-0001-1.md', '---\nid: WI-0002\ntype: work_item\n---\n');
    const [entry] = await listProposals(await loadLedger(ledger.root), TODAY);
    expect(entry?.kind).toBe('unreadable');
    expect(entry?.reason).toContain('does not match');
  });

  it('REQ-231 writes the author label as a comment, cleaned, and refuses a long one', async () => {
    const result = await propose({
      id: 'WI-0001',
      fields: { title: 'X' },
      author: 'line one\nline two\u0007',
    });
    const text = await read(result.file);
    expect(text.split('\n')[1]).toBe('# proposed-by: line one line two');
    expect((await loadLedger(ledger.root)).proposals[0]?.data.title).toBe('X');
    await refusal(propose({ id: 'WI-0001', fields: { title: 'Y' }, author: 'x'.repeat(81) }));
  });

  it('REQ-232 diffs added, removed and changed fields and summarizes the body', async () => {
    await propose({
      id: 'WI-0001',
      fields: { title: 'Renamed', due: '2026-12-20', goal: null, estimate_minutes: 30 },
      body: 'First notes.\n\n## Step report 2026-11-29\n\nDid it.',
    });
    const diff = await diffProposal(await loadLedger(ledger.root), 'WI-0001-1', { today: TODAY });
    expect(diff.changed.map((c) => c.field).sort()).toEqual(['due', 'title']);
    expect(diff.changed.find((c) => c.field === 'title')).toMatchObject({
      old: 'Work WI-0001',
      new: 'Renamed',
    });
    expect(diff.added).toEqual([{ field: 'estimate_minutes', new: 30 }]);
    expect(diff.removed).toEqual([{ field: 'goal', old: 'GOAL-0001' }]);
    expect(diff.same).toBeGreaterThan(5);
    expect(diff.body).toMatchObject({
      changed: true,
      added: 4,
      removed: 0,
      headings: ['Step report 2026-11-29'],
    });
    expect(diff.body.lines).toBeUndefined();
    expect(diff.digest).toMatch(/^[0-9a-f]{64}$/);
    const full = await diffProposal(await loadLedger(ledger.root), 'WI-0001-1', { body: true });
    expect(full.body.lines?.filter((l) => l.op === '+')).toHaveLength(4);
  });

  it('REQ-232 shows every field of a new record as added, with its default status', async () => {
    await propose({
      type: 'fact',
      fields: { title: 'A fact', owner: 'alice', source: 's', source_date: TODAY, grade: 'tested' },
    });
    const diff = await diffProposal(await loadLedger(ledger.root), 'FACT-0001-1');
    expect(diff.entry.kind).toBe('new');
    expect(diff.removed).toEqual([]);
    expect(diff.changed).toEqual([]);
    expect(diff.added.find((c) => c.field === 'status')?.new).toBe('current');
    expect(diff.added.some((c) => c.field === 'updated')).toBe(false);
  });

  it('REQ-233 marks a proposal stale and shows the field it would put back', async () => {
    await propose({ id: 'WI-0001', fields: { title: 'Renamed' } });
    await ledger.write(
      workItem('WI-0001', { goal: 'GOAL-0001', due: '2026-12-24', updated: LATER }),
      'First notes.',
    );
    const loaded = await loadLedger(ledger.root);
    const [entry] = await listProposals(loaded, LATER);
    expect(entry?.stale).toBe(true);
    const diff = await diffProposal(loaded, 'WI-0001-1');
    expect(diff.changed.find((c) => c.field === 'due')).toMatchObject({
      old: '2026-12-24',
      new: '2026-12-10',
    });
  });

  it('REQ-234 refuses a stale proposal without allowStale, then approves with it', async () => {
    await propose({ id: 'WI-0001', fields: { title: 'Renamed' } });
    await ledger.write(workItem('WI-0001', { goal: 'GOAL-0001', updated: LATER }), 'First notes.');
    const before = await snapshot();
    const error = await refusal(approveProposal(ledger.root, 'WI-0001-1', 'bob', { today: LATER }));
    expect(error.message).toContain('stale');
    expect(await snapshot()).toEqual(before);
    const done = await approveProposal(ledger.root, 'WI-0001-1', 'bob', {
      today: LATER,
      allowStale: true,
    });
    expect(done.written).toBe('work/WI-0001.md');
  });

  it('REQ-234 refuses when a gate fails on the result and changes nothing', async () => {
    // Moving the checker to the owner fails G1 for a standard risk item.
    await propose({ id: 'WI-0001', fields: { checker: 'alice' } });
    // A spec change that points at a missing work item fails the link check.
    await ledger.writeRaw(
      'proposals/SPEC-0001-1.md',
      (await read('specs/SPEC-0001.md')).replace('work_item: WI-0002', 'work_item: WI-0099'),
    );
    const before = await snapshot();
    const g1 = await refusal(approveProposal(ledger.root, 'WI-0001-1', 'bob', { today: TODAY }));
    expect(g1.message).toContain('a gate failed');
    expect(g1.issues.some((i) => i.gate === 'G1')).toBe(true);
    expect(g1.message).toContain('G1 one owner');
    const link = await refusal(approveProposal(ledger.root, 'SPEC-0001-1', 'bob'));
    expect(link.issues.some((i) => i.gate === 'link')).toBe(true);
    expect(await snapshot()).toEqual(before);
  });

  it('REQ-234 refuses a non-owner, a bad path, an unreadable file, a status or id change, a schema failure and a digest mismatch', async () => {
    await propose({ id: 'WI-0001', fields: { title: 'Renamed' } });
    const goodText = await read('proposals/WI-0001-1.md');
    await ledger.writeRaw(
      'proposals/WI-0001-2.md',
      goodText.replace('status: ready', 'status: done'),
    );
    await ledger.writeRaw(
      'proposals/WI-0001-3.md',
      goodText.replace('created: 2026-11-29', 'created: 2026-01-01'),
    );
    await ledger.writeRaw('proposals/WI-0001-4.md', goodText.replace('kind: task', 'kind: nope'));
    await ledger.writeRaw('proposals/WI-0001-5.md', 'not a record');
    const before = await snapshot();
    const msg = async (p: Promise<unknown>): Promise<string> => (await refusal(p)).message;
    expect(await msg(approveProposal(ledger.root, 'WI-0001-1', 'mallory'))).toContain(
      'not an owner',
    );
    expect(await msg(approveProposal(ledger.root, '../config.yaml', 'bob'))).toContain(
      'not a proposal',
    );
    expect(await msg(approveProposal(ledger.root, 'archive/WI-0001-1', 'bob'))).toContain(
      'not a proposal',
    );
    expect(await msg(approveProposal(ledger.root, 'WI-0001-2', 'bob'))).toContain('status');
    expect(await msg(approveProposal(ledger.root, 'WI-0001-3', 'bob'))).toContain('created');
    expect(await msg(approveProposal(ledger.root, 'WI-0001-4', 'bob'))).toContain(
      'not a valid record',
    );
    expect(await msg(approveProposal(ledger.root, 'WI-0001-5', 'bob'))).toContain('unreadable');
    expect(
      await msg(approveProposal(ledger.root, 'WI-0001-1', 'bob', { digest: 'stale-digest' })),
    ).toContain('changed after the diff');
    expect(await snapshot()).toEqual(before);
  });

  it('REQ-234 gives a new record its default status, never approved', async () => {
    await propose({
      type: 'spec',
      fields: {
        title: 'A spec',
        owner: 'alice',
        work_item: 'WI-0001',
        in_order_to: 'x',
        done_test: 'y',
      },
    });
    const text = await read('proposals/SPEC-0002-1.md');
    await ledger.writeRaw(
      'proposals/SPEC-0002-1.md',
      text.replace('status: proposed', 'status: approved'),
    );
    await approveProposal(ledger.root, 'SPEC-0002-1', 'bob', { today: LATER });
    expect(await read('specs/SPEC-0002.md')).toContain('status: draft');
  });

  it('REQ-235 writes the record and archives the proposal with outcome, who and when', async () => {
    const proposed = await propose(
      { id: 'WI-0001', fields: { title: 'Renamed' }, author: 'worker agent' },
      TODAY,
    );
    const original = await read(proposed.file);
    const diff = await diffProposal(await loadLedger(ledger.root), 'WI-0001-1');
    const result = await approveProposal(ledger.root, 'proposals/WI-0001-1.md', 'bob', {
      today: LATER,
      digest: diff.digest,
    });
    expect(result).toMatchObject({
      outcome: 'approved',
      written: 'work/WI-0001.md',
      archived: 'proposals/archive/WI-0001-1.md',
    });
    const record = await read('work/WI-0001.md');
    expect(record).toContain('title: Renamed');
    expect(record).toContain(`updated: ${LATER}`);
    expect(existsSync(join(ledger.root, proposed.file))).toBe(false);
    const archived = await read(result.archived);
    expect(archived).toBe(
      original.replace(/^---\n/, `---\n# outcome: approved\n# by: bob\n# on: ${LATER}\n`),
    );
    expect(checkLedger(await loadLedger(ledger.root), LATER)).toEqual([]);
    expect(await listProposals(await loadLedger(ledger.root), LATER)).toEqual([]);
  });

  it('REQ-235 archives a proposal with no differences without writing the record', async () => {
    await propose({ id: 'WI-0001', fields: {} });
    const before = await read('work/WI-0001.md');
    const result = await approveProposal(ledger.root, 'WI-0001-1', 'bob', { today: LATER });
    expect(result.written).toBeUndefined();
    expect(await read('work/WI-0001.md')).toBe(before);
    expect(existsSync(join(ledger.root, result.archived))).toBe(true);
  });

  it('REQ-236 reject needs a reason and an owner, archives it with the reason and changes no record', async () => {
    await propose({ id: 'WI-0001', fields: { title: 'Renamed' } });
    await ledger.writeRaw('proposals/WI-0002-1.md', 'garbage');
    const before = await read('work/WI-0001.md');
    expect(
      (await refusal(rejectProposal(ledger.root, 'WI-0001-1', 'bob', '  \n'))).message,
    ).toContain('reason');
    await refusal(rejectProposal(ledger.root, 'WI-0001-1', 'mallory', 'no'));
    const result = await rejectProposal(ledger.root, 'WI-0001-1', 'bob', 'Wrong\nname', {
      today: LATER,
    });
    expect(result.outcome).toBe('rejected');
    expect(await read('work/WI-0001.md')).toBe(before);
    const archived = await read(result.archived);
    expect(archived).toContain(
      `# outcome: rejected\n# by: bob\n# on: ${LATER}\n# reason: Wrong name\n`,
    );
    // An unreadable file can be rejected.
    const bad = await rejectProposal(ledger.root, 'WI-0002-1', 'bob', 'unreadable');
    expect(await read(bad.archived)).toMatch(
      /^# outcome: rejected\n# by: bob\n# on: \d{4}-\d{2}-\d{2}\n# reason: unreadable\ngarbage$/,
    );
  });

  it('REQ-237 ignores the archive on load and never reuses its ids or numbers', async () => {
    await propose({
      type: 'fact',
      fields: { title: 'A fact', owner: 'alice', source: 's', source_date: TODAY, grade: 'tested' },
    });
    await rejectProposal(ledger.root, 'FACT-0001-1', 'bob', 'not now');
    await propose({ id: 'WI-0001', fields: { title: 'A' } });
    await rejectProposal(ledger.root, 'WI-0001-1', 'bob', 'not now');
    await ledger.writeRaw('proposals/archive/WI-0002-1.md', 'not even front matter');
    const loaded = await loadLedger(ledger.root);
    expect(loaded.proposals).toEqual([]);
    expect(loaded.loadIssues).toEqual([]);
    expect(allIds(loaded)).toContain('FACT-0001');
    const next = await propose({
      type: 'fact',
      fields: { title: 'B fact', owner: 'alice', source: 's', source_date: TODAY, grade: 'tested' },
    });
    expect(next.id).toBe('FACT-0002');
    const again = await propose({ id: 'WI-0001', fields: { title: 'B' } });
    expect(again.file).toBe('proposals/WI-0001-2.md');
    // An archive file is never overwritten: the proposal stays waiting.
    await ledger.writeRaw('proposals/archive/WI-0001-2.md', 'kept');
    await refusal(rejectProposal(ledger.root, 'WI-0001-2', 'bob', 'again'));
    expect(await read('proposals/archive/WI-0001-2.md')).toBe('kept');
    expect(existsSync(join(ledger.root, 'proposals/WI-0001-2.md'))).toBe(true);
  });

  it('REQ-238 accepts a work item proposed in place to ready through the gates, and rejects one by stopping it', async () => {
    const a = await propose({
      type: 'work_item',
      fields: {
        title: 'Idea one',
        owner: 'alice',
        kind: 'task',
        next_action: 'think',
        due: '2026-12-20',
        risk_class: 'low',
        checker: 'alice',
      },
    });
    const b = await propose({
      type: 'work_item',
      fields: {
        title: 'Idea two',
        owner: 'alice',
        kind: 'task',
        next_action: 'think',
        due: '2026-12-20',
        risk_class: 'low',
        checker: 'alice',
      },
    });
    expect(listProposedInPlace(await loadLedger(ledger.root), TODAY).map((i) => i.id)).toEqual([
      a.id,
      b.id,
    ]);
    await refusal(acceptProposed(ledger.root, 'WI-0001', 'bob'));
    await refusal(acceptProposed(ledger.root, a.id, 'mallory'));
    const accepted = await acceptProposed(ledger.root, a.id, 'bob', { today: LATER });
    expect(accepted.data.status).toBe('ready');
    expect(await read(accepted.file)).toContain(`## Accepted ${LATER}\n\nAccepted by bob`);
    await refusal(rejectProposed(ledger.root, b.id, 'bob', ' '));
    const stopped = await rejectProposed(ledger.root, b.id, 'bob', 'duplicate', { today: LATER });
    expect(stopped.data.status).toBe('stopped');
    expect(await read(stopped.file)).toContain('duplicate');
    expect(listProposedInPlace(await loadLedger(ledger.root), LATER)).toEqual([]);
  });

  it('REQ-240 accepts the three name forms and refuses anything outside proposals/', () => {
    expect(proposalName('WI-0008-1')).toBe('WI-0008-1');
    expect(proposalName('WI-0008-1.md')).toBe('WI-0008-1');
    expect(proposalName('proposals/WI-0008-1.md')).toBe('WI-0008-1');
    for (const bad of [
      '../WI-0008-1',
      'proposals/archive/WI-0008-1',
      '/etc/passwd',
      'WI-0008',
      'X-0001-1',
    ]) {
      expect(() => proposalName(bad)).toThrow(GateError);
    }
  });
});
