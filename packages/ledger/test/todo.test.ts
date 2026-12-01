// SPEC-0025 the day, week and month to-do list (REQ-476). One fixture ledger, today fixed at
// 2026-12-01, and the exact ids in every section for each horizon.
import { open, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildTodo,
  buildTodoAll,
  formatTodo,
  formatTodoMarkdown,
  loadLedger,
  TODO_SECTIONS,
  type Ledger,
  type Todo,
} from '../src/index.js';
import { tempLedger, workItem, type TempLedger } from './helpers.js';

const TODAY = '2026-12-01';
let t: TempLedger;
let ledger: Ledger;

const base = { created: '2026-11-01', updated: '2026-11-01' };
const wi = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> =>
  workItem(id, { owner: 'ana', checker: 'ben', ...base, due: '2026-12-20', ...extra });

function fact(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    type: 'fact',
    title: `Fact ${id}`,
    owner: 'ana',
    status: 'current',
    source: 'a quote',
    source_date: '2026-10-01',
    grade: 'own_account',
    ...base,
    ...extra,
  };
}

/** The fixture of the REQ-476 test. */
export async function seedTodo(write: TempLedger['write']): Promise<void> {
  const project = { kind: 'project', exit: 'stop if nobody uses it' };
  await write(wi('WI-0001', { due: '2026-11-29' }));
  await write(wi('WI-0002', { planned_for: '2026-11-30' }));
  await write(wi('WI-0003', { planned_for: TODAY, estimate_minutes: 30, when: 'after standup' }));
  await write(wi('WI-0004', { planned_for: '2026-12-04' }));
  await write(wi('WI-0005', { kind: 'routine', every: 'week', due: TODAY }));
  await write(wi('WI-0006', { due: '2026-12-05' }));
  await write(wi('WI-0007', { due: '2026-12-20' }));
  await write(wi('WI-0008', { status: 'active', updated: '2026-11-20', due: '2026-12-25' }));
  await write(
    wi('WI-0009', { ...project, status: 'active', review_date: '2026-11-28', due: '2026-12-30' }),
  );
  await write(wi('WI-0010', { ...project, review_date: '2026-12-06', due: '2026-12-30' }));
  await write(
    wi('WI-0011', { status: 'triage', kind: 'ticket', risk_class: 'low', checker: 'ana' }),
  );
  await write(wi('WI-0012', { owner: 'ben', checker: 'ana', status: 'proposed' }));
  await write(wi('WI-0013', { owner: 'ben', checker: 'ana', due: '2026-11-30' }));
  await write({
    id: 'GOAL-0001',
    type: 'goal',
    title: 'Ship the winter line',
    owner: 'ana',
    status: 'active',
    metric: 'units sold',
    target_date: '2026-12-28',
    review_date: '2026-12-15',
    ...base,
  });
  // FACT-0001 runs out today, FACT-0002 is stale, FACT-0005 runs out in 4 days.
  await write(fact('FACT-0001', { subject: 'price' }));
  await write(fact('FACT-0002', { subject: 'price', updated: '2026-10-01' }));
  await write(fact('FACT-0005', { subject: 'price', updated: '2026-11-05' }));
  // FACT-0003 changed after FACT-0004 (G7) and after SURF-0001 was verified (G6).
  await write(fact('FACT-0003', { owner: 'ben', updated: '2026-11-25' }));
  await write(fact('FACT-0004', { updated: '2026-11-20', depends_on: ['FACT-0003'] }));
  await write({
    id: 'SURF-0001',
    type: 'surface',
    title: 'Price page',
    owner: 'ana',
    status: 'active',
    location: 'store: price page',
    cites: ['FACT-0003'],
    verified: '2026-11-20',
    ...base,
  });
}

beforeAll(async () => {
  t = await tempLedger([
    { handle: 'ana', wip_cap: 5 },
    { handle: 'ben', wip_cap: 3 },
  ]);
  await seedTodo(t.write);
  ledger = await loadLedger(t.root);
});
afterAll(async () => {
  await t.cleanup();
});

function sections(todo: Todo): Record<string, string[]> {
  return Object.fromEntries(todo.sections.map((s) => [s.key, s.items.map((i) => i.id)]));
}

describe('buildTodo (REQ-476)', () => {
  it('REQ-476 the day list', () => {
    const todo = buildTodo(ledger, [], TODAY, { horizon: 'day', person: 'ana' });
    expect(todo).toMatchObject({ from: TODAY, to: TODAY, person: 'ana' });
    expect(todo.sections.map((s) => s.heading)).toEqual(TODO_SECTIONS.map((s) => s.heading));
    expect(sections(todo)).toEqual({
      overdue: ['WI-0001', 'WI-0002'],
      planned: ['WI-0003'],
      due: ['WI-0005'],
      reviews: ['WI-0009'],
      facts: ['FACT-0004', 'SURF-0001', 'FACT-0002', 'FACT-0001'],
    });
    const tags = Object.fromEntries(
      todo.sections.flatMap((s) => s.items.map((i) => [i.id, i.tag])),
    );
    expect(tags).toEqual({
      'WI-0001': 'OVERDUE 2d',
      'WI-0002': 'CARRIED OVER',
      'WI-0003': 'PLANNED',
      'WI-0005': 'ROUTINE week',
      'WI-0009': 'REVIEW OVERDUE 3d',
      'FACT-0004': 'G7 UPSTREAM CHANGED',
      'SURF-0001': 'G6 OUT OF SYNC',
      'FACT-0002': 'STALE 31d',
      'FACT-0001': 'EXPIRES TODAY',
    });
    expect(todo.capacity).toEqual({ plannedMinutes: 30, dayMinutes: 360, overCapacity: false });
    expect(todo.inbox).toEqual({ triage: ['WI-0011'], proposals: 1, reviewOverdue: true });
  });

  it('REQ-476 the week list adds stalled work, later plans, due dates, reviews and expiring facts', () => {
    const todo = buildTodo(ledger, [], TODAY, { horizon: 'week', person: 'ana' });
    expect(todo.to).toBe('2026-12-07');
    expect(sections(todo)).toEqual({
      overdue: ['WI-0008', 'WI-0001', 'WI-0002'],
      planned: ['WI-0003', 'WI-0004'],
      due: ['WI-0005', 'WI-0006'],
      reviews: ['WI-0009', 'WI-0010'],
      facts: ['FACT-0004', 'SURF-0001', 'FACT-0002', 'FACT-0001', 'FACT-0005'],
    });
    const stalled = todo.sections[0]?.items[0];
    expect(stalled?.tag).toBe('STALLED 11d');
  });

  it('REQ-476 the month list adds goals and later due work, with its week, and lists a routine once', () => {
    const todo = buildTodo(ledger, [], TODAY, { horizon: 'month', person: 'ana' });
    expect(todo.to).toBe('2026-12-30');
    const s = sections(todo);
    expect(s.due).toEqual(['WI-0005', 'WI-0006', 'WI-0007']);
    expect(s.reviews).toEqual(['WI-0009', 'WI-0010', 'GOAL-0001']);
    const due = todo.sections.find((x) => x.key === 'due')?.items ?? [];
    expect(due.map((i) => i.week)).toEqual([1, 1, 3]);
    const all = todo.sections.flatMap((x) => x.items.map((i) => i.id));
    expect(new Set(all).size).toBe(all.length);
    expect(formatTodo(todo)).toContain('  Week 3 (2026-12-15 to 2026-12-21)');
  });

  it('REQ-476 every current owner gets a list, and proposal files count with work proposed in place', () => {
    const all = buildTodoAll(ledger, [], TODAY, 'day');
    expect(all.people.map((p) => p.person)).toEqual(['ana', 'ben']);
    const ben = all.people[1];
    expect(ben ? sections(ben).overdue : []).toEqual(['WI-0013']);
    const fakeFile = { name: 'FACT-0001-1' } as never;
    expect(
      buildTodo(ledger, [fakeFile], TODAY, { horizon: 'day', person: 'ben' }).inbox.proposals,
    ).toBe(2);
  });

  it('REQ-476 the text and Markdown forms list every item, and building writes nothing', async () => {
    const before = await snapshot(t.root);
    const todo = buildTodo(ledger, [], TODAY, { horizon: 'day', person: 'ana' });
    const text = formatTodo(todo);
    expect(text.split('\n')[0]).toBe('To do for ana, day: 2026-12-01');
    expect(text).toContain('  [OVERDUE 2d] WI-0001 Work WI-0001 (due 2026-11-29)');
    const md = formatTodoMarkdown(todo);
    expect(md.match(/^- \[ \] /gm)).toHaveLength(9 + 3);
    expect(md).toContain('- [ ] [STALE 31d] FACT-0002 Fact FACT-0002');
    expect(await snapshot(t.root)).toEqual(before);
  });
});

async function snapshot(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(path);
        continue;
      }
      // One handle for both reads, so the file cannot change between them.
      const handle = await open(path, 'r');
      try {
        const info = await handle.stat();
        out[path] = `${String(info.mtimeMs)}:${await handle.readFile('utf8')}`;
      } finally {
        await handle.close();
      }
    }
  };
  await walk(root);
  return out;
}
