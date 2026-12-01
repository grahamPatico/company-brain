import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runRetro } from '@company-brain/ledger';
import { startWorkspace, type Workspace } from '../src/index.js';

const demo = fileURLToPath(new URL('../../../examples/demo/ledger', import.meta.url));
const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const TODAY = '2026-11-30';
const TOKEN = 'test-token';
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

const post = (path: string, body: unknown, headers: Record<string, string> = {}): Promise<Reply> =>
  raw(
    'POST',
    path,
    { 'content-type': 'application/json', 'x-brain-token': TOKEN, ...headers },
    JSON.stringify(body),
  );

const getJson = async <T>(path: string): Promise<T> =>
  JSON.parse((await raw('GET', path)).text) as T;

const read = (file: string): Promise<string> => readFile(join(root, file), 'utf8');

interface Diff {
  entry: { target: string; kind: string; author: string; stale: boolean };
  changed: { field: string }[];
  body: { lines?: unknown[] };
  digest: string;
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'brain-app-inbox-'));
  await cp(demo, root, { recursive: true });
  ws = await startWorkspace({ root, port: 0, as: 'maya', today: TODAY, token: TOKEN });
});
afterEach(async () => {
  await ws.close();
  await rm(root, { recursive: true, force: true });
});

describe('the Proposals view (SPEC-0015)', () => {
  it('REQ-243 has a sidebar entry with a count, a list and one diff', async () => {
    const page = (await raw('GET', '/')).text;
    expect(page).toContain('href="#proposals"');
    expect(page).toContain('id="proposal-count"');
    const state = await getJson<{ proposalsWaiting: number }>('/api/state');
    expect(state.proposalsWaiting).toBe(3);
    const list = await getJson<{ proposals: { name: string }[]; inPlace: unknown[] }>(
      '/api/proposals',
    );
    expect(list.proposals.map((p) => p.name)).toEqual(['FACT-0002-1', 'FACT-0001-1', 'WI-0011-1']);
    expect(list.inPlace).toEqual([]);
    const diff = await getJson<Diff>('/api/proposal/FACT-0001-1');
    expect(diff.entry).toMatchObject({
      target: 'FACT-0001',
      kind: 'change',
      author: 'support agent',
    });
    expect(diff.changed.map((c) => c.field)).toContain('title');
    expect(diff.body.lines).toBeDefined();
  });

  it('REQ-243 reads nothing but <ID>-<n> names', async () => {
    for (const bad of [
      '..%2Fconfig.yaml',
      'config.yaml',
      'WI-0011',
      'archive',
      '%2E%2E%2Fwork%2FWI-0001-1',
    ]) {
      expect((await raw('GET', `/api/proposal/${bad}`)).status).toBe(400);
    }
    expect((await raw('GET', '/api/proposal/WI-0099-1')).status).toBe(409);
  });

  it('REQ-244 the page shows text as text, with STALE and WARNING as words', async () => {
    const js = await readFile(join(publicDir, 'app.js'), 'utf8');
    expect(js).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML/);
    expect(js).toContain("tag('STALE'");
    expect(js).toContain("tag('WARNING'");
    expect(js).toContain('Show the full body diff');
    // Proposal text with markup comes back as JSON data, never as HTML.
    const text = await read('proposals/WI-0011-1.md');
    await writeFile(
      join(root, 'proposals/WI-0011-1.md'),
      text.replace('Nothing for this step.', '<script>alert(1)</script>'),
    );
    const reply = await getJson<{ body: { lines: { op: string; text: string }[] } }>(
      '/api/proposal/WI-0011-1',
    );
    expect(reply.body.lines).toContainEqual({ op: '+', text: '<script>alert(1)</script>' });
  });

  it('REQ-244 approve calls the library with the digest and archives; reject needs a reason', async () => {
    const diff = await getJson<Diff>('/api/proposal/FACT-0002-1');
    expect((await post('/api/approve', { name: 'FACT-0002-1' })).status).toBe(400);
    const wrong = await post('/api/approve', { name: 'FACT-0002-1', digest: 'old' });
    expect(wrong.status).toBe(409);
    expect(wrong.text).toContain('changed after the diff');
    const ok = await post('/api/approve', { name: 'FACT-0002-1', digest: diff.digest });
    expect(ok.status).toBe(200);
    expect(JSON.parse(ok.text)).toMatchObject({
      outcome: 'approved',
      file: 'facts/FACT-0002.md',
      archived: 'proposals/archive/FACT-0002-1.md',
    });
    expect(await read('proposals/archive/FACT-0002-1.md')).toContain('# by: maya');
    const noReason = await post('/api/reject', { name: 'FACT-0001-1' });
    expect(noReason.status).toBe(409);
    expect(noReason.text).toContain('reason');
    const factBefore = await read('facts/FACT-0001.md');
    const rejected = await post('/api/reject', {
      name: 'FACT-0001-1',
      reason: 'Not signed',
      as: 'sam',
    });
    expect(rejected.status).toBe(200);
    expect(await read('facts/FACT-0001.md')).toBe(factBefore);
    expect(await read('proposals/archive/FACT-0001-1.md')).toContain('# reason: Not signed');
    expect((await getJson<{ proposalsWaiting: number }>('/api/state')).proposalsWaiting).toBe(1);
  });

  it('REQ-245 approve and reject need the token, the same origin and JSON', async () => {
    const diff = await getJson<Diff>('/api/proposal/FACT-0002-1');
    const body = { name: 'FACT-0002-1', digest: diff.digest };
    expect((await post('/api/approve', body, { 'x-brain-token': 'wrong' })).status).toBe(403);
    expect((await post('/api/approve', body, { origin: 'http://evil.example' })).status).toBe(403);
    expect(
      (
        await raw(
          'POST',
          '/api/approve',
          { 'x-brain-token': TOKEN, 'content-type': 'text/plain' },
          JSON.stringify(body),
        )
      ).status,
    ).toBe(415);
    expect(
      (await post('/api/reject', { name: 'FACT-0002-1', reason: 'x' }, { 'x-brain-token': '' }))
        .status,
    ).toBe(403);
    expect(existsSync(join(root, 'proposals/FACT-0002-1.md'))).toBe(true);
    expect(existsSync(join(root, 'facts/FACT-0002.md'))).toBe(false);
    expect(ws.url.startsWith('http://127.0.0.1:')).toBe(true);
  });

  it('REQ-245 a gate refusal comes back in plain words with the gate named', async () => {
    const text = await read('proposals/WI-0011-1.md');
    await writeFile(
      join(root, 'proposals/WI-0011-1.md'),
      text.replace('checker: sam', 'checker: maya'),
    );
    const diff = await getJson<Diff>('/api/proposal/WI-0011-1');
    const refused = await post('/api/approve', { name: 'WI-0011-1', digest: diff.digest });
    expect(refused.status).toBe(409);
    const reply = JSON.parse(refused.text) as { error: string; issues: string[] };
    expect(reply.error).toContain('a gate failed');
    expect(reply.issues.join(' ')).toContain('[G1 one owner]');
    expect(existsSync(join(root, 'proposals/WI-0011-1.md'))).toBe(true);
    const js = await readFile(join(publicDir, 'app.js'), 'utf8');
    // Refusals reach the live region (the toast has role=status and aria-live).
    expect(js).toContain('say(`Not saved. ${error.message}`)');
  });

  it('REQ-238 REQ-243 accepts and rejects work items proposed in place', async () => {
    // Write two proposed work items directly, as ledger_propose would.
    for (const [id, title] of [
      ['WI-0090', 'Idea A'],
      ['WI-0091', 'Idea B'],
    ] as const) {
      await writeFile(
        join(root, `work/${id}.md`),
        `---\nid: ${id}\ntype: work_item\ntitle: ${title}\nowner: maya\nstatus: proposed\nkind: task\ncreated: ${TODAY}\nupdated: ${TODAY}\nnext_action: think\ndue: 2026-12-20\nrisk_class: low\nchecker: maya\n---\n`,
      );
    }
    const list = await getJson<{ inPlace: { id: string }[] }>('/api/proposals');
    expect(list.inPlace.map((i) => i.id)).toEqual(['WI-0090', 'WI-0091']);
    expect((await post('/api/approve/WI-0090', {})).status).toBe(200);
    expect(await read('work/WI-0090.md')).toContain('status: ready');
    expect((await post('/api/reject/WI-0091', {})).status).toBe(409);
    expect((await post('/api/reject/WI-0091', { reason: 'later' })).status).toBe(200);
    expect(await read('work/WI-0091.md')).toContain('status: stopped');
    expect((await post('/api/approve/WI-0001', {})).status).toBe(409);
  });
});

describe('retro proposals in the workspace (SPEC-0021)', () => {
  it('REQ-376 a retro proposal shows in the Proposals list and the count, and no retro route exists', async () => {
    const before = await getJson<{ proposalsWaiting: number }>('/api/state');
    await mkdir(join(root, 'misses'), { recursive: true });
    await writeFile(
      join(root, 'misses/MISS-0090.md'),
      `---\nid: MISS-0090\ntype: miss\ntitle: Forgot the step\nowner: maya\nstatus: open\ncreated: ${TODAY}\nupdated: ${TODAY}\nwhat_happened: it was forgotten\n---\n`,
    );
    const result = await runRetro(root, { today: TODAY, as: 'maya' });
    const id = result.findings.find((f) => f.key === 'no-check:MISS-0090')?.id ?? '';
    expect(id).toMatch(/^WI-\d{4}$/);
    const list = await getJson<{ inPlace: { id: string }[] }>('/api/proposals');
    expect(list.inPlace.map((i) => i.id)).toContain(id);
    const after = await getJson<{ proposalsWaiting: number }>('/api/state');
    expect(after.proposalsWaiting).toBe(before.proposalsWaiting + result.written);
    expect((await raw('GET', '/api/retro')).status).toBe(404);
    expect((await post('/api/retro', {})).status).toBe(404);
    const record = await getJson<{ body: string }>(`/api/record/${id}`);
    expect(record.body).toContain('Retro-key: no-check:MISS-0090');
  });
});
