// Shared seams for the SPEC-0023 tests (REQ-441): a fake fetch that answers from recorded JSON
// under test/fixtures/import, a fake clock and sleep, a temporary ledger, and a global fetch
// that fails the test, so no test can make a real request.
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify } from 'yaml';
import { vi } from 'vitest';
import { run } from '../src/index.js';
import type { ImportDeps } from '../src/connectors.js';

export const TODAY = '2026-12-01';
export const fixtureDir = fileURLToPath(new URL('./fixtures/import/', import.meta.url));
export const ROOT_PAGE = '1a2b3c4d00004000800000000000a001';
export const CHILD_PAGE = '1a2b3c4d00004000800000000000a002';
export const REPO = 'example-org/example-repo';
export const BODY_MARKER = 'BODY-MARKER';

export async function fixture(name: string): Promise<unknown> {
  return JSON.parse(await readFile(join(fixtureDir, name), 'utf8')) as unknown;
}

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

export interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
}

/** Answers one request; return undefined for a 404. */
export type Route = (
  call: Call,
  signal: AbortSignal | undefined,
) => Response | Promise<Response | undefined> | undefined;

export interface FakeNet {
  deps: Partial<Omit<ImportDeps, 'env'>>;
  calls: Call[];
  sleeps: number[];
  /** Resolve the request timers that are pending, as if 20 seconds passed. */
  timeOut: () => void;
  /** Move the fake clock forward. */
  advance: (ms: number) => void;
}

/** A fake fetch, clock and sleep. Rate limit sleeps resolve at once; request timers wait. */
export function fakeNet(route: Route): FakeNet {
  const calls: Call[] = [];
  const sleeps: number[] = [];
  const timers = new Set<() => void>();
  let clock = Date.parse(`${TODAY}T09:00:00Z`);
  const fetch = (input: string, init: RequestInit): Promise<Response> => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init.headers ?? {}) as Record<string, string>)) {
      headers[k] = v;
    }
    const call: Call = {
      method: init.method ?? 'GET',
      url: input,
      headers,
      ...(typeof init.body === 'string' ? { body: init.body } : {}),
    };
    calls.push(call);
    try {
      return Promise.resolve(route(call, init.signal ?? undefined)).then(
        (answer) => answer ?? json({ message: 'not found' }, 404),
      );
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
  const sleep = (ms: number, signal?: AbortSignal): Promise<void> => {
    if (signal === undefined) {
      sleeps.push(ms);
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const fire = (): void => {
        timers.delete(fire);
        resolve();
      };
      timers.add(fire);
      signal.addEventListener('abort', () => {
        timers.delete(fire);
        reject(new Error('aborted'));
      });
    });
  };
  return {
    deps: { fetch, sleep, now: () => clock },
    calls,
    sleeps,
    timeOut: () => {
      for (const fire of [...timers]) fire();
    },
    advance: (ms) => {
      clock += ms;
    },
  };
}

/** A request that never answers until its signal aborts. */
export function hang(signal: AbortSignal | undefined): Promise<Response> {
  return new Promise((_, reject) => {
    signal?.addEventListener('abort', () => {
      reject(new Error('aborted'));
    });
  });
}

/** Stub the global fetch with one that fails; returns the count of calls it saw. */
export function failGlobalFetch(): { count: () => number } {
  let n = 0;
  vi.stubGlobal('fetch', () => {
    n += 1;
    throw new Error('a test made a real network request');
  });
  return { count: () => n };
}

/** The full seams of a client, for a test that drives `ImportClient` directly. */
export function clientDeps(net: FakeNet, fetch?: ImportDeps['fetch']): ImportDeps {
  const { fetch: fake, now, sleep } = net.deps;
  if (fake === undefined || now === undefined || sleep === undefined) throw new Error('no deps');
  return { fetch: fetch ?? fake, now, sleep, env: {} };
}

export interface ImportLedger {
  cwd: string;
  root: string;
  cleanup: () => Promise<void>;
}

export const CONNECTORS = {
  github: { owner: 'ana', checker: 'ben', token_env: 'BRAIN_GITHUB_TOKEN' },
  notion: { owner: 'ana', checker: 'ben', token_env: 'BRAIN_NOTION_TOKEN' },
};

/** A temporary ledger outside the repository with owners ana and ben; null leaves out connectors. */
export async function importLedger(connectors: unknown = CONNECTORS): Promise<ImportLedger> {
  const cwd = await mkdtemp(join(tmpdir(), 'brain-import-'));
  const root = join(cwd, 'ledger');
  await mkdir(root, { recursive: true });
  const config: Record<string, unknown> = {
    owners: [
      { handle: 'ana', wip_cap: 3 },
      { handle: 'ben', wip_cap: 3 },
    ],
    default_wip_cap: 3,
  };
  if (connectors !== null) config.connectors = connectors;
  await writeFile(join(root, 'config.yaml'), stringify(config));
  return { cwd, root, cleanup: () => rm(cwd, { recursive: true, force: true }) };
}

export interface BrainResult {
  code: number;
  stdout: string;
  stderr: string;
}

export async function brainIn(
  cwd: string,
  net: FakeNet,
  env: Record<string, string | undefined>,
  ...argv: string[]
): Promise<BrainResult> {
  return brainOn(TODAY, cwd, net, env, ...argv);
}

/** `brainIn` on another day. */
export async function brainOn(
  today: string,
  cwd: string,
  net: FakeNet,
  env: Record<string, string | undefined>,
  ...argv: string[]
): Promise<BrainResult> {
  let stdout = '';
  let stderr = '';
  const code = await run(['--today', today, '--ledger', 'ledger', ...argv], {
    cwd,
    env,
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    connectors: net.deps,
  });
  return { code, stdout, stderr };
}

/** Every file under a folder with the SHA-256 of its bytes. */
export async function hashes(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (rel: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(path);
      else
        out[path] = createHash('sha256')
          .update(await readFile(join(root, path)))
          .digest('hex');
    }
  };
  await walk('');
  return out;
}

/** The text of every file under a folder, joined. */
export async function allText(root: string): Promise<string> {
  const parts: string[] = [];
  for (const path of Object.keys(await hashes(root))) {
    parts.push(await readFile(join(root, path), 'utf8'));
  }
  return parts.join('\n');
}

export const added = (before: Record<string, string>, after: Record<string, string>): string[] =>
  Object.keys(after)
    .filter((k) => !(k in before))
    .sort();

export const changedFiles = (
  before: Record<string, string>,
  after: Record<string, string>,
): string[] =>
  Object.keys(before)
    .filter((k) => k in after && after[k] !== before[k])
    .sort();
