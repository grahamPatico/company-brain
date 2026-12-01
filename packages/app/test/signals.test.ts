// SPEC-0027 (draft) in the workspace: zero-hit searches, record views and refusals become local
// signals (REQ-491), and POST /api/flag with the Flag suspect button (REQ-492). The demo ledger is
// copied to `<tmp>/ledger`, so the signal file lands in `<tmp>/.brain`, never in the repository.
import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSignals } from '@company-brain/ledger';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startWorkspace, type Workspace } from '../src/index.js';

const demo = fileURLToPath(new URL('../../../examples/demo/ledger', import.meta.url));
const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const TODAY = '2026-12-01';
const TOKEN = 'test-token';
let dir: string;
let root: string;
let ws: Workspace;

interface Reply {
  status: number;
  text: string;
}

function raw(
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: string,
): Promise<Reply> {
  return new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port: ws.port, method, path, headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (text += chunk));
      res.on('end', () => {
        done({ status: res.statusCode ?? 0, text });
      });
    });
    req.on('error', fail);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

const origin = (): string => `http://127.0.0.1:${String(ws.port)}`;
const post = (path: string, body: unknown, headers: Record<string, string> = {}): Promise<Reply> =>
  raw(
    'POST',
    path,
    { 'content-type': 'application/json', 'x-brain-token': TOKEN, origin: origin(), ...headers },
    JSON.stringify(body),
  );

async function snapshot(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const walk = async (rel: string): Promise<void> => {
    for (const entry of await readdir(join(root, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(path);
      else out.set(path, await readFile(join(root, path), 'utf8'));
    }
  };
  await walk('');
  return out;
}

function fnBody(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`);
  expect(start).toBeGreaterThan(-1);
  const end = source.indexOf('\nfunction ', start + 1);
  const asyncEnd = source.indexOf('\nasync function ', start + 1);
  const stops = [end, asyncEnd].filter((i) => i !== -1);
  return source.slice(start, stops.length ? Math.min(...stops) : undefined);
}

beforeEach(async () => {
  vi.stubEnv('BRAIN_NO_SIGNALS', '0');
  dir = await mkdtemp(join(tmpdir(), 'brain-app-signals-'));
  root = join(dir, 'ledger');
  await cp(demo, root, { recursive: true });
  ws = await startWorkspace({ root, port: 0, as: 'maya', today: TODAY, token: TOKEN });
});
afterEach(async () => {
  await ws.close();
  await rm(dir, { recursive: true, force: true });
});

describe('workspace hooks (REQ-491)', () => {
  it('REQ-491 a zero-hit search is recorded once, a hit and an empty query are not', async () => {
    const before = await snapshot();
    const miss = await raw('GET', '/api/search?q=qzxv%20wpqj%20mrkl');
    expect(miss.status).toBe(200);
    expect(JSON.parse(miss.text)).toMatchObject({ total: 0 });
    await raw('GET', '/api/search?q=winter');
    await raw('GET', '/api/search?q=');
    expect(await snapshot()).toEqual(before);
    const events = await readSignals(root);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'search_zero',
      source: 'app',
      query: 'qzxv wpqj mrkl',
    });
  });

  it('REQ-491 a hostile query is stored as one plain line and a secret is not stored', async () => {
    await raw('GET', `/api/search?q=${encodeURIComponent('qzxv <i>wpqj</i>\n')}`);
    await raw('GET', `/api/search?q=${encodeURIComponent('ghp_abcdefghijklmnop1234')}`);
    const events = await readSignals(root);
    expect(events).toHaveLength(1);
    expect(events[0]?.kind === 'search_zero' && events[0].query).toBe('qzxv <i>wpqj</i>');
  });

  it('REQ-491 only the record view (?view=1) is an open; edit-form fetches are not', async () => {
    await raw('GET', '/api/record/FACT-0001');
    expect(await readSignals(root)).toEqual([]);
    const view = await raw('GET', '/api/record/FACT-0001?view=1');
    expect(view.status).toBe(200);
    const events = await readSignals(root);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'record_open', source: 'app', id: 'FACT-0001' });
    expect(events[0]).toHaveProperty('stale');
    expect(events[0]).toHaveProperty('out_of_sync');
  });

  it('REQ-491 a gate refusal on an edit route records the gate, never the request', async () => {
    const rec = JSON.parse((await raw('GET', '/api/record/WI-0008')).text) as { digest: string };
    const before = await snapshot();
    const r = await post('/api/save/WI-0008', { fields: { owner: 'nobody' }, base: rec.digest });
    expect(r.status).toBe(409);
    expect(await snapshot()).toEqual(before);
    const events = await readSignals(root);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'gate_refusal', source: 'app', gate: 'G1' });
    expect(JSON.stringify(events)).not.toContain('nobody');
  });

  it('REQ-491 with BRAIN_NO_SIGNALS=1 nothing is recorded and the answers are the same', async () => {
    vi.stubEnv('BRAIN_NO_SIGNALS', '1');
    const miss = await raw('GET', '/api/search?q=qzxv%20wpqj%20mrkl');
    expect(JSON.parse(miss.text)).toMatchObject({ total: 0 });
    await raw('GET', '/api/record/FACT-0001?view=1');
    expect(await readSignals(root)).toEqual([]);
  });
});

describe('POST /api/flag (REQ-492)', () => {
  it('REQ-492 records a flag on a current fact and an active surface, and changes no file', async () => {
    const before = await snapshot();
    const r = await post('/api/flag/FACT-0001', { reason: 'outdated', note: 'price changed' });
    expect(r.status, r.text).toBe(200);
    expect(JSON.parse(r.text)).toEqual({
      ok: true,
      id: 'FACT-0001',
      recorded: true,
      recording: true,
    });
    expect((await post('/api/flag/SURF-0001', { reason: 'unclear' })).status).toBe(200);
    expect(await snapshot()).toEqual(before);
    expect(
      (await readSignals(root)).map((e) => (e.kind === 'fact_flag' ? [e.id, e.reason_code] : [])),
    ).toEqual([
      ['FACT-0001', 'outdated'],
      ['SURF-0001', 'unclear'],
    ]);
  });

  it('REQ-492 needs this Origin, the token and JSON, like the edit routes', async () => {
    const body = { reason: 'outdated' };
    expect(
      (await post('/api/flag/FACT-0001', body, { origin: 'http://evil.example' })).status,
    ).toBe(403);
    const noOrigin = await raw(
      'POST',
      '/api/flag/FACT-0001',
      { 'content-type': 'application/json', 'x-brain-token': TOKEN },
      JSON.stringify(body),
    );
    expect(noOrigin.status).toBe(403);
    expect((await post('/api/flag/FACT-0001', body, { 'x-brain-token': 'wrong' })).status).toBe(
      403,
    );
    expect((await post('/api/flag/FACT-0001', body, { 'content-type': 'text/plain' })).status).toBe(
      415,
    );
    expect(await readSignals(root)).toEqual([]);
  });

  it('REQ-492 refuses a bad reason, an extra key, a missing id and a record that is not live', async () => {
    expect((await post('/api/flag/FACT-0001', { reason: 'approve' })).status).toBe(400);
    expect(
      (await post('/api/flag/FACT-0001', { reason: 'outdated', status: 'retired' })).status,
    ).toBe(400);
    expect((await post('/api/flag', { reason: 'outdated' })).status).toBe(400);
    expect((await post('/api/flag/WI-0008', { reason: 'outdated' })).status).toBe(400);
    expect((await post('/api/flag/FACT-0999', { reason: 'outdated' })).status).toBe(400);
    expect((await post('/api/flag/../../x', { reason: 'outdated' })).status).toBe(404);
    expect(await readSignals(root)).toEqual([]);
  });

  it('REQ-492 the Flag suspect button posts to /api/flag, shows text only and sits on live facts and surfaces', async () => {
    const source = await readFile(join(publicDir, 'app.js'), 'utf8');
    const button = fnBody(source, 'flagButton');
    expect(button).toContain('/api/flag/');
    expect(button).toContain("'Flag suspect'");
    expect(button).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/);
    expect(source).toMatch(/\/api\/record\/\$\{[^}]+\}\?view=1/);
    const tools = fnBody(source, 'editTools');
    expect(tools).toContain('flagButton(');
  });
});
