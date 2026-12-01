import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  factGraph,
  freshnessMap,
  goalTimeline,
  projectSummaries,
  acceptProposed,
  approveProposal,
  diffProposal,
  isProposalName,
  listProposals,
  listProposedInPlace,
  rejectProposal,
  rejectProposed,
  activateWorkItem,
  agendaFor,
  BODY_MAX_CHARS,
  capLine,
  changeFact,
  cleanBody,
  cleanEditFields,
  createRecord,
  EDIT_FIELDS,
  EDIT_TYPES,
  editBlocker,
  impactOf,
  InputError,
  isEditType,
  LONG_LINE_MAX_CHARS,
  oneLine,
  recordDigest,
  requireSameTrail,
  StaleError,
  updateRecord,
  verifyRecord,
  type Issue,
  buildDigest,
  captureItem,
  checkLedger,
  checkWarnings,
  closeRecord,
  completeRoutine,
  contextBrief,
  formatIssue,
  GateError,
  isIsoDate,
  loadLedger,
  metricsSnapshot,
  planItem,
  resolveOwner,
  stopRecord,
  timeline,
  todayIso,
  triageItem,
  TYPE_INFO,
  type Ledger,
  type OperationOptions,
  type TriageAction,
  buildTodo,
  formatTodoMarkdown,
  isRecordType,
  isTodoHorizon,
  searchLedger,
  searchLimit,
  FLAG_REASONS,
  recordSignal,
  recordState,
  refusalSignals,
  signalsEnabled,
  type FlagReason,
  type SignalInput,
} from '@company-brain/ledger';

export interface WorkspaceOptions {
  /** Absolute path to the ledger folder. */
  root: string;
  /** Port to listen on; 0 picks a free one. */
  port?: number;
  /** The person the workspace acts as. Defaults to the first owner in config. */
  as?: string;
  /** Override today, for tests and demos. */
  today?: string;
  /** Override the per-launch write token, for tests. */
  token?: string;
  /** The environment, for `BRAIN_NO_SIGNALS` (SPEC-0027); the process environment is checked too. */
  env?: Record<string, string | undefined>;
}

export interface Workspace {
  server: Server;
  url: string;
  port: number;
  token: string;
  close: () => Promise<void>;
}

const PUBLIC = new URL('../public/', import.meta.url);
const STATIC: Record<string, { file: string; type: string }> = {
  '/app.css': { file: 'app.css', type: 'text/css; charset=utf-8' },
  '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' },
  '/charts.js': { file: 'charts.js', type: 'text/javascript; charset=utf-8' },
};
const MAX_BODY = 64 * 1024;
/** Create and save carry a whole record body, so they get a larger cap (REQ-318). */
const MAX_RECORD_BODY = 256 * 1024;
/** The write routes of SPEC-0019, which need a present, matching Origin (REQ-316). */
const EDIT_ROUTES: ReadonlySet<string> = new Set(['create', 'save', 'change', 'verify']);
/** Flag suspect (SPEC-0027, REQ-492) takes the same Origin check, and writes only a signal. */
const FLAG_ROUTE = 'flag';
/** The top-level keys each edit route takes; any other key is refused (REQ-317). */
const ROUTE_KEYS: Readonly<Record<string, readonly string[]>> = {
  create: ['type', 'fields', 'body'],
  save: ['fields', 'body', 'base'],
  change: ['title', 'reason', 'fields', 'base'],
  verify: ['note'],
};
/** The fact fields a claim change may also set (REQ-314). */
const CHANGE_FIELDS: ReadonlySet<string> = new Set(['source', 'source_date', 'grade', 'subject']);

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'content-security-policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

function send(res: ServerResponse, status: number, type: string, body: string): void {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...SECURITY_HEADERS });
  res.end(body);
}

function json(res: ServerResponse, status: number, value: unknown): void {
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(value));
}

async function readJson(
  req: IncomingMessage,
  max: number = MAX_BODY,
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > max) throw new HttpError(413, 'request body too large');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (text.trim() === '') return {};
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null || Array.isArray(value))
      throw new Error('not an object');
    return value as Record<string, unknown>;
  } catch {
    throw new HttpError(400, 'body must be a JSON object');
  }
}

function str(body: Record<string, unknown>, key: string): string | undefined {
  const v = body[key];
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string') throw new HttpError(400, `${key} must be text`);
  return v;
}

function date(body: Record<string, unknown>, key: string): string | undefined {
  const v = str(body, key);
  if (v !== undefined && !isIsoDate(v))
    throw new HttpError(400, `${key} must be a date written as YYYY-MM-DD`);
  return v;
}

function obj(body: Record<string, unknown>, key: string): Record<string, unknown> {
  const v = body[key];
  if (v === undefined || v === null) return {};
  if (typeof v !== 'object' || Array.isArray(v))
    throw new HttpError(400, `${key} must be an object`);
  return v as Record<string, unknown>;
}

/** Text the form sent, kept as typed (a body), or undefined when absent. */
function rawText(body: Record<string, unknown>, key: string): string | undefined {
  const v = body[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw new HttpError(400, `${key} must be text`);
  return v;
}

/** Compare the token in constant time (REQ-316). */
function tokenMatches(sent: string | string[] | undefined, token: string): boolean {
  if (typeof sent !== 'string') return false;
  const a = Buffer.from(sent, 'utf8');
  const b = Buffer.from(token, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The field a schema issue is about, so the page can show it beside that control (REQ-322). */
function issueField(issue: Issue): string | undefined {
  if (issue.gate !== 'schema') return undefined;
  return /^([a-z_]+)(?:\.\d+)?: /.exec(issue.message)?.[1];
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`);
}

/** What the page needs to draw every view: records, agenda, problems, numbers and recent events. */
export function workspaceState(ledger: Ledger, person: string, today: string): unknown {
  const records = ledger.records.map((r) => ({
    ...(r.data as unknown as Record<string, unknown>),
    id: r.id,
    type: r.type,
    person: resolveOwner(ledger, r.data.owner) ?? r.data.owner,
  }));
  return {
    today,
    person,
    people:
      ledger.config?.owners
        .filter((o) => o.left === undefined && o.wip_cap > 0)
        .map((o) => o.handle) ?? [],
    roles: ledger.config?.roles ?? [],
    records,
    agenda: agendaFor(ledger, person, today),
    issues: checkLedger(ledger, today).map((i) => ({
      id: i.id,
      gate: i.gate,
      text: formatIssue(i),
    })),
    /** Date warnings (SPEC-0016, REQ-265); `issues` keeps problems only. */
    warnings: checkWarnings(ledger, today).map((i) => ({
      id: i.id,
      gate: i.gate,
      text: formatIssue(i),
    })),
    metrics: metricsSnapshot(ledger, today),
    /** What the New and Edit forms show (SPEC-0019, REQ-306): one table for page and server. */
    editFields: EDIT_FIELDS,
    editTypes: EDIT_TYPES,
    bodyMaxChars: BODY_MAX_CHARS,
    timeline: timeline(ledger).slice(-80).reverse(),
  };
}

function typeInfoPrefix(type: string): string {
  return TYPE_INFO[type as keyof typeof TYPE_INFO].prefix;
}

const LLMS = (url: string): string => `# company-brain ledger

> A company's plans, work, facts and decisions, kept as plain-text records in git.

Read the brief first: ${url}context.md

It lists the rules for agents (read and propose only; never approve your own work), what needs attention, the goals, the plan and what changed in the last 7 days. Ids such as WI-0012 name records.
`;

/** Start the local workspace server, bound to 127.0.0.1 only (REQ-150). */
export async function startWorkspace(options: WorkspaceOptions): Promise<Workspace> {
  const token = options.token ?? randomBytes(24).toString('hex');
  const opsFor = (): OperationOptions => (options.today ? { today: options.today } : {});
  const todayFor = (): string => options.today ?? todayIso();
  const env = options.env ?? process.env;
  /** Record a local signal (SPEC-0027, REQ-491). Never fails the request. */
  const signal = (input: SignalInput): Promise<boolean> =>
    recordSignal(options.root, input, {
      env,
      ...(options.today !== undefined ? { today: options.today } : {}),
    });
  const noteRefusal = async (error: GateError): Promise<void> => {
    for (const event of refusalSignals(error.issues, 'app')) await signal(event);
  };
  let port = options.port ?? 0;

  const allowedHosts = (): Set<string> =>
    new Set([`127.0.0.1:${String(port)}`, `localhost:${String(port)}`]);

  const personFor = async (ledger: Ledger, requested: string | undefined): Promise<string> => {
    const owners = ledger.config?.owners.map((o) => o.handle) ?? [];
    const person = requested ?? options.as ?? owners[0];
    if (person === undefined)
      throw new HttpError(400, 'the ledger has no owners; run brain init first');
    if (!owners.includes(person))
      throw new HttpError(400, `${person} is not an owner in config.yaml`);
    await Promise.resolve();
    return person;
  };

  /** After a write: the date warnings on that record (REQ-315). They never refuse a save. */
  const warningsFor = async (id: string): Promise<string[]> =>
    checkWarnings(await loadLedger(options.root), todayFor())
      .filter((i) => i.id === id)
      .map((i) => formatIssue(i));

  /** The four write routes of SPEC-0019: create, save, change and verify. */
  const handleEdit = async (
    res: ServerResponse,
    route: string,
    id: string | undefined,
    body: Record<string, unknown>,
  ): Promise<void> => {
    const known = ROUTE_KEYS[route] ?? [];
    for (const key of Object.keys(body)) {
      if (!known.includes(key)) throw new HttpError(400, `${key} is not a field this route takes`);
    }
    const ops = opsFor();
    const needId = (prefixes: readonly string[]): string => {
      if (id === undefined) throw new HttpError(400, 'this action needs a record id in the path');
      if (!prefixes.some((p) => id.startsWith(`${p}-`))) {
        throw new HttpError(400, `${id} is not a ${prefixes.join(' or ')} record`);
      }
      return id;
    };
    try {
      if (route === 'create') {
        if (id !== undefined) throw new HttpError(400, 'create takes no id in the path');
        const type = body.type;
        // Matched against a fixed list, never used as a path (REQ-312, REQ-317).
        if (!isEditType(type)) {
          throw new HttpError(400, `type must be one of ${EDIT_TYPES.join(', ')}`);
        }
        const ledger = await loadLedger(options.root);
        const fields = cleanEditFields(type, 'create', obj(body, 'fields'));
        for (const [key, value] of Object.entries(fields)) {
          if (value === null) Reflect.deleteProperty(fields, key);
        }
        if (fields.owner === undefined) fields.owner = await personFor(ledger, undefined);
        if (type === 'surface') fields.verified = todayFor();
        // A spec is written for open work only: a done or stopped item takes no new plan.
        if (type === 'spec' && typeof fields.work_item === 'string') {
          const item = ledger.records.find((r) => r.id === fields.work_item);
          if (item?.data.type === 'work_item' && ['done', 'stopped'].includes(item.data.status)) {
            throw new HttpError(
              409,
              `${item.id} is ${item.data.status}; write a spec for an open work item`,
            );
          }
        }
        const text = rawText(body, 'body');
        const cleaned = text === undefined ? '' : cleanBody(text);
        // A new record starts with no dated trail section; commands write those (REQ-326).
        requireSameTrail(`the new ${type.replace('_', ' ')}`, '', cleaned);
        const written = await createRecord(options.root, { type, fields, body: cleaned }, ops);
        json(res, 200, {
          ok: true,
          id: written.id,
          status: written.data.status,
          file: written.file,
          ...(written.linked !== undefined ? { linked: written.linked } : {}),
          warnings: await warningsFor(written.id),
        });
        return;
      }
      if (route === 'save') {
        const target = needId(EDIT_TYPES.map((t) => typeInfoPrefix(t)));
        const base = rawText(body, 'base');
        const text = rawText(body, 'body');
        const saved = await updateRecord(
          options.root,
          target,
          {
            fields: obj(body, 'fields'),
            ...(text !== undefined ? { body: text } : {}),
            ...(base !== undefined ? { base } : {}),
          },
          ops,
        );
        const after = await loadLedger(options.root);
        json(res, 200, {
          ok: true,
          id: saved.id,
          status: saved.data.status,
          file: saved.file,
          unchanged: saved.unchanged,
          caused: saved.caused.map((i) => formatIssue(i)),
          warnings: await warningsFor(saved.id),
          // A fact save moves `updated`, so the surfaces citing it may be out of sync (REQ-314).
          ...(saved.data.type === 'fact' ? { impact: impactOf(after, saved.id, todayFor()) } : {}),
        });
        return;
      }
      if (route === 'change') {
        const target = needId(['FACT']);
        const fields = obj(body, 'fields');
        for (const key of Object.keys(fields)) {
          if (!CHANGE_FIELDS.has(key)) {
            throw new HttpError(400, `${key} cannot be set when changing a claim`);
          }
        }
        const base = rawText(body, 'base');
        if (base === undefined)
          throw new HttpError(400, 'change needs the base digest of the form');
        const changed = await changeFact(
          options.root,
          target,
          {
            title: capLine('title', oneLine(str(body, 'title') ?? '')),
            reason: capLine('reason', oneLine(str(body, 'reason') ?? ''), LONG_LINE_MAX_CHARS),
            fields: Object.fromEntries(
              Object.entries(cleanEditFields('fact', 'edit', fields)).filter(([, v]) => v !== null),
            ),
            base,
          },
          ops,
        );
        json(res, 200, {
          ok: true,
          id: changed.result.id,
          status: changed.result.data.status,
          file: changed.result.file,
          impact: changed.impact,
          warnings: await warningsFor(changed.result.id),
        });
        return;
      }
      // verify
      const target = needId(['SURF', 'FACT']);
      const note = capLine('note', oneLine(str(body, 'note') ?? ''), LONG_LINE_MAX_CHARS);
      const written = await verifyRecord(options.root, target, note, ops);
      json(res, 200, {
        ok: true,
        id: written.id,
        status: written.data.status,
        file: written.file,
        warnings: await warningsFor(written.id),
      });
    } catch (error) {
      if (error instanceof StaleError) {
        json(res, 409, { error: error.message, stale: true, issues: [] });
        return;
      }
      if (error instanceof InputError) throw new HttpError(400, error.message);
      if (error instanceof GateError) {
        await noteRefusal(error);
        json(res, 409, {
          error: error.message.split('\n')[0],
          issues: error.issues.map((i) => formatIssue(i)),
          fields: Object.fromEntries(
            error.issues.flatMap((i) => {
              const field = issueField(i);
              return field === undefined ? [] : [[field, i.message]];
            }),
          ),
        });
        return;
      }
      throw error;
    }
  };

  /** Flag suspect (SPEC-0027, REQ-492): one local signal; the record is never touched. */
  const handleFlag = async (
    res: ServerResponse,
    id: string | undefined,
    body: Record<string, unknown>,
  ): Promise<void> => {
    for (const key of Object.keys(body)) {
      if (key !== 'reason' && key !== 'note') {
        throw new HttpError(400, `${key} is not a field this route takes`);
      }
    }
    if (id === undefined) throw new HttpError(400, 'flag needs a FACT or SURF id in the path');
    const reason = str(body, 'reason');
    if (reason === undefined || !(FLAG_REASONS as readonly string[]).includes(reason)) {
      throw new HttpError(400, `reason must be one of ${FLAG_REASONS.join(', ')}`);
    }
    const ledger = await loadLedger(options.root);
    const record = ledger.records.find((r) => r.id === id);
    const live =
      (record?.type === 'fact' && record.data.status === 'current') ||
      (record?.type === 'surface' && record.data.status === 'active');
    if (!live) throw new HttpError(400, `${id} is not a current fact or an active surface`);
    const note = str(body, 'note');
    const recorded = await signal({
      kind: 'fact_flag',
      source: 'app',
      id,
      reason_code: reason as FlagReason,
      ...(note !== undefined ? { note } : {}),
    });
    json(res, 200, { ok: true, id, recorded, recording: signalsEnabled(env) });
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!allowedHosts().has(req.headers.host ?? '')) throw new HttpError(421, 'unknown host');
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const path = url.pathname;
    const method = req.method ?? 'GET';

    if (method === 'GET') {
      if (path === '/' || path === '/index.html') {
        const page = await readFile(new URL('index.html', PUBLIC), 'utf8');
        send(
          res,
          200,
          'text/html; charset=utf-8',
          page.replace('__BRAIN_TOKEN__', escapeHtml(token)),
        );
        return;
      }
      const asset = STATIC[path];
      if (asset) {
        send(res, 200, asset.type, await readFile(new URL(asset.file, PUBLIC), 'utf8'));
        return;
      }
      if (path === '/context.md') {
        send(
          res,
          200,
          'text/markdown; charset=utf-8',
          contextBrief(await loadLedger(options.root), todayFor()),
        );
        return;
      }
      if (path === '/llms.txt') {
        send(res, 200, 'text/plain; charset=utf-8', LLMS(`http://${req.headers.host ?? ''}/`));
        return;
      }
      if (path === '/api/state') {
        const ledger = await loadLedger(options.root);
        const person = await personFor(ledger, url.searchParams.get('as') ?? undefined);
        const waiting = await listProposals(ledger, todayFor());
        json(res, 200, {
          ...(workspaceState(ledger, person, todayFor()) as Record<string, unknown>),
          proposalsWaiting: waiting.length + listProposedInPlace(ledger, todayFor()).length,
        });
        return;
      }
      // The daily digest (SPEC-0017, REQ-284): read only. `as` filters to one person.
      if (path === '/api/digest') {
        const ledger = await loadLedger(options.root);
        const as = url.searchParams.get('as') ?? undefined;
        const who = as === undefined ? undefined : await personFor(ledger, as);
        json(
          res,
          200,
          buildDigest(
            ledger,
            await listProposals(ledger, todayFor()),
            todayFor(),
            who !== undefined ? { person: who } : {},
          ),
        );
        return;
      }
      // Ranked search and the to-do list (SPEC-0025, REQ-475, REQ-478). Both only read.
      if (path === '/api/search') {
        const ledger = await loadLedger(options.root);
        const type = url.searchParams.get('type') ?? undefined;
        if (type !== undefined && !isRecordType(type)) throw new HttpError(400, 'unknown type');
        const status = url.searchParams.get('status') ?? undefined;
        const owner = url.searchParams.get('owner') ?? undefined;
        const limit = Number(url.searchParams.get('limit') ?? '20');
        const q = url.searchParams.get('q') ?? '';
        const result = searchLedger(ledger, q, {
          ...(type !== undefined && isRecordType(type) ? { type } : {}),
          ...(status !== undefined ? { status } : {}),
          ...(owner !== undefined ? { owner } : {}),
          limit: searchLimit(limit, 50),
        });
        // A zero-hit query is a local signal (SPEC-0027, REQ-491); the answer is unchanged.
        if (result.total === 0 && q.trim() !== '') {
          await signal({ kind: 'search_zero', source: 'app', query: q });
        }
        json(res, 200, result);
        return;
      }
      if (path === '/api/todo') {
        const horizon = url.searchParams.get('horizon') ?? 'day';
        if (!isTodoHorizon(horizon)) throw new HttpError(400, 'horizon must be day, week or month');
        const ledger = await loadLedger(options.root);
        const who = await personFor(ledger, url.searchParams.get('as') ?? undefined);
        const todo = buildTodo(ledger, await listProposals(ledger, todayFor()), todayFor(), {
          horizon,
          person: who,
        });
        json(res, 200, { ...todo, markdown: formatTodoMarkdown(todo) });
        return;
      }
      // The proposal inbox (SPEC-0015, REQ-243). Proposal text is data; the page escapes it.
      if (path === '/api/proposals') {
        const ledger = await loadLedger(options.root);
        json(res, 200, {
          proposals: await listProposals(ledger, todayFor()),
          inPlace: listProposedInPlace(ledger, todayFor()),
        });
        return;
      }
      const prop = /^\/api\/proposal\/([^/]+)$/.exec(path);
      if (prop?.[1] !== undefined) {
        const name = prop[1];
        // Only <ID>-<n> is read; nothing else reaches the file system.
        if (!isProposalName(name)) throw new HttpError(400, 'a proposal name looks like WI-0008-1');
        const ledger = await loadLedger(options.root);
        json(res, 200, await diffProposal(ledger, name, { today: todayFor(), body: true }));
        return;
      }
      const rec = /^\/api\/record\/([A-Z]+-\d{4,})$/.exec(path);
      if (rec?.[1]) {
        const ledger = await loadLedger(options.root);
        const record = ledger.records.find((r) => r.id === rec[1]);
        if (!record) throw new HttpError(404, `${rec[1]} not found`);
        const text = (r: (typeof ledger.records)[number]): string => JSON.stringify(r.data);
        const backlinks = ledger.records
          .filter((r) => r.id !== record.id && text(r).includes(`"${record.id}"`))
          .map((r) => ({ id: r.id, type: r.type, title: r.data.title, status: r.data.status }));
        const blocker = editBlocker(record);
        // The record view, not the edit forms, is an open (SPEC-0027, REQ-491).
        if (url.searchParams.get('view') === '1' && signalsEnabled(env)) {
          await signal({
            kind: 'record_open',
            source: 'app',
            id: record.id,
            ...recordState(ledger, record.id, todayFor()),
          });
        }
        json(res, 200, {
          id: record.id,
          type: record.type,
          data: record.data,
          body: record.body,
          file: record.file,
          backlinks,
          // For the edit forms (SPEC-0019, REQ-311): the digest the save sends back as `base`.
          digest: await recordDigest(options.root, record.id),
          editable: blocker === undefined,
          ...(blocker !== undefined ? { editableReason: blocker } : {}),
        });
        return;
      }
      // The numbers behind the charts (SPEC-0026, REQ-483 to REQ-486). Read only.
      if (path === '/api/visuals') {
        const ledger = await loadLedger(options.root);
        json(res, 200, {
          timeline: goalTimeline(ledger, todayFor()),
          projects: projectSummaries(ledger, todayFor()),
          freshness: freshnessMap(ledger, todayFor()),
        });
        return;
      }
      const graph = /^\/api\/graph\/([A-Z]+-\d{4,})$/.exec(path);
      if (graph?.[1]) {
        const result = factGraph(await loadLedger(options.root), graph[1], todayFor());
        if (result === undefined) throw new HttpError(404, `${graph[1]} is not a fact here`);
        json(res, 200, result);
        return;
      }
      // The surfaces that repeat a fact (REQ-311). Read only.
      const imp = /^\/api\/impact\/([A-Z]+-\d{4,})$/.exec(path);
      if (imp?.[1]) {
        const ledger = await loadLedger(options.root);
        const record = ledger.records.find((r) => r.id === imp[1]);
        if (record?.type !== 'fact') throw new HttpError(404, `${imp[1]} is not a fact here`);
        json(res, 200, impactOf(ledger, record.id, todayFor()));
        return;
      }
      throw new HttpError(404, 'not found');
    }

    if (method !== 'POST') throw new HttpError(405, 'method not allowed');
    const action = /^\/api\/([a-z-]+)(?:\/([A-Z]+-\d{4,}))?$/.exec(path);
    // Writes come only from this page: same origin, JSON, and the per-launch token.
    const origin = req.headers.origin;
    const editRoute = action?.[1] !== undefined && EDIT_ROUTES.has(action[1]);
    const flagRoute = action?.[1] === FLAG_ROUTE;
    if (editRoute || flagRoute) {
      // The edit routes need an Origin, and it must be this workspace (REQ-316).
      if (origin === undefined || ![...allowedHosts()].some((h) => origin === `http://${h}`)) {
        throw new HttpError(403, 'writes from another origin, or with no origin, are refused');
      }
    } else if (origin !== undefined && !allowedHosts().has(origin.replace(/^http:\/\//, ''))) {
      throw new HttpError(403, 'cross-origin writes are refused');
    }
    if (!tokenMatches(req.headers['x-brain-token'], token))
      throw new HttpError(403, 'missing or wrong workspace token');
    if (!(req.headers['content-type'] ?? '').startsWith('application/json')) {
      throw new HttpError(415, 'writes must be JSON');
    }
    const big = action?.[1] === 'create' || action?.[1] === 'save';
    const body = await readJson(req, big ? MAX_RECORD_BODY : MAX_BODY);
    const ops = opsFor();
    if (!action?.[1]) throw new HttpError(404, 'not found');
    const id = action[2];
    if (editRoute) {
      await handleEdit(res, action[1], id, body);
      return;
    }
    if (flagRoute) {
      await handleFlag(res, id, body);
      return;
    }
    const needId = (): string => {
      if (!id) throw new HttpError(400, 'this action needs a record id in the path');
      return id;
    };
    const ledger = await loadLedger(options.root);
    let written;
    switch (action[1]) {
      case 'capture': {
        const owner = await personFor(ledger, str(body, 'owner'));
        written = await captureItem(
          options.root,
          { title: str(body, 'title') ?? '', owner, note: str(body, 'note') ?? '' },
          ops,
        );
        break;
      }
      case 'triage': {
        const kind = str(body, 'action');
        let input: TriageAction;
        if (kind === 'accept') {
          const owner = str(body, 'owner');
          const due = date(body, 'due');
          const next = str(body, 'next_action');
          const planned = date(body, 'planned_for');
          input = {
            action: 'accept',
            ...(owner ? { owner } : {}),
            ...(due ? { due } : {}),
            ...(next ? { next_action: next } : {}),
            ...(planned ? { planned_for: planned } : {}),
          };
        } else if (kind === 'decline')
          input = { action: 'decline', reason: str(body, 'reason') ?? '' };
        else if (kind === 'duplicate') input = { action: 'duplicate', of: str(body, 'of') ?? '' };
        else if (kind === 'snooze') input = { action: 'snooze', until: date(body, 'until') ?? '' };
        else throw new HttpError(400, 'action must be accept, decline, duplicate or snooze');
        written = await triageItem(options.root, needId(), input, ops);
        break;
      }
      case 'plan': {
        const est = body.estimate_minutes;
        if (
          est !== undefined &&
          est !== null &&
          (typeof est !== 'number' || !Number.isInteger(est) || est <= 0)
        ) {
          throw new HttpError(400, 'estimate_minutes must be a positive whole number');
        }
        written = await planItem(
          options.root,
          needId(),
          {
            date: date(body, 'date') ?? null,
            ...(est !== undefined ? { estimate_minutes: est } : {}),
            ...(body.when !== undefined ? { when: str(body, 'when') ?? null } : {}),
          },
          ops,
        );
        break;
      }
      case 'start':
        written = await activateWorkItem(options.root, needId(), ops);
        break;
      case 'done':
        written = await closeRecord(options.root, needId(), ops);
        break;
      case 'stop':
        written = await stopRecord(options.root, needId(), str(body, 'reason') ?? '', ops);
        break;
      case 'approve':
      case 'reject': {
        const who = await personFor(ledger, str(body, 'as'));
        if (id !== undefined) {
          // A work item proposed in place (REQ-238).
          written =
            action[1] === 'approve'
              ? await acceptProposed(options.root, id, who, ops)
              : await rejectProposed(options.root, id, who, str(body, 'reason') ?? '', ops);
          break;
        }
        const name = str(body, 'name') ?? '';
        if (!isProposalName(name)) throw new HttpError(400, 'name must look like WI-0008-1');
        const digest = str(body, 'digest');
        if (action[1] === 'approve' && digest === undefined) {
          throw new HttpError(400, 'approve needs the digest of the diff on screen');
        }
        const reviewed =
          action[1] === 'approve'
            ? await approveProposal(options.root, name, who, {
                ...ops,
                ...(digest !== undefined ? { digest } : {}),
                ...(body.allow_stale === true ? { allowStale: true } : {}),
              })
            : await rejectProposal(options.root, name, who, str(body, 'reason') ?? '', ops);
        json(res, 200, {
          ok: true,
          id: reviewed.target,
          outcome: reviewed.outcome,
          archived: reviewed.archived,
          ...(reviewed.written !== undefined ? { file: reviewed.written } : {}),
        });
        return;
      }
      case 'routine-done':
        written = await completeRoutine(options.root, needId(), str(body, 'note') ?? '', ops);
        break;
      default:
        throw new HttpError(404, 'not found');
    }
    json(res, 200, { ok: true, id: written.id, status: written.data.status, file: written.file });
  };

  const server = createServer((req, res) => {
    handle(req, res).catch(async (error: unknown) => {
      if (error instanceof GateError) {
        await noteRefusal(error);
        json(res, 409, { error: error.message, issues: error.issues.map((i) => formatIssue(i)) });
      } else if (error instanceof HttpError) {
        json(res, error.status, { error: error.message });
      } else {
        json(res, 500, { error: 'the workspace hit an unexpected error; see the terminal' });
        process.stderr.write(
          `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
        );
      }
    });
  });

  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolveListen();
    });
  });
  port = (server.address() as AddressInfo).port;
  return {
    server,
    port,
    token,
    url: `http://127.0.0.1:${String(port)}/`,
    close: () =>
      new Promise<void>((done) => {
        server.close(() => {
          done();
        });
        server.closeAllConnections();
      }),
  };
}
