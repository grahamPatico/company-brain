/**
 * `brain import github <owner/repo>` and `brain import notion <id>` (SPEC-0023, draft, built on
 * the draft at the owner's request; REQ-417 to REQ-425, REQ-436 to REQ-438).
 *
 * The token read, the request allow list, the limits and the two readers. `fetch`, the
 * environment, the clock and `sleep` are injected, so no test makes a request. The client reads
 * only: four kinds of request to two hosts, no redirect followed, no URL from a response ever
 * requested. Every write goes through `writeImportGroup`, which proposes and nothing else.
 */
import { setTimeout as delay } from 'node:timers/promises';
import { resolve } from 'node:path';
import {
  acquireImportLock,
  candidateFacts,
  cleanImported,
  GateError,
  githubEntry,
  IMPORT_DEFAULT_MAX_ITEMS,
  IMPORT_MAX_DEPTH,
  IMPORT_MAX_ITEMS_LIMIT,
  IMPORT_NOTICE,
  loadLedger,
  notionFactEntry,
  notionPageEntry,
  oneLine,
  parseNotionId,
  parseRepoArg,
  readGithubItem,
  readNotionBlock,
  readNotionPage,
  stripControl,
  writeImportGroup,
  type ConnectorConfig,
  type ImportConnector,
  type ImportEntry,
  type ImportGroupResult,
  type ImportOutcome,
  type NotionBlock,
  type NotionPage,
  type RepoArg,
} from '@company-brain/ledger';

/** 20 seconds for each request, REQ-423. */
export const REQUEST_TIMEOUT_MS = 20_000;
/** 8 minutes per run (REQ-423). */
export const RUN_TIMEOUT_MS = 8 * 60_000;
/** 5 MB per response body, counted as it is read (REQ-423). */
export const MAX_BODY_BYTES = 5 * 1024 * 1024;
/** 300 requests per run (REQ-423). */
export const MAX_REQUESTS = 300;
/** Page size of every list request, REQ-423. */
export const PAGE_SIZE = 100;
/** The longest `Retry-After` the client waits, in seconds (REQ-424). */
export const MAX_RETRY_AFTER_S = 60;
/** The most rate limit waits per run (REQ-424). */
export const MAX_RATE_WAITS = 3;

/** The one API host of each connector (REQ-420). */
export const API_HOSTS: Readonly<Record<ImportConnector, string>> = {
  github: 'api.github.com',
  notion: 'api.notion.com',
};

/** A fixed User-Agent that names neither the person nor the ledger. */
export const USER_AGENT = 'company-brain-import';
const GITHUB_API_VERSION = '2022-11-28';
const NOTION_API_VERSION = '2022-06-28';

const CURSOR_RE = /^[A-Za-z0-9_-]{1,200}$/;

/** The four requests the client may make (REQ-420): method, host, path and query names. */
const ALLOWED: readonly {
  method: 'GET' | 'POST';
  host: string;
  path: RegExp;
  query: readonly string[];
}[] = [
  {
    method: 'GET',
    host: 'api.github.com',
    path: /^\/repos\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}\/issues$/,
    query: ['state', 'sort', 'direction', 'per_page', 'page'],
  },
  { method: 'GET', host: 'api.notion.com', path: /^\/v1\/pages\/[0-9a-f]{32}$/, query: [] },
  {
    method: 'GET',
    host: 'api.notion.com',
    path: /^\/v1\/blocks\/[0-9a-f]{32}\/children$/,
    query: ['page_size', 'start_cursor'],
  },
  {
    method: 'POST',
    host: 'api.notion.com',
    path: /^\/v1\/databases\/[0-9a-f]{32}\/query$/,
    query: [],
  },
];

/** True when a request is one of the four of REQ-420. Checked before `fetch` is called. */
export function allowedRequest(method: string, url: URL): boolean {
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') {
    return false;
  }
  if (url.hash !== '') return false;
  return ALLOWED.some(
    (rule) =>
      rule.method === method &&
      rule.host === url.hostname &&
      rule.path.test(url.pathname) &&
      [...url.searchParams.keys()].every((k) => rule.query.includes(k)),
  );
}

/** The seams of the client (SPEC-0023, notes for the build). */
export interface ImportDeps {
  fetch: (input: string, init: RequestInit) => Promise<Response>;
  env: Record<string, string | undefined>;
  /** Milliseconds, as Date.now. */
  now: () => number;
  /** Resolve after `ms`, or reject when `signal` aborts. */
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export const defaultImportDeps = (env: Record<string, string | undefined>): ImportDeps => ({
  fetch: (input, init) => fetch(input, init),
  env,
  now: () => Date.now(),
  sleep: (ms, signal) => delay(ms, undefined, signal !== undefined ? { signal } : undefined),
});

/**
 * A stop of the run (REQ-419, REQ-424): a fixed sentence naming the connector, the HTTP status
 * when there is one and the request's path. Never the underlying error, the body or the headers.
 */
export class ImportStop extends Error {
  override name = 'ImportStop';
  /**
   * True for a failure a rerun cannot fix on its own: an answer of 400, 403 (not a rate limit),
   * 404 or 410, or a page that cannot be read. A child page that fails this way is skipped and
   * listed as left out; the page named on the command line still stops the run.
   */
  permanent = false;
}

/** HTTP answers that say the item cannot be read with this token, now or on a rerun. */
const PERMANENT_STATUSES: ReadonlySet<number> = new Set([400, 403, 404, 410]);

const RERUN = 'What was written stays, and a rerun continues.';

function stop(connector: ImportConnector, path: string, what: string, status?: number): ImportStop {
  const code = status !== undefined ? ` (HTTP ${String(status)})` : '';
  return new ImportStop(`the ${connector} request to ${path} ${what}${code}; stopped. ${RERUN}`);
}

const TIMED_OUT = 'timed out' as const;
type Answer =
  | { kind: 'ok'; status: number; headers: Headers; text: string }
  | { kind: 'too large'; status: number }
  | { kind: 'failed' };

/** Read a body with a counting reader, stopping at the limit (REQ-423). */
async function readCapped(response: Response): Promise<string | undefined> {
  const length = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    return undefined;
  }
  if (response.body === null) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  // Leaving the loop early cancels the stream, so nothing past the limit is read.
  for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
    total += chunk.byteLength;
    if (total > MAX_BODY_BYTES) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * The read-only client of one connector (REQ-418 to REQ-424). The token is held here, in one
 * private field, and goes only into the Authorization header of an allowed request to this
 * connector's host.
 */
export class ImportClient {
  readonly #token: string;
  readonly #deps: ImportDeps;
  readonly #started: number;
  #requests = 0;
  #waits = 0;

  constructor(
    readonly connector: ImportConnector,
    token: string,
    deps: ImportDeps,
  ) {
    this.#token = token;
    this.#deps = deps;
    this.#started = deps.now();
  }

  get requests(): number {
    return this.#requests;
  }

  /** Make one allowed request and return its JSON, or throw an ImportStop. */
  async send(
    method: 'GET' | 'POST',
    path: string,
    query: Record<string, string> = {},
    body?: Record<string, unknown>,
  ): Promise<{ json: unknown; headers: Headers }> {
    const url = new URL(`https://${API_HOSTS[this.connector]}`);
    url.pathname = path;
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    if (!allowedRequest(method, url) || url.hostname !== API_HOSTS[this.connector]) {
      throw new ImportStop(
        `the ${this.connector} client refused a request that is not on its allow list (${method} ${url.pathname}); stopped. ${RERUN}`,
      );
    }
    for (;;) {
      if (this.#deps.now() - this.#started > RUN_TIMEOUT_MS) {
        throw new ImportStop(`the run reached its limit of 8 minutes; stopped. ${RERUN}`);
      }
      if (this.#requests >= MAX_REQUESTS) {
        throw new ImportStop(
          `the run reached its limit of ${String(MAX_REQUESTS)} requests; stopped. ${RERUN}`,
        );
      }
      this.#requests += 1;
      const answer = await this.#once(method, url, body);
      if (answer === TIMED_OUT)
        throw stop(this.connector, path, 'did not answer within 20 seconds');
      if (answer.kind === 'failed') throw stop(this.connector, path, 'could not be made');
      if (answer.status >= 300 && answer.status < 400) {
        throw stop(
          this.connector,
          path,
          'answered with a redirect, which is never followed',
          answer.status,
        );
      }
      if (answer.kind === 'too large') {
        throw stop(this.connector, path, 'answered with more than 5 MB', answer.status);
      }
      const limited =
        answer.status === 429 ||
        (answer.status === 403 && answer.headers.get('x-ratelimit-remaining') === '0');
      if (limited) {
        const after = answer.headers.get('retry-after') ?? '';
        const seconds = /^\d{1,3}$/.test(after) ? Number(after) : Number.NaN;
        if (seconds <= MAX_RETRY_AFTER_S && this.#waits < MAX_RATE_WAITS) {
          this.#waits += 1;
          await this.#deps.sleep(seconds * 1000);
          continue;
        }
        throw stop(
          this.connector,
          path,
          'was rate limited for longer than the client waits',
          answer.status,
        );
      }
      if (answer.status < 200 || answer.status >= 300) {
        const failed = stop(this.connector, path, 'failed', answer.status);
        failed.permanent = PERMANENT_STATUSES.has(answer.status);
        throw failed;
      }
      try {
        return { json: JSON.parse(answer.text) as unknown, headers: answer.headers };
      } catch {
        throw stop(this.connector, path, 'answered with a body that is not JSON', answer.status);
      }
    }
  }

  async #once(
    method: 'GET' | 'POST',
    url: URL,
    body: Record<string, unknown> | undefined,
  ): Promise<Answer | typeof TIMED_OUT> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#token}`,
      'User-Agent': USER_AGENT,
      ...(this.connector === 'github'
        ? { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': GITHUB_API_VERSION }
        : { 'Notion-Version': NOTION_API_VERSION }),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    };
    const call = new AbortController();
    const timer = new AbortController();
    const work = (async (): Promise<Answer> => {
      try {
        const response = await this.#deps.fetch(url.toString(), {
          method,
          headers,
          redirect: 'manual',
          signal: call.signal,
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        if (response.status >= 300 && response.status < 400) {
          await response.body?.cancel().catch(() => undefined);
          return { kind: 'ok', status: response.status, headers: response.headers, text: '' };
        }
        const text = await readCapped(response);
        if (text === undefined) return { kind: 'too large', status: response.status };
        return { kind: 'ok', status: response.status, headers: response.headers, text };
      } catch {
        // The error's text may hold anything, the token included; it is never read (REQ-419).
        return { kind: 'failed' };
      }
    })();
    const timeout = this.#deps.sleep(REQUEST_TIMEOUT_MS, timer.signal).then(
      () => TIMED_OUT,
      () => undefined,
    );
    const first = await Promise.race([work, timeout]);
    timer.abort();
    if (first === TIMED_OUT || first === undefined) {
      if (first === TIMED_OUT) call.abort();
      return first === TIMED_OUT ? TIMED_OUT : await work;
    }
    return first;
  }
}

// ---------- the run ----------

export interface ImportIO {
  cwd: string;
  /** The ledger folder as the user gave it. */
  ledger: string;
  out: (text: string) => void;
  err: (text: string) => void;
  today: string;
  deps: ImportDeps;
}

export interface ImportOptions {
  max?: number;
  dryRun?: boolean;
  json?: boolean;
  database?: boolean;
}

interface ItemLine {
  key: string;
  mark: ImportOutcome | 'held back' | 'no candidate fact';
  id?: string;
  file?: string;
  title?: string;
}

interface RunState {
  items: ItemLine[];
  leftOut: string[];
  written: number;
  /** Source items that wrote or would write. */
  groups: number;
  moreRemain: boolean;
  files: string[];
  /** Items with a field of the wrong type, counted, never listed one by one (REQ-425). */
  unreadable: number;
}

function show(text: string): string {
  return stripControl(oneLine(text));
}

/** Refuse before any request is made, REQ-417 and REQ-422. */
function refuse(message: string): never {
  throw new GateError(message);
}

/**
 * Run `brain import <connector> <arg>` and return the exit code (REQ-437): 0 when the run
 * finished (the item limit included), 1 on a refusal or a stop. The fixed notice is the first
 * line of every output (REQ-438).
 */
export async function brainImport(
  io: ImportIO,
  connector: ImportConnector,
  arg: string,
  options: ImportOptions = {},
): Promise<number> {
  const println = (text = ''): void => {
    io.out(`${text}\n`);
  };
  println(IMPORT_NOTICE);

  const max = options.max ?? IMPORT_DEFAULT_MAX_ITEMS;
  if (!Number.isInteger(max) || max < 1 || max > IMPORT_MAX_ITEMS_LIMIT) {
    refuse(`--max must be a whole number from 1 to ${String(IMPORT_MAX_ITEMS_LIMIT)}`);
  }
  if (options.database === true && connector !== 'notion') refuse('--database is for notion only');
  const repo = connector === 'github' ? parseRepoArg(arg) : undefined;
  const pageId = connector === 'notion' ? parseNotionId(arg) : undefined;
  if (connector === 'github' && repo === undefined) {
    refuse(
      'the argument must be <owner>/<repo>, such as example-org/example-repo; a URL is refused',
    );
  }
  if (connector === 'notion' && pageId === undefined) {
    refuse('the argument must be a page or database id of 32 hexadecimal digits; a URL is refused');
  }

  const root = resolve(io.cwd, io.ledger);
  const ledger = await loadLedger(root);
  if (!ledger.config)
    refuse('the ledger has no valid config.yaml; run "brain check" and fix it first');
  const config: ConnectorConfig | undefined = ledger.config.connectors?.[connector];
  if (config === undefined) {
    refuse(
      `brain import ${connector} is off: config.yaml has no connectors.${connector} entry. A person adds one with an owner, a checker and token_env, the name of the variable that holds a read-only token (see docs/guide/import.md)`,
    );
  }
  const token = io.deps.env[config.token_env];
  if (token === undefined || token.length === 0) {
    refuse(
      `the variable ${config.token_env} is not set or is empty; a person exports a read-only token in it and runs the import again`,
    );
  }
  if (io.deps.env.BRAIN_RUN_ID !== undefined) {
    refuse('BRAIN_RUN_ID is set: an import does not start from inside a run');
  }
  if (ledger.loadIssues.length > 0) {
    refuse(
      `the ledger has ${String(ledger.loadIssues.length)} check problem(s) that hide records from the import; run "brain check", fix them and run it again`,
    );
  }

  const client = new ImportClient(connector, token, io.deps);
  const state: RunState = {
    items: [],
    leftOut: [],
    written: 0,
    groups: 0,
    moreRemain: false,
    files: [],
    unreadable: 0,
  };
  const author = `brain import ${connector}`;
  const release = options.dryRun === true ? undefined : await acquireImportLock(root, io.today);
  let stopped: string | undefined;
  try {
    const write = async (
      entries: ImportEntry[],
      closed = false,
    ): Promise<ImportGroupResult | undefined> => {
      const result = await writeImportGroup(root, entries, {
        today: io.today,
        author,
        dryRun: true,
      });
      if (closed && result.entries.some((e) => e.mark === 'new')) {
        // A closed item is never imported new (SPEC-0023, scope); nothing is recorded or written.
        state.leftOut.push(
          `${entries[0]?.key ?? '?'} is closed at the source and was not imported`,
        );
        return undefined;
      }
      if (result.writes && !result.refused && state.groups >= max) {
        state.moreRemain = true;
        for (const e of result.entries) {
          if (e.outcome === 'new' || e.outcome === 'changed') {
            state.items.push({ key: e.entry.key, mark: 'held back', title: e.entry.title });
          }
        }
        return undefined;
      }
      const final =
        options.dryRun === true || !result.writes || result.refused
          ? result
          : await writeImportGroup(root, entries, { today: io.today, author });
      if (final.writes && !final.refused) state.groups += 1;
      record(state, final);
      return final;
    };
    if (connector === 'github' && repo !== undefined) {
      await importGithub(client, repo, config, io.today, state, write);
    } else if (pageId !== undefined) {
      await importNotion(client, pageId, options.database === true, config, io.today, state, write);
    }
  } catch (error) {
    if (!(error instanceof ImportStop)) throw error;
    stopped = error.message;
  } finally {
    if (release !== undefined) await release();
  }

  const label = connector === 'github' ? arg : (pageId ?? arg);
  if (options.json === true) {
    println(
      JSON.stringify(
        {
          connector,
          source: label,
          dryRun: options.dryRun === true,
          items: state.items.map((i) => ({
            ...i,
            ...(i.title !== undefined ? { title: show(i.title) } : {}),
          })),
          counts: counts(state),
          leftOut: state.leftOut,
          written: state.written,
          moreRemain: state.moreRemain,
          requests: client.requests,
          ...(stopped !== undefined ? { stopped } : {}),
        },
        null,
        2,
      ),
    );
  } else {
    for (const line of lines(state, connector, label, io.ledger, options.dryRun === true))
      println(line);
  }
  if (stopped !== undefined) {
    io.err(`Stopped: ${stopped}\n`);
    return 1;
  }
  return 0;
}

function record(state: RunState, result: ImportGroupResult): void {
  for (const u of result.unreadable) {
    const line = `unreadable Import section in ${u.file}: ${u.reason}; treated as not imported`;
    if (!state.leftOut.includes(line)) state.leftOut.push(line);
  }
  if (result.refused) {
    state.leftOut.push(
      `refused: ${result.refused.message}${result.refused.issues.map((i) => `; ${i.message}`).join('')}`,
    );
  }
  if (result.noCites === true) {
    state.leftOut.push('a page whose facts were all rejected gets no surface');
  }
  if (result.waitsForFacts === true) {
    const line =
      'a page surface waits until a person approves or rejects each of its facts; a rerun then proposes it';
    if (!state.leftOut.includes(line)) state.leftOut.push(line);
  }
  for (const e of result.entries) {
    state.items.push({
      key: e.entry.key,
      mark: e.outcome,
      ...(e.id !== undefined ? { id: e.id } : {}),
      ...(e.file !== undefined ? { file: e.file } : {}),
      title: e.entry.title,
    });
  }
  state.written += result.files.length;
  state.files.push(...result.files);
}

const MARKS = [
  'new',
  'unchanged',
  'changed',
  'waiting',
  'already proposed',
  'rejected',
  'done',
  'refused',
  'waits for facts',
  'held back',
  'unreadable',
  'no candidate fact',
] as const;

function counts(state: RunState): Record<string, number> {
  const out: Record<string, number> = {};
  for (const mark of MARKS) out[mark] = state.items.filter((i) => i.mark === mark).length;
  out.unreadable = (out.unreadable ?? 0) + state.unreadable;
  return out;
}

function lines(
  state: RunState,
  connector: ImportConnector,
  source: string,
  ledger: string,
  dryRun: boolean,
): string[] {
  const out = [
    `Import from ${connector} ${show(source)} into ${show(ledger)}${dryRun ? ' (dry run, nothing written)' : ''}`,
  ];
  if (state.items.length === 0) out.push('  Nothing found.');
  for (const item of state.items) {
    const where = item.file ?? item.id ?? '';
    const bits = [
      `  ${item.mark}`,
      item.key,
      where,
      item.title !== undefined ? show(item.title) : '',
    ];
    out.push(bits.filter((b) => b !== '').join('  '));
  }
  const c = counts(state);
  out.push(
    `Counts: ${
      MARKS.filter((m) => (c[m] ?? 0) > 0)
        .map((m) => `${String(c[m] ?? 0)} ${m}`)
        .join(', ') || 'none'
    }.`,
  );
  for (const line of state.leftOut) out.push(`  left out: ${show(line)}`);
  if (state.unreadable > 0) {
    out.push(
      `  left out: ${String(state.unreadable)} item(s) with a field of the wrong type, skipped as unreadable`,
    );
  }
  if (state.moreRemain) {
    out.push('More remain past the item limit (--max); a rerun continues.');
  }
  out.push(
    dryRun
      ? `Wrote nothing; a run would write records for ${String(state.groups)} source item(s).`
      : `Wrote ${String(state.written)} file(s). Review them with: brain proposals --in-place`,
  );
  return out;
}

// ---------- the code host (REQ-420, REQ-425, REQ-427, REQ-435) ----------

type Writer = (entries: ImportEntry[], closed?: boolean) => Promise<ImportGroupResult | undefined>;

async function importGithub(
  client: ImportClient,
  repo: RepoArg,
  config: ConnectorConfig,
  today: string,
  state: RunState,
  write: Writer,
): Promise<void> {
  const path = `/repos/${repo.owner}/${repo.repo}/issues`;
  for (let page = 1; ; page += 1) {
    const { json, headers } = await client.send('GET', path, {
      state: 'open',
      sort: 'created',
      direction: 'asc',
      per_page: String(PAGE_SIZE),
      page: String(page),
    });
    if (!Array.isArray(json)) {
      throw new ImportStop(
        `the github request to ${path} answered with a body that is not a list; stopped. ${RERUN}`,
      );
    }
    for (const raw of capped(json, state, path)) {
      const item = readGithubItem(raw);
      if (item === undefined) {
        state.unreadable += 1;
        continue;
      }
      const entry = githubEntry(repo, item, config, today);
      // A closed item is never imported new; one already imported gets a changed proposal whose
      // new section says State: closed, and nothing is closed or stopped (REQ-435). The request
      // asks for open items only, so this runs only if the service lists a closed one anyway.
      await write([entry], item.state === 'closed');
      if (state.moreRemain) return;
    }
    if (state.moreRemain) return;
    // The next page is built from the argument and a counter; the Link header is read only for
    // whether a next page exists, and no URL in it is requested (REQ-420).
    const link = headers.get('link') ?? '';
    if (json.length === 0 || !link.includes('rel="next"')) return;
  }
}

/**
 * At most `PAGE_SIZE` items of one answer (REQ-423); the rest are ignored and said once, so a
 * hostile answer cannot flood the output.
 */
function capped(list: readonly unknown[], state: RunState, path: string): readonly unknown[] {
  if (list.length <= PAGE_SIZE) return list;
  const line = `an answer to ${path} held more than ${String(PAGE_SIZE)} items; the rest were ignored`;
  if (!state.leftOut.includes(line)) state.leftOut.push(line);
  return list.slice(0, PAGE_SIZE);
}

// ---------- the project tool (REQ-420, REQ-425, REQ-428 to REQ-430) ----------

function cursorOf(
  json: Record<string, unknown>,
  connector: ImportConnector,
  path: string,
): string | undefined {
  if (json.has_more !== true) return undefined;
  const cursor = json.next_cursor;
  if (typeof cursor !== 'string' || !CURSOR_RE.test(cursor)) {
    throw new ImportStop(
      `the ${connector} request to ${path} answered with a cursor that is not allowed; stopped. ${RERUN}`,
    );
  }
  return cursor;
}

function asObject(json: unknown, path: string): Record<string, unknown> {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    throw new ImportStop(
      `the notion request to ${path} answered with a body that is not an object; stopped. ${RERUN}`,
    );
  }
  return json as Record<string, unknown>;
}

async function blocksOf(
  client: ImportClient,
  page: string,
  state: RunState,
): Promise<NotionBlock[]> {
  const path = `/v1/blocks/${page}/children`;
  const blocks: NotionBlock[] = [];
  let cursor: string | undefined;
  do {
    const query: Record<string, string> = { page_size: String(PAGE_SIZE) };
    if (cursor !== undefined) query.start_cursor = cursor;
    const json = asObject((await client.send('GET', path, query)).json, path);
    const results = Array.isArray(json.results) ? (json.results as unknown[]) : [];
    for (const raw of capped(results, state, path)) {
      const block = readNotionBlock(raw);
      if (block === undefined) {
        state.unreadable += 1;
        continue;
      }
      blocks.push(block);
    }
    cursor = cursorOf(json, 'notion', path);
  } while (cursor !== undefined);
  return blocks;
}

async function importPage(
  client: ImportClient,
  page: NotionPage,
  depth: number,
  config: ConnectorConfig,
  today: string,
  state: RunState,
  write: Writer,
): Promise<void> {
  const blocks = await blocksOf(client, page.id, state);
  const found = candidateFacts(blocks);
  if (found.tooLong > 0) {
    state.leftOut.push(
      `${String(found.tooLong)} sentence(s) of page ${page.id} over 200 characters (a quote is never cut)`,
    );
  }
  if (found.overLimit > 0) {
    state.leftOut.push(`${String(found.overLimit)} candidate(s) of page ${page.id} past the fifth`);
  }
  if (found.candidates.length === 0) {
    state.items.push({
      key: `notion:${page.id}`,
      mark: 'no candidate fact',
      title: cleanImported(page.title),
    });
  } else {
    const facts = found.candidates.map((c) => notionFactEntry(page, c, config, today));
    const surface = notionPageEntry(
      page,
      facts.map((f) => f.key),
      config,
      today,
    );
    await write([...facts, surface]);
    if (state.moreRemain) return;
  }
  if (depth >= IMPORT_MAX_DEPTH) return;
  for (const block of blocks) {
    if (block.childPage === undefined) continue;
    await skipUnreadable(block.childPage, state, async () => {
      const child = await fetchPage(client, block.childPage ?? '');
      await importPage(client, child, depth + 1, config, today, state, write);
    });
    if (state.moreRemain) return;
  }
}

/**
 * Run the import of a page below the one named on the command line. A permanent failure (the
 * integration not shared with it, a page that cannot be read) marks it `unreadable`, lists it as
 * left out and goes on, so a rerun reaches the pages after it; any other stop still stops.
 */
async function skipUnreadable(
  id: string,
  state: RunState,
  work: () => Promise<void>,
): Promise<void> {
  try {
    await work();
  } catch (error) {
    if (!(error instanceof ImportStop) || !error.permanent) throw error;
    state.items.push({ key: `notion:${id}`, mark: 'unreadable' });
    state.leftOut.push(
      `page ${id} could not be read and was skipped: ${error.message.replace(/; stopped\..*$/, '')}`,
    );
  }
}

async function fetchPage(client: ImportClient, id: string): Promise<NotionPage> {
  const path = `/v1/pages/${id}`;
  const page = readNotionPage((await client.send('GET', path)).json);
  if (page === undefined) {
    const failed = new ImportStop(
      `the notion request to ${path} answered with a page that cannot be read; stopped. ${RERUN}`,
    );
    failed.permanent = true;
    throw failed;
  }
  return page;
}

async function importNotion(
  client: ImportClient,
  id: string,
  database: boolean,
  config: ConnectorConfig,
  today: string,
  state: RunState,
  write: Writer,
): Promise<void> {
  if (!database) {
    await importPage(client, await fetchPage(client, id), 0, config, today, state, write);
    return;
  }
  const path = `/v1/databases/${id}/query`;
  let cursor: string | undefined;
  do {
    const body: Record<string, unknown> = { page_size: PAGE_SIZE };
    if (cursor !== undefined) body.start_cursor = cursor;
    const json = asObject((await client.send('POST', path, {}, body)).json, path);
    const results = Array.isArray(json.results) ? (json.results as unknown[]) : [];
    for (const raw of capped(results, state, path)) {
      const page = readNotionPage(raw);
      if (page === undefined) {
        state.unreadable += 1;
        continue;
      }
      // A database's pages count as one level below the id named (REQ-423).
      await skipUnreadable(page.id, state, () =>
        importPage(client, page, 1, config, today, state, write),
      );
      if (state.moreRemain) return;
    }
    cursor = cursorOf(json, 'notion', path);
  } while (cursor !== undefined);
}
