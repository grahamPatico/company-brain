import { join } from 'node:path';
import { isLive, resolveOwner } from './gates.js';
import {
  GateError,
  createRecord,
  gateChange,
  todayIso,
  type OperationOptions,
  type WriteResult,
} from './operations.js';
import { validateRecordData, type RecordData, type WorkItem } from './schemas.js';
import {
  LedgerPathError,
  findRecord,
  loadLedger,
  writeRecord,
  type Ledger,
  type LedgerRecord,
} from './store.js';

/** Daily capacity in minutes when config gives none (SPEC-0010, REQ-141). */
export const DEFAULT_DAY_MINUTES = 360;

function isWorkItem(record: LedgerRecord): record is LedgerRecord<WorkItem> {
  return record.type === 'work_item';
}

function appendSection(body: string, section: string): string {
  return body.trim().length > 0 ? `${body.trimEnd()}\n\n${section}` : section;
}

/** Add whole days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Add whole months, keeping the day of the month where it exists (31 Jan + 1 month = 28 Feb). */
export function addMonths(date: string, months: number): string {
  const [y, m, day] = date.split('-').map(Number) as [number, number, number];
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(day, last));
  return first.toISOString().slice(0, 10);
}

function nextOccurrence(from: string, every: NonNullable<WorkItem['every']>): string {
  if (every === 'day') return addDays(from, 1);
  if (every === 'week') return addDays(from, 7);
  return addMonths(from, 1);
}

async function save(
  root: string,
  data: RecordData,
  body: string,
  ledger?: Ledger,
): Promise<string> {
  if (ledger) {
    const blocking = gateChange(ledger, data, body);
    if (blocking.length > 0) throw new GateError(`refused to change ${data.id}`, blocking);
  }
  try {
    return await writeRecord(root, data, body);
  } catch (error) {
    if (error instanceof LedgerPathError) throw new GateError(error.message);
    throw error;
  }
}

function validated(data: Record<string, unknown>, id: string): RecordData {
  const result = validateRecordData(data);
  if (!result.ok) {
    throw new GateError(
      `${id} would not be a valid record`,
      result.issues.map((i) => ({
        gate: 'schema' as const,
        id,
        file: `work/${id}.md`,
        message: i.path ? `${i.path}: ${i.message}` : i.message,
      })),
    );
  }
  return result.data;
}

async function workItem(
  root: string,
  id: string,
): Promise<{ ledger: Ledger; item: LedgerRecord<WorkItem> }> {
  const ledger = await loadLedger(root);
  const record = findRecord(ledger, id);
  if (!record) throw new GateError(`${id} not found`);
  if (!isWorkItem(record)) throw new GateError(`${id} is a ${record.type}, not a work item`);
  return { ledger, item: record };
}

function result(root: string, id: string, file: string, data: RecordData): WriteResult {
  return { id, file, path: join(root, file), data };
}

export interface CaptureInput {
  title: string;
  owner: string;
  note?: string;
}

/** Capture one line as a triage ticket for its owner to sort (REQ-142). */
export async function captureItem(
  root: string,
  input: CaptureInput,
  options: OperationOptions = {},
): Promise<WriteResult> {
  const today = options.today ?? todayIso();
  const title = input.title.trim();
  if (title.length === 0) throw new GateError('capture needs a title');
  const ledger = await loadLedger(root);
  if (!ledger.config?.owners.some((o) => o.handle === input.owner)) {
    throw new GateError(`${input.owner} is not an owner in config.yaml`);
  }
  return createRecord(
    root,
    {
      type: 'work_item',
      fields: {
        title,
        owner: input.owner,
        status: 'triage',
        kind: 'ticket',
        next_action: 'Triage: accept, decline, mark duplicate or snooze',
        due: addDays(today, 7),
        risk_class: 'low',
        checker: input.owner,
      },
      body: input.note?.trim() ?? '',
    },
    options,
  );
}

export type TriageAction =
  | {
      action: 'accept';
      owner?: string;
      due?: string;
      next_action?: string;
      planned_for?: string;
    }
  | { action: 'decline'; reason: string }
  | { action: 'duplicate'; of: string }
  | { action: 'snooze'; until: string };

/** Empty one item from triage with accept, decline, duplicate or snooze (REQ-143). */
export async function triageItem(
  root: string,
  id: string,
  input: TriageAction,
  options: OperationOptions = {},
): Promise<WriteResult> {
  const today = options.today ?? todayIso();
  const { ledger, item } = await workItem(root, id);
  if (item.data.status !== 'triage') {
    throw new GateError(`${id} is ${item.data.status}; only a triage item can be triaged`);
  }
  let fields: Record<string, unknown> = { ...item.data, updated: today };
  let note: string;
  if (input.action === 'accept') {
    const owner = input.owner ?? item.data.owner;
    if (!ledger.config?.owners.some((o) => o.handle === owner) && !owner.startsWith('role:')) {
      throw new GateError(`${owner} is not an owner in config.yaml`);
    }
    fields = {
      ...fields,
      status: 'ready',
      owner,
      checker: item.data.risk_class === 'low' ? owner : item.data.checker,
      ...(input.due ? { due: input.due } : {}),
      next_action: input.next_action?.trim() ?? 'Do it',
      ...(input.planned_for ? { planned_for: input.planned_for } : {}),
    };
    delete fields.snoozed_until;
    note = `Accepted for ${owner}.`;
  } else if (input.action === 'decline') {
    if (input.reason.trim().length === 0) throw new GateError('decline needs a reason');
    fields = { ...fields, status: 'stopped' };
    note = `Declined. Reason: ${input.reason.trim()}`;
  } else if (input.action === 'duplicate') {
    const original = findRecord(ledger, input.of);
    if (!original || !isWorkItem(original) || !isLive(original) || original.id === id) {
      throw new GateError(`${input.of} is not a live work item to merge into`);
    }
    fields = { ...fields, status: 'stopped' };
    note = `Duplicate of ${input.of}.`;
    const originalBody = appendSection(
      original.body,
      `## Duplicate ${today}\n\n${id} (${item.data.title}) was merged into this item.`,
    );
    await save(root, { ...original.data, updated: today }, originalBody);
  } else {
    if (input.until <= today) throw new GateError('snooze needs a date after today');
    fields = { ...fields, snoozed_until: input.until };
    note = `Snoozed until ${input.until}.`;
  }
  const data = validated(fields, id);
  const file = await save(
    root,
    data,
    appendSection(item.body, `## Triaged ${today}\n\n${note}`),
    ledger,
  );
  return result(root, id, file, data);
}

export interface PlanInput {
  /** The day to plan it for; null takes it off the agenda. */
  date: string | null;
  estimate_minutes?: number | null;
  when?: string | null;
}

/** Put a work item on (or take it off) a day's agenda, with an estimate and a when (REQ-144). */
export async function planItem(
  root: string,
  id: string,
  input: PlanInput,
  options: OperationOptions = {},
): Promise<WriteResult> {
  const today = options.today ?? todayIso();
  const { ledger, item } = await workItem(root, id);
  if (!isLive(item))
    throw new GateError(`${id} is ${item.data.status}; only open work can be planned`);
  if (item.data.status === 'triage') throw new GateError(`${id} is in triage; triage it first`);
  const fields: Record<string, unknown> = { ...item.data, updated: today };
  const set = (key: string, value: unknown): void => {
    if (value === null || value === undefined || value === '') Reflect.deleteProperty(fields, key);
    else fields[key] = value;
  };
  set('planned_for', input.date);
  if (input.estimate_minutes !== undefined) set('estimate_minutes', input.estimate_minutes);
  if (input.when !== undefined)
    set('when', typeof input.when === 'string' ? input.when.trim() : input.when);
  const data = validated(fields, id);
  const file = await save(root, data, item.body, ledger);
  return result(root, id, file, data);
}

/** Record one occurrence of a routine as done and move it to its next due date (REQ-145). */
export async function completeRoutine(
  root: string,
  id: string,
  note = '',
  options: OperationOptions = {},
): Promise<WriteResult> {
  const today = options.today ?? todayIso();
  const { ledger, item } = await workItem(root, id);
  if (item.data.kind !== 'routine' || item.data.every === undefined) {
    throw new GateError(`${id} is a ${item.data.kind}, not a routine`);
  }
  if (!isLive(item)) throw new GateError(`${id} is ${item.data.status}; it no longer repeats`);
  const from = item.data.due > today ? item.data.due : today;
  const due = nextOccurrence(from, item.data.every);
  const fields: Record<string, unknown> = { ...item.data, due, updated: today };
  delete fields.planned_for;
  const data = validated(fields, id);
  const section = `## Done ${today}\n\nDone for ${item.data.due}. Next due ${due}.${note.trim() ? `\nNote: ${note.trim()}` : ''}`;
  const file = await save(root, data, appendSection(item.body, section), ledger);
  return result(root, id, file, data);
}

export interface AgendaItem {
  id: string;
  title: string;
  status: string;
  kind: string;
  owner: string;
  due: string;
  next_action: string;
  planned_for?: string;
  estimate_minutes?: number;
  when?: string;
  every?: string;
  late: boolean;
}

export interface Agenda {
  person: string;
  date: string;
  planned: AgendaItem[];
  carriedOver: AgendaItem[];
  due: AgendaItem[];
  routines: AgendaItem[];
  triage: AgendaItem[];
  plannedMinutes: number;
  dayMinutes: number;
  overCapacity: boolean;
}

function toItem(r: LedgerRecord<WorkItem>, today: string): AgendaItem {
  const d = r.data;
  return {
    id: r.id,
    title: d.title,
    status: d.status,
    kind: d.kind,
    owner: d.owner,
    due: d.due,
    next_action: d.next_action,
    ...(d.planned_for ? { planned_for: d.planned_for } : {}),
    ...(d.estimate_minutes ? { estimate_minutes: d.estimate_minutes } : {}),
    ...(d.when ? { when: d.when } : {}),
    ...(d.every ? { every: d.every } : {}),
    late: d.due < today,
  };
}

/** Capacity in minutes for a person's day. */
export function dayMinutesFor(ledger: Ledger, person: string): number {
  return ledger.config?.owners.find((o) => o.handle === person)?.day_minutes ?? DEFAULT_DAY_MINUTES;
}

/** One person's day: planned, carried over, due, routines, triage and capacity (REQ-146). */
export function agendaFor(ledger: Ledger, person: string, today: string = todayIso()): Agenda {
  const mine = ledger.records
    .filter(isWorkItem)
    .filter((r) => isLive(r) && (resolveOwner(ledger, r.data.owner) ?? r.data.owner) === person)
    .sort((a, b) => a.data.due.localeCompare(b.data.due) || a.id.localeCompare(b.id));
  const open = mine.filter((r) => r.data.status !== 'triage' && r.data.kind !== 'project');
  const planned = open.filter((r) => r.data.planned_for === today);
  const carriedOver = open.filter(
    (r) => r.data.planned_for !== undefined && r.data.planned_for < today,
  );
  const routines = open.filter((r) => r.data.kind === 'routine' && r.data.due <= addDays(today, 7));
  const due = open.filter(
    (r) => r.data.due <= today && r.data.planned_for === undefined && r.data.kind !== 'routine',
  );
  const triage = mine.filter(
    (r) =>
      r.data.status === 'triage' &&
      (r.data.snoozed_until === undefined || r.data.snoozed_until <= today),
  );
  const plannedMinutes = planned.reduce((sum, r) => sum + (r.data.estimate_minutes ?? 0), 0);
  const dayMinutes = dayMinutesFor(ledger, person);
  const map = (rs: LedgerRecord<WorkItem>[]): AgendaItem[] => rs.map((r) => toItem(r, today));
  return {
    person,
    date: today,
    planned: map(planned),
    carriedOver: map(carriedOver),
    due: map(due),
    routines: map(routines),
    triage: map(triage),
    plannedMinutes,
    dayMinutes,
    overCapacity: plannedMinutes > dayMinutes,
  };
}
