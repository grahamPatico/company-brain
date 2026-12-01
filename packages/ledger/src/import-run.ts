/**
 * `brain import` (SPEC-0023, draft): the writes. The lock, the read of the proposal archive for
 * dedup, and the write of one source item's records through `proposeRecord` (REQ-434, REQ-436).
 *
 * This is the only file of the importer that writes, and it writes only through `proposeRecord`
 * (the path `ledger_propose` uses) plus its own lock file. Nothing here approves, rejects,
 * activates, closes, stops, retires, verifies, renders or publishes anything (REQ-439).
 */
import { readFile, unlink } from 'node:fs/promises';
import { join, posix } from 'node:path';

import { nextId } from './ids.js';
import {
  IMPORT_LOCK_FILE,
  importPlan,
  importSection,
  type ImportArchived,
  type ImportEntry,
  type ImportMark,
  type ImportPlanEntry,
  type ImportUnreadable,
} from './imports.js';
import { gateChange, GateError, proposeRecord } from './operations.js';
import { TYPE_INFO, validateRecordData } from './schemas.js';
import {
  allIds,
  archivedProposalNames,
  findRecord,
  isFileExistsError,
  LedgerPathError,
  loadLedger,
  PROPOSALS_ARCHIVE_FOLDER,
  writeLedgerFile,
  type Issue,
  type Ledger,
} from './store.js';

/**
 * Take the import lock (REQ-436). A second import is refused while the lock exists. Returns the
 * function that lets it go.
 */
export async function acquireImportLock(root: string, today: string): Promise<() => Promise<void>> {
  try {
    await writeLedgerFile(root, IMPORT_LOCK_FILE, `${today}\n`, 'create');
  } catch (error) {
    if (error instanceof LedgerPathError) throw new GateError(error.message);
    if (isFileExistsError(error)) {
      throw new GateError(
        `another "brain import" is running in this ledger (${IMPORT_LOCK_FILE} exists); nothing written. If none is running, delete ${IMPORT_LOCK_FILE} and run it again`,
      );
    }
    throw error;
  }
  return async () => {
    await unlink(join(root, IMPORT_LOCK_FILE)).catch(() => undefined);
  };
}

/**
 * The archived proposals with their outcome line and body, for the plan only (REQ-433). The
 * archive stays a trail: nothing here treats its contents as live records.
 */
export async function readImportArchive(root: string): Promise<ImportArchived[]> {
  const out: ImportArchived[] = [];
  for (const name of await archivedProposalNames(root)) {
    let text: string;
    try {
      text = await readFile(join(root, PROPOSALS_ARCHIVE_FOLDER, name), 'utf8');
    } catch {
      continue;
    }
    const normalized = text.replace(/\r\n?/g, '\n');
    const outcome = /^# outcome: (\S+)$/m.exec(normalized)?.[1] ?? '';
    const lines = normalized.split('\n');
    const close = lines.findIndex((line, i) => i > 0 && line.trimEnd() === '---');
    const body = close > 0 ? lines.slice(close + 1).join('\n') : '';
    out.push({ name: posix.join(PROPOSALS_ARCHIVE_FOLDER, name), outcome, body });
  }
  return out;
}

/** What happened to one entry of a source item. */
export type ImportOutcome = ImportMark | 'refused' | 'waits for facts';

export interface ImportWritten {
  entry: ImportEntry;
  mark: ImportMark;
  /**
   * `refused` when a gate or the schema refused the item; nothing of it was written. `waits for
   * facts` for a new surface held until every candidate fact of its page is approved or rejected.
   */
  outcome: ImportOutcome;
  /** The record, or the id the new or change proposal is for. */
  id?: string;
  /** The file written, or the waiting proposal that holds the key. */
  file?: string;
}

export interface ImportGroupResult {
  entries: ImportWritten[];
  /** Records or proposals whose Import sections cannot be read. */
  unreadable: ImportUnreadable[];
  /** True when the item would write or wrote something (new or changed). */
  writes: boolean;
  /** The reason and the gate issues when a gate or the schema refused the item. */
  refused?: { message: string; issues: Issue[] };
  /** A surface left out because none of its facts can be cited. */
  noCites?: boolean;
  /** A new surface held until every candidate fact of its page is approved or rejected. */
  waitsForFacts?: boolean;
  files: string[];
}

export interface ImportGroupOptions {
  today: string;
  author: string;
  dryRun?: boolean;
}

const WRITES: ReadonlySet<ImportMark> = new Set(['new', 'changed']);
/**
 * The marks of a fact that a person has settled: approved and unchanged since, or rejected. A new
 * surface is proposed only when every candidate fact of its page is settled (REQ-430), so gate G6
 * can pass when a person approves it: approval sets a fact's `updated` to its own day, and a
 * surface verified before that day would be out of sync.
 */
const SETTLED: ReadonlySet<ImportMark> = new Set(['unchanged', 'rejected', 'done']);

function statusOf(entry: ImportEntry): string {
  return TYPE_INFO[entry.type].statuses.includes('proposed')
    ? 'proposed'
    : TYPE_INFO[entry.type].defaultStatus;
}

function refusal(
  entry: ImportEntry,
  id: string,
  file: string,
  issues: { path: string; message: string }[],
): GateError {
  return new GateError(
    `${entry.key} would not be a valid ${entry.type}`,
    issues.map((issue): Issue => ({
      gate: 'schema',
      id,
      file,
      message: issue.path ? `${issue.path}: ${issue.message}` : issue.message,
    })),
  );
}

/**
 * Validate every record of one source item, then write them (REQ-434, REQ-436). The entries are
 * one issue, or a page's facts followed by its surface. A new surface waits until every fact of
 * its page is approved or rejected, then cites the approved ones (REQ-430). A `new` entry goes through `proposeRecord` with no id; a
 * `changed` one goes through `proposeRecord` with the record's id, no field change and the
 * current body plus one new Import section. Every other mark writes nothing. A refusal by the
 * schema or a gate writes nothing of the item and is returned, not thrown.
 */
export async function writeImportGroup(
  root: string,
  entries: readonly ImportEntry[],
  options: ImportGroupOptions,
): Promise<ImportGroupResult> {
  const { today } = options;
  const ledger = await loadLedger(root);
  const plan = importPlan(ledger, await readImportArchive(root), entries);
  const planned = [...plan.entries];
  const surfaceAt = planned.findIndex((p) => p.entry.type === 'surface');
  const surface = surfaceAt >= 0 ? planned[surfaceAt] : undefined;
  const facts = planned.filter((p) => p.entry.type === 'fact');
  let noCites = false;
  let waitsForFacts = false;
  if (surface?.mark === 'new') {
    if (!facts.every((f) => SETTLED.has(f.mark))) {
      // A fact of the page still waits for a person, is new, or changed: the surface waits too,
      // and a rerun proposes it once every fact is approved or rejected (REQ-430).
      waitsForFacts = true;
    } else if (!facts.some((f) => f.mark === 'unchanged')) {
      // Every fact of the page was rejected, so no surface (REQ-430).
      noCites = true;
      planned.splice(surfaceAt, 1);
    }
  }
  const isHeld = (p: ImportPlanEntry): boolean => waitsForFacts && p === surface;
  const writes = planned.some((p) => WRITES.has(p.mark) && !isHeld(p));
  const base: Omit<ImportGroupResult, 'entries' | 'writes'> = {
    unreadable: plan.unreadable,
    files: [],
    ...(noCites ? { noCites } : {}),
    ...(waitsForFacts ? { waitsForFacts } : {}),
  };
  const result = (
    written: Map<ImportPlanEntry, { id: string; file: string }>,
    refused?: GateError,
  ): ImportGroupResult => ({
    ...base,
    writes,
    ...(refused !== undefined
      ? { refused: { message: refused.message, issues: refused.issues } }
      : {}),
    entries: planned.map((p): ImportWritten => {
      const done = written.get(p);
      const id = done?.id ?? p.id;
      const file = done?.file ?? p.proposal;
      return {
        entry: p.entry,
        mark: p.mark,
        outcome: isHeld(p)
          ? 'waits for facts'
          : refused !== undefined && WRITES.has(p.mark)
            ? 'refused'
            : p.mark,
        ...(id !== undefined ? { id } : {}),
        ...(file !== undefined ? { file } : {}),
      };
    }),
  });

  // Validate every record of the item before the first write (REQ-436).
  try {
    validateGroup(
      ledger,
      planned.filter((p) => !isHeld(p)),
      today,
    );
  } catch (error) {
    if (error instanceof GateError) return result(new Map(), error);
    throw error;
  }
  const written = new Map<ImportPlanEntry, { id: string; file: string }>();
  if (options.dryRun === true || !writes) return result(written);

  // Facts first, then the surface that cites them (REQ-430).
  const ordered = [...planned].sort(
    (a, b) => Number(a.entry.type === 'surface') - Number(b.entry.type === 'surface'),
  );
  for (const p of ordered) {
    if (!WRITES.has(p.mark) || isHeld(p)) continue;
    if (p.mark === 'new') {
      const fields =
        p.entry.type === 'surface' ? { ...p.entry.fields, cites: citesOf(facts) } : p.entry.fields;
      const proposed = await proposeRecord(
        root,
        { type: p.entry.type, fields, body: importSection(p.entry, today), author: options.author },
        { today },
      );
      written.set(p, { id: proposed.id, file: proposed.file });
      base.files.push(proposed.file);
      continue;
    }
    const record = p.id !== undefined ? findRecord(ledger, p.id) : undefined;
    if (record === undefined) continue;
    const body = `${record.body.trimEnd()}\n\n${importSection(p.entry, today)}`;
    const proposed = await proposeRecord(
      root,
      { id: record.id, fields: {}, body, author: options.author },
      { today },
    );
    written.set(p, { id: proposed.id, file: proposed.file });
    base.files.push(proposed.file);
  }
  return result(written);
}

/** The ids a new surface cites: the facts of its page a person approved (REQ-430). */
function citesOf(facts: readonly ImportPlanEntry[]): string[] {
  const ids: string[] = [];
  for (const f of facts) {
    if (f.mark !== 'unchanged' || f.id === undefined) continue;
    if (!ids.includes(f.id)) ids.push(f.id);
  }
  return ids;
}

/** Throw a GateError when any record of the item would not be valid or a gate refuses it. */
function validateGroup(ledger: Ledger, planned: readonly ImportPlanEntry[], today: string): void {
  const ids = allIds(ledger);
  const placeholders = new Map<ImportPlanEntry, string>();
  for (const p of planned) {
    if (p.mark !== 'new') continue;
    const id = nextId(p.entry.type, ids);
    ids.push(id);
    placeholders.set(p, id);
  }
  for (const p of planned) {
    if (p.mark === 'new') {
      const id = placeholders.get(p) ?? '';
      let fields = p.entry.fields;
      if (p.entry.type === 'surface') {
        fields = { ...fields, cites: citesOf(planned.filter((f) => f.entry.type === 'fact')) };
      }
      const file = posix.join(TYPE_INFO[p.entry.type].folder, `${id}.md`);
      const checked = validateRecordData({
        ...fields,
        id,
        type: p.entry.type,
        status: statusOf(p.entry),
        created: today,
        updated: today,
      });
      if (!checked.ok) throw refusal(p.entry, id, file, checked.issues);
      if (p.entry.type === 'work_item') {
        const blocking = gateChange(ledger, checked.data, importSection(p.entry, today));
        if (blocking.length > 0) throw new GateError(`a gate refused ${p.entry.key}`, blocking);
      }
      continue;
    }
    if (p.mark !== 'changed' || p.id === undefined) continue;
    const record = findRecord(ledger, p.id);
    if (record === undefined) continue;
    const checked = validateRecordData({ ...record.data, updated: today });
    if (!checked.ok) throw refusal(p.entry, record.id, record.file, checked.issues);
  }
}
