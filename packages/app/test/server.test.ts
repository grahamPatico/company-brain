import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkLedger, loadLedger } from '@company-brain/ledger';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startWorkspace, type Workspace } from '../src/index.js';

const demo = fileURLToPath(new URL('../../../examples/demo/ledger', import.meta.url));
const TODAY = '2026-11-30';
const TOKEN = 'test-token';
let root: string;
let ws: Workspace;

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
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
        done({ status: res.statusCode ?? 0, headers: res.headers, text });
      });
    });
    req.on('error', fail);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function post(path: string, body: unknown, headers: Record<string, string> = {}): Promise<Reply> {
  return raw(
    'POST',
    path,
    { 'content-type': 'application/json', 'x-brain-token': TOKEN, ...headers },
    JSON.stringify(body),
  );
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'brain-app-'));
  await cp(demo, root, { recursive: true });
  ws = await startWorkspace({ root, port: 0, as: 'maya', today: TODAY, token: TOKEN });
});
afterEach(async () => {
  await ws.close();
  await rm(root, { recursive: true, force: true });
});

describe('workspace server', () => {
  it('REQ-150 binds to 127.0.0.1 and refuses unknown hosts', async () => {
    expect(ws.url).toBe(`http://127.0.0.1:${String(ws.port)}/`);
    expect((await raw('GET', '/', { host: 'evil.example' })).status).toBe(421);
    expect((await raw('GET', '/', { host: `localhost:${String(ws.port)}` })).status).toBe(200);
  });

  it('REQ-150 embeds the token and sends a strict content security policy', async () => {
    const page = await raw('GET', '/');
    expect(page.text).toContain(`content="${TOKEN}"`);
    expect(page.text).not.toContain('__BRAIN_TOKEN__');
    const csp = String(page.headers['content-security-policy']);
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain('unsafe-inline');
    expect(page.headers['x-content-type-options']).toBe('nosniff');
    expect((await raw('GET', '/app.js')).status).toBe(200);
    expect((await raw('GET', '/app.css')).status).toBe(200);
  });

  it('REQ-150 refuses writes without the token, from another origin, or not as JSON', async () => {
    const body = { title: 'Sneaky' };
    expect((await post('/api/capture', body, { 'x-brain-token': 'wrong' })).status).toBe(403);
    expect((await post('/api/capture', body, { origin: 'http://evil.example' })).status).toBe(403);
    expect(
      (
        await raw(
          'POST',
          '/api/capture',
          { 'x-brain-token': TOKEN, 'content-type': 'text/plain' },
          'title=x',
        )
      ).status,
    ).toBe(415);
    expect((await raw('DELETE', '/api/capture')).status).toBe(405);
    const ok = await post('/api/capture', body, { origin: `http://127.0.0.1:${String(ws.port)}` });
    expect(ok.status).toBe(200);
  });

  it('REQ-146 REQ-151 serves state with the agenda, people and roles', async () => {
    const state = JSON.parse((await raw('GET', '/api/state')).text) as {
      person: string;
      people: string[];
      agenda: { planned: { id: string }[]; triage: unknown[] };
      records: { id: string; person: string }[];
    };
    expect(state.person).toBe('maya');
    expect(state.people).toEqual(['maya', 'sam']);
    expect(state.agenda.planned.map((i) => i.id)).toEqual(['WI-0003']);
    expect(state.agenda.triage).toHaveLength(2);
    expect(state.records.find((r) => r.id === 'WI-0001')?.person).toBe('sam');
    expect((await raw('GET', '/api/state?as=nobody')).status).toBe(400);
    const sam = JSON.parse((await raw('GET', '/api/state?as=sam')).text) as { person: string };
    expect(sam.person).toBe('sam');
  });

  it('REQ-151 serves a record with its backlinks', async () => {
    const rec = JSON.parse((await raw('GET', '/api/record/GOAL-0001')).text) as {
      backlinks: { id: string }[];
    };
    expect(rec.backlinks.map((b) => b.id)).toContain('WI-0001');
    expect((await raw('GET', '/api/record/WI-9999')).status).toBe(404);
  });

  it('REQ-148 serves the context brief and llms.txt', async () => {
    const brief = await raw('GET', '/context.md');
    expect(brief.text).toContain(`# Where things stand (${TODAY})`);
    expect(String(brief.headers['content-type'])).toContain('text/markdown');
    expect((await raw('GET', '/llms.txt')).text).toContain('/context.md');
  });

  it('REQ-152 REQ-153 captures, triages, plans and completes through the API', async () => {
    const captured = JSON.parse(
      (await post('/api/capture', { title: 'Order more boxes' })).text,
    ) as { id: string };
    expect(
      (
        await post(`/api/triage/${captured.id}`, {
          action: 'accept',
          next_action: 'Email the supplier',
          planned_for: TODAY,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await post(`/api/plan/${captured.id}`, {
          date: TODAY,
          estimate_minutes: 15,
          when: 'after lunch',
        })
      ).status,
    ).toBe(200);
    expect(
      (await post(`/api/plan/${captured.id}`, { date: TODAY, estimate_minutes: -5 })).status,
    ).toBe(400);
    expect(
      (await post('/api/triage/WI-0005', { action: 'decline', reason: 'Answered in the FAQ' }))
        .status,
    ).toBe(200);
    expect(
      (await post('/api/triage/WI-0006', { action: 'snooze', until: '2026-12-07' })).status,
    ).toBe(200);
    expect((await post('/api/routine-done/WI-0002', { note: 'Sent' })).status).toBe(200);
    const refused = await post('/api/routine-done/WI-0003', {});
    expect(refused.status).toBe(409);
    expect(JSON.parse(refused.text)).toMatchObject({
      error: expect.stringContaining('not a routine') as unknown,
    });
    const file = await readFile(join(root, 'work', 'WI-0002.md'), 'utf8');
    expect(file).toContain('due: 2027-01-01');
    expect(checkLedger(await loadLedger(root), TODAY)).toEqual([]);
  });
});
