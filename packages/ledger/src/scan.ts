/**
 * Scan local files for old claims and values of changed facts (SPEC-0020, REQ-349 to REQ-356).
 *
 * Advisory and read only: this module imports no write function. It reads old claims and values
 * from the `Changed` sections of facts, walks one folder without following symbolic links, and
 * reports `file:line` matches. A person decides what each match means.
 */
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { dirname, extname, join, posix, relative, resolve, sep } from 'node:path';
import { renderRootOf } from './gates.js';
import type { Fact, Surface } from './schemas.js';
import { isInside, type Ledger, type LedgerRecord } from './store.js';

/** The file types scan reads unless `--ext` replaces the list (REQ-351). */
export const SCAN_EXTENSIONS = [
  '.md',
  '.mdx',
  '.markdown',
  '.txt',
  '.html',
  '.htm',
  '.csv',
  '.json',
  '.yaml',
  '.yml',
  '.liquid',
  '.rst',
] as const;

/** Folders scan never enters (REQ-351). */
export const SCAN_SKIP_FOLDERS: ReadonlySet<string> = new Set(['.git', 'node_modules']);

/** The scan limits (REQ-352, REQ-353, REQ-349). */
export const SCAN_LIMITS = {
  /** Files read before the scan stops. */
  files: 5_000,
  /** Matches found before the scan stops. */
  matches: 1_000,
  /** Matches kept for one file. */
  perFile: 20,
  /** The largest file read, in bytes. */
  fileBytes: 1024 * 1024,
  /** Bytes looked at for a NUL byte. */
  sniffBytes: 8 * 1024,
  /** The shortest normalised needle used. */
  minNeedle: 4,
} as const;

export type NeedleKind = 'claim' | 'value';

/** One old claim or old value of a current fact. */
export interface Needle {
  fact: string;
  kind: NeedleKind;
  /** The old text, as written on a `Was:` or `Was value:` line. */
  text: string;
  /** The date of the change that replaced it. */
  date: string;
  /** The fact's current claim or current value (`(none)` when it has no value). */
  current: string;
}

export interface SkippedNeedle extends Needle {
  reason: string;
}

export type MatchKind = 'exact' | 'normalised';

/** Lowercase, with each run of spaces and tabs read as one space. */
function collapse(text: string): string {
  return text.toLowerCase().replace(/[ \t]+/g, ' ');
}

/**
 * The normalised form (REQ-350): collapsed, then currency signs and a space after one removed,
 * commas between digits removed and a decimal part of only zeros removed.
 */
export function normaliseText(text: string): string {
  return collapse(text)
    .replace(/[$€£¥] ?/g, '')
    .replace(/(?<=\d),(?=\d)/g, '')
    .replace(/(\d)\.0+(?!\d|\.\d)/g, '$1');
}

const DIGIT = /\d/;

/** Find `needle` in `hay` where the match does not start or end inside a longer number. */
function findBounded(hay: string, needle: string): boolean {
  if (needle.length === 0) return false;
  const startsDigit = DIGIT.test(needle[0] ?? '');
  const endsDigit = DIGIT.test(needle[needle.length - 1] ?? '');
  for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + 1)) {
    if (startsDigit) {
      const before = hay[at - 1] ?? '';
      const twoBefore = hay[at - 2] ?? '';
      if (DIGIT.test(before)) continue;
      if ((before === '.' || before === ',') && DIGIT.test(twoBefore)) continue;
    }
    if (endsDigit) {
      const end = at + needle.length;
      const after = hay[end] ?? '';
      const twoAfter = hay[end + 1] ?? '';
      if (DIGIT.test(after)) continue;
      if ((after === '.' || after === ',') && DIGIT.test(twoAfter)) continue;
    }
    return true;
  }
  return false;
}

/**
 * Match one line against one needle (REQ-350). `exact`: the needle is in the line, compared
 * without case and with spaces collapsed. `normalised`: the same after `normaliseText` on both
 * sides. Neither may start or end inside a longer number, so `1200` does not match `11200`.
 */
export function matchLine(line: string, needle: string): MatchKind | undefined {
  return matchPrepared(prepareLine(line), prepareNeedle(needle));
}

/** A needle's two compared forms, computed once per scan. */
interface PreparedNeedle {
  collapsed: string;
  normalised: string;
}

/** A line's two compared forms; the normalised one is computed only when it is needed. */
interface PreparedLine {
  collapsed: string;
  normalised: () => string;
}

function prepareNeedle(needle: string): PreparedNeedle {
  return { collapsed: collapse(needle), normalised: normaliseText(needle) };
}

function prepareLine(line: string): PreparedLine {
  const collapsed = collapse(line);
  let normalised: string | undefined;
  return {
    collapsed,
    normalised: () => (normalised ??= normaliseText(line)),
  };
}

/** `matchLine` on forms computed once, so a scan does not redo each line for every needle. */
function matchPrepared(line: PreparedLine, needle: PreparedNeedle): MatchKind | undefined {
  if (findBounded(line.collapsed, needle.collapsed)) return 'exact';
  if (findBounded(line.normalised(), needle.normalised)) return 'normalised';
  return undefined;
}

const CHANGED_RE = /^## Changed (\d{4}-\d{2}-\d{2})[ \t]*$/;

/** The old claims and values in a fact body's `Changed` sections, oldest first. */
function oldTexts(body: string): { kind: NeedleKind; text: string; date: string }[] {
  const out: { kind: NeedleKind; text: string; date: string }[] = [];
  let date: string | undefined;
  for (const line of body.replace(/\r\n?/g, '\n').split('\n')) {
    const heading = CHANGED_RE.exec(line);
    if (heading !== null) {
      date = heading[1];
      continue;
    }
    if (line.startsWith('## ')) {
      date = undefined;
      continue;
    }
    if (date === undefined) continue;
    const claim = /^Was: (.*)$/.exec(line);
    if (claim?.[1] !== undefined) out.push({ kind: 'claim', text: claim[1].trim(), date });
    const value = /^Was value: (.*)$/.exec(line);
    if (value?.[1] !== undefined) out.push({ kind: 'value', text: value[1].trim(), date });
  }
  return out;
}

/**
 * The old claims and old values of current facts (REQ-349), read from their `Changed` sections.
 * A needle whose normalised form is under 4 characters, or that still appears in the fact's
 * current claim or value, is skipped with the reason. Duplicates are merged (latest date kept).
 */
export function staleNeedles(
  ledger: Ledger,
  filter: { fact?: string; since?: string } = {},
): { needles: Needle[]; skipped: SkippedNeedle[] } {
  const byKey = new Map<string, Needle>();
  for (const record of ledger.records) {
    if (record.data.type !== 'fact' || record.data.status !== 'current') continue;
    if (filter.fact !== undefined && record.id !== filter.fact) continue;
    const fact = record.data;
    for (const old of oldTexts(record.body)) {
      if (filter.since !== undefined && old.date < filter.since) continue;
      if (old.text.length === 0) continue;
      const needle: Needle = {
        fact: record.id,
        kind: old.kind,
        text: old.text,
        date: old.date,
        current: old.kind === 'claim' ? fact.title : (fact.value ?? '(none)'),
      };
      const key = `${record.id}|${old.kind}|${collapse(old.text)}`;
      const earlier = byKey.get(key);
      if (earlier === undefined || earlier.date < old.date) byKey.set(key, needle);
    }
  }
  const needles: Needle[] = [];
  const skipped: SkippedNeedle[] = [];
  for (const needle of byKey.values()) {
    const record = ledger.records.find((r) => r.id === needle.fact);
    const fact = record?.data as Fact | undefined;
    if (normaliseText(needle.text).trim().length < SCAN_LIMITS.minNeedle) {
      skipped.push({
        ...needle,
        reason: `shorter than ${String(SCAN_LIMITS.minNeedle)} characters`,
      });
    } else if (
      fact !== undefined &&
      (matchLine(fact.title, needle.text) !== undefined ||
        (fact.value !== undefined && matchLine(fact.value, needle.text) !== undefined))
    ) {
      skipped.push({ ...needle, reason: 'still in the current claim or value' });
    } else {
      needles.push(needle);
    }
  }
  const order = (a: Needle, b: Needle): number =>
    a.fact.localeCompare(b.fact) || a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind);
  return { needles: needles.sort(order), skipped: skipped.sort(order) };
}

export interface ScanMatch {
  /** The path as given, joined with the file's path relative to it, with forward slashes. */
  file: string;
  line: number;
  fact: string;
  kind: NeedleKind;
  needle: string;
  date: string;
  current: string;
  match: MatchKind;
  /** The rendered surface whose output this file is, or null (REQ-354). */
  linked: string | null;
}

export interface ScanResult {
  root: string;
  needles: Needle[];
  skipped: SkippedNeedle[];
  files: { read: number; skipped: Record<string, number> };
  matches: ScanMatch[];
  /** True when a limit stopped the scan early, so a clean result cannot be claimed (REQ-353). */
  incomplete: boolean;
  /** What the limits did, in plain language. */
  notes: string[];
}

export interface ScanOptions {
  /** Replace the file types read, such as `['.md', '.txt']` (REQ-351). */
  extensions?: readonly string[];
  fact?: string;
  since?: string;
}

/** A scan path that does not exist or cannot be read. */
export class ScanPathError extends Error {
  override name = 'ScanPathError';
}

function errnoCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code;
}

/** Real paths of rendered outputs, lowercased, to their surface id. */
async function linkedOutputs(ledger: Ledger): Promise<Map<string, string>> {
  const base = renderRootOf(ledger.root);
  const out = new Map<string, string>();
  for (const record of ledger.records) {
    if (record.data.type !== 'surface') continue;
    const surface = record as LedgerRecord<Surface>;
    if (surface.data.status !== 'active' || surface.data.output === undefined) continue;
    const path = resolve(base, surface.data.output);
    let real: string;
    try {
      real = join(await realpath(dirname(path)), posix.basename(surface.data.output));
    } catch {
      real = path;
    }
    out.set(real.toLowerCase(), surface.id);
  }
  return out;
}

function decodeText(bytes: Buffer): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

/**
 * Scan a folder or one file (REQ-351 to REQ-356). `path` is resolved by the caller; `label` is
 * the path as the person gave it, used to show each file. Never follows a symbolic link, never
 * enters `.git`, `node_modules` or the ledger folder, and writes nothing.
 */
export async function scanPath(
  ledger: Ledger,
  path: string,
  label: string,
  options: ScanOptions = {},
): Promise<ScanResult> {
  const filter = {
    ...(options.fact !== undefined ? { fact: options.fact } : {}),
    ...(options.since !== undefined ? { since: options.since } : {}),
  };
  const { needles, skipped } = staleNeedles(ledger, filter);
  const prepared = needles.map((needle) => ({ needle, forms: prepareNeedle(needle.text) }));
  const extensions = new Set((options.extensions ?? SCAN_EXTENSIONS).map((e) => e.toLowerCase()));
  let realRoot: string;
  try {
    realRoot = await realpath(path);
  } catch (error) {
    if (errnoCode(error) === 'ENOENT') throw new ScanPathError(`${label} does not exist`);
    throw error;
  }
  let realLedger = resolve(ledger.root);
  try {
    realLedger = await realpath(ledger.root);
  } catch {
    // A ledger folder that cannot be resolved is compared as written.
  }
  const linked = await linkedOutputs(ledger);
  let shownBase = label.split(sep).join('/');
  while (shownBase.endsWith('/')) shownBase = shownBase.slice(0, -1);
  if (shownBase === '') shownBase = '.';
  const result: ScanResult = {
    root: label,
    needles,
    skipped,
    files: { read: 0, skipped: {} },
    matches: [],
    incomplete: false,
    notes: [],
  };
  const skip = (reason: string): void => {
    result.files.skipped[reason] = (result.files.skipped[reason] ?? 0) + 1;
  };
  const rootStats = await lstat(realRoot);
  const rootIsFile = rootStats.isFile();
  let stopped = false;

  const scanFile = async (file: string, size: number): Promise<void> => {
    if (!isInside(realRoot, file)) {
      skip('outside the scanned path');
      return;
    }
    if (isInside(realLedger, file)) {
      skip('inside the ledger folder');
      return;
    }
    if (!extensions.has(extname(file).toLowerCase())) {
      skip('not a text type');
      return;
    }
    if (size > SCAN_LIMITS.fileBytes) {
      skip('over 1 MiB');
      return;
    }
    if (result.files.read >= SCAN_LIMITS.files) {
      result.incomplete = true;
      result.notes.push(
        `stopped after ${SCAN_LIMITS.files.toLocaleString('en-US')} files read; files after that were not scanned`,
      );
      stopped = true;
      return;
    }
    const bytes = await readFile(file);
    if (bytes.subarray(0, SCAN_LIMITS.sniffBytes).includes(0)) {
      skip('binary');
      return;
    }
    const text = decodeText(bytes);
    if (text === undefined) {
      skip('not UTF-8');
      return;
    }
    result.files.read += 1;
    if (needles.length === 0) return;
    const shown = rootIsFile
      ? shownBase
      : posix.join(shownBase, relative(realRoot, file).split(sep).join('/'));
    const surface = linked.get(file.toLowerCase()) ?? null;
    let inFile = 0;
    const lines = text.split('\n');
    for (const [k, raw] of lines.entries()) {
      const line = prepareLine(raw.endsWith('\r') ? raw.slice(0, -1) : raw);
      for (const { needle, forms } of prepared) {
        const match = matchPrepared(line, forms);
        if (match === undefined) continue;
        if (inFile >= SCAN_LIMITS.perFile) {
          result.notes.push(
            `${shown}: more than ${String(SCAN_LIMITS.perFile)} matches; kept the first ${String(SCAN_LIMITS.perFile)}`,
          );
          return;
        }
        if (result.matches.length >= SCAN_LIMITS.matches) {
          result.incomplete = true;
          result.notes.push(
            `stopped after ${SCAN_LIMITS.matches.toLocaleString('en-US')} matches; the rest was not scanned`,
          );
          stopped = true;
          return;
        }
        inFile += 1;
        result.matches.push({
          file: shown,
          line: k + 1,
          fact: needle.fact,
          kind: needle.kind,
          needle: needle.text,
          date: needle.date,
          current: needle.current,
          match,
          linked: surface,
        });
      }
    }
  };

  const walk = async (dir: string): Promise<void> => {
    if (isInside(realLedger, dir)) {
      skip('inside the ledger folder');
      return;
    }
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    for (const entry of entries) {
      if (stopped) return;
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        skip('symbolic link');
        continue;
      }
      if (entry.isDirectory()) {
        if (SCAN_SKIP_FOLDERS.has(entry.name)) {
          skip('.git or node_modules folder');
          continue;
        }
        await walk(full);
        continue;
      }
      if (!entry.isFile()) {
        skip('not a regular file');
        continue;
      }
      const stats = await lstat(full);
      await scanFile(full, stats.size);
    }
  };

  if (rootIsFile) await scanFile(realRoot, rootStats.size);
  else if (rootStats.isDirectory()) await walk(realRoot);
  else throw new ScanPathError(`${label} is not a file or a folder`);
  return result;
}
