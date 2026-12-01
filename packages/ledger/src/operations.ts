import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { stringifyRecord } from './frontmatter.js';
import { checkLedger, formatIssue, isLive, newIssues, resolveOwner, wipCapFor } from './gates.js';
import { nextId, parseId } from './ids.js';
import {
  EVIDENCE_GRADES,
  FACT_SUBJECTS,
  isRecordType,
  PROOF_CHECKER,
  RISK_CLASSES,
  ROUTINE_EVERY,
  TYPE_INFO,
  validateRecordData,
  WORK_ITEM_KINDS,
  type RecordData,
  type RecordType,
  type WorkItem,
} from './schemas.js';
import {
  checkerProof,
  closeBlocker,
  hasProofChecker,
  isProject,
  isStep,
  STARTED_STATUSES,
  stepsOf,
} from './steps.js';
import {
  allIds,
  findRecord,
  isFileExistsError,
  LedgerPathError,
  loadLedger,
  proposalFileNames,
  PROPOSALS_FOLDER,
  recordFile,
  writeLedgerFile,
  writeRecord,
  type Issue,
  type Ledger,
  type LedgerRecord,
  type WriteMode,
} from './store.js';

/** Today's local date as YYYY-MM-DD. */
export function todayIso(now: Date = new Date()): string {
  const y = String(now.getFullYear());
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface OperationOptions {
  /** Override today's date (YYYY-MM-DD); used by tests and replays. */
  today?: string;
}

/** A refused change. `issues` name the gate, record and file that stopped it. */
export class GateError extends Error {
  override name = 'GateError';
  constructor(
    message: string,
    readonly issues: Issue[] = [],
  ) {
    super(issues.length > 0 ? `${message}\n${issues.map(formatIssue).join('\n')}` : message);
  }
}

export interface WriteResult {
  id: string;
  /** Path relative to the ledger root. */
  file: string;
  /** Path joined onto the ledger root. */
  path: string;
  data: RecordData;
  /** Another record updated to link to this one, relative to the ledger root. */
  linked?: string;
}

function requireConfig(ledger: Ledger): void {
  if (!ledger.config) {
    throw new GateError('the ledger has no valid config.yaml; run "brain init" first', [
      ...ledger.loadIssues.filter((i) => i.gate === 'config'),
    ]);
  }
}

/** How many times a create retries with a fresh id when another writer took the one it picked. */
const CREATE_ATTEMPTS = 5;

/** Turn a write outside the ledger folder into a refusal. */
async function guarded<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (error instanceof LedgerPathError) throw new GateError(error.message);
    throw error;
  }
}

function saveRecord(
  root: string,
  data: RecordData,
  body: string,
  mode: WriteMode = 'replace',
): Promise<string> {
  return guarded(() => writeRecord(root, data, body, mode));
}

function saveFile(root: string, file: string, content: string, mode: WriteMode): Promise<void> {
  return guarded(() => writeLedgerFile(root, file, content, mode));
}

/**
 * Run a create step that picks an id or file name from a fresh read of the ledger. If another
 * writer created that file first, read again and retry, so no write ever replaces another.
 */
async function withFreshId<T>(what: string, attempt: () => Promise<T>): Promise<T> {
  for (let i = 0; i < CREATE_ATTEMPTS; i += 1) {
    try {
      return await attempt();
    } catch (error) {
      if (!isFileExistsError(error)) throw error;
    }
  }
  throw new GateError(
    `${what}: another writer kept taking the next id; try again (${String(CREATE_ATTEMPTS)} attempts)`,
  );
}

function validateOrThrow(data: Record<string, unknown>, what: string): RecordData {
  const result = validateRecordData(data);
  if (!result.ok) {
    const id = typeof data.id === 'string' ? data.id : undefined;
    const type = isRecordType(data.type) ? data.type : undefined;
    const file = id && type ? recordFile(type, id) : '(new record)';
    throw new GateError(
      `${what} is not a valid record`,
      result.issues.map((issue) => ({
        gate: 'schema' as const,
        ...(id ? { id } : {}),
        file,
        message: issue.path ? `${issue.path}: ${issue.message}` : issue.message,
      })),
    );
  }
  return result.data;
}

/** The ledger as it would be after replacing or adding one record. */
function withRecord(ledger: Ledger, data: RecordData, body: string): Ledger {
  const file = recordFile(data.type, data.id);
  const next: LedgerRecord = { id: data.id, type: data.type, file, data, body };
  const records = ledger.records.some((r) => r.id === data.id)
    ? ledger.records.map((r) => (r.id === data.id ? next : r))
    : [...ledger.records, next];
  return { ...ledger, records };
}

/** Active work items whose owner resolves to the same person as `owner`. */
function activeCount(ledger: Ledger, owner: string): LedgerRecord[] {
  const person = resolveOwner(ledger, owner) ?? owner;
  return ledger.records.filter(
    (r) =>
      r.type === 'work_item' &&
      (resolveOwner(ledger, r.data.owner) ?? r.data.owner) === person &&
      r.data.status === 'active',
  );
}

/**
 * Run the gates over the ledger as it would be after the change, and return the problems the
 * change itself would cause. Problems that already existed elsewhere do not block it.
 */
export function gateChange(ledger: Ledger, data: RecordData, body: string): Issue[] {
  const after = withRecord(ledger, data, body);
  const blocking = newIssues(checkLedger(ledger), checkLedger(after)).filter(
    (issue) => issue.id === data.id,
  );
  if (data.type === 'work_item' && data.status === 'active') {
    const before = findRecord(ledger, data.id);
    const person = resolveOwner(ledger, data.owner) ?? data.owner;
    const wasActive =
      before?.data.status === 'active' &&
      (resolveOwner(ledger, before.data.owner) ?? before.data.owner) === person;
    const cap = wipCapFor(ledger, person);
    const current = activeCount(ledger, data.owner).filter((r) => r.id !== data.id);
    if (!wasActive && current.length + 1 > cap) {
      blocking.push({
        gate: 'G3',
        id: data.id,
        file: recordFile(data.type, data.id),
        message: `${person} already has ${current.length} active work items (cap ${cap}); close or stop one first: ${current
          .map((r) => r.id)
          .join(', ')}`,
      });
    }
  }
  return blocking;
}

export interface CreateInput {
  type: RecordType;
  /** Front matter fields. `id`, `type`, `created` and `updated` are set by the ledger. */
  fields: Record<string, unknown>;
  body?: string;
}

/** Create a new record: allocate its id, fill dates and default status, validate, gate, write. */
export async function createRecord(
  root: string,
  input: CreateInput,
  options: OperationOptions = {},
): Promise<WriteResult> {
  const today = options.today ?? todayIso();
  const body = input.body ?? '';
  const { ledger, result } = await withFreshId(`could not create a ${input.type}`, async () => {
    const ledger = await loadLedger(root);
    requireConfig(ledger);
    const id = nextId(input.type, allIds(ledger));
    const data = validateOrThrow(
      {
        status: TYPE_INFO[input.type].defaultStatus,
        ...input.fields,
        id,
        type: input.type,
        created: today,
        updated: today,
      },
      `new ${input.type}`,
    );
    const blocking = gateChange(ledger, data, body);
    if (blocking.length > 0) throw new GateError(`refused to create ${id}`, blocking);
    const file = await saveRecord(root, data, body, 'create');
    const result: WriteResult = { id, file, path: join(root, file), data };
    return { ledger, result };
  });
  // A spec written for a work item that has no spec yet is linked back from that item, so the
  // spec-first path needs no hand edit: create the item, then its spec.
  const data = result.data;
  if (data.type === 'spec') {
    const item = findRecord(ledger, data.work_item);
    if (item?.data.type === 'work_item' && item.data.spec === undefined) {
      const linked = { ...item.data, spec: result.id, updated: today };
      result.linked = await saveRecord(root, linked, item.body);
    }
  }
  return result;
}

function requireWorkItemOrGoal(ledger: Ledger, id: string): LedgerRecord {
  const record = findRecord(ledger, id);
  if (!record) {
    const invalid = ledger.invalidIds.includes(id);
    throw new GateError(
      invalid ? `${id} has schema errors; run "brain check" and fix them first` : `${id} not found`,
      invalid ? ledger.loadIssues.filter((i) => i.id === id) : [],
    );
  }
  if (record.type !== 'work_item' && record.type !== 'goal') {
    throw new GateError(`${id} is a ${record.type}; only work items and goals change status here`);
  }
  return record;
}

async function applyStatus(
  root: string,
  ledger: Ledger,
  record: LedgerRecord,
  status: string,
  body: string,
  options: OperationOptions,
): Promise<WriteResult> {
  const today = options.today ?? todayIso();
  const data = validateOrThrow({ ...record.data, status, updated: today }, record.id);
  const blocking = gateChange(ledger, data, body);
  if (blocking.length > 0) {
    throw new GateError(`refused to set ${record.id} to ${status}`, blocking);
  }
  const file = await saveRecord(root, data, body);
  return { id: record.id, file, path: join(root, file), data };
}

/** Move a ready work item to active, after the spec first, one owner and WIP cap gates pass. */
export async function activateWorkItem(
  root: string,
  id: string,
  options: OperationOptions = {},
): Promise<WriteResult> {
  const ledger = await loadLedger(root);
  requireConfig(ledger);
  const record = requireWorkItemOrGoal(ledger, id);
  if (record.type !== 'work_item') throw new GateError(`${id} is a goal; goals are not started`);
  if (record.data.status !== 'ready') {
    throw new GateError(`${id} is ${record.data.status}; only a ready work item can be started`);
  }
  return applyStatus(root, ledger, record, 'active', record.body, options);
}

export interface NextResult {
  started?: WriteResult;
  /** Ready items that were considered and refused, with the reason. */
  refused: { id: string; error: GateError }[];
}

/**
 * Pick the next ready work item (earliest due date, then lowest id), optionally for one owner,
 * and start it. Items that fail a gate are skipped and reported.
 */
export async function startNext(
  root: string,
  options: OperationOptions & { owner?: string } = {},
): Promise<NextResult> {
  const ledger = await loadLedger(root);
  requireConfig(ledger);
  const candidates = ledger.records
    .filter((r): r is LedgerRecord<WorkItem> => r.type === 'work_item')
    .filter((r) => r.data.status === 'ready')
    .filter((r) => options.owner === undefined || r.data.owner === options.owner)
    .sort((a, b) => a.data.due.localeCompare(b.data.due) || a.id.localeCompare(b.id));
  const refused: NextResult['refused'] = [];
  for (const candidate of candidates) {
    try {
      const started = await applyStatus(root, ledger, candidate, 'active', candidate.body, options);
      return { started, refused };
    } catch (error) {
      if (!(error instanceof GateError)) throw error;
      refused.push({ id: candidate.id, error });
    }
  }
  return { refused };
}

/** Close an active work item (to done) or an active goal (to done). */
export async function closeRecord(
  root: string,
  id: string,
  options: OperationOptions = {},
): Promise<WriteResult> {
  const ledger = await loadLedger(root);
  requireConfig(ledger);
  const record = requireWorkItemOrGoal(ledger, id);
  if (record.data.status !== 'active') {
    throw new GateError(
      `${id} is ${record.data.status}; only an active ${record.type} can be closed`,
    );
  }
  // Proof before done (REQ-164): a step closes only on a passing Verification, a project only
  // when none of its steps is live.
  if (isStep(ledger, record)) {
    const blocker = closeBlocker(record);
    if (blocker !== undefined) throw new GateError(`refused to close step ${id}: ${blocker}`);
  }
  // Checker proof (SPEC-0018, REQ-293): an item checked by proof closes only with proof on record.
  if (hasProofChecker(ledger, record)) {
    const proof = checkerProof(ledger, record);
    if (!proof.ok) {
      throw new GateError(`refused to close ${id}: its checker is proof and ${proof.reason}`);
    }
  }
  if (isProject(record)) {
    const live = stepsOf(ledger, id).filter((step) => isLive(step));
    if (live.length > 0) {
      throw new GateError(
        `refused to close project ${id}: ${String(live.length)} step(s) are still live: ${live
          .map((step) => `${step.id} (${step.data.status})`)
          .join(', ')}`,
      );
    }
  }
  return applyStatus(root, ledger, record, 'done', record.body, options);
}

const OPEN_WORK_STATUSES = new Set(['proposed', 'ready', 'active', 'blocked']);

/**
 * Stop a work item or goal on purpose. A reason is required and is appended to the body.
 * Stopping at an exit is a closed outcome, not a failure.
 */
export async function stopRecord(
  root: string,
  id: string,
  reason: string,
  options: OperationOptions = {},
): Promise<WriteResult> {
  if (reason.trim().length === 0) throw new GateError('stop needs a reason');
  const ledger = await loadLedger(root);
  requireConfig(ledger);
  const record = requireWorkItemOrGoal(ledger, id);
  const open =
    record.type === 'goal'
      ? record.data.status === 'active'
      : OPEN_WORK_STATUSES.has(record.data.status);
  if (!open)
    throw new GateError(`${id} is ${record.data.status}; only open records can be stopped`);
  const today = options.today ?? todayIso();
  const note = `## Stopped ${today}\n\nReason: ${reason.trim()}`;
  const body = record.body.trim().length > 0 ? `${record.body.trimEnd()}\n\n${note}` : note;
  return applyStatus(root, ledger, record, 'stopped', body, options);
}

export interface ProposeInput {
  /** Propose a change to this existing record. Leave out to propose a new record. */
  id?: string;
  /** Required for a new record. */
  type?: RecordType;
  fields: Record<string, unknown>;
  body?: string;
  /**
   * Who says they wrote it, such as an agent's role (REQ-231). One line, at most 80 characters.
   * It is written into a proposal file as a `# proposed-by:` comment and is a label, not proof.
   */
  author?: string;
}

/** The longest author label a proposal may carry (REQ-231). */
export const AUTHOR_MAX_CHARS = 80;

/** Make text one line: line breaks become spaces, other control characters go, ends are trimmed. */
export function oneLine(text: string): string {
  return (
    text
      .replace(/[\r\n\u2028\u2029]+/g, ' ')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
      .trim()
  );
}

/** Remove control characters (keeping tabs) so text from a proposal cannot steer a terminal. */
export function stripControl(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '');
}

/** Check and clean an author label, or undefined when none was given. */
export function authorLabel(author: string | undefined): string | undefined {
  if (author === undefined) return undefined;
  const label = oneLine(author);
  if (label.length === 0) return undefined;
  if (label.length > AUTHOR_MAX_CHARS) {
    throw new GateError(`the author label must be at most ${String(AUTHOR_MAX_CHARS)} characters`);
  }
  return label;
}

export interface ProposeResult {
  id: string;
  /** Path relative to the ledger root. */
  file: string;
  path: string;
  kind: 'new_record' | 'new_record_proposal' | 'change_proposal';
  status: string;
  /** Warnings written into the proposal file for its reviewer (REQ-165). */
  flags?: string[];
}

/** The mark a proposal carries when it edits the done test of a step already under way. */
export const DONE_TEST_FLAG = 'changes the done test of a started step';

/** The comment that carries a proposal's author label (REQ-231). */
export const AUTHOR_COMMENT = '# proposed-by: ';

/**
 * Put the author label and reviewer warnings at the top of a proposal file as YAML comments,
 * which leave data alone.
 */
function flagProposal(text: string, flags: readonly string[], author?: string): string {
  const lines = [
    ...(author !== undefined ? [`${AUTHOR_COMMENT}${author}`] : []),
    ...flags.map((flag) => `# WARNING: ${oneLine(flag)}`),
  ];
  if (lines.length === 0) return text;
  return text.replace(/^---\n/, `---\n${lines.join('\n')}\n`);
}

const IMMUTABLE = ['id', 'type', 'created', 'updated'] as const;

async function nextProposalFile(root: string, id: string): Promise<string> {
  let max = 0;
  const re = new RegExp(`^${id}-(\\d+)\\.md$`);
  for (const name of await proposalFileNames(root)) {
    const match = re.exec(name);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return posix.join(PROPOSALS_FOLDER, `${id}-${String(max + 1)}.md`);
}

/**
 * Propose a change without approving it. This is the only write agents get.
 * - A new work item or decision is written in place with status `proposed`.
 * - A new record of any other type goes to `proposals/<ID>-1.md` with status `proposed`.
 * - A change to an existing record goes to `proposals/<ID>-<n>.md` with the full new front
 *   matter. The live record is not touched and its status cannot be changed by a proposal.
 * Every write creates a new file and never replaces an existing one.
 */
export async function proposeRecord(
  root: string,
  input: ProposeInput,
  options: OperationOptions = {},
): Promise<ProposeResult> {
  const today = options.today ?? todayIso();
  for (const key of IMMUTABLE) {
    if (Object.hasOwn(input.fields, key) && key !== 'type') {
      throw new GateError(`a proposal may not set ${key}; the ledger sets it`);
    }
  }
  const author = authorLabel(input.author);
  return withFreshId('could not write the proposal', () => proposeOnce(root, input, today, author));
}

async function proposeOnce(
  root: string,
  input: ProposeInput,
  today: string,
  author: string | undefined,
): Promise<ProposeResult> {
  const ledger = await loadLedger(root);
  requireConfig(ledger);

  if (input.id === undefined) {
    if (!input.type) throw new GateError('a new record proposal needs a type');
    const type = input.type;
    const id = nextId(type, allIds(ledger));
    const fields = { ...input.fields };
    delete fields.type;
    const base = { ...fields, id, type, created: today, updated: today };
    const body = input.body ?? '';
    if (TYPE_INFO[type].statuses.includes('proposed')) {
      const data = validateOrThrow({ ...base, status: 'proposed' }, `proposed ${type}`);
      const blocking = gateChange(ledger, data, body);
      if (blocking.length > 0) throw new GateError(`refused to propose ${id}`, blocking);
      const file = await saveRecord(root, data, body, 'create');
      return { id, file, path: join(root, file), kind: 'new_record', status: 'proposed' };
    }
    // This type has no proposed status, so the record waits in proposals/ for its owner.
    validateOrThrow({ ...base, status: TYPE_INFO[type].defaultStatus }, `proposed ${type}`);
    const file = await nextProposalFile(root, id);
    const text = flagProposal(stringifyRecord({ ...base, status: 'proposed' }, body), [], author);
    await saveFile(root, file, text, 'create');
    return { id, file, path: join(root, file), kind: 'new_record_proposal', status: 'proposed' };
  }

  const id = input.id;
  if (!parseId(id)) throw new GateError(`${id} is not a record id`);
  const record = findRecord(ledger, id);
  if (!record) throw new GateError(`${id} not found`);
  if (Object.hasOwn(input.fields, 'type') && input.fields.type !== record.type) {
    throw new GateError(`a proposal may not change the type of ${id}`);
  }
  if (Object.hasOwn(input.fields, 'status') && input.fields.status !== record.data.status) {
    throw new GateError(
      `a proposal may not change the status of ${id}; status changes go through brain next, close and stop`,
    );
  }
  const merged: Record<string, unknown> = { ...record.data, ...input.fields, updated: today };
  for (const [key, value] of Object.entries(merged)) {
    // A null in a proposal removes an optional field.
    if (value === null || value === undefined) Reflect.deleteProperty(merged, key);
  }
  const data = validateOrThrow(merged, `proposal for ${id}`);
  const flags: string[] = [];
  if (
    record.data.type === 'work_item' &&
    data.type === 'work_item' &&
    isStep(ledger, record) &&
    STARTED_STATUSES.has(record.data.status) &&
    data.done_test !== record.data.done_test
  ) {
    flags.push(
      `${DONE_TEST_FLAG} (${id} is ${record.data.status}; it was: ${JSON.stringify(record.data.done_test ?? '')})`,
    );
  }
  const file = await nextProposalFile(root, id);
  const text = flagProposal(stringifyRecord({ ...data }, input.body ?? record.body), flags, author);
  await saveFile(root, file, text, 'create');
  return {
    id,
    file,
    path: join(root, file),
    kind: 'change_proposal',
    status: data.status,
    ...(flags.length > 0 ? { flags } : {}),
  };
}

// ---------- create and edit from a form (SPEC-0019) ----------

/** A refused form input: an unknown key, a value of the wrong kind or a body over the limit. */
export class InputError extends GateError {
  override name = 'InputError';
}

/** A save from a form opened on an older version of the record (REQ-308). */
export class StaleError extends GateError {
  override name = 'StaleError';
  readonly stale = true;
}

/** The longest body a form may save, in characters (REQ-305). */
export const BODY_MAX_CHARS = 50_000;
/** The longest one-line field a form may send (REQ-328). */
export const LINE_MAX_CHARS = 500;
/** The longest long one-line field (next step, done test, in order to, exit) or note (REQ-328). */
export const LONG_LINE_MAX_CHARS = 2_000;

/** Refuse a one-line value over its limit, naming the field, the count and the limit (REQ-328). */
export function capLine(name: string, text: string, max: number = LINE_MAX_CHARS): string {
  if (text.length > max) {
    throw new InputError(
      `${name} is ${text.length.toLocaleString('en-US')} characters, over the limit of ${max.toLocaleString('en-US')}`,
    );
  }
  return text;
}

/**
 * The body as it will be stored (REQ-305): CRLF, a lone CR, U+2028 and U+2029 become LF, then
 * every other control character goes (tab and LF stay). Refuses a body over `BODY_MAX_CHARS`.
 */
export function cleanBody(text: string): string {
  const cleaned = stripControl(text.replace(/\r\n|[\r\u2028\u2029]/g, '\n'));
  if (cleaned.length > BODY_MAX_CHARS) {
    throw new InputError(
      `the body is ${cleaned.length.toLocaleString('en-US')} characters, over the limit of ${BODY_MAX_CHARS.toLocaleString('en-US')}`,
    );
  }
  return cleaned;
}

/** The record types the workspace forms create and edit (SPEC-0019, decision 1). */
export const EDIT_TYPES = ['spec', 'fact', 'surface', 'decision', 'work_item'] as const;
export type EditType = (typeof EDIT_TYPES)[number];

export function isEditType(value: unknown): value is EditType {
  return typeof value === 'string' && (EDIT_TYPES as readonly string[]).includes(value);
}

/**
 * How a form shows and cleans one field: `line` is one line of text, `date` a YYYY-MM-DD date,
 * `number` a whole number, `select` one of `options`, `person` a handle or role (never `proof`),
 * `handle` a person's handle only, `id` one record id with `prefix`, `ids` a list of them.
 */
export type EditFieldKind =
  'line' | 'date' | 'number' | 'select' | 'person' | 'handle' | 'id' | 'ids';

export interface EditField {
  name: string;
  label: string;
  kind: EditFieldKind;
  /** The form offers it when creating a record. */
  create: boolean;
  /** The form offers it when editing a record. */
  edit: boolean;
  /** Required by the schema. */
  required?: boolean;
  options?: readonly string[];
  /** The id prefix an `id` or `ids` field links to. */
  prefix?: string;
  /** Long text: the form shows a taller box, but the value is still one line. */
  long?: boolean;
}

const both = { create: true, edit: true } as const;
const title: EditField = { name: 'title', label: 'Title', kind: 'line', required: true, ...both };
const owner: EditField = { name: 'owner', label: 'Owner', kind: 'person', required: true, ...both };

/**
 * The one table of what the forms may write, per type (REQ-306). The server, the page and the
 * tests read it. `id`, `type`, `created`, `updated` and `status` are never in it.
 */
export const EDIT_FIELDS: Readonly<Record<EditType, readonly EditField[]>> = {
  spec: [
    title,
    owner,
    {
      name: 'work_item',
      label: 'For work item',
      kind: 'id',
      prefix: 'WI',
      required: true,
      create: true,
      edit: false,
    },
    {
      name: 'in_order_to',
      label: 'In order to',
      kind: 'line',
      long: true,
      required: true,
      ...both,
    },
    { name: 'done_test', label: 'Done when', kind: 'line', long: true, required: true, ...both },
  ],
  fact: [
    { ...title, label: 'The claim', edit: false },
    owner,
    { name: 'source', label: 'Source', kind: 'line', required: true, ...both },
    { name: 'source_date', label: 'Source date', kind: 'date', required: true, ...both },
    {
      name: 'grade',
      label: 'Evidence',
      kind: 'select',
      options: EVIDENCE_GRADES,
      required: true,
      ...both,
    },
    { name: 'subject', label: 'Subject', kind: 'select', options: FACT_SUBJECTS, ...both },
    { name: 'fresh_days', label: 'Fresh for (days)', kind: 'number', ...both },
  ],
  surface: [
    title,
    owner,
    { name: 'location', label: 'Where it is', kind: 'line', required: true, ...both },
    { name: 'cites', label: 'Cites facts', kind: 'ids', prefix: 'FACT', required: true, ...both },
    { name: 'fresh_days', label: 'Fresh for (days)', kind: 'number', ...both },
  ],
  decision: [
    title,
    owner,
    { name: 'decided_by', label: 'Decided by', kind: 'handle', required: true, ...both },
    { name: 'date', label: 'Date', kind: 'date', required: true, ...both },
    { name: 'supersedes', label: 'Replaces decision', kind: 'id', prefix: 'DEC', ...both },
  ],
  work_item: [
    title,
    owner,
    {
      name: 'kind',
      label: 'Kind',
      kind: 'select',
      options: WORK_ITEM_KINDS,
      required: true,
      ...both,
    },
    { name: 'next_action', label: 'Next step', kind: 'line', long: true, required: true, ...both },
    { name: 'due', label: 'Due', kind: 'date', required: true, ...both },
    {
      name: 'risk_class',
      label: 'Risk',
      kind: 'select',
      options: RISK_CLASSES,
      required: true,
      ...both,
    },
    { name: 'checker', label: 'Reviewer', kind: 'person', required: true, ...both },
    { name: 'goal', label: 'Goal', kind: 'id', prefix: 'GOAL', ...both },
    { name: 'parent', label: 'Part of project', kind: 'id', prefix: 'WI', ...both },
    { name: 'exit', label: 'Exit (projects)', kind: 'line', long: true, ...both },
    { name: 'review_date', label: 'Review date (projects)', kind: 'date', ...both },
    { name: 'every', label: 'Repeats (routines)', kind: 'select', options: ROUTINE_EVERY, ...both },
    {
      name: 'done_test',
      label: 'Done when (steps, milestones)',
      kind: 'line',
      long: true,
      ...both,
    },
    { name: 'step', label: 'Step number (steps)', kind: 'number', ...both },
  ],
};

/** The fields a form may send for a type when creating or editing. */
export function editFieldsFor(type: EditType, mode: 'create' | 'edit'): readonly EditField[] {
  return EDIT_FIELDS[type].filter((f) => f[mode]);
}

function cleanValue(field: EditField, value: unknown): unknown {
  // A null, or an empty box, removes an optional field.
  if (value === null || value === '') return null;
  const wrong = (what: string): InputError => new InputError(`${field.name} must be ${what}`);
  switch (field.kind) {
    case 'number': {
      const n = typeof value === 'string' ? Number(value.trim()) : value;
      if (typeof n !== 'number' || !Number.isFinite(n)) throw wrong('a number');
      return n;
    }
    case 'ids': {
      const list =
        typeof value === 'string'
          ? value.split(/[\s,]+/)
          : Array.isArray(value) && value.every((v) => typeof v === 'string')
            ? value
            : undefined;
      if (list === undefined) throw wrong('a list of ids');
      const ids = list.map((v) => capLine(field.name, oneLine(v))).filter((v) => v.length > 0);
      return ids.length > 0 ? ids : null;
    }
    default: {
      if (typeof value !== 'string') throw wrong('text');
      const text = capLine(
        field.name,
        oneLine(value),
        field.long === true ? LONG_LINE_MAX_CHARS : LINE_MAX_CHARS,
      );
      if (text.length === 0) return null;
      // Checker mode is switched on by a person in the file, never from a form (REQ-319).
      if (field.kind === 'person' && text === PROOF_CHECKER) {
        throw new InputError(
          `${field.name} cannot be ${PROOF_CHECKER} from a form; a person sets checker mode in the file`,
        );
      }
      return text;
    }
  }
}

/**
 * Check the keys a form sent against `EDIT_FIELDS` and clean each value (REQ-306). A key outside
 * the table for that type and mode is refused by name. `null` means remove the field.
 */
export function cleanEditFields(
  type: EditType,
  mode: 'create' | 'edit',
  fields: Record<string, unknown>,
): Record<string, unknown> {
  const allowed = new Map(editFieldsFor(type, mode).map((f) => [f.name, f]));
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    const field = allowed.get(key);
    if (field === undefined) {
      if (type === 'fact' && key === 'title' && mode === 'edit') {
        throw new InputError(
          "a fact's claim changes only through Change the claim (brain change), with a reason",
        );
      }
      throw new InputError(`${key} cannot be set from the ${type.replace('_', ' ')} form`);
    }
    out[key] = cleanValue(field, value);
  }
  return out;
}

/** Why a record cannot be edited in the workspace, or undefined when it can (decision 5). */
export function editBlocker(record: LedgerRecord): string | undefined {
  if (!isEditType(record.type)) {
    return `a ${record.type} is changed with its own command, not the edit form`;
  }
  const status = record.data.status;
  const closed: Record<EditType, readonly string[]> = {
    spec: ['approved', 'superseded'],
    decision: ['accepted', 'superseded'],
    work_item: ['done', 'stopped'],
    fact: ['retired'],
    surface: ['retired'],
  };
  if (closed[record.type].includes(status)) {
    return `${record.id} is ${status}, so it is read only here; a person changes it in its file`;
  }
  return undefined;
}

function digestText(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The SHA-256, in hex, of a record file's text as it is on disk (REQ-307). */
export async function recordDigest(root: string, id: string): Promise<string> {
  const parsed = parseId(id);
  if (!parsed) throw new GateError(`${id} is not a record id`);
  try {
    return digestText(await readFile(join(root, recordFile(parsed.type, id)), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new GateError(`${id} not found`);
    throw error;
  }
}

/** Refuse when the record changed since the form that sent `base` was opened. */
export async function requireBase(
  root: string,
  id: string,
  base: string | undefined,
): Promise<void> {
  if (base === undefined || base !== (await recordDigest(root, id))) {
    throw new StaleError(
      `${id} changed since the form was opened; open the current version and try again`,
    );
  }
}

export interface UpdateInput {
  /** Front matter fields from the form; `null` removes an optional field. */
  fields?: Record<string, unknown>;
  /** The new body; leave out to keep the body as it is. */
  body?: string;
  /** The `recordDigest` of the record when the form was opened. */
  base?: string;
}

export interface UpdateResult extends WriteResult {
  /** Problems the save caused on other records; they never block it (REQ-309). */
  caused: Issue[];
  /** True when the save changed nothing, so nothing was written. */
  unchanged: boolean;
}

const STARTED_DONE_TEST = new Set(['active', 'blocked', 'done']);
/** Open statuses of started work: what makes a work item a step stays fixed (REQ-327). */
const STARTED_OPEN = new Set(['active', 'blocked']);
/** The fields that decide whether a work item is a step or a project (REQ-327). */
const STEP_SHAPE_FIELDS = ['parent', 'step', 'kind'] as const;

/**
 * Headings of the dated sections that commands append to a body and that gates, `brain close`
 * and the timeline read: step reports and verifications (SPEC-0011), Changed and Verified
 * (SPEC-0004, SPEC-0016), Stopped, Handed off, Triaged, Done, Accepted and Duplicate (REQ-326),
 * Rendered (SPEC-0020, REQ-357), Retro (SPEC-0021, REQ-379) and Import (SPEC-0023, REQ-431).
 */
export const TRAIL_HEADINGS = [
  'Step report',
  'Verification',
  'Changed',
  'Verified',
  'Stopped',
  'Handed off',
  'Triaged',
  'Done',
  'Accepted',
  'Duplicate',
  'Rendered',
  'Retro',
  'Import',
] as const;

// Wider than the readers (any case, up to three spaces of indent, spaces or tabs), so nothing a
// reader takes for a trail section can slip past as ordinary text.
const TRAIL_HEADING_RE = new RegExp(
  `^[ \\t]{0,3}##[ \\t]+(?:${TRAIL_HEADINGS.join('|')})[ \\t]+\\d{4}-\\d{2}-\\d{2}`,
  'i',
);

/**
 * The dated trail sections of a body, each from its heading to the next `## ` heading, in order
 * and with trailing spaces trimmed (REQ-326).
 */
export function trailSections(body: string): string[] {
  const out: string[] = [];
  let current: string[] | undefined;
  const close = (): void => {
    if (current !== undefined) out.push(current.join('\n').trim());
    current = undefined;
  };
  for (const line of body.replace(/\r\n?/g, '\n').split('\n')) {
    const trail = TRAIL_HEADING_RE.test(line);
    if (trail || line.startsWith('## ')) close();
    if (trail) current = [];
    current?.push(line.trimEnd());
  }
  close();
  return out;
}

/**
 * Refuse a body whose trail sections differ from the stored ones (REQ-326): a form may not add,
 * remove or change a Step report, a Verification or any other dated section a command writes.
 * For a new record `before` is empty, so a body may hold no trail section at all.
 */
export function requireSameTrail(id: string, before: string, after: string): void {
  const was = trailSections(before);
  const now = trailSections(after);
  if (was.length === now.length && was.every((text, i) => text === now[i])) return;
  throw new InputError(
    `${id}: the dated sections (${TRAIL_HEADINGS.join(', ')}) are written by their commands, not by the form; ` +
      'leave them as they are and put new notes under a heading of your own',
  );
}

function guardedChange(
  ledger: Ledger,
  record: LedgerRecord,
  merged: Record<string, unknown>,
): string | undefined {
  if (record.data.type !== 'work_item') return undefined;
  const old = record.data;
  if (STARTED_DONE_TEST.has(old.status) && merged.done_test !== old.done_test) {
    return `the done test of ${record.id} cannot change while it is ${old.status}`;
  }
  if (STARTED_OPEN.has(old.status)) {
    for (const key of STEP_SHAPE_FIELDS) {
      if (merged[key] !== old[key]) {
        return `the ${key} of ${record.id} cannot change while it is ${old.status}`;
      }
    }
  }
  if (old.kind === 'project' && merged.kind !== 'project') {
    const started = ledger.records.find(
      (r) =>
        r.data.type === 'work_item' &&
        r.data.parent === record.id &&
        STARTED_OPEN.has(r.data.status),
    );
    if (started !== undefined) {
      return `${record.id} has a started step (${started.id}), so it stays a project`;
    }
  }
  const rank = (v: unknown): number => (RISK_CLASSES as readonly unknown[]).indexOf(v);
  if (rank(merged.risk_class) < rank(old.risk_class)) {
    return `the risk class of ${record.id} cannot be lowered from ${old.risk_class} here`;
  }
  return undefined;
}

/**
 * Edit a spec, fact, surface, decision or work item from a form (REQ-308). Refuses, writing
 * nothing, a missing or broken record, another type, a stale `base`, a key outside
 * `EDIT_FIELDS`, a closed record, a change `brain guard` lists, a fact's claim, a schema problem
 * or a new gate problem on the record. Never changes status.
 */
export async function updateRecord(
  root: string,
  id: string,
  input: UpdateInput,
  options: OperationOptions = {},
): Promise<UpdateResult> {
  const today = options.today ?? todayIso();
  const ledger = await loadLedger(root);
  requireConfig(ledger);
  const record = findRecord(ledger, id);
  if (!record) {
    const invalid = ledger.invalidIds.includes(id);
    throw new GateError(
      invalid ? `${id} has schema errors; fix its file first` : `${id} not found`,
      invalid ? ledger.loadIssues.filter((i) => i.id === id) : [],
    );
  }
  if (!isEditType(record.type)) {
    throw new GateError(`a ${record.type} is changed with its own command, not the edit form`);
  }
  await requireBase(root, id, input.base);
  const fields = cleanEditFields(record.type, 'edit', input.fields ?? {});
  const blocker = editBlocker(record);
  if (blocker !== undefined) throw new GateError(blocker);
  const merged: Record<string, unknown> = { ...record.data };
  for (const [key, value] of Object.entries(fields)) {
    if (value === null) Reflect.deleteProperty(merged, key);
    else merged[key] = value;
  }
  const guarded = guardedChange(ledger, record, merged);
  if (guarded !== undefined) throw new GateError(`${guarded}; a person changes it in the file`);
  const body = input.body === undefined ? record.body : cleanBody(input.body);
  requireSameTrail(id, record.body, body);
  const unchanged =
    stringifyRecord(merged, body) === stringifyRecord({ ...record.data }, record.body);
  const file = recordFile(record.type, id);
  if (unchanged) {
    return { id, file, path: join(root, file), data: record.data, caused: [], unchanged: true };
  }
  const data = validateOrThrow({ ...merged, updated: today }, id);
  const blocking = gateChange(ledger, data, body);
  if (blocking.length > 0) throw new GateError(`refused to save ${id}`, blocking);
  const caused = newIssues(
    checkLedger(ledger, today),
    checkLedger(withRecord(ledger, data, body), today),
  ).filter((issue) => issue.id !== id);
  await saveRecord(root, data, body);
  return { id, file, path: join(root, file), data, caused, unchanged: false };
}
