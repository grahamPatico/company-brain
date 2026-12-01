import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BODY_MAX_CHARS,
  changeFact,
  cleanBody,
  closeRecord,
  cleanEditFields,
  EDIT_FIELDS,
  EDIT_TYPES,
  GateError,
  InputError,
  LINE_MAX_CHARS,
  loadLedger,
  LONG_LINE_MAX_CHARS,
  parseRecordText,
  recordDigest,
  SCHEMAS,
  StaleError,
  stringifyRecord,
  trailSections,
  updateRecord,
} from '../src/index.js';
import { goal, spec, tempLedger, TODAY, workItem, type TempLedger } from './helpers.js';

let ledger: TempLedger;
const opts = { today: '2026-11-30' };

beforeEach(async () => {
  ledger = await tempLedger();
});
afterEach(async () => {
  await ledger.cleanup();
});

const dates = { created: TODAY, updated: TODAY };

function fact(id = 'FACT-0001', extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    type: 'fact',
    title: 'Lead time is 3 weeks',
    owner: 'alice',
    status: 'current',
    source: 'supplier email',
    source_date: TODAY,
    grade: 'own_account',
    ...dates,
    ...extra,
  };
}

function surface(id = 'SURF-0001', extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    type: 'surface',
    title: 'Store page',
    owner: 'bob',
    status: 'active',
    location: 'store: product page',
    cites: ['FACT-0001'],
    verified: TODAY,
    ...dates,
    ...extra,
  };
}

const read = (file: string): Promise<string> => readFile(join(ledger.root, file), 'utf8');

/** Run `act`, expect it to throw `kind`, and check the file did not change byte for byte. */
async function refusedUnchanged(
  file: string,
  act: () => Promise<unknown>,
  kind: typeof GateError = GateError,
): Promise<GateError> {
  const before = await read(file);
  let caught: unknown;
  try {
    await act();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(kind);
  expect(await read(file)).toBe(before);
  return caught as GateError;
}

describe('cleanBody (SPEC-0019)', () => {
  it('REQ-305 turns every line ending into LF and strips control characters', () => {
    expect(cleanBody('a\r\nb\rc\u2028d\u2029e')).toBe('a\nb\nc\nd\ne');
    expect(cleanBody('tab\there\u0000\u0007\u001b[31m\u007f\u0085ok')).toBe('tab\there[31mok');
  });

  it('REQ-305 refuses a body over the limit with the count and the limit', () => {
    expect(BODY_MAX_CHARS).toBe(50_000);
    expect(cleanBody('x'.repeat(BODY_MAX_CHARS))).toHaveLength(BODY_MAX_CHARS);
    expect(() => cleanBody('x'.repeat(BODY_MAX_CHARS + 1))).toThrow(InputError);
    expect(() => cleanBody('x'.repeat(BODY_MAX_CHARS + 1))).toThrow(/50,001.*50,000/);
  });

  it('REQ-305 stores a --- line, HTML and a script tag as typed and reads them back', () => {
    const body = 'Intro\n\n---\n\n<b>bold</b>\n<script>alert(1)</script>\n- item';
    const text = stringifyRecord(fact(), cleanBody(body));
    const back = parseRecordText(text);
    expect(back.body.trimEnd()).toBe(body);
    expect((back.data as { title: string }).title).toBe('Lead time is 3 weeks');
  });
});

describe('EDIT_FIELDS (SPEC-0019)', () => {
  it('REQ-306 the table matches the schemas and never lists what the ledger or a person sets', () => {
    expect([...EDIT_TYPES]).toEqual(['spec', 'fact', 'surface', 'decision', 'work_item']);
    const never = [
      'id',
      'type',
      'created',
      'updated',
      'status',
      'approved_on',
      'verified',
      'gate_change',
      'spec',
      'scope_decision',
      'budget',
      'planned_for',
      'estimate_minutes',
      'when',
      'snoozed_until',
    ];
    for (const type of EDIT_TYPES) {
      const shape = Object.keys(SCHEMAS[type].shape);
      for (const field of EDIT_FIELDS[type]) {
        expect(shape, `${type}.${field.name}`).toContain(field.name);
        expect(never).not.toContain(field.name);
      }
    }
    const names = (type: (typeof EDIT_TYPES)[number], mode: 'create' | 'edit'): string[] =>
      EDIT_FIELDS[type].filter((f) => f[mode]).map((f) => f.name);
    expect(names('spec', 'create')).toEqual([
      'title',
      'owner',
      'work_item',
      'in_order_to',
      'done_test',
    ]);
    expect(names('spec', 'edit')).not.toContain('work_item');
    expect(names('fact', 'create')).toContain('title');
    expect(names('fact', 'edit')).not.toContain('title');
    expect(names('decision', 'edit')).toEqual([
      'title',
      'owner',
      'decided_by',
      'date',
      'supersedes',
    ]);
    expect(names('work_item', 'edit')).toEqual([
      'title',
      'owner',
      'kind',
      'next_action',
      'due',
      'risk_class',
      'checker',
      'goal',
      'parent',
      'exit',
      'review_date',
      'every',
      'done_test',
      'step',
    ]);
  });

  it('REQ-306 refuses an unknown key by name, makes text one line and keeps null to remove', () => {
    expect(() => cleanEditFields('spec', 'create', { status: 'approved' })).toThrow(
      /status cannot be set/,
    );
    expect(() => cleanEditFields('work_item', 'edit', { spec: 'SPEC-0001' })).toThrow(InputError);
    expect(() => cleanEditFields('fact', 'edit', { title: 'New claim' })).toThrow(
      /Change the claim/,
    );
    expect(() => cleanEditFields('work_item', 'create', { checker: 'proof' })).toThrow(/proof/);
    expect(() => cleanEditFields('work_item', 'edit', { title: 3 })).toThrow(/must be text/);
    expect(
      cleanEditFields('work_item', 'edit', {
        title: ' Two\nlines\u0007 ',
        goal: null,
        parent: '',
        step: '2',
      }),
    ).toEqual({ title: 'Two lines', goal: null, parent: null, step: 2 });
    expect(cleanEditFields('surface', 'edit', { cites: 'FACT-0001, FACT-0002' })).toEqual({
      cites: ['FACT-0001', 'FACT-0002'],
    });
  });
});

describe('recordDigest (SPEC-0019)', () => {
  it('REQ-307 same text gives the same digest and any edit changes it', async () => {
    const file = await ledger.write(fact());
    const a = await recordDigest(ledger.root, 'FACT-0001');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await recordDigest(ledger.root, 'FACT-0001')).toBe(a);
    await ledger.writeRaw(file, `${await read(file)} `);
    expect(await recordDigest(ledger.root, 'FACT-0001')).not.toBe(a);
    await expect(recordDigest(ledger.root, 'FACT-0099')).rejects.toThrow(/not found/);
    await expect(recordDigest(ledger.root, 'NOPE-0001')).rejects.toThrow(/not a record id/);
  });
});

describe('updateRecord (SPEC-0019)', () => {
  it('REQ-308 saves fields and body, sets updated and keeps status', async () => {
    await ledger.write(workItem('WI-0001'));
    const file = await ledger.write(spec('SPEC-0001', 'WI-0001', 'draft'), 'Old notes');
    const base = await recordDigest(ledger.root, 'SPEC-0001');
    const saved = await updateRecord(
      ledger.root,
      'SPEC-0001',
      { fields: { title: 'Better title', in_order_to: 'learn more' }, body: 'New\r\nnotes', base },
      opts,
    );
    expect(saved.unchanged).toBe(false);
    expect(saved.data).toMatchObject({
      title: 'Better title',
      status: 'draft',
      updated: '2026-11-30',
    });
    const text = await read(file);
    expect(text).toContain('in_order_to: learn more');
    expect(text).toContain('New\nnotes');
    expect(text).not.toContain('\r');
  });

  it('REQ-308 a save with no difference writes nothing and says so', async () => {
    const file = await ledger.write(fact(), 'Notes');
    const before = await read(file);
    const base = await recordDigest(ledger.root, 'FACT-0001');
    const saved = await updateRecord(
      ledger.root,
      'FACT-0001',
      { fields: { source: 'supplier email' }, body: 'Notes\n', base },
      opts,
    );
    expect(saved.unchanged).toBe(true);
    expect(await read(file)).toBe(before);
  });

  it('REQ-308 every refusal leaves the file byte for byte', async () => {
    await ledger.write(goal());
    await ledger.write(workItem('WI-0001', { status: 'active', done_test: 'tests pass' }));
    await ledger.write(spec('SPEC-0001', 'WI-0001', 'approved'));
    await ledger.write(workItem('WI-0002', { risk_class: 'outward', spec: 'SPEC-0001' }));
    await ledger.write(workItem('WI-0003', { status: 'done', spec: 'SPEC-0001' }));
    const fFile = await ledger.write(fact());
    const base = (id: string): Promise<string> => recordDigest(ledger.root, id);
    const up = (id: string, fields: Record<string, unknown>, b?: string) => () =>
      updateRecord(ledger.root, id, { fields, ...(b !== undefined ? { base: b } : {}) }, opts);

    // stale: no base, or an old one
    await refusedUnchanged(fFile, up('FACT-0001', { source: 'x' }), StaleError);
    await refusedUnchanged(fFile, up('FACT-0001', { source: 'x' }, 'old'), StaleError);
    expect(new StaleError('x')).toBeInstanceOf(GateError);
    // a key outside the table, and a fact's claim
    await refusedUnchanged(
      fFile,
      up('FACT-0001', { status: 'retired' }, await base('FACT-0001')),
      InputError,
    );
    await refusedUnchanged(
      fFile,
      up('FACT-0001', { title: 'New' }, await base('FACT-0001')),
      InputError,
    );
    // another type
    await refusedUnchanged(
      'goals/GOAL-0001.md',
      up('GOAL-0001', { title: 'x' }, await base('GOAL-0001')),
    );
    // closed records
    await refusedUnchanged(
      'specs/SPEC-0001.md',
      up('SPEC-0001', { title: 'x' }, await base('SPEC-0001')),
    );
    await refusedUnchanged('work/WI-0003.md', up('WI-0003', { title: 'x' }, await base('WI-0003')));
    // what brain guard lists: a changed done test on started work, a lowered risk class
    const e1 = await refusedUnchanged(
      'work/WI-0001.md',
      up('WI-0001', { done_test: 'looks fine' }, await base('WI-0001')),
    );
    expect(e1.message).toContain('done test');
    const e2 = await refusedUnchanged(
      'work/WI-0002.md',
      up('WI-0002', { risk_class: 'low' }, await base('WI-0002')),
    );
    expect(e2.message).toContain('risk class');
    await refusedUnchanged(
      'work/WI-0002.md',
      up('WI-0002', { checker: 'proof' }, await base('WI-0002')),
      InputError,
    );
    // schema and gate problems
    await refusedUnchanged(
      'work/WI-0002.md',
      up('WI-0002', { due: 'tomorrow' }, await base('WI-0002')),
    );
    const gate = await refusedUnchanged(
      'work/WI-0002.md',
      up('WI-0002', { owner: 'nobody' }, await base('WI-0002')),
    );
    expect(gate.issues.map((i) => i.gate)).toContain('G1');
    // a body over the limit
    await refusedUnchanged(
      fFile,
      async () =>
        updateRecord(
          ledger.root,
          'FACT-0001',
          { body: 'x'.repeat(BODY_MAX_CHARS + 1), base: await base('FACT-0001') },
          opts,
        ),
      InputError,
    );
    // a missing record
    await expect(updateRecord(ledger.root, 'WI-0099', { base: 'x' }, opts)).rejects.toThrow(
      /not found/,
    );
  });

  it('REQ-308 a record with schema errors is refused', async () => {
    await ledger.writeRaw('work/WI-0001.md', '---\nid: WI-0001\ntype: work_item\n---\n');
    await expect(updateRecord(ledger.root, 'WI-0001', { base: 'x' }, opts)).rejects.toThrow(
      /schema errors/,
    );
  });

  it('REQ-309 returns problems caused on other records without blocking', async () => {
    await ledger.write(fact());
    await ledger.write(surface());
    const saved = await updateRecord(
      ledger.root,
      'FACT-0001',
      { fields: { source: 'new contract' }, base: await recordDigest(ledger.root, 'FACT-0001') },
      opts,
    );
    expect(saved.caused.map((i) => `${i.gate} ${i.id ?? ''}`)).toEqual(['G6 SURF-0001']);
    expect((await read('facts/FACT-0001.md')).includes('source: new contract')).toBe(true);
    const src = await readFile(
      fileURLToPath(new URL('../src/operations.ts', import.meta.url)),
      'utf8',
    );
    expect(src).not.toMatch(/checkWarnings/);
  });
});

describe('changeFact with a base (SPEC-0019)', () => {
  it('REQ-310 refuses a stale base and works as before without one', async () => {
    await ledger.write(fact());
    await refusedUnchanged(
      'facts/FACT-0001.md',
      () =>
        changeFact(
          ledger.root,
          'FACT-0001',
          { title: 'Now 4 weeks', reason: 'r', base: 'old' },
          opts,
        ),
      StaleError,
    );
    const base = await recordDigest(ledger.root, 'FACT-0001');
    const { result } = await changeFact(
      ledger.root,
      'FACT-0001',
      { title: 'Now 4 weeks', reason: 'new quote', base },
      opts,
    );
    expect(result.data.title).toBe('Now 4 weeks');
    const plain = await changeFact(
      ledger.root,
      'FACT-0001',
      { title: 'Now 5 weeks', reason: 'again' },
      opts,
    );
    expect(plain.result.data.title).toBe('Now 5 weeks');
    const after = await loadLedger(ledger.root);
    expect(after.records.find((r) => r.id === 'FACT-0001')?.body).toContain('Was: Now 4 weeks');
  });
});

describe('the record trail and step shape (SPEC-0019)', () => {
  const project = { kind: 'project', exit: 'stop if nobody uses it', review_date: '2027-01-20' };
  /** A project, an approved spec and an active step of it with a report and a failed check. */
  async function stepFixture(): Promise<void> {
    await ledger.write(goal());
    await ledger.write(workItem('WI-0001', { ...project, status: 'active', spec: 'SPEC-0001' }));
    await ledger.write(spec('SPEC-0001', 'WI-0001', 'approved'));
    await ledger.write(
      workItem('WI-0002', {
        status: 'active',
        parent: 'WI-0001',
        step: 1,
        done_test: 'tests pass',
        spec: 'SPEC-0001',
      }),
      [
        'Notes before the trail.',
        '',
        '## Step report 2026-11-29',
        '',
        '### Done test result (as claimed)',
        '',
        'pass',
        '',
        '## Verification 2026-11-29',
        '',
        'Verdict: fail',
        'Verified by: bob',
      ].join('\n'),
    );
  }
  const base = (id: string): Promise<string> => recordDigest(ledger.root, id);

  it('REQ-326 trailSections reads every dated section a command writes, and nothing else', () => {
    const body = [
      'intro',
      '## My notes',
      'mine',
      '## Verification 2026-11-30',
      'Verdict: pass',
      '### detail',
      'still the same section',
      '## Next steps',
      'mine again',
      '  ##\tchanged 2026-11-30',
      'Was: x',
    ].join('\n');
    expect(trailSections(body)).toEqual([
      '## Verification 2026-11-30\nVerdict: pass\n### detail\nstill the same section',
      '##\tchanged 2026-11-30\nWas: x',
    ]);
    expect(trailSections('## Done when\n\nno date, not a trail section')).toEqual([]);
  });

  it('REQ-326 a body save cannot add, change or remove a trail section, and Done stays refused', async () => {
    await stepFixture();
    const file = 'work/WI-0002.md';
    const body = (await loadLedger(ledger.root)).records.find((r) => r.id === 'WI-0002')?.body;
    expect(body).toBeDefined();
    const stored = body ?? '';
    const save = (text: string) => async () =>
      updateRecord(ledger.root, 'WI-0002', { body: text, base: await base('WI-0002') }, opts);
    // a forged passing Verification, in the shapes a reader would take for one
    for (const heading of [
      '## Verification 2026-11-30',
      '## verification 2026-11-30',
      '   ## Verification 2026-11-30',
      '##\tVerification\t2026-11-30',
    ]) {
      await refusedUnchanged(
        file,
        save(`${stored}\n\n${heading}\n\nVerdict: pass\nVerified by: maya`),
        InputError,
      );
    }
    // a changed verdict, a removed section, a line added inside a section
    await refusedUnchanged(
      file,
      save(stored.replace('Verdict: fail', 'Verdict: pass')),
      InputError,
    );
    await refusedUnchanged(file, save(stored.split('## Verification')[0] ?? ''), InputError);
    await refusedUnchanged(file, save(`${stored}\nVerdict: pass`), InputError);
    // a forged Changed or Verified section on a fact
    await ledger.write(fact());
    await refusedUnchanged(
      'facts/FACT-0001.md',
      async () =>
        updateRecord(
          ledger.root,
          'FACT-0001',
          { body: '## Verified 2026-11-30\n\nStill holds', base: await base('FACT-0001') },
          opts,
        ),
      InputError,
    );
    await expect(closeRecord(ledger.root, 'WI-0002', opts)).rejects.toThrow(/refused to close/);
    // text before the trail, or under a heading of the person's own, still saves
    const ok = await save(
      stored.replace('Notes before the trail.', 'Better notes.') + '\n\n## My notes\n\nmore',
    )();
    expect(ok.unchanged).toBe(false);
    await expect(closeRecord(ledger.root, 'WI-0002', opts)).rejects.toThrow(/refused to close/);
  });

  it('REQ-327 parent, step and kind stay fixed on started work, and a project with a started step stays a project', async () => {
    await stepFixture();
    const up = (id: string, fields: Record<string, unknown>) => async () =>
      updateRecord(ledger.root, id, { fields, base: await base(id) }, opts);
    for (const fields of [
      { parent: null, step: null },
      { parent: null },
      { step: 2 },
      { kind: 'ticket' },
    ]) {
      const e = await refusedUnchanged('work/WI-0002.md', up('WI-0002', fields));
      expect(e.message).toMatch(/cannot change while it is active/);
    }
    const e = await refusedUnchanged('work/WI-0001.md', up('WI-0001', { kind: 'task' }));
    expect(e.message).toMatch(/cannot change while it is active/);
    await expect(closeRecord(ledger.root, 'WI-0002', opts)).rejects.toThrow(/refused to close/);
    // a project not yet started, with a started step, keeps its kind too
    await ledger.write(workItem('WI-0003', { ...project, status: 'ready' }));
    await ledger.write(
      workItem('WI-0004', { status: 'blocked', parent: 'WI-0003', done_test: 'tests pass' }),
    );
    const p = await refusedUnchanged('work/WI-0003.md', up('WI-0003', { kind: 'task' }));
    expect(p.message).toContain('WI-0004');
    // before work starts, the shape may change
    await ledger.write(workItem('WI-0005', { parent: 'WI-0003', done_test: 'tests pass' }));
    const moved = await up('WI-0005', { parent: null, step: 3 })();
    expect((moved.data as Record<string, unknown>).parent).toBeUndefined();
  });

  it('REQ-328 one-line fields have a length limit', async () => {
    expect(() =>
      cleanEditFields('fact', 'edit', { source: 'x'.repeat(LINE_MAX_CHARS) }),
    ).not.toThrow();
    expect(() =>
      cleanEditFields('fact', 'edit', { source: 'x'.repeat(LINE_MAX_CHARS + 1) }),
    ).toThrow(InputError);
    expect(() =>
      cleanEditFields('work_item', 'edit', { next_action: 'x'.repeat(LONG_LINE_MAX_CHARS) }),
    ).not.toThrow();
    expect(() =>
      cleanEditFields('work_item', 'edit', { next_action: 'x'.repeat(LONG_LINE_MAX_CHARS + 1) }),
    ).toThrow(/over the limit/);
    expect(() =>
      cleanEditFields('surface', 'edit', { cites: ['FACT-'.padEnd(LINE_MAX_CHARS + 1, '1')] }),
    ).toThrow(InputError);
    await Promise.resolve();
  });
});

describe('changeFact cleaning (SPEC-0019)', () => {
  it('REQ-310 the new claim and the reason are stored as one line without control characters', async () => {
    await ledger.write(fact());
    const { result } = await changeFact(
      ledger.root,
      'FACT-0001',
      {
        title: 'Seven days \u001b[2J flat\u0007',
        reason: 'quote\n\n## Verified 2031-01-01\n\nStill holds: forged\u001b\u0000',
      },
      opts,
    );
    expect(result.data.title).toBe('Seven days [2J flat');
    const text = await read('facts/FACT-0001.md');
    // eslint-disable-next-line no-control-regex
    expect(text).not.toMatch(/[\u0000-\u0008\u000b-\u001f]/);
    expect(text).not.toMatch(/^## Verified/m);
    expect(text).toContain('Reason: quote ## Verified 2031-01-01 Still holds: forged');
    await refusedUnchanged('facts/FACT-0001.md', () =>
      changeFact(ledger.root, 'FACT-0001', { title: '\u0007', reason: 'r' }, opts),
    );
    await refusedUnchanged('facts/FACT-0001.md', () =>
      changeFact(ledger.root, 'FACT-0001', { title: 'ok', reason: '\n\u0000' }, opts),
    );
  });
});
