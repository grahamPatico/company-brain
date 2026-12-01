import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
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
  type Ledger,
  type OperationOptions,
  type TriageAction,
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
};
const MAX_BODY = 64 * 1024;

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

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'request body too large');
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
    timeline: timeline(ledger).slice(-80).reverse(),
  };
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
        json(res, 200, {
          id: record.id,
          type: record.type,
          data: record.data,
          body: record.body,
          file: record.file,
          backlinks,
        });
        return;
      }
      throw new HttpError(404, 'not found');
    }

    if (method !== 'POST') throw new HttpError(405, 'method not allowed');
    // Writes come only from this page: same origin, JSON, and the per-launch token.
    const origin = req.headers.origin;
    if (origin !== undefined && !allowedHosts().has(origin.replace(/^http:\/\//, ''))) {
      throw new HttpError(403, 'cross-origin writes are refused');
    }
    if (req.headers['x-brain-token'] !== token)
      throw new HttpError(403, 'missing or wrong workspace token');
    if (!(req.headers['content-type'] ?? '').startsWith('application/json')) {
      throw new HttpError(415, 'writes must be JSON');
    }
    const body = await readJson(req);
    const ops = opsFor();
    const action = /^\/api\/([a-z-]+)(?:\/([A-Z]+-\d{4,}))?$/.exec(path);
    if (!action?.[1]) throw new HttpError(404, 'not found');
    const id = action[2];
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
    handle(req, res).catch((error: unknown) => {
      if (error instanceof GateError) {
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
