/**
 * Local interaction signals (SPEC-0027, draft): a small append-only JSONL file beside the ledger
 * folder that records zero-hit searches, record opens, fact flags and gate refusals (REQ-490).
 *
 * The file is `<folder that holds the ledger>/.brain/signals.jsonl`, gitignored and never inside
 * the ledger. Recording is off when `BRAIN_NO_SIGNALS=1`, never throws and never changes what a
 * command answers. Query and note text is redacted and cut before it is written, and it is data
 * wherever it is read back. Nothing here writes a record or touches a file under the ledger.
 */
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { addDays } from './agenda.js';
import { checkFreshness } from './freshness.js';
import { checkLedger, renderRootOf } from './gates.js';
import { parseId } from './ids.js';
import { oneLine } from './operations.js';
import { isIsoDate } from './schemas.js';
import { CONFIG_FILE, PROPOSAL_NAME_RE, PROPOSALS_ARCHIVE_FOLDER, type Ledger } from './store.js';

/** The folder beside the ledger that holds local, uncommitted state. */
export const SIGNALS_DIR = '.brain';
export const SIGNALS_FILE = 'signals.jsonl';
/** Each write keeps at most this many lines (REQ-490). */
export const SIGNALS_MAX_LINES = 10_000;
/** Each write drops lines older than this many days (REQ-490). */
export const SIGNALS_MAX_DAYS = 90;
/** The window `brain signals`, the digest and the summary count over. */
export const SIGNALS_SUMMARY_DAYS = 14;
export const SIGNAL_QUERY_MAX_CHARS = 64;
export const SIGNAL_NOTE_MAX_CHARS = 120;
/** A zero-hit query shorter than this is not recorded. */
export const SIGNAL_QUERY_MIN_CHARS = 3;
/** Typing: an earlier zero-hit query this recent, a strict prefix of the new one, is replaced. */
export const SIGNAL_TYPING_MS = 60_000;

export const SIGNAL_KINDS = ['search_zero', 'record_open', 'fact_flag', 'gate_refusal'] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];
export const SIGNAL_SURFACES = ['cli', 'app', 'mcp'] as const;
export type SignalSurface = (typeof SIGNAL_SURFACES)[number];
export const FLAG_REASONS = ['outdated', 'contradicted', 'unclear', 'missing_source'] as const;
export type FlagReason = (typeof FLAG_REASONS)[number];
/** The gates a refusal is recorded for; schema, link and other problems are not. */
export const SIGNAL_GATES = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7'] as const;
export type SignalGate = (typeof SIGNAL_GATES)[number];

interface SignalBase {
  ts: string;
  source: SignalSurface;
}
export interface SearchZeroSignal extends SignalBase {
  kind: 'search_zero';
  query: string;
}
export interface RecordOpenSignal extends SignalBase {
  kind: 'record_open';
  id: string;
  stale: boolean;
  out_of_sync: boolean;
}
export interface FactFlagSignal extends SignalBase {
  kind: 'fact_flag';
  id: string;
  reason_code: FlagReason;
  note?: string;
}
export interface GateRefusalSignal extends SignalBase {
  kind: 'gate_refusal';
  gate: SignalGate;
  record_type?: string;
  id?: string;
}
export type Signal = SearchZeroSignal | RecordOpenSignal | FactFlagSignal | GateRefusalSignal;

/** What a caller hands `recordSignal`: an event without its timestamp. */
export type SignalInput =
  | Omit<SearchZeroSignal, 'ts'>
  | Omit<RecordOpenSignal, 'ts'>
  | Omit<FactFlagSignal, 'ts'>
  | Omit<GateRefusalSignal, 'ts'>;

export interface SignalOptions {
  /** The environment the command runs with; the process environment is always checked too. */
  env?: Record<string, string | undefined>;
  /** Today as overridden by `--today` or `BRAIN_TODAY`; the event is stamped at its midnight. */
  today?: string;
  /** The clock, for tests. */
  now?: Date;
}

/** `<folder that holds the ledger>/.brain/signals.jsonl` (decision 1). */
export function signalsPath(ledgerRoot: string): string {
  return join(renderRootOf(ledgerRoot), SIGNALS_DIR, SIGNALS_FILE);
}

/** False when `BRAIN_NO_SIGNALS` is `1` in `env` or in the process environment (decision 2). */
export function signalsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.BRAIN_NO_SIGNALS !== '1' && process.env.BRAIN_NO_SIGNALS !== '1';
}

// ---------- redaction (REQ-490) ----------

const SECRET_PATTERNS: readonly RegExp[] = [
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{8,}/,
  /\bgithub_pat_[A-Za-z0-9_]{8,}/,
  /\bsk-[A-Za-z0-9_-]{8,}/,
  /\bxox[abposr]-[A-Za-z0-9-]{8,}/,
  /\bAKIA[0-9A-Z]{12,}/,
  /\bBearer\s+\S{8,}/i,
  /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\./,
  /-----BEGIN [A-Z ]*PRIVATE KEY/,
  /\b(?:password|passwd|token|secret|api[_-]?key)\s*[:=]\s*\S+/i,
  // A long run of key characters with both letters and digits (a hyphenated phrase is not one).
  /(?=[A-Za-z0-9+/_=]*\d)(?=[A-Za-z0-9+/_=]*[A-Za-z])[A-Za-z0-9+/_=]{32,}/,
  /[^\s@]+@[^\s@]+\.[^\s@]+/,
];

/** True when text looks like a secret or an email address, so it must not be written. */
export function looksSecret(text: string): boolean {
  return SECRET_PATTERNS.some((re) => re.test(text));
}

/** One line, at most `max` characters, no control characters. */
function clean(text: string, max: number): string {
  return oneLine(text).replace(/\s+/g, ' ').slice(0, max).trim();
}

/** The normalized form of a query: NFKC, lowercase, one line, spaces collapsed. */
export function normalizeQuery(query: string): string {
  return oneLine(query.normalize('NFKC').toLowerCase()).replace(/\s+/g, ' ').trim();
}

/** Letters and digits of a normalized query joined by single hyphens, at most 48 characters. */
export function querySlug(query: string): string {
  const words = normalizeQuery(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  let slug = '';
  for (const word of words) {
    const next = slug === '' ? word : `${slug}-${word}`;
    if (next.length > 48) break;
    slug = next;
  }
  return slug === '' ? (words[0] ?? '').slice(0, 48) : slug;
}

/** The event as it will be written, or undefined when it must not be written at all. */
export function sanitizeSignal(input: SignalInput, ts: string): Signal | undefined {
  if (!(SIGNAL_SURFACES as readonly string[]).includes(input.source)) return undefined;
  switch (input.kind) {
    case 'search_zero': {
      const query = clean(input.query, SIGNAL_QUERY_MAX_CHARS);
      if (query.length < SIGNAL_QUERY_MIN_CHARS || looksSecret(input.query)) return undefined;
      return { ts, kind: 'search_zero', source: input.source, query };
    }
    case 'record_open':
      if (parseId(input.id) === undefined) return undefined;
      return {
        ts,
        kind: 'record_open',
        source: input.source,
        id: input.id,
        stale: input.stale,
        out_of_sync: input.out_of_sync,
      };
    case 'fact_flag': {
      if (parseId(input.id) === undefined) return undefined;
      if (!(FLAG_REASONS as readonly string[]).includes(input.reason_code)) return undefined;
      const note =
        input.note === undefined || looksSecret(input.note)
          ? ''
          : clean(input.note, SIGNAL_NOTE_MAX_CHARS);
      return {
        ts,
        kind: 'fact_flag',
        source: input.source,
        id: input.id,
        reason_code: input.reason_code,
        ...(note !== '' ? { note } : {}),
      };
    }
    case 'gate_refusal':
      if (!(SIGNAL_GATES as readonly string[]).includes(input.gate)) return undefined;
      return {
        ts,
        kind: 'gate_refusal',
        source: input.source,
        gate: input.gate,
        ...(input.record_type !== undefined ? { record_type: clean(input.record_type, 20) } : {}),
        ...(input.id !== undefined && parseId(input.id) !== undefined ? { id: input.id } : {}),
      };
    default:
      return undefined;
  }
}

/** Parse one line of the file; undefined for anything that is not a known event. */
export function parseSignal(line: string): Signal | undefined {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v.ts !== 'string' || !isIsoDate(v.ts.slice(0, 10))) return undefined;
  if (typeof v.kind !== 'string' || typeof v.source !== 'string') return undefined;
  const base = { kind: v.kind, source: v.source } as Record<string, unknown>;
  for (const key of ['query', 'id', 'reason_code', 'note', 'gate', 'record_type']) {
    if (typeof v[key] === 'string') base[key] = v[key];
  }
  for (const key of ['stale', 'out_of_sync']) {
    if (typeof v[key] === 'boolean') base[key] = v[key];
  }
  if (v.kind === 'record_open' && (base.stale === undefined || base.out_of_sync === undefined)) {
    return undefined;
  }
  if (v.kind === 'search_zero' && typeof base.query !== 'string') return undefined;
  return sanitizeSignal(base as unknown as SignalInput, v.ts);
}

// ---------- the file ----------

/** True when `path` does not exist, or is a plain file or folder (never a symlink). */
async function plainOrAbsent(path: string, dir: boolean): Promise<boolean> {
  try {
    const stats = await lstat(path);
    if (stats.isSymbolicLink()) return false;
    return dir ? stats.isDirectory() : stats.isFile();
  } catch {
    return true;
  }
}

async function readLines(path: string): Promise<string[]> {
  try {
    return (await readFile(path, 'utf8')).split('\n').filter((l) => l.trim() !== '');
  } catch {
    return [];
  }
}

/** Every event in the file, oldest first. A missing file or a bad line gives nothing for it. */
export async function readSignals(ledgerRoot: string): Promise<Signal[]> {
  const path = signalsPath(ledgerRoot);
  if (!(await plainOrAbsent(path, false))) return [];
  return (await readLines(path)).flatMap((line) => {
    const signal = parseSignal(line);
    return signal ? [signal] : [];
  });
}

/** Delete the signal file. Returns whether there was one. */
export async function clearSignals(ledgerRoot: string): Promise<boolean> {
  const path = signalsPath(ledgerRoot);
  try {
    const stats = await lstat(path);
    if (stats.isDirectory()) return false;
  } catch {
    return false;
  }
  await rm(path, { force: true });
  return true;
}

function timestamp(options: SignalOptions): string {
  if (options.today !== undefined && isIsoDate(options.today)) {
    return `${options.today}T00:00:00.000Z`;
  }
  return (options.now ?? new Date()).toISOString();
}

/** A zero-hit query that the new one continues or backs up from, recorded while typing. */
function isTyping(previous: Signal, next: SearchZeroSignal): boolean {
  if (previous.kind !== 'search_zero' || previous.source !== next.source) return false;
  const gap = Date.parse(next.ts) - Date.parse(previous.ts);
  if (!(gap >= 0 && gap <= SIGNAL_TYPING_MS)) return false;
  const a = normalizeQuery(previous.query);
  const b = normalizeQuery(next.query);
  return a !== b && (b.startsWith(a) || a.startsWith(b));
}

/**
 * Append one event (REQ-490): sanitized, pruned to `SIGNALS_MAX_LINES` and `SIGNALS_MAX_DAYS`,
 * written through a temporary file and a rename. Returns whether it was written. Never throws:
 * recording must not change what a command answers (decision 3).
 */
export async function recordSignal(
  ledgerRoot: string,
  input: SignalInput,
  options: SignalOptions = {},
): Promise<boolean> {
  try {
    if (!signalsEnabled(options.env ?? process.env)) return false;
    // Only beside a real ledger: no config.yaml, no signal (lstat throws when it is missing).
    if (!(await lstat(join(ledgerRoot, CONFIG_FILE))).isFile()) return false;
    const ts = timestamp(options);
    const signal = sanitizeSignal(input, ts);
    if (signal === undefined) return false;
    const path = signalsPath(ledgerRoot);
    const dir = join(renderRootOf(ledgerRoot), SIGNALS_DIR);
    if (!(await plainOrAbsent(dir, true)) || !(await plainOrAbsent(path, false))) return false;
    await mkdir(dir, { recursive: true });
    const cutoff = addDays(ts.slice(0, 10), -SIGNALS_MAX_DAYS);
    let kept = (await readLines(path)).flatMap((line) => {
      const s = parseSignal(line);
      return s && s.ts.slice(0, 10) >= cutoff ? [s] : [];
    });
    if (signal.kind === 'search_zero') {
      kept = kept.filter((s) => !isTyping(s, signal));
    }
    kept.push(signal);
    const lines = kept.slice(-SIGNALS_MAX_LINES).map((s) => JSON.stringify(s));
    const temp = `${path}.${String(process.pid)}.tmp`;
    await writeFile(temp, `${lines.join('\n')}\n`, { encoding: 'utf8', mode: 0o600 });
    await rename(temp, path);
    return true;
  } catch {
    return false;
  }
}

/** Whether a record is stale (a `fresh` warning) or out of sync (G6 or G7) today. */
export function recordState(
  ledger: Ledger,
  id: string,
  today: string,
): { stale: boolean; out_of_sync: boolean } {
  const record = ledger.records.find((r) => r.id === id);
  if (record === undefined || (record.type !== 'fact' && record.type !== 'surface')) {
    return { stale: false, out_of_sync: false };
  }
  return {
    stale: checkFreshness(ledger, today).some((i) => i.id === id),
    out_of_sync: checkLedger(ledger, today).some(
      (i) => i.id === id && (i.gate === 'G6' || i.gate === 'G7'),
    ),
  };
}

/** The gate refusal events for an error's issues: one per distinct gate G1 to G7, first issue. */
export function refusalSignals(
  issues: readonly { gate: string; id?: string }[],
  source: SignalSurface,
): Omit<GateRefusalSignal, 'ts'>[] {
  const seen = new Set<string>();
  const out: Omit<GateRefusalSignal, 'ts'>[] = [];
  for (const issue of issues) {
    if (!(SIGNAL_GATES as readonly string[]).includes(issue.gate) || seen.has(issue.gate)) continue;
    seen.add(issue.gate);
    const type = issue.id !== undefined ? parseId(issue.id)?.type : undefined;
    out.push({
      kind: 'gate_refusal',
      source,
      gate: issue.gate as SignalGate,
      ...(type !== undefined ? { record_type: type } : {}),
      ...(issue.id !== undefined && type !== undefined ? { id: issue.id } : {}),
    });
  }
  return out;
}

// ---------- the summary (REQ-493, REQ-496) ----------

export interface SignalSummary {
  from: string;
  to: string;
  /** Events in the window. */
  events: number;
  zeroHit: { count: number; queries: { query: string; count: number }[] };
  staleOpens: { count: number; records: { id: string; count: number }[] };
  flags: { count: number; records: { id: string; count: number; reasons: string[] }[] };
  gateRefusals: { count: number; byGate: Record<string, number> };
}

function counted<T extends string>(values: readonly T[]): { key: T; count: number }[] {
  const map = new Map<T, number>();
  for (const v of values) map.set(v, (map.get(v) ?? 0) + 1);
  return [...map]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

/** The events dated from `today - days + 1` to `today`, both included. */
export function signalsInWindow(events: readonly Signal[], from: string, to: string): Signal[] {
  return events.filter((e) => {
    const day = e.ts.slice(0, 10);
    return day >= from && day <= to;
  });
}

/** Counts for the last `days` days to today (default 14). Pure. */
export function summarizeSignals(
  events: readonly Signal[],
  today: string,
  options: { days?: number } = {},
): SignalSummary {
  const days = options.days ?? SIGNALS_SUMMARY_DAYS;
  const from = addDays(today, -(days - 1));
  const inside = signalsInWindow(events, from, today);
  const zero = inside.flatMap((e) => (e.kind === 'search_zero' ? [normalizeQuery(e.query)] : []));
  const opens = inside.flatMap((e) =>
    e.kind === 'record_open' && (e.stale || e.out_of_sync) ? [e.id] : [],
  );
  const flags = inside.filter((e): e is FactFlagSignal => e.kind === 'fact_flag');
  const gates = inside.flatMap((e) => (e.kind === 'gate_refusal' ? [e.gate] : []));
  const byGate: Record<string, number> = {};
  for (const g of SIGNAL_GATES) {
    const n = gates.filter((x) => x === g).length;
    if (n > 0) byGate[g] = n;
  }
  return {
    from,
    to: today,
    events: inside.length,
    zeroHit: {
      count: zero.length,
      queries: counted(zero).map(({ key, count }) => ({ query: key, count })),
    },
    staleOpens: {
      count: opens.length,
      records: counted(opens).map(({ key, count }) => ({ id: key, count })),
    },
    flags: {
      count: flags.length,
      records: counted(flags.map((f) => f.id)).map(({ key, count }) => ({
        id: key,
        count,
        reasons: [
          ...new Set(flags.filter((f) => f.id === key).map((f) => f.reason_code as string)),
        ].sort(),
      })),
    },
    gateRefusals: { count: gates.length, byGate },
  };
}

/** True when a summary has nothing to show. */
export function summaryIsEmpty(summary: SignalSummary): boolean {
  return (
    summary.zeroHit.count +
      summary.staleOpens.count +
      summary.flags.count +
      summary.gateRefusals.count ===
    0
  );
}

// ---------- the rejected proposal archive (REQ-494) ----------

/** One rejected proposal in `proposals/archive/`. */
export interface Rejection {
  /** The archived file name without .md, such as FACT-0001-2. */
  name: string;
  /** The record id the proposal targeted. */
  target: string;
  /** The `# on:` date of the rejection. */
  on: string;
}

/**
 * The proposals archived as rejected, read from the comment lines `markArchived` writes after the
 * opening `---` (`# outcome: rejected`, `# on: <date>`). Reads only; a missing folder gives none.
 */
export async function readRejections(ledgerRoot: string): Promise<Rejection[]> {
  const dir = join(ledgerRoot, PROPOSALS_ARCHIVE_FOLDER);
  if (!(await plainOrAbsent(dir, true))) return [];
  let names: string[];
  try {
    names = (await readdir(dir, { withFileTypes: true }))
      .filter((e) => e.isFile())
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
  const out: Rejection[] = [];
  for (const file of names) {
    const target = PROPOSAL_NAME_RE.exec(file)?.[1];
    if (target === undefined) continue;
    const lines = (await readLines(join(dir, file))).map((l) => l.replace(/\r$/, ''));
    if (lines[0]?.trimEnd() !== '---') continue;
    const header: string[] = [];
    for (const line of lines.slice(1)) {
      if (!line.startsWith('#')) break;
      header.push(line);
    }
    if (!header.includes('# outcome: rejected')) continue;
    const on = header.find((l) => l.startsWith('# on: '))?.slice('# on: '.length);
    if (on === undefined || !isIsoDate(on)) continue;
    out.push({ name: file.slice(0, -'.md'.length), target, on });
  }
  return out;
}
