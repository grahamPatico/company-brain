// SPEC-0025 in the workspace: GET /api/search and the palette (REQ-475), GET /api/todo and the
// Day / Week / Month switch on Today (REQ-478). Run on a copy of the demo ledger.
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringifyRecord } from '@company-brain/ledger';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startWorkspace, type Workspace } from '../src/index.js';

const demo = fileURLToPath(new URL('../../../examples/demo/ledger', import.meta.url));
const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const TODAY = '2026-12-01';
let root: string;
let ws: Workspace;

function get(path: string): Promise<{ status: number; text: string }> {
  return new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port: ws.port, method: 'GET', path }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (text += chunk));
      res.on('end', () => {
        done({ status: res.statusCode ?? 0, text });
      });
    });
    req.on('error', fail);
    req.end();
  });
}

/** The body of one function in app.js, from its declaration to the next top-level function. */
function fnBody(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`);
  expect(start).toBeGreaterThan(-1);
  const end = source.indexOf('\nfunction ', start + 1);
  const asyncEnd = source.indexOf('\nasync function ', start + 1);
  const stops = [end, asyncEnd].filter((i) => i !== -1);
  return source.slice(start, stops.length ? Math.min(...stops) : undefined);
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'brain-app-find-'));
  await cp(demo, root, { recursive: true });
  await writeFile(
    join(root, 'work', 'WI-0999.md'),
    stringifyRecord(
      {
        id: 'WI-0999',
        type: 'work_item',
        title: 'Escape test <script>alert(1)</script>',
        owner: 'maya',
        status: 'triage',
        kind: 'ticket',
        created: '2026-11-30',
        updated: '2026-11-30',
        risk_class: 'low',
        next_action: 'look at it',
        due: '2026-12-20',
        checker: 'sam',
      },
      'Body with <img src=x onerror=alert(1)> zebrafish.\n',
    ),
  );
  ws = await startWorkspace({ root, port: 0, as: 'maya', today: TODAY, token: 'test-token' });
});
afterAll(async () => {
  await ws.close();
  await rm(root, { recursive: true, force: true });
});

interface Hits {
  total: number;
  hits: { id: string; type: string; snippet: string; title: string }[];
}

describe('GET /api/search (REQ-475)', () => {
  it('REQ-475 returns ranked hits, forgives typos and applies the filters', async () => {
    const r = await get('/api/search?q=wintr%20shiping');
    expect(r.status).toBe(200);
    const body = JSON.parse(r.text) as Hits;
    expect(body.hits[0]?.id).toBe('FACT-0001');
    const facts = JSON.parse((await get('/api/search?q=winter&type=fact')).text) as Hits;
    expect(facts.hits.every((h) => h.type === 'fact')).toBe(true);
    expect((await get('/api/search?q=winter&type=nope')).status).toBe(400);
  });

  it('REQ-475 caps the limit at 50 and an empty query finds nothing', async () => {
    const one = JSON.parse((await get('/api/search?q=the&limit=1')).text) as Hits;
    expect(one.hits).toHaveLength(1);
    const big = JSON.parse((await get('/api/search?q=the&limit=999')).text) as Hits;
    expect(big.hits.length).toBeLessThanOrEqual(50);
    const empty = JSON.parse((await get('/api/search?q=')).text) as Hits;
    expect(empty).toMatchObject({ total: 0, hits: [] });
  });

  it('REQ-475 record text comes back as JSON text, and the palette never parses it as HTML', async () => {
    const body = JSON.parse((await get('/api/search?q=zebrafish')).text) as Hits;
    expect(body.hits[0]?.id).toBe('WI-0999');
    expect(body.hits[0]?.title).toContain('<script>');
    expect(body.hits[0]?.snippet).toContain('<img');
    const source = await readFile(join(publicDir, 'app.js'), 'utf8');
    for (const name of ['drawSearch', 'rankedRow', 'searchRow']) {
      expect(fnBody(source, name)).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML/);
    }
  });

  it('REQ-475 the palette asks /api/search, keeps the New entries and drops stale answers', async () => {
    const source = await readFile(join(publicDir, 'app.js'), 'utf8');
    const draw = fnBody(source, 'drawSearch');
    expect(draw).toContain('/api/search?q=');
    expect(draw).toContain('news()');
    expect(draw).toMatch(/searchSeq/);
    expect(draw).not.toContain('post(');
  });
});

describe('GET /api/todo and the Today switch (REQ-478)', () => {
  it('REQ-478 returns the list for each horizon with its Markdown, and rejects a bad one', async () => {
    for (const [horizon, to] of [
      ['day', TODAY],
      ['week', '2026-12-07'],
      ['month', '2026-12-30'],
    ]) {
      const r = await get(`/api/todo?horizon=${horizon ?? ''}`);
      expect(r.status).toBe(200);
      const body = JSON.parse(r.text) as {
        horizon: string;
        to: string;
        person: string;
        markdown: string;
      };
      expect(body).toMatchObject({ horizon, to, person: 'maya' });
      expect(body.markdown.startsWith('# To do for maya')).toBe(true);
    }
    const plain = JSON.parse((await get('/api/todo')).text) as { horizon: string };
    expect(plain.horizon).toBe('day');
    expect((await get('/api/todo?horizon=year')).status).toBe(400);
    expect((await get('/api/todo?as=zed')).status).toBe(400);
  });

  it('REQ-478 Today has an accessible Day / Week / Month switch and Copy Markdown, with no write', async () => {
    const source = await readFile(join(publicDir, 'app.js'), 'utf8');
    const bar = fnBody(source, 'horizonBar');
    expect(bar).toContain('aria-pressed');
    expect(bar).toContain("role: 'group'");
    expect(bar).toContain('Copy Markdown');
    const view = fnBody(source, 'viewHorizon');
    expect(view).toContain('fetchTodo(');
    expect(fnBody(source, 'fetchTodo')).toContain('/api/todo?horizon=');
    for (const body of [bar, view, fnBody(source, 'todoRow'), fnBody(source, 'copyTodo')]) {
      expect(body).not.toContain('post(');
      expect(body).not.toMatch(/innerHTML/);
    }
    const today = fnBody(source, 'viewToday');
    expect(today).toContain('horizonBar()');
    expect(today).toContain('viewHorizon(todoHorizon)');
  });

  it('REQ-478 the sidebar gets no new item', async () => {
    const html = await readFile(join(publicDir, 'index.html'), 'utf8');
    expect(html).not.toMatch(/data-view="(todo|search|find)"/);
  });
});
