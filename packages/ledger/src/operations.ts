import { join, posix } from 'node:path';
import { stringifyRecord } from './frontmatter.js';
import { checkLedger, formatIssue, isLive, newIssues, resolveOwner, wipCapFor } from './gates.js';
import { nextId, parseId } from './ids.js';
import {
  isRecordType,
  TYPE_INFO,
  validateRecordData,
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
