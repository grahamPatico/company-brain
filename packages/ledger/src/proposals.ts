/**
 * The proposal inbox (SPEC-0015): list what agents proposed, show what each would change, and let
 * a person approve or reject it. Approve runs the gates on the result first and writes nothing
 * when any of them refuses. Every reviewed proposal moves to proposals/archive/ as a dated trail.
 *
 * Proposal text is untrusted: it is parsed as data, never run, and every view escapes it.
 */
import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, unlink } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { FrontMatterError, parseRecordText } from './frontmatter.js';
import { checkLedger, daysBetween } from './gates.js';
import { parseId } from './ids.js';
import {
  AUTHOR_COMMENT,
  GateError,
  gateChange,
  oneLine,
  stopRecord,
  todayIso,
  type OperationOptions,
  type WriteResult,
} from './operations.js';
import { isRecordType, TYPE_INFO, validateRecordData, type RecordData } from './schemas.js';
import {
  findRecord,
  isFileExistsError,
  LedgerPathError,
  loadLedger,
  PROPOSAL_NAME_RE,
  PROPOSALS_ARCHIVE_FOLDER,
  PROPOSALS_FOLDER,
  recordFile,
  writeLedgerFile,
  writeRecord,
  type Issue,
  type Ledger,
  type LedgerRecord,
} from './store.js';

/** What a proposal would do: add a record, change one, or nothing readable. */
export type ProposalKind = 'new' | 'change' | 'unreadable';

/** One waiting proposal, as the inbox lists it (REQ-230). */
export interface ProposalEntry {
  /** Path relative to the ledger root, such as proposals/WI-0008-1.md. */
  file: string;
  /** The file name without .md, such as WI-0008-1. */
  name: string;
  /** The record id the file name points at. */
  target: string;
  kind: ProposalKind;
  type?: string;
  title?: string;
  /** What the proposal says about who wrote it (REQ-231); `unknown` when it says nothing. */
  author: string;
  /** The proposal's own `updated` date. */
  updated?: string;
  /** Whole days from `updated` to today. */
  ageDays?: number;
  /** `# WARNING:` lines written into the file (REQ-165). */
  warnings: string[];
  /** The record changed after the proposal was written (REQ-233). */
  stale: boolean;
  /** Why the file is unreadable, when it is. */
  reason?: string;
}

/** A work item written in place with status `proposed` (REQ-238). */
export interface ProposedInPlace {
  id: string;
  file: string;
  title: string;
  owner: string;
  kind: string;
  created: string;
  ageDays: number;
}

export interface FieldChange {
  field: string;
  old?: unknown;
  new?: unknown;
}

export interface BodyLine {
  op: ' ' | '+' | '-';
  text: string;
}

export interface BodySummary {
  changed: boolean;
  added: number;
  removed: number;
  /** Headings of sections the proposal adds, such as "Step report 2026-11-30". */
  headings: string[];
  /** The full line by line diff, only when asked for. */
  lines?: BodyLine[];
}

/** What one proposal would change against the record as it is now (REQ-232). */
export interface ProposalDiff {
  entry: ProposalEntry;
  added: FieldChange[];
  removed: FieldChange[];
  changed: FieldChange[];
  /** How many fields are the same, not counting `updated`. */
  same: number;
  body: BodySummary;
  /** A digest of the proposal text and the current record text (REQ-234). */
  digest: string;
}

export interface ReviewResult {
  /** The proposal file before it moved. */
  proposal: string;
  /** Where it was archived, relative to the ledger root. */
  archived: string;
  /** The record file written, if any. */
  written?: string;
  outcome: 'approved' | 'rejected';
  target: string;
}

export interface ApproveOptions extends OperationOptions {
  /** Approve a stale proposal anyway (REQ-233). */
  allowStale?: boolean;
  /** The digest of the diff the person saw; refuse if anything changed since (REQ-234). */
  digest?: string;
}

interface ProposalText {
  entry: ProposalEntry;
  text: string;
  data?: Record<string, unknown>;
  body?: string;
}

/**
 * Turn what a person typed into a proposal file name: `WI-0008-1`, `WI-0008-1.md` or
 * `proposals/WI-0008-1.md`. Anything else, including any path that leaves proposals/, is
 * refused (REQ-240).
 */
export function proposalName(input: string): string {
  let name = input.trim().replace(/\\/g, '/');
  if (name.startsWith('./')) name = name.slice(2);
  if (name.startsWith(`${PROPOSALS_FOLDER}/`)) name = name.slice(PROPOSALS_FOLDER.length + 1);
  if (!name.endsWith('.md')) name = `${name}.md`;
  const match = PROPOSAL_NAME_RE.exec(name);
  if (!match?.[1] || !parseId(match[1])) {
    throw new GateError(
      `${oneLine(input).slice(0, 80)} is not a proposal in ${PROPOSALS_FOLDER}/; give a name such as WI-0008-1`,
    );
  }
  return name.slice(0, -'.md'.length);
}

/** True when `name` looks like a proposal file name such as WI-0008-1 (no folder, no .md). */
export function isProposalName(name: string): boolean {
  const match = PROPOSAL_NAME_RE.exec(`${name}.md`);
  return match?.[1] !== undefined && parseId(match[1]) !== undefined;
}

/** The comment lines at the top of the front matter, such as `# proposed-by:` and `# WARNING:`. */
function headerComments(text: string): string[] {
  const lines = text
    .replace(/^\uFEFF/u, '')
    .replace(/\r\n/g, '\n')
    .split('\n');
  if (lines[0]?.trimEnd() !== '---') return [];
  const out: string[] = [];
  for (const line of lines.slice(1)) {
    if (line.trimEnd() === '---') break;
    if (line.startsWith('#')) out.push(line);
  }
  return out;
}

function commentValue(comments: string[], prefix: string): string[] {
  return comments
    .filter((line) => line.startsWith(prefix))
    .map((line) => oneLine(line.slice(prefix.length)));
}

async function readProposal(ledger: Ledger, name: string, today: string): Promise<ProposalText> {
  const fileName = `${name}.md`;
  const file = posix.join(PROPOSALS_FOLDER, fileName);
  const target = PROPOSAL_NAME_RE.exec(fileName)?.[1] ?? name;
  let text: string;
  try {
    text = await readFile(join(ledger.root, PROPOSALS_FOLDER, fileName), 'utf8');
  } catch {
    throw new GateError(`${file} not found; run "brain proposals" to see what is waiting`);
  }
  const comments = headerComments(text);
  const said = commentValue(comments, AUTHOR_COMMENT.trimEnd())[0];
  const author = said !== undefined && said.length > 0 ? said : 'unknown';
  const warnings = commentValue(comments, '# WARNING:');
  const base = { file, name, target, author, warnings, stale: false };
  const unreadable = (reason: string): ProposalText => ({
    entry: { ...base, kind: 'unreadable', reason },
    text,
  });
  let parsed: { data: unknown; body: string };
  try {
    parsed = parseRecordText(text);
  } catch (error) {
    if (!(error instanceof FrontMatterError)) throw error;
    return unreadable(error.message);
  }
  const data = parsed.data as Record<string, unknown>;
  if (data.id !== target) {
    return unreadable(
      `its id ${oneLine(String(data.id))} does not match the file name ${fileName}`,
    );
  }
  const updated = typeof data.updated === 'string' ? data.updated : undefined;
  const record = findRecord(ledger, target);
  const stale =
    record !== undefined && updated !== undefined && record.data.updated.localeCompare(updated) > 0;
  const entry: ProposalEntry = {
    ...base,
    kind: record ? 'change' : 'new',
    ...(typeof data.type === 'string' ? { type: data.type } : {}),
    ...(typeof data.title === 'string' ? { title: oneLine(data.title) } : {}),
    ...(updated !== undefined ? { updated } : {}),
    ...(updated !== undefined ? { ageDays: Math.max(0, daysBetween(updated, today)) } : {}),
    stale,
  };
  return { entry, text, data, body: parsed.body };
}

async function waitingNames(ledger: Ledger): Promise<string[]> {
  const dir = join(ledger.root, PROPOSALS_FOLDER);
  try {
    const stats = await lstat(dir);
    if (stats.isSymbolicLink() || !stats.isDirectory()) return [];
  } catch {
    return [];
  }
  const entries = await readdir(dir, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && e.name.endsWith('.md') && e.name.toLowerCase() !== 'readme.md')
    .map((e) => e.name.slice(0, -'.md'.length))
    .sort();
}

/**
 * Every Markdown file directly inside proposals/, oldest first (REQ-230). Never reads
 * proposals/archive/. A file whose name is not `<ID>-<n>.md` is listed as unreadable. Writes
 * nothing.
 */
export async function listProposals(ledger: Ledger, today: string): Promise<ProposalEntry[]> {
  const entries: ProposalEntry[] = [];
  for (const name of await waitingNames(ledger)) {
    if (!isProposalName(name)) {
      entries.push({
        file: posix.join(PROPOSALS_FOLDER, `${name}.md`),
        name,
        target: '',
        kind: 'unreadable',
        author: 'unknown',
        warnings: [],
        stale: false,
        reason: 'the file name is not <ID>-<n>.md',
      });
      continue;
    }
    entries.push((await readProposal(ledger, name, today)).entry);
  }
  return entries.sort(
    (a, b) => (a.updated ?? '').localeCompare(b.updated ?? '') || a.name.localeCompare(b.name),
  );
}

/** Work items written in place with status `proposed`, oldest first (REQ-238). */
export function listProposedInPlace(ledger: Ledger, today: string): ProposedInPlace[] {
  return ledger.records
    .filter((r) => r.type === 'work_item' && r.data.status === 'proposed')
    .map((r) => {
      const data = r.data as RecordData & { kind?: string };
      return {
        id: r.id,
        file: r.file,
        title: r.data.title,
        owner: r.data.owner,
        kind: data.kind ?? '',
        created: r.data.created,
        ageDays: Math.max(0, daysBetween(r.data.created, today)),
      };
    })
    .sort((a, b) => a.created.localeCompare(b.created) || a.id.localeCompare(b.id));
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The longest common subsequence line diff, with a plain fallback for very large bodies. */
export function lineDiff(before: string, after: string): BodyLine[] {
  const a = before.trimEnd() === '' ? [] : before.trimEnd().split('\n');
  const b = after.trimEnd() === '' ? [] : after.trimEnd().split('\n');
  if (a.length * b.length > 4_000_000) {
    return [
      ...a.map((text) => ({ op: '-' as const, text })),
      ...b.map((text) => ({ op: '+' as const, text })),
    ];
  }
  const rows = a.length + 1;
  const cols = b.length + 1;
  const table = new Uint32Array(rows * cols);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * cols + j] =
        a[i] === b[j]
          ? (table[(i + 1) * cols + j + 1] ?? 0) + 1
          : Math.max(table[(i + 1) * cols + j] ?? 0, table[i * cols + j + 1] ?? 0);
    }
  }
  const out: BodyLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ op: ' ', text: a[i] ?? '' });
      i += 1;
      j += 1;
    } else if ((table[(i + 1) * cols + j] ?? 0) >= (table[i * cols + j + 1] ?? 0)) {
      out.push({ op: '-', text: a[i] ?? '' });
      i += 1;
    } else {
      out.push({ op: '+', text: b[j] ?? '' });
      j += 1;
    }
  }
  for (; i < a.length; i += 1) out.push({ op: '-', text: a[i] ?? '' });
  for (; j < b.length; j += 1) out.push({ op: '+', text: b[j] ?? '' });
  return out;
}

function summarizeBody(before: string, after: string, full: boolean): BodySummary {
  const lines = lineDiff(before, after);
  const added = lines.filter((l) => l.op === '+');
  const removed = lines.filter((l) => l.op === '-');
  const headings = added
    .map((l) => /^ {0,3}#{1,6}[ \t]+(\S.*)$/.exec(l.text)?.[1]?.trim())
    .filter((h): h is string => h !== undefined && h.length > 0)
    .map((h) => oneLine(h));
  return {
    changed: added.length + removed.length > 0,
    added: added.length,
    removed: removed.length,
    headings,
    ...(full ? { lines } : {}),
  };
}

async function recordText(ledger: Ledger, record: LedgerRecord | undefined): Promise<string> {
  if (!record) return '';
  try {
    return await readFile(join(ledger.root, record.file), 'utf8');
  } catch {
    return '';
  }
}

function digestOf(proposalText: string, currentText: string): string {
  return createHash('sha256')
    .update(proposalText)
    .update('\u0000')
    .update(currentText)
    .digest('hex');
}

/** The front matter a proposal would leave in place, before the ledger sets `updated`. */
function resultFields(read: ProposalText): Record<string, unknown> {
  const data = { ...(read.data ?? {}) };
  if (read.entry.kind === 'new' && isRecordType(data.type)) {
    // A new record starts at its type's default status, never approved, accepted or done.
    data.status = TYPE_INFO[data.type].defaultStatus;
  }
  return data;
}

function compareFields(
  current: Record<string, unknown>,
  next: Record<string, unknown>,
): Pick<ProposalDiff, 'added' | 'removed' | 'changed' | 'same'> {
  const added: FieldChange[] = [];
  const removed: FieldChange[] = [];
  const changed: FieldChange[] = [];
  let same = 0;
  const keys = [...new Set([...Object.keys(current), ...Object.keys(next)])].filter(
    (k) => k !== 'updated',
  );
  for (const field of keys) {
    const has = Object.hasOwn(current, field) && current[field] !== undefined;
    const will = Object.hasOwn(next, field) && next[field] !== undefined;
    if (!has && will) added.push({ field, new: next[field] });
    else if (has && !will) removed.push({ field, old: current[field] });
    else if (has && will) {
      if (sameValue(current[field], next[field])) same += 1;
      else changed.push({ field, old: current[field], new: next[field] });
    }
  }
  return { added, removed, changed, same };
}

async function diffRead(ledger: Ledger, read: ProposalText, full: boolean): Promise<ProposalDiff> {
  const record = findRecord(ledger, read.entry.target);
  const current = await recordText(ledger, record);
  const digest = digestOf(read.text, current);
  if (read.entry.kind === 'unreadable') {
    return {
      entry: read.entry,
      added: [],
      removed: [],
      changed: [],
      same: 0,
      body: { changed: false, added: 0, removed: 0, headings: [] },
      digest,
    };
  }
  const before = record ? (record.data as unknown as Record<string, unknown>) : {};
  return {
    entry: read.entry,
    ...compareFields(before, resultFields(read)),
    body: summarizeBody(record?.body ?? '', read.body ?? '', full),
    digest,
  };
}

/**
 * What one proposal would change, field by field, against the record as it is now, with a body
 * summary and a digest (REQ-232, REQ-233). Writes nothing.
 */
export async function diffProposal(
  ledger: Ledger,
  file: string,
  options: { today?: string; body?: boolean } = {},
): Promise<ProposalDiff> {
  const name = proposalName(file);
  const read = await readProposal(ledger, name, options.today ?? todayIso());
  return diffRead(ledger, read, options.body === true);
}

function requireOwner(ledger: Ledger, by: string): void {
  if (!ledger.config) {
    throw new GateError('the ledger has no valid config.yaml; run "brain init" first');
  }
  if (!ledger.config.owners.some((o) => o.handle === by)) {
    throw new GateError(
      `${oneLine(by).slice(0, 80)} is not an owner in config.yaml; only an owner reviews proposals`,
    );
  }
}

/** Insert comment lines after the opening `---`, or at the very top when there is none. */
function markArchived(text: string, lines: string[]): string {
  const block = lines.join('\n');
  const normalized = text.replace(/^\uFEFF/u, '');
  if (/^---\r?\n/.test(normalized)) return normalized.replace(/^---(\r?\n)/, `---$1${block}$1`);
  return `${block}\n${normalized}`;
}

/**
 * Move a reviewed proposal to proposals/archive/ under the same name, marked with the outcome.
 * The archive file is created only if no file of that name exists (REQ-237).
 */
async function archive(root: string, name: string, text: string, lines: string[]): Promise<string> {
  const archived = posix.join(PROPOSALS_ARCHIVE_FOLDER, `${name}.md`);
  try {
    await writeLedgerFile(root, archived, markArchived(text, lines), 'create');
  } catch (error) {
    if (isFileExistsError(error)) {
      throw new GateError(
        `${archived} already exists; the archive is never overwritten, so ${PROPOSALS_FOLDER}/${name}.md stays waiting`,
      );
    }
    if (error instanceof LedgerPathError) throw new GateError(error.message);
    throw error;
  }
  await unlink(join(root, PROPOSALS_FOLDER, `${name}.md`));
  return archived;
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

const FIXED_FIELDS = ['id', 'type', 'created'] as const;

/**
 * Approve one proposal (REQ-234, REQ-235). Works the result out in memory, runs the schema and
 * every gate on the ledger as it would be, and refuses with the gate messages, writing nothing,
 * if anything fails. Then writes the record and moves the proposal to the archive.
 */
export async function approveProposal(
  root: string,
  file: string,
  by: string,
  options: ApproveOptions = {},
): Promise<ReviewResult> {
  const today = options.today ?? todayIso();
  const name = proposalName(file);
  const ledger = await loadLedger(root);
  requireOwner(ledger, by);
  const read = await readProposal(ledger, name, today);
  const { entry } = read;
  const refuse = (message: string, issues: Issue[] = []): never => {
    throw new GateError(`refused to approve ${entry.file}: ${message}`, issues);
  };
  if (entry.kind === 'unreadable') {
    refuse(`it is unreadable (${entry.reason ?? 'unknown reason'}); it can only be rejected`);
  }
  const target = entry.target;
  const record = findRecord(ledger, target);
  if (!record && ledger.invalidIds.includes(target)) {
    refuse(`${target} has schema errors; run "brain check" and fix them first`);
  }
  const fields = resultFields(read);
  if (record) {
    const current = record.data as unknown as Record<string, unknown>;
    for (const key of FIXED_FIELDS) {
      if (!sameValue(fields[key], current[key])) refuse(`a proposal may not change ${key}`);
    }
    if (fields.status !== record.data.status) {
      refuse(
        `a proposal may not change the status of ${target} (${record.data.status}); status changes go through brain next, close and stop`,
      );
    }
  } else if (parseId(target)?.type !== fields.type) {
    refuse(`the id ${target} does not belong to a ${String(fields.type)}`);
  }
  if (entry.stale && options.allowStale !== true) {
    refuse(
      `it is stale: ${target} changed on ${record?.data.updated ?? '?'}, after the proposal (${entry.updated ?? '?'}); approving it would put back older values. Read the diff and approve with --stale-ok if that is meant`,
    );
  }
  const diff = await diffRead(ledger, read, false);
  if (options.digest !== undefined && options.digest !== diff.digest) {
    refuse('the proposal or the record changed after the diff was shown; show the diff again');
  }

  const result = validateRecordData({ ...fields, updated: today });
  if (!result.ok) {
    refuse(
      'the result is not a valid record',
      result.issues.map((issue) => ({
        gate: 'schema' as const,
        id: target,
        file: entry.file,
        message: issue.path ? `${issue.path}: ${issue.message}` : issue.message,
      })),
    );
    throw new Error('unreachable');
  }
  const data = result.data;
  const body = read.body ?? '';
  const after = withRecord(ledger, data, body);
  const problems = [
    ...checkLedger(after, today).filter((issue) => issue.id === target),
    ...gateChange(ledger, data, body),
  ];
  const seen = new Set<string>();
  const unique = problems.filter((issue) => {
    const key = `${issue.gate}|${issue.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (unique.length > 0) refuse('a gate failed on the result', unique);

  const nothing =
    diff.added.length + diff.removed.length + diff.changed.length === 0 && !diff.body.changed;
  let written: string | undefined;
  if (!nothing) {
    try {
      written = await writeRecord(root, data, body, record ? 'replace' : 'create');
    } catch (error) {
      if (error instanceof LedgerPathError) throw new GateError(error.message);
      if (isFileExistsError(error)) refuse(`${recordFile(data.type, target)} already exists`);
      throw error;
    }
  }
  let archived: string;
  try {
    archived = await archive(root, name, read.text, [
      '# outcome: approved',
      `# by: ${oneLine(by)}`,
      `# on: ${today}`,
    ]);
  } catch (error) {
    if (written === undefined) throw error;
    const why = error instanceof Error ? error.message : String(error);
    throw new GateError(
      `wrote ${written} but could not move ${entry.file} to ${PROPOSALS_ARCHIVE_FOLDER}/: ${why}. Approving it again archives it, since it now shows no differences`,
    );
  }
  return {
    proposal: entry.file,
    archived,
    ...(written !== undefined ? { written } : {}),
    outcome: 'approved',
    target,
  };
}

/** Reject one proposal with a reason (REQ-236). Changes no record. Works on an unreadable file. */
export async function rejectProposal(
  root: string,
  file: string,
  by: string,
  reason: string,
  options: OperationOptions = {},
): Promise<ReviewResult> {
  const why = oneLine(reason);
  if (why.length === 0) throw new GateError('reject needs a reason');
  const today = options.today ?? todayIso();
  const name = proposalName(file);
  const ledger = await loadLedger(root);
  requireOwner(ledger, by);
  const read = await readProposal(ledger, name, today);
  const archived = await archive(root, name, read.text, [
    '# outcome: rejected',
    `# by: ${oneLine(by)}`,
    `# on: ${today}`,
    `# reason: ${why}`,
  ]);
  return {
    proposal: read.entry.file,
    archived,
    outcome: 'rejected',
    target: read.entry.target,
  };
}

function requireProposedWorkItem(ledger: Ledger, id: string): LedgerRecord {
  const record = findRecord(ledger, id);
  if (record?.type !== 'work_item' || record.data.status !== 'proposed') {
    throw new GateError(`${oneLine(id).slice(0, 40)} is not a work item proposed in place`);
  }
  return record;
}

/**
 * Accept a work item proposed in place (REQ-238): it moves to `ready` after the gates pass on the
 * result, with a dated Accepted section naming who.
 */
export async function acceptProposed(
  root: string,
  id: string,
  by: string,
  options: OperationOptions = {},
): Promise<WriteResult> {
  const today = options.today ?? todayIso();
  const ledger = await loadLedger(root);
  requireOwner(ledger, by);
  const record = requireProposedWorkItem(ledger, id);
  const note = `## Accepted ${today}\n\nAccepted by ${oneLine(by)} from the proposal inbox; it is ready to start.`;
  const body = record.body.trim().length > 0 ? `${record.body.trimEnd()}\n\n${note}` : note;
  const result = validateRecordData({ ...record.data, status: 'ready', updated: today });
  if (!result.ok) {
    throw new GateError(
      `refused to accept ${id}: the result is not a valid record`,
      result.issues.map((issue) => ({
        gate: 'schema' as const,
        id,
        file: record.file,
        message: issue.path ? `${issue.path}: ${issue.message}` : issue.message,
      })),
    );
  }
  const blocking = gateChange(ledger, result.data, body);
  if (blocking.length > 0) throw new GateError(`refused to accept ${id}`, blocking);
  try {
    const file = await writeRecord(root, result.data, body);
    return { id, file, path: join(root, file), data: result.data };
  } catch (error) {
    if (error instanceof LedgerPathError) throw new GateError(error.message);
    throw error;
  }
}

/** Reject a work item proposed in place (REQ-238): it is stopped with the reason. */
export async function rejectProposed(
  root: string,
  id: string,
  by: string,
  reason: string,
  options: OperationOptions = {},
): Promise<WriteResult> {
  const why = oneLine(reason);
  if (why.length === 0) throw new GateError('reject needs a reason');
  const ledger = await loadLedger(root);
  requireOwner(ledger, by);
  requireProposedWorkItem(ledger, id);
  return stopRecord(root, id, `rejected by ${oneLine(by)} in the proposal inbox: ${why}`, options);
}

/** The id of a work item proposed in place that a name refers to, or undefined. */
export function proposedInPlaceId(ledger: Ledger, input: string): string | undefined {
  const id = input.trim();
  const record = findRecord(ledger, id);
  return record?.type === 'work_item' && record.data.status === 'proposed' ? id : undefined;
}
