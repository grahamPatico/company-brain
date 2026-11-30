import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  agendaFor,
  captureItem,
  checkLedger,
  completeRoutine,
  CONTEXT_MAX_CHARS,
  contextBrief,
  GateError,
  loadLedger,
  parseRecordText,
  planItem,
  triageItem,
  validateRecordData,
} from '../src/index.js';
import { tempLedger, TODAY, workItem, type TempLedger } from './helpers.js';

const opts = { today: TODAY };
let t: TempLedger;

beforeEach(async () => {
  t = await tempLedger();
});
afterEach(async () => {
  await t.cleanup();
});

async function read(id: string): Promise<{ data: Record<string, unknown>; body: string }> {
  const record = parseRecordText(await readFile(join(t.root, 'work', `${id}.md`), 'utf8'));
  return { data: record.data as Record<string, unknown>, body: record.body };
}

describe('schema additions', () => {
  it('REQ-140 accepts triage status and routines, and a routine needs every', () => {
    expect(validateRecordData(workItem('WI-0001', { status: 'triage', kind: 'ticket' })).ok).toBe(
      true,
    );
    expect(validateRecordData(workItem('WI-0002', { kind: 'routine', every: 'week' })).ok).toBe(
      true,
    );
    expect(validateRecordData(workItem('WI-0003', { kind: 'routine' })).ok).toBe(false);
    expect(validateRecordData(workItem('WI-0004', { every: 'week' })).ok).toBe(false);
    expect(validateRecordData(workItem('WI-0005', { kind: 'routine', every: 'year' })).ok).toBe(
      false,
    );
  });

  it('REQ-141 accepts planning fields and rejects bad values', () => {
    const planned = workItem('WI-0001', {
      planned_for: TODAY,
      estimate_minutes: 45,
      when: 'after standup',
      snoozed_until: '2026-12-01',
    });
    expect(validateRecordData(planned).ok).toBe(true);
    expect(validateRecordData(workItem('WI-0002', { estimate_minutes: 0 })).ok).toBe(false);
    expect(validateRecordData(workItem('WI-0003', { planned_for: 'tomorrow' })).ok).toBe(false);
  });
});

describe('capture and triage', () => {
  it('REQ-142 captures a triage ticket and refuses bad input', async () => {
    const result = await captureItem(
      t.root,
      { title: ' Call the printer ', owner: 'alice', note: 'About the flyers' },
      opts,
    );
    const { data, body } = await read(result.id);
    expect(data).toMatchObject({
      title: 'Call the printer',
      status: 'triage',
      kind: 'ticket',
      due: '2026-12-06',
      risk_class: 'low',
      checker: 'alice',
    });
    expect(body).toContain('About the flyers');
    await expect(captureItem(t.root, { title: '  ', owner: 'alice' }, opts)).rejects.toThrow(
      GateError,
    );
    await expect(captureItem(t.root, { title: 'x', owner: 'nobody' }, opts)).rejects.toThrow(
      GateError,
    );
    expect(checkLedger(await loadLedger(t.root), TODAY)).toEqual([]);
  });

  it('REQ-143 accepts, declines, merges and snoozes', async () => {
    const a = await captureItem(t.root, { title: 'A', owner: 'alice' }, opts);
    await triageItem(
      t.root,
      a.id,
      { action: 'accept', owner: 'bob', next_action: 'Draft it', planned_for: TODAY },
      opts,
    );
    const accepted = await read(a.id);
    expect(accepted.data).toMatchObject({
      status: 'ready',
      owner: 'bob',
      next_action: 'Draft it',
      planned_for: TODAY,
    });
    expect(accepted.body).toContain(`## Triaged ${TODAY}`);

    const b = await captureItem(t.root, { title: 'B', owner: 'alice' }, opts);
    await expect(
      triageItem(t.root, b.id, { action: 'decline', reason: ' ' }, opts),
    ).rejects.toThrow(GateError);
    await triageItem(t.root, b.id, { action: 'decline', reason: 'Out of scope' }, opts);
    expect((await read(b.id)).data.status).toBe('stopped');
    expect((await read(b.id)).body).toContain('Out of scope');

    const c = await captureItem(t.root, { title: 'C', owner: 'alice' }, opts);
    await triageItem(t.root, c.id, { action: 'duplicate', of: a.id }, opts);
    expect((await read(c.id)).data.status).toBe('stopped');
    expect((await read(a.id)).body).toContain(`${c.id} (C) was merged`);

    const d = await captureItem(t.root, { title: 'D', owner: 'alice' }, opts);
    await expect(
      triageItem(t.root, d.id, { action: 'snooze', until: TODAY }, opts),
    ).rejects.toThrow(GateError);
    await triageItem(t.root, d.id, { action: 'snooze', until: '2026-12-03' }, opts);
    expect((await read(d.id)).data).toMatchObject({
      status: 'triage',
      snoozed_until: '2026-12-03',
    });

    await expect(
      triageItem(t.root, a.id, { action: 'decline', reason: 'x' }, opts),
    ).rejects.toThrow(/only a triage item/);
    expect(checkLedger(await loadLedger(t.root), TODAY)).toEqual([]);
  });
});

describe('planning and routines', () => {
  it('REQ-144 plans and unplans open work only', async () => {
    await t.write(workItem('WI-0001'));
    await planItem(
      t.root,
      'WI-0001',
      { date: TODAY, estimate_minutes: 30, when: ' first thing ' },
      opts,
    );
    expect((await read('WI-0001')).data).toMatchObject({
      planned_for: TODAY,
      estimate_minutes: 30,
      when: 'first thing',
    });
    await planItem(t.root, 'WI-0001', { date: null }, opts);
    const after = (await read('WI-0001')).data;
    expect(after.planned_for).toBeUndefined();
    expect(after.estimate_minutes).toBe(30);
    await t.write(workItem('WI-0002', { status: 'done' }));
    await expect(planItem(t.root, 'WI-0002', { date: TODAY }, opts)).rejects.toThrow(GateError);
    await t.write(workItem('WI-0003', { status: 'triage', kind: 'ticket' }));
    await expect(planItem(t.root, 'WI-0003', { date: TODAY }, opts)).rejects.toThrow(/triage/);
  });

  it('REQ-145 completes a routine and moves it forward', async () => {
    await t.write(
      workItem('WI-0001', {
        kind: 'routine',
        every: 'week',
        due: '2026-11-27',
        planned_for: TODAY,
      }),
    );
    await completeRoutine(t.root, 'WI-0001', 'Posted', opts);
    const { data, body } = await read('WI-0001');
    expect(data.due).toBe('2026-12-06');
    expect(data.planned_for).toBeUndefined();
    expect(body).toContain(`## Done ${TODAY}`);
    expect(body).toContain('Note: Posted');
    await t.write(workItem('WI-0002', { kind: 'routine', every: 'month', due: '2026-12-15' }));
    await completeRoutine(t.root, 'WI-0002', '', opts);
    expect((await read('WI-0002')).data.due).toBe('2027-01-15');
    await t.write(workItem('WI-0003'));
    await expect(completeRoutine(t.root, 'WI-0003', '', opts)).rejects.toThrow(/not a routine/);
  });

  it("REQ-146 builds one person's day with capacity", async () => {
    await t.write(workItem('WI-0001', { planned_for: TODAY, estimate_minutes: 300 }));
    await t.write(workItem('WI-0002', { planned_for: '2026-11-27', estimate_minutes: 120 }));
    await t.write(workItem('WI-0003', { due: '2026-11-28' }));
    await t.write(workItem('WI-0004', { kind: 'routine', every: 'week', due: '2026-12-02' }));
    await t.write(workItem('WI-0005', { status: 'triage', kind: 'ticket' }));
    await t.write(
      workItem('WI-0006', { status: 'triage', kind: 'ticket', snoozed_until: '2026-12-05' }),
    );
    await t.write(workItem('WI-0007', { owner: 'bob', planned_for: TODAY }));
    const agenda = agendaFor(await loadLedger(t.root), 'alice', TODAY);
    const ids = (items: { id: string }[]): string[] => items.map((i) => i.id);
    expect(ids(agenda.planned)).toEqual(['WI-0001']);
    expect(ids(agenda.carriedOver)).toEqual(['WI-0002']);
    expect(ids(agenda.due)).toEqual(['WI-0003']);
    expect(agenda.due[0]?.late).toBe(true);
    expect(ids(agenda.routines)).toEqual(['WI-0004']);
    expect(ids(agenda.triage)).toEqual(['WI-0005']);
    expect(agenda.plannedMinutes).toBe(300);
    expect(agenda.dayMinutes).toBe(360);
    expect(agenda.overCapacity).toBe(false);
  });
});

describe('context brief', () => {
  it('REQ-147 states the rules, attention items and stays under the limit', async () => {
    await t.write(workItem('WI-0001', { due: '2026-11-20' }));
    await t.write(workItem('WI-0002', { kind: 'routine', every: 'week' }));
    for (let i = 3; i < 200; i++) {
      await t.write(
        workItem(`WI-${String(i).padStart(4, '0')}`, {
          title: `A long title for item number ${String(i)} `.repeat(3),
        }),
      );
    }
    const brief = contextBrief(await loadLedger(t.root), TODAY);
    expect(brief).toContain(`# Where things stand (${TODAY})`);
    expect(brief).toContain('Never approve, close or merge your own work');
    expect(brief).toContain('WI-0001');
    expect(brief).toContain('late since 2026-11-20');
    expect(brief.length).toBeLessThanOrEqual(CONTEXT_MAX_CHARS);
    expect(brief).toContain('Brief cut to fit');
  });
});
