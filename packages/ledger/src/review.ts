/**
 * `brain review` (SPEC-0017, draft): write one new review record with status prepared from
 * `reviewPage`, then append at most one metrics line a week (REQ-277 to REQ-280).
 *
 * It creates one record through `createRecord`, so the schema and the gates apply as for
 * `brain new`, and it appends through `recordMetrics`. It changes no existing record, creates no
 * decision and never writes the status held.
 */
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';

import { reviewPage, sameWeek, weekStart } from './digest.js';
import { createRecord, GateError, todayIso, type OperationOptions } from './operations.js';
import { metricsHistory, metricsSnapshot, recordMetrics } from './propagation.js';
import { listProposals } from './proposals.js';
import { isIsoDate, type RecordData } from './schemas.js';
import {
  isFileExistsError,
  LedgerPathError,
  loadLedger,
  writeLedgerFile,
  type Ledger,
} from './store.js';

/**
 * Held for the whole of one `brain review` run, from the week check to the metrics append, so two
 * runs started together cannot both pass the check (REQ-278, REQ-279). Created exclusively in the
 * ledger root and removed when the run ends, whether it wrote or refused.
 */
export const REVIEW_LOCK_FILE = '.review.lock';

export interface PrepareReviewInput {
  owner: string;
  successor?: string;
  /** The first day of the window, on or before today. */
  since?: string;
  /** Write a second review in a week that already has one (REQ-278). */
  force?: boolean;
}

export interface PrepareReviewResult {
  id: string;
  /** Path relative to the ledger root. */
  file: string;
  /** The Monday of the week of today. */
  week: string;
  metrics: 'appended' | 'skipped';
  /** The date of the snapshot already in this week, when the append was skipped. */
  metricsDate?: string;
  data: RecordData;
}

/** Review records, of either status, whose date falls in the week of `today` (REQ-278). */
export function reviewsInWeek(ledger: Ledger, today: string): string[] {
  return ledger.records
    .filter((r) => r.data.type === 'review' && sameWeek(r.data.date, today))
    .map((r) => r.id)
    .sort();
}

/**
 * Prepare this week's review page. Refused (nothing written) when a review is already dated in
 * the week of today, unless `force` is set; then a new record takes the next free id and no
 * existing review is touched. After the record is written, today's snapshot is appended to
 * metrics.jsonl unless a snapshot is already dated in this week.
 */
export async function prepareReview(
  root: string,
  input: PrepareReviewInput,
  options: OperationOptions = {},
): Promise<PrepareReviewResult> {
  const today = options.today ?? todayIso();
  if (input.since !== undefined && (!isIsoDate(input.since) || input.since > today)) {
    throw new GateError(`--since must be a date on or before ${today}`);
  }
  // Load first so a missing ledger fails as it does elsewhere, before any file is created.
  await loadLedger(root);
  try {
    await writeLedgerFile(root, REVIEW_LOCK_FILE, `${today}\n`, 'create');
  } catch (error) {
    if (error instanceof LedgerPathError) throw new GateError(error.message);
    if (isFileExistsError(error)) {
      throw new GateError(
        `another "brain review" is running in this ledger (${REVIEW_LOCK_FILE} exists); nothing written. If none is running, delete ${REVIEW_LOCK_FILE} and run it again`,
      );
    }
    throw error;
  }
  try {
    return await prepareLocked(root, input, options, today);
  } finally {
    await unlink(join(root, REVIEW_LOCK_FILE)).catch(() => undefined);
  }
}

async function prepareLocked(
  root: string,
  input: PrepareReviewInput,
  options: OperationOptions,
  today: string,
): Promise<PrepareReviewResult> {
  const ledger = await loadLedger(root);
  const week = weekStart(today);
  const existing = reviewsInWeek(ledger, today);
  if (existing.length > 0 && input.force !== true) {
    throw new GateError(
      `the week of ${week} already has a review: ${existing.join(', ')}; nothing written. Hold that one, or run "brain review --force" to write a second record`,
    );
  }
  const page = reviewPage(
    ledger,
    await listProposals(ledger, today),
    await metricsHistory(root),
    today,
    {
      owner: input.owner,
      ...(input.successor !== undefined ? { successor: input.successor } : {}),
      ...(input.since !== undefined ? { since: input.since } : {}),
    },
  );
  // The ledger sets id, type, created and updated itself.
  const fields = Object.fromEntries(
    Object.entries(page.fields).filter(
      ([key]) => !['id', 'type', 'created', 'updated'].includes(key),
    ),
  );
  const written = await createRecord(
    root,
    { type: 'review', fields, body: page.body },
    { ...options, today },
  );
  // metricsHistory keeps only lines that are plain objects, so reading `date` is safe.
  const found = (await metricsHistory(root)).find(
    (s) => typeof s.date === 'string' && isIsoDate(s.date) && sameWeek(s.date, today),
  );
  const base = { id: written.id, file: written.file, week, data: written.data };
  if (found !== undefined) return { ...base, metrics: 'skipped', metricsDate: found.date };
  await recordMetrics(root, metricsSnapshot(await loadLedger(root), today));
  return { ...base, metrics: 'appended' };
}
