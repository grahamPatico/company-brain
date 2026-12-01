/**
 * Fast find (SPEC-0025, draft): one ranked search over every loaded record, used by `brain find`,
 * MCP `ledger_query` with `query`, and `GET /api/search` in the workspace.
 *
 * Pure and in memory: this module reads no file, writes nothing and logs nothing (decision 2).
 * The index is an inverted index of normalized words per field group, scored BM25 style and
 * weighted by where a word was found (REQ-470), with bounded typo tolerance (REQ-471).
 */
import { isLive, resolveOwner } from './gates.js';
import { oneLine } from './operations.js';
import { isIsoDate, type RecordType } from './schemas.js';
import type { Ledger, LedgerRecord } from './store.js';

/** Where a hit scored most. */
export type SearchMatch = 'id' | 'title' | 'field' | 'heading' | 'body';

export interface SearchOptions {
  type?: RecordType;
  status?: string;
  /** The owner as written (`role:...` or a handle) or the person holding the role. */
  owner?: string;
  /** Hits to return: default 20, at most 200. */
  limit?: number;
}

export interface SearchHit {
  id: string;
  type: RecordType;
  title: string;
  status: string;
  owner: string;
  score: number;
  match: SearchMatch;
  /** The front matter field name, when `match` is `field`. */
  field?: string;
  /** At most 140 characters around the first match, one line, no control characters. */
  snippet: string;
  /** True when at least one query word matched only by a near spelling. */
  fuzzy: boolean;
}

export interface SearchResult {
  query: string;
  total: number;
  hits: SearchHit[];
}

export const SEARCH_DEFAULT_LIMIT = 20;
export const SEARCH_MAX_LIMIT = 200;
/** A query is cut to this many characters and this many words (spec: Limits). */
export const QUERY_MAX_CHARS = 200;
export const QUERY_MAX_WORDS = 12;
export const SNIPPET_MAX_CHARS = 140;

/** Field group weights (REQ-470): title, front matter values, body headings, body text. */
const GROUP_WEIGHTS = [20, 12, 8, 5] as const;
const TITLE = 0;
const FIELD = 1;
const HEADING = 2;
const BODY = 3;
const GROUP_MATCH: readonly SearchMatch[] = ['title', 'field', 'heading', 'body'];

const EXACT_ID_BONUS = 100;
const PREFIX_OR_PHRASE_BONUS = 40;
const COVERAGE_BONUS = 15;
const TERMINAL_FACTOR = 0.6;
const PREFIX_FACTOR = 0.8;
const COMPOUND_FACTOR = 0.8;
const FUZZY_FACTOR = 0.5;
const K1 = 1.2;
const B = 0.75;
/** At most this many index words one query word may expand to by prefix. */
const MAX_PREFIX_TERMS = 200;

/** Front matter keys never indexed as values: they are matched elsewhere or are not words. */
const SKIP_FIELDS: ReadonlySet<string> = new Set(['id', 'type', 'title', 'status']);
/** Fields whose start makes a useful snippet when only the id or title matched. */
const SUMMARY_FIELDS = [
  'value',
  'next_action',
  'what_happened',
  'location',
  'metric',
  'source',
  'in_order_to',
  'done_test',
] as const;

const ID_TOKEN_RE = /^\p{L}+-\p{N}+$/u;
const TOKEN_RE = /\p{L}+-\p{N}+|[\p{L}\p{N}]+/gu;

/** Drop one common English suffix from a word of 5 or more characters. */
function stem(word: string): string {
  if (word.length < 5) return word;
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.endsWith('sses')) return word.slice(0, -2);
  if (word.endsWith('ing')) return word.slice(0, -3);
  if (word.endsWith('ed')) return word.slice(0, -2);
  if (/(?:x|z|ch|sh|ss)es$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('s') && !/(?:ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

/**
 * Normalized words of a text (REQ-470): NFKC, lowercase, split on anything that is not a letter
 * or digit, a record id kept whole. With `ids` the number of each id is added as its own word.
 */
export function tokenize(text: string, ids = false): string[] {
  const out: string[] = [];
  for (const m of text.normalize('NFKC').toLowerCase().matchAll(TOKEN_RE)) {
    const token = m[0];
    if (ID_TOKEN_RE.test(token)) {
      out.push(token);
      if (ids) out.push(token.slice(token.indexOf('-') + 1));
    } else out.push(stem(token));
  }
  return out;
}

interface DocField {
  name: string;
  text: string;
}

interface Doc {
  record: LedgerRecord;
  idLower: string;
  titleLower: string;
  person: string;
  fields: DocField[];
  headings: string[];
  body: string;
  lens: [number, number, number, number];
}

interface Posting {
  doc: number;
  group: number;
  tf: number;
}

/** The in-memory index of one loaded ledger. Build it once and query it many times. */
export interface SearchIndex {
  ledger: Ledger;
  docs: Doc[];
  postings: Map<string, Posting[]>;
  df: Map<string, number>;
  avgLen: [number, number, number, number];
  /** Every index word, sorted, for prefix matching. */
  vocab: string[];
  vocabByLen: Map<number, string[]>;
}

/** String values of a front matter value: strings, list items and nested `ref` and `note`. */
function fieldStrings(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    if (!isIsoDate(value)) out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) fieldStrings(item, out);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, inner] of Object.entries(value)) {
      if (key !== 'date') fieldStrings(inner, out);
    }
  }
}

function docOf(ledger: Ledger, record: LedgerRecord): Doc {
  const fields: DocField[] = [];
  for (const [name, value] of Object.entries(record.data)) {
    if (SKIP_FIELDS.has(name)) continue;
    const strings: string[] = [];
    fieldStrings(value, strings);
    if (strings.length > 0) fields.push({ name, text: strings.join(' ') });
  }
  const headings: string[] = [];
  const lines: string[] = [];
  for (const line of record.body.split(/\r?\n/)) {
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading) headings.push(heading[1] ?? '');
    else lines.push(line);
  }
  return {
    record,
    idLower: record.id.toLowerCase(),
    titleLower: record.data.title.normalize('NFKC').toLowerCase(),
    person: resolveOwner(ledger, record.data.owner) ?? record.data.owner,
    fields,
    headings,
    body: lines.join('\n'),
    lens: [0, 0, 0, 0],
  };
}

/** Build the index of a loaded ledger (REQ-470). Reads no file. */
export function buildSearchIndex(ledger: Ledger): SearchIndex {
  const docs = ledger.records.map((r) => docOf(ledger, r));
  const postings = new Map<string, Posting[]>();
  const df = new Map<string, number>();
  const totals = [0, 0, 0, 0];
  docs.forEach((doc, n) => {
    const groups: string[][] = [
      [`${doc.record.id} ${doc.record.data.title}`],
      doc.fields.map((f) => f.text),
      doc.headings,
      [doc.body],
    ];
    const seen = new Set<string>();
    groups.forEach((texts, group) => {
      const counts = new Map<string, number>();
      let len = 0;
      for (const text of texts) {
        for (const token of tokenize(text, true)) {
          counts.set(token, (counts.get(token) ?? 0) + 1);
          len += 1;
        }
      }
      doc.lens[group] = len;
      totals[group] = (totals[group] ?? 0) + len;
      for (const [term, tf] of counts) {
        let list = postings.get(term);
        if (list === undefined) {
          list = [];
          postings.set(term, list);
        }
        list.push({ doc: n, group, tf });
        if (!seen.has(term)) {
          seen.add(term);
          df.set(term, (df.get(term) ?? 0) + 1);
        }
      }
    });
  });
  const count = Math.max(1, docs.length);
  const vocab = [...postings.keys()].sort();
  const vocabByLen = new Map<number, string[]>();
  for (const term of vocab) {
    const list = vocabByLen.get(term.length);
    if (list) list.push(term);
    else vocabByLen.set(term.length, [term]);
  }
  return {
    ledger,
    docs,
    postings,
    df,
    avgLen: totals.map((t) => Math.max(1, t / count)) as [number, number, number, number],
    vocab,
    vocabByLen,
  };
}

/**
 * Damerau-Levenshtein distance (optimal string alignment) of two words, or `max + 1` as soon as
 * it is known to be larger than `max`.
 */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prevPrev: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min((prev[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, (prevPrev[j - 2] ?? 0) + 1);
      }
      row.push(value);
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > max) return max + 1;
    prevPrev = prev;
    prev = row;
  }
  return prev[b.length] ?? max + 1;
}

interface Expansion {
  term: string;
  factor: number;
  fuzzy: boolean;
}

/** The first index word not less than `word`. */
function lowerBound(vocab: readonly string[], word: string): number {
  let lo = 0;
  let hi = vocab.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((vocab[mid] ?? '') < word) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The index words one query word stands for, with their score factors (REQ-471). */
function expand(index: SearchIndex, word: string): Map<string, Expansion> {
  const out = new Map<string, Expansion>();
  const add = (term: string, factor: number, fuzzy: boolean): void => {
    const had = out.get(term);
    if (had === undefined || had.factor < factor) out.set(term, { term, factor, fuzzy });
  };
  if (index.postings.has(word)) add(word, 1, false);
  if (word.length >= 2) {
    let added = 0;
    for (let i = lowerBound(index.vocab, word); i < index.vocab.length; i++) {
      const term = index.vocab[i] ?? '';
      if (!term.startsWith(word)) break;
      if (term !== word) add(term, PREFIX_FACTOR, false);
      if (++added >= MAX_PREFIX_TERMS) break;
    }
  }
  const letters = /\p{L}/u.test(word) && !/\p{N}/u.test(word);
  if (letters && word.length >= 4) {
    const max = word.length <= 7 ? 1 : 2;
    for (let len = word.length - max; len <= word.length + max; len++) {
      for (const term of index.vocabByLen.get(len) ?? []) {
        if (out.has(term) || ID_TOKEN_RE.test(term) || /\p{N}/u.test(term)) continue;
        if (editDistance(word, term, max) <= max) add(term, FUZZY_FACTOR, true);
      }
    }
  }
  // A compound typed as one word ("leadtime") that the index holds as two ("lead time").
  if (letters && word.length >= 6 && !index.postings.has(word)) {
    for (let i = 3; i <= word.length - 3; i++) {
      const head = word.slice(0, i);
      const tail = word.slice(i);
      if (index.postings.has(head) && index.postings.has(tail)) {
        add(head, COMPOUND_FACTOR, false);
        add(tail, COMPOUND_FACTOR, false);
        break;
      }
    }
  }
  return out;
}

/** Clamp a requested limit to 1 to 200, defaulting to 20. */
export function searchLimit(limit: number | undefined, max: number = SEARCH_MAX_LIMIT): number {
  if (limit === undefined || !Number.isFinite(limit)) return Math.min(SEARCH_DEFAULT_LIMIT, max);
  return Math.max(1, Math.min(max, Math.floor(limit)));
}

/** The first position of any of `terms` in `text` (case-insensitive), or -1. */
function firstMatch(text: string, terms: readonly string[]): number {
  const lower = text.toLowerCase();
  let best = -1;
  for (const term of terms) {
    const at = lower.indexOf(term);
    if (at !== -1 && (best === -1 || at < best)) best = at;
  }
  return best;
}

/** At most 140 characters of one line around position `at`. */
function window(text: string, at: number): string {
  const line = oneLine(text).replace(/\s+/g, ' ');
  if (line.length <= SNIPPET_MAX_CHARS) return line;
  const pos = Math.max(0, Math.min(at, line.length));
  let start = Math.max(0, pos - 40);
  if (start > 0 && line.length - start < SNIPPET_MAX_CHARS - 3) {
    start = line.length - (SNIPPET_MAX_CHARS - 3);
  }
  const lead = start > 0 ? '...' : '';
  const room = SNIPPET_MAX_CHARS - lead.length;
  if (start + room >= line.length) return `${lead}${line.slice(start)}`;
  return `${lead}${line.slice(start, start + room - 3)}...`;
}

function countMatches(text: string, terms: ReadonlySet<string>): number {
  let n = 0;
  for (const token of tokenize(text, true)) if (terms.has(token)) n += 1;
  return n;
}

/** Where a hit matched and its snippet (REQ-470). */
function describeHit(
  doc: Doc,
  match: SearchMatch,
  terms: ReadonlySet<string>,
): { field?: string; snippet: string } {
  const list = [...terms];
  const fromText = (text: string): string => {
    const one = oneLine(text).replace(/\s+/g, ' ');
    return window(one, Math.max(0, firstMatch(one, list)));
  };
  const bestField = (): DocField | undefined => {
    let best: DocField | undefined;
    let bestCount = 0;
    for (const f of doc.fields) {
      const n = countMatches(f.text, terms);
      if (n > bestCount) {
        best = f;
        bestCount = n;
      }
    }
    return best;
  };
  const bestHeading = (): string | undefined =>
    doc.headings.find((h) => countMatches(h, terms) > 0);
  if (match === 'field') {
    const f = bestField();
    if (f) return { field: f.name, snippet: fromText(f.text) };
  }
  if (match === 'heading') {
    const h = bestHeading();
    if (h !== undefined) return { snippet: fromText(h) };
  }
  if (match === 'body' && countMatches(doc.body, terms) > 0) return { snippet: fromText(doc.body) };
  // Only the id or title matched (or the best group has no literal word left): the best other
  // place that matched, else the start of the most useful field.
  const f = bestField();
  if (f) return { snippet: fromText(f.text) };
  const h = bestHeading();
  if (h !== undefined) return { snippet: fromText(h) };
  if (countMatches(doc.body, terms) > 0) return { snippet: fromText(doc.body) };
  for (const name of SUMMARY_FIELDS) {
    const summary = doc.fields.find((x) => x.name === name);
    if (summary) return { snippet: window(summary.text, 0) };
  }
  return { snippet: window(doc.body.trim(), 0) };
}

/** Run one query against a built index (REQ-470, REQ-471). Pure. */
export function searchIndex(
  index: SearchIndex,
  query: string,
  options: SearchOptions = {},
): SearchResult {
  const text = query.slice(0, QUERY_MAX_CHARS);
  const words = [...new Set(tokenize(text))].slice(0, QUERY_MAX_WORDS);
  if (words.length === 0) return { query: text, total: 0, hits: [] };
  const n = index.docs.length;
  const scores = new Float64Array(n);
  const groupScores = new Float64Array(n * 4);
  const matched = new Uint32Array(n);
  const exact = new Uint32Array(n);
  const terms = new Set<string>(words);

  const expansions = words.map((w) => expand(index, w));
  // Two query words that join into one index word ("lead time" for "leadtime").
  for (let i = 0; i + 1 < words.length; i++) {
    const joined = `${words[i] ?? ''}${words[i + 1] ?? ''}`;
    if (index.postings.has(joined)) {
      for (const k of [i, i + 1]) {
        const map = expansions[k];
        if (map && !map.has(joined)) {
          map.set(joined, { term: joined, factor: COMPOUND_FACTOR, fuzzy: false });
        }
      }
    }
  }

  expansions.forEach((map, w) => {
    const bit = 1 << w;
    // Per document, the best single index word for this query word, so a prefix that expands
    // to many words cannot outweigh one exact match.
    const best = new Map<number, { score: number; groups: number[]; fuzzy: boolean }>();
    for (const { term, factor, fuzzy } of map.values()) {
      const list = index.postings.get(term);
      if (list === undefined) continue;
      terms.add(term);
      const df = index.df.get(term) ?? 1;
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
      const perDoc = new Map<number, number[]>();
      for (const p of list) {
        const doc = index.docs[p.doc];
        if (doc === undefined) continue;
        const len = doc.lens[p.group as 0 | 1 | 2 | 3];
        const avg = index.avgLen[p.group as 0 | 1 | 2 | 3];
        const tfn = (p.tf * (K1 + 1)) / (p.tf + K1 * (1 - B + (B * len) / avg));
        const s = GROUP_WEIGHTS[p.group as 0 | 1 | 2 | 3] * idf * tfn * factor;
        let groups = perDoc.get(p.doc);
        if (groups === undefined) {
          groups = [0, 0, 0, 0];
          perDoc.set(p.doc, groups);
        }
        groups[p.group] = (groups[p.group] ?? 0) + s;
      }
      for (const [doc, groups] of perDoc) {
        const score = groups.reduce((a, b) => a + b, 0);
        const had = best.get(doc);
        if (had === undefined || score > had.score) best.set(doc, { score, groups, fuzzy });
      }
    }
    for (const [doc, hit] of best) {
      scores[doc] = (scores[doc] ?? 0) + hit.score;
      for (let g = 0; g < 4; g++) {
        groupScores[doc * 4 + g] = (groupScores[doc * 4 + g] ?? 0) + (hit.groups[g] ?? 0);
      }
      matched[doc] = (matched[doc] ?? 0) | bit;
      if (!hit.fuzzy) exact[doc] = (exact[doc] ?? 0) | bit;
    }
  });

  const whole = text.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
  const all = (1 << words.length) - 1;
  const idBonus = new Float64Array(n);
  const candidates: { doc: number; score: number; entry: Doc }[] = [];
  for (let d = 0; d < n; d++) {
    const doc = index.docs[d];
    if (doc === undefined) continue;
    const record = doc.record;
    if (options.type !== undefined && record.type !== options.type) continue;
    if (options.status !== undefined && record.data.status !== options.status) continue;
    if (
      options.owner !== undefined &&
      record.data.owner !== options.owner &&
      doc.person !== options.owner
    ) {
      continue;
    }
    let score = scores[d] ?? 0;
    if (doc.idLower === whole) idBonus[d] = EXACT_ID_BONUS;
    else if (words.length === 1 && whole.length >= 3 && doc.idLower.startsWith(whole)) {
      idBonus[d] = PREFIX_OR_PHRASE_BONUS;
    }
    if (score === 0 && idBonus[d] === 0) continue;
    score += idBonus[d] ?? 0;
    if (whole.length >= 3 && doc.titleLower.includes(whole)) score += PREFIX_OR_PHRASE_BONUS;
    if (matched[d] === all) score += COVERAGE_BONUS;
    if (options.status === undefined && !isLive(record)) score *= TERMINAL_FACTOR;
    candidates.push({ doc: d, score, entry: doc });
  }
  candidates.sort(
    (a, b) => b.score - a.score || a.entry.record.id.localeCompare(b.entry.record.id),
  );
  const limit = searchLimit(options.limit);
  const hits = candidates.slice(0, limit).map(({ doc: d, score, entry: doc }): SearchHit => {
    let match: SearchMatch = 'title';
    if ((idBonus[d] ?? 0) > 0) match = 'id';
    else {
      let bestGroup = TITLE;
      for (const g of [FIELD, HEADING, BODY]) {
        if ((groupScores[d * 4 + g] ?? 0) > (groupScores[d * 4 + bestGroup] ?? 0)) bestGroup = g;
      }
      match = GROUP_MATCH[bestGroup] ?? 'title';
    }
    const { field, snippet } = describeHit(doc, match, terms);
    return {
      id: doc.record.id,
      type: doc.record.type,
      title: oneLine(doc.record.data.title),
      status: doc.record.data.status,
      owner: doc.record.data.owner,
      score: Math.round(score * 100) / 100,
      match,
      ...(field !== undefined ? { field } : {}),
      snippet,
      fuzzy: ((matched[d] ?? 0) & ~(exact[d] ?? 0)) !== 0,
    };
  });
  return { query: text, total: candidates.length, hits };
}

/** Build the index of a loaded ledger and run one query (REQ-470). Reads no file, writes nothing. */
export function searchLedger(
  ledger: Ledger,
  query: string,
  options: SearchOptions = {},
): SearchResult {
  return searchIndex(buildSearchIndex(ledger), query, options);
}
