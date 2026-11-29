import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  activateWorkItem,
  checkLedger,
  closeRecord,
  createRecord,
  GateError,
  initLedger,
  loadLedger,
  proposeRecord,
  startNext,
  stopRecord,
  stringifyRecord,
  todayIso,
  writeFileExclusive,
} from '../src/index.js';
import { goal, spec, tempLedger, TODAY, workItem, type TempLedger } from './helpers.js';

let ledger: TempLedger;
const opts = { today: TODAY };

beforeEach(async () => {
  ledger = await tempLedger();
});
afterEach(async () => {
  await ledger.cleanup();
});

describe('createRecord', () => {
  it('REQ-003 REQ-021 allocates ids and fills dates and default status', async () => {
    await ledger.write(goal('GOAL-0003'));
    const result = await createRecord(
      ledger.root,
      {
        type: 'goal',
        fields: {
          title: 'g',
          owner: 'alice',
          metric: 'm',
          target_date: '2027-01-01',
          review_date: '2026-12-01',
        },
      },
      opts,
    );
    expect(result.id).toBe('GOAL-0004');
    expect(result.file).toBe('goals/GOAL-0004.md');
    expect(result.data).toMatchObject({ status: 'active', created: TODAY, updated: TODAY });
    expect(checkLedger(await loadLedger(ledger.root))).toEqual([]);
  });

  it('REQ-021 refuses an invalid record and writes nothing', async () => {
    await expect(
      createRecord(ledger.root, { type: 'goal', fields: { title: 'g', owner: 'alice' } }, opts),
    ).rejects.toThrow(/metric/);
    expect(existsSync(join(ledger.root, 'goals/GOAL-0001.md'))).toBe(false);
  });

  it('REQ-010 refuses an owner who is not in config (G1)', async () => {
    await expect(
      createRecord(
        ledger.root,
        {
          type: 'goal',
          fields: {
            title: 'g',
            owner: 'mallory',
            metric: 'm',
            target_date: '2027-01-01',
            review_date: '2026-12-01',
          },
        },
        opts,
      ),
    ).rejects.toThrow(/G1 one owner/);
  });

  it('REQ-011 refuses to create an active task without an approved spec (G2)', async () => {
    const fields = { ...workItem('WI-0001', { status: 'active' }) };
    for (const key of ['id', 'type', 'created', 'updated']) Reflect.deleteProperty(fields, key);
    await expect(createRecord(ledger.root, { type: 'work_item', fields }, opts)).rejects.toThrow(
      /G2 spec first/,
    );
  });
});

describe('creating a spec', () => {
  it('REQ-011 links the spec back from a work item that has none, and not otherwise', async () => {
    await ledger.write(workItem('WI-0001'));
    const fields = {
      title: 's',
      owner: 'alice',
      work_item: 'WI-0001',
      in_order_to: 'x',
      done_test: 'y',
    };
    const first = await createRecord(ledger.root, { type: 'spec', fields }, opts);
    expect(first.linked).toBe('work/WI-0001.md');
    expect(await readFile(join(ledger.root, 'work/WI-0001.md'), 'utf8')).toMatch(/spec: SPEC-0001/);
    const second = await createRecord(ledger.root, { type: 'spec', fields }, opts);
    expect(second.linked).toBeUndefined();
    expect(await readFile(join(ledger.root, 'work/WI-0001.md'), 'utf8')).toMatch(/spec: SPEC-0001/);
  });
});

describe('next, close and stop', () => {
  beforeEach(async () => {
    await ledger.write(spec('SPEC-0001', 'WI-0001'));
    await ledger.write(spec('SPEC-0002', 'WI-0002', 'draft'));
    await ledger.write(workItem('WI-0001', { spec: 'SPEC-0001', due: '2026-12-20' }));
    await ledger.write(workItem('WI-0002', { spec: 'SPEC-0002', due: '2026-12-01' }));
    await ledger.write(workItem('WI-0003', { spec: 'SPEC-0001', due: '2026-12-25' }));
  });

  it('REQ-023 activates a named ready item with an approved spec', async () => {
    const result = await activateWorkItem(ledger.root, 'WI-0001', opts);
    expect(result.data.status).toBe('active');
    const text = await readFile(join(ledger.root, 'work/WI-0001.md'), 'utf8');
    expect(text).toMatch(/status: active/);
  });

  it('REQ-011 REQ-023 refuses to start an item whose spec is a draft (G2) and leaves the file alone', async () => {
    const before = await readFile(join(ledger.root, 'work/WI-0002.md'), 'utf8');
    await expect(activateWorkItem(ledger.root, 'WI-0002', opts)).rejects.toThrow(
      /\[G2 spec first\] WI-0002 \(work\/WI-0002.md\): spec SPEC-0002 is draft/,
    );
    expect(await readFile(join(ledger.root, 'work/WI-0002.md'), 'utf8')).toBe(before);
  });

  it('REQ-023 picks the earliest due item that passes the gates and reports the skipped ones', async () => {
    const result = await startNext(ledger.root, opts);
    expect(result.started?.id).toBe('WI-0001');
    expect(result.refused.map((r) => r.id)).toEqual(['WI-0002']);
  });

  it('REQ-012 REQ-023 refuses a start over the WIP cap (G3) and names what must close first', async () => {
    await ledger.write(workItem('WI-0004', { spec: 'SPEC-0001', status: 'active' }));
    await activateWorkItem(ledger.root, 'WI-0001', opts);
    await expect(activateWorkItem(ledger.root, 'WI-0003', opts)).rejects.toThrow(
      /G3 WIP cap.*alice already has 2 active work items \(cap 2\).*WI-0001, WI-0004/s,
    );
  });

  it('REQ-023 only starts ready items', async () => {
    await activateWorkItem(ledger.root, 'WI-0001', opts);
    await expect(activateWorkItem(ledger.root, 'WI-0001', opts)).rejects.toThrow(/only a ready/);
    await expect(activateWorkItem(ledger.root, 'WI-0404', opts)).rejects.toThrow(/not found/);
  });

  it('REQ-024 closes an active item and frees a WIP slot', async () => {
    await ledger.write(workItem('WI-0004', { spec: 'SPEC-0001', status: 'active' }));
    await activateWorkItem(ledger.root, 'WI-0001', opts);
    const closed = await closeRecord(ledger.root, 'WI-0004', opts);
    expect(closed.data.status).toBe('done');
    await expect(activateWorkItem(ledger.root, 'WI-0003', opts)).resolves.toMatchObject({
      id: 'WI-0003',
    });
    await expect(closeRecord(ledger.root, 'WI-0002', opts)).rejects.toThrow(/only an active/);
  });

  it('REQ-025 stops with a reason appended to the body', async () => {
    await ledger.write(workItem('WI-0005', { spec: 'SPEC-0001' }), 'Original notes.');
    const stopped = await stopRecord(
      ledger.root,
      'WI-0005',
      'exit reached at the review date',
      opts,
    );
    expect(stopped.data.status).toBe('stopped');
    const text = await readFile(join(ledger.root, 'work/WI-0005.md'), 'utf8');
    expect(text).toMatch(
      /Original notes\.\n\n## Stopped 2026-11-29\n\nReason: exit reached at the review date\n$/,
    );
    await expect(stopRecord(ledger.root, 'WI-0005', 'again', opts)).rejects.toThrow(/only open/);
    await expect(stopRecord(ledger.root, 'WI-0001', '  ', opts)).rejects.toBeInstanceOf(GateError);
  });

  it('REQ-024 REQ-025 stops and closes goals', async () => {
    await ledger.write(goal());
    await ledger.write(goal('GOAL-0002'));
    expect((await closeRecord(ledger.root, 'GOAL-0001', opts)).data.status).toBe('done');
    expect((await stopRecord(ledger.root, 'GOAL-0002', 'no longer wanted', opts)).data.status).toBe(
      'stopped',
    );
  });

  it('REQ-024 refuses status changes on other record types', async () => {
    await expect(closeRecord(ledger.root, 'SPEC-0001', opts)).rejects.toThrow(
      /only work items and goals/,
    );
  });
});

describe('proposeRecord', () => {
  it('REQ-032 writes a new work item with status proposed, whatever status was asked for', async () => {
    const fields = { ...workItem('WI-0001', { status: 'active' }) };
    for (const key of ['id', 'type', 'created', 'updated']) Reflect.deleteProperty(fields, key);
    const result = await proposeRecord(ledger.root, { type: 'work_item', fields }, opts);
    expect(result).toMatchObject({
      id: 'WI-0001',
      kind: 'new_record',
      status: 'proposed',
      file: 'work/WI-0001.md',
    });
    const loaded = await loadLedger(ledger.root);
    expect(loaded.records[0]?.data.status).toBe('proposed');
    expect(checkLedger(loaded)).toEqual([]);
  });

  it('REQ-032 puts a new fact in proposals/ with status proposed and reserves its id', async () => {
    const fields = {
      title: 'f',
      owner: 'alice',
      source: 'outline',
      source_date: '2026-11-01',
      grade: 'unverified',
    };
    const result = await proposeRecord(ledger.root, { type: 'fact', fields }, opts);
    expect(result).toMatchObject({
      id: 'FACT-0001',
      kind: 'new_record_proposal',
      file: 'proposals/FACT-0001-1.md',
    });
    expect(await readFile(result.path, 'utf8')).toMatch(/status: proposed/);
    const again = await proposeRecord(ledger.root, { type: 'fact', fields }, opts);
    expect(again.id).toBe('FACT-0002');
    expect(checkLedger(await loadLedger(ledger.root))).toEqual([]);
  });

  it('REQ-032 writes a change to an existing record as a proposal file and leaves the record alone', async () => {
    await ledger.write(workItem('WI-0001'));
    const before = await readFile(join(ledger.root, 'work/WI-0001.md'), 'utf8');
    const first = await proposeRecord(
      ledger.root,
      { id: 'WI-0001', fields: { next_action: 'call the partner' } },
      opts,
    );
    const second = await proposeRecord(
      ledger.root,
      { id: 'WI-0001', fields: { due: '2027-01-05' } },
      opts,
    );
    expect(first.file).toBe('proposals/WI-0001-1.md');
    expect(second.file).toBe('proposals/WI-0001-2.md');
    expect(await readFile(first.path, 'utf8')).toMatch(/next_action: call the partner/);
    expect(await readFile(join(ledger.root, 'work/WI-0001.md'), 'utf8')).toBe(before);
  });

  it('REQ-032 never changes status, even through a proposal file', async () => {
    await ledger.write(workItem('WI-0001'));
    await expect(
      proposeRecord(ledger.root, { id: 'WI-0001', fields: { status: 'done' } }, opts),
    ).rejects.toThrow(/may not change the status/);
    await expect(
      proposeRecord(ledger.root, { id: 'WI-0001', fields: { id: 'WI-0002' } }, opts),
    ).rejects.toThrow(/may not set id/);
  });

  it('REQ-032 refuses invalid proposals', async () => {
    await ledger.write(workItem('WI-0001'));
    await expect(
      proposeRecord(ledger.root, { id: 'WI-0001', fields: { due: 'someday' } }, opts),
    ).rejects.toThrow(/due/);
    await expect(proposeRecord(ledger.root, { fields: {} }, opts)).rejects.toThrow(/needs a type/);
  });
});

describe('initLedger and todayIso', () => {
  it('REQ-020 creates folders and config once', async () => {
    const root = join(ledger.root, 'fresh');
    const first = await initLedger(root, [{ handle: 'alice', wip_cap: 2 }]);
    expect(first.created).toContain('config.yaml');
    expect(first.created).toContain('work/');
    expect((await initLedger(root, [{ handle: 'x', wip_cap: 1 }])).created).toEqual([]);
    const loaded = await loadLedger(root);
    expect(loaded.config?.owners).toEqual([{ handle: 'alice', wip_cap: 2 }]);
    expect(checkLedger(loaded)).toEqual([]);
  });

  it('formats a local date', () => {
    expect(todayIso(new Date(2026, 0, 5))).toBe('2026-01-05');
  });
});

describe('safe writes', () => {
  const fact = {
    title: 'f',
    owner: 'alice',
    source: 'outline',
    source_date: '2026-11-01',
    grade: 'unverified',
  };

  it('REQ-003 never replaces an existing file when creating one', async () => {
    const path = join(ledger.root, 'work/WI-0001.md');
    await writeFileExclusive(path, 'first');
    await expect(writeFileExclusive(path, 'second')).rejects.toMatchObject({ code: 'EEXIST' });
    expect(await readFile(path, 'utf8')).toBe('first');
    expect((await readdir(join(ledger.root, 'work'))).filter((n) => n.endsWith('.tmp'))).toEqual(
      [],
    );
  });

  it('REQ-032 does not reuse the number or id of a proposal file that does not parse', async () => {
    await ledger.write(workItem('WI-0001'));
    await ledger.writeRaw('proposals/WI-0001-1.md', 'not front matter\n');
    await ledger.writeRaw('proposals/FACT-0001-1.md', 'not front matter either\n');
    const change = await proposeRecord(
      ledger.root,
      { id: 'WI-0001', fields: { next_action: 'x' } },
      opts,
    );
    expect(change.file).toBe('proposals/WI-0001-2.md');
    const created = await proposeRecord(ledger.root, { type: 'fact', fields: fact }, opts);
    expect(created).toMatchObject({ id: 'FACT-0002', file: 'proposals/FACT-0002-1.md' });
    expect(await readFile(join(ledger.root, 'proposals/WI-0001-1.md'), 'utf8')).toBe(
      'not front matter\n',
    );
  });

  it('REQ-032 refuses to write through a symlinked folder and reports it in check', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'brain-outside-'));
    try {
      await symlink(outside, join(ledger.root, 'proposals'), 'dir');
      await mkdir(join(outside, 'x'), { recursive: true });
      await writeFile(join(outside, 'FACT-0009-1.md'), 'outside\n');
      await expect(
        proposeRecord(ledger.root, { type: 'fact', fields: fact }, opts),
      ).rejects.toThrow(GateError);
      expect((await readdir(outside)).sort()).toEqual(['FACT-0009-1.md', 'x']);
      const loaded = await loadLedger(ledger.root);
      expect(loaded.proposals).toEqual([]);
      expect(checkLedger(loaded).map((i) => i.file)).toContain('proposals/');
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('REQ-002 reports a symlinked record file and does not read it', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'brain-outside-'));
    try {
      await writeFile(join(outside, 'GOAL-0001.md'), stringifyRecord(goal(), ''));
      await mkdir(join(ledger.root, 'goals'), { recursive: true });
      await symlink(join(outside, 'GOAL-0001.md'), join(ledger.root, 'goals/GOAL-0001.md'));
      const loaded = await loadLedger(ledger.root);
      expect(loaded.records).toEqual([]);
      expect(checkLedger(loaded).map((i) => i.message)).toContain(
        'record files must be real files, not symbolic links',
      );
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});
