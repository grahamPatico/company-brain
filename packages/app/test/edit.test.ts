import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkLedger, loadLedger } from '@company-brain/ledger';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startWorkspace, type Workspace } from '../src/index.js';

const demo = fileURLToPath(new URL('../../../examples/demo/ledger', import.meta.url));
const repo = fileURLToPath(new URL('../../../', import.meta.url));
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
    // A refused oversized request may be closed before the whole body is sent.
    req.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EPIPE' || error.code === 'ECONNRESET') done({ status: 413, text: '' });
      else fail(error);
    });
    if (body !== undefined) req.write(body);
    req.end();
  });
}

const origin = (): string => `http://127.0.0.1:${String(ws.port)}`;

/** A write as the page sends it: JSON, the token and this workspace's Origin. */
const post = (path: string, body: unknown, headers: Record<string, string> = {}): Promise<Reply> =>
  raw(
    'POST',
    path,
    {
      'content-type': 'application/json',
      'x-brain-token': TOKEN,
      origin: origin(),
      ...headers,
    },
    JSON.stringify(body),
  );

const getJson = async <T>(path: string): Promise<T> =>
  JSON.parse((await raw('GET', path)).text) as T;

interface RecordReply {
  data: Record<string, unknown>;
  body: string;
  digest: string;
  editable: boolean;
  editableReason?: string;
}
const record = (id: string): Promise<RecordReply> => getJson<RecordReply>(`/api/record/${id}`);

/** Every file under the ledger, as text, to prove a refusal changed nothing. */
async function snapshot(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(rel);
      else out.set(rel, await readFile(join(root, rel), 'utf8'));
    }
  };
  await walk('');
  return out;
}

async function unchanged(act: () => Promise<Reply>, status: number | number[]): Promise<Reply> {
  const before = await snapshot();
  const reply = await act();
  expect([status].flat()).toContain(reply.status);
  expect(await snapshot()).toEqual(before);
  return reply;
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'brain-app-edit-'));
  await cp(demo, root, { recursive: true });
  ws = await startWorkspace({ root, port: 0, as: 'maya', today: TODAY, token: TOKEN });
});
afterEach(async () => {
  await ws.close();
  await rm(root, { recursive: true, force: true });
});

describe('edit routes (SPEC-0019)', () => {
  it('REQ-311 a record carries its digest and editable flag; impact only reads', async () => {
    const before = await snapshot();
    const fact = await record('FACT-0001');
    expect(fact.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(fact.editable).toBe(true);
    const done = await record('WI-0010');
    expect(done.editable).toBe(false);
    expect(done.editableReason).toContain('done');
    const goal = await record('GOAL-0001');
    expect(goal.editable).toBe(false);
    const impact = await getJson<{ fact: string; surfaces: { id: string }[] }>(
      '/api/impact/FACT-0001',
    );
    expect(impact.surfaces.map((s) => s.id)).toEqual(['SURF-0001']);
    expect((await raw('GET', '/api/impact/WI-0001')).status).toBe(404);
    expect(await snapshot()).toEqual(before);
  });

  it('REQ-312 creates each of the five types with its default status and no status key', async () => {
    const made: Record<string, unknown> = {};
    const create = async (type: string, fields: Record<string, unknown>, body = '') => {
      const reply = await post('/api/create', { type, fields, body });
      expect(reply.status, reply.text).toBe(200);
      return JSON.parse(reply.text) as {
        id: string;
        status: string;
        file: string;
        linked?: string;
      };
    };
    made.work = await create('work_item', {
      title: 'Write the returns page',
      kind: 'task',
      next_action: 'Draft it',
      due: '2026-12-20',
      risk_class: 'low',
      checker: 'sam',
    });
    expect(made.work).toMatchObject({ status: 'proposed' });
    const specReply = await create('spec', {
      title: 'Returns page plan',
      work_item: 'WI-0008',
      in_order_to: 'Cut return emails',
      done_test: 'The page is live',
    });
    expect(specReply).toMatchObject({ status: 'draft', linked: 'work/WI-0008.md' });
    expect(
      await create('fact', {
        title: 'Returns are free within 30 days',
        source: 'Returns policy',
        source_date: TODAY,
        grade: 'own_account',
      }),
    ).toMatchObject({ status: 'current' });
    const surf = await create('surface', {
      title: 'FAQ returns answer',
      location: 'faq: returns',
      cites: ['FACT-0001'],
    });
    expect(surf.status).toBe('active');
    expect(await readFile(join(root, surf.file), 'utf8')).toContain(`verified: ${TODAY}`);
    const dec = await create('decision', {
      title: 'Free returns',
      decided_by: 'maya',
      date: TODAY,
    });
    expect(dec.status).toBe('proposed');
    // owner defaults to the person the workspace acts as
    expect(await readFile(join(root, dec.file), 'utf8')).toContain('owner: maya');
    // a status, top level or in fields, is refused with nothing written
    await unchanged(
      () => post('/api/create', { type: 'spec', status: 'approved', fields: {} }),
      400,
    );
    await unchanged(
      () =>
        post('/api/create', {
          type: 'decision',
          fields: { title: 'x', decided_by: 'maya', date: TODAY, status: 'accepted' },
        }),
      400,
    );
    await unchanged(() => post('/api/create', { type: 'goal', fields: { title: 'x' } }), 400);
    expect(checkLedger(await loadLedger(root), TODAY)).toEqual([]);
  });

  it('REQ-313 saves, and answers stale, gate and bad key refusals', async () => {
    const rec = await record('WI-0008');
    const ok = await post('/api/save/WI-0008', {
      fields: { next_action: 'Call the courier' },
      body: 'New notes',
      base: rec.digest,
    });
    expect(ok.status, ok.text).toBe(200);
    expect(await readFile(join(root, 'work/WI-0008.md'), 'utf8')).toContain(
      'next_action: Call the courier',
    );
    const stale = await unchanged(
      () => post('/api/save/WI-0008', { fields: { title: 'x' }, base: rec.digest }),
      409,
    );
    expect(JSON.parse(stale.text)).toMatchObject({ stale: true });
    const fresh = await record('WI-0008');
    const gate = await unchanged(
      () => post('/api/save/WI-0008', { fields: { owner: 'nobody' }, base: fresh.digest }),
      409,
    );
    const reply = JSON.parse(gate.text) as { issues: string[] };
    expect(reply.issues.join(' ')).toContain('[G1 one owner]');
    const schema = await unchanged(
      () => post('/api/save/WI-0008', { fields: { due: 'soon' }, base: fresh.digest }),
      409,
    );
    expect(JSON.parse(schema.text)).toMatchObject({
      fields: { due: expect.any(String) as unknown },
    });
    await unchanged(
      () => post('/api/save/WI-0008', { fields: { budget: 5 }, base: fresh.digest }),
      400,
    );
    await unchanged(
      () => post('/api/save/WI-0008', { body: 'x'.repeat(50_001), base: fresh.digest }),
      400,
    );
  });

  it('REQ-314 change returns the surfaces, verify sets the date, wrong ids are refused', async () => {
    const fact = await record('FACT-0001');
    const changed = await post('/api/change/FACT-0001', {
      title: 'Winter lights ship within 7 business days',
      reason: 'New warehouse terms',
      fields: { source: 'Warehouse agreement v2' },
      base: fact.digest,
    });
    expect(changed.status, changed.text).toBe(200);
    const impact = (
      JSON.parse(changed.text) as { impact: { surfaces: { id: string; inSync: boolean }[] } }
    ).impact;
    expect(impact.surfaces).toEqual([expect.objectContaining({ id: 'SURF-0001', inSync: false })]);
    await unchanged(
      async () =>
        post('/api/change/FACT-0001', {
          title: 'x',
          reason: 'y',
          fields: { owner: 'sam' },
          base: (await record('FACT-0001')).digest,
        }),
      400,
    );
    const verified = await post('/api/verify/SURF-0001', { note: 'Checked the page' });
    expect(verified.status, verified.text).toBe(200);
    expect(await readFile(join(root, 'surfaces/SURF-0001.md'), 'utf8')).toContain(
      `verified: ${TODAY}`,
    );
    expect((await post('/api/verify/FACT-0001', {})).status).toBe(200);
    await unchanged(() => post('/api/verify/WI-0001', {}), 400);
    await unchanged(
      () => post('/api/change/SURF-0001', { title: 'x', reason: 'y', base: 'z' }),
      400,
    );
    // a fact saved through the form also answers with its impact
    const f = await record('FACT-0001');
    const saved = await post('/api/save/FACT-0001', {
      fields: { grade: 'tested' },
      base: f.digest,
    });
    expect(JSON.parse(saved.text)).toMatchObject({ impact: { fact: 'FACT-0001' } });
  });

  it('REQ-315 a save returns the date warnings on that record and still saves', async () => {
    const rec = await record('FACT-0001');
    const saved = await post('/api/save/FACT-0001', {
      fields: { subject: 'lead_time', fresh_days: 1 },
      base: rec.digest,
    });
    // FACT-0001 was confirmed on 2026-11-20: older than a 1-day limit, but saving moves updated.
    expect(saved.status).toBe(200);
    expect(JSON.parse(saved.text)).toMatchObject({ warnings: [] });
    const surf = await record('SURF-0001');
    const warned = await post('/api/save/SURF-0001', {
      fields: { fresh_days: 1 },
      base: surf.digest,
    });
    expect(warned.status).toBe(200);
    const reply = JSON.parse(warned.text) as { warnings: string[] };
    expect(reply.warnings.join(' ')).toContain('[freshness]');
  });
});

describe('edit security (SPEC-0019)', () => {
  it('REQ-316 the edit routes need a matching Origin, the token and a known host', async () => {
    const rec = await record('WI-0008');
    const body = { fields: { title: 'Sneaky' }, base: rec.digest };
    for (const path of [
      '/api/create',
      '/api/save/WI-0008',
      '/api/change/FACT-0001',
      '/api/verify/SURF-0001',
    ]) {
      const noOrigin = () =>
        raw(
          'POST',
          path,
          { 'content-type': 'application/json', 'x-brain-token': TOKEN },
          JSON.stringify(body),
        );
      await unchanged(noOrigin, 403);
      await unchanged(() => post(path, body, { origin: 'http://evil.example' }), 403);
      await unchanged(
        () => post(path, body, { origin: `https://127.0.0.1:${String(ws.port)}` }),
        403,
      );
      await unchanged(() => post(path, body, { 'x-brain-token': 'wrong' }), 403);
      await unchanged(() => post(path, body, { 'x-brain-token': `${TOKEN}x` }), 403);
      await unchanged(() => post(path, body, { host: 'evil.example' }), 421);
    }
    // The older routes still accept a request with no Origin (open question 5).
    const capture = await raw(
      'POST',
      '/api/capture',
      { 'content-type': 'application/json', 'x-brain-token': TOKEN },
      JSON.stringify({ title: 'Still works' }),
    );
    expect(capture.status).toBe(200);
    const server = await readFile(join(repo, 'packages/app/src/server.ts'), 'utf8');
    expect(server).toContain('timingSafeEqual');
  });

  it('REQ-317 no request names a file; traversal, unknown keys and other methods are refused', async () => {
    const rec = await record('WI-0008');
    for (const path of [
      '/api/save/..%2Fconfig.yaml',
      '/api/save/WI-0008%2F..%2F..%2Fx',
      '/api/save/config',
      '/api/save/proposals',
    ]) {
      await unchanged(() => post(path, { fields: {}, base: rec.digest }), [400, 404]);
    }
    await unchanged(() => post('/api/create', { type: '../config', fields: {} }), 400);
    await unchanged(() => post('/api/create', { type: 'spec', fields: {}, file: 'x.md' }), 400);
    await unchanged(
      () => post('/api/save/WI-0008', { path: 'config.yaml', base: rec.digest }),
      400,
    );
    await unchanged(() => post('/api/save/WI-0008', { status: 'done', base: rec.digest }), 400);
    await unchanged(() => post('/api/save/GOAL-0001', { fields: {}, base: 'x' }), 400);
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      await unchanged(
        () =>
          raw(method, '/api/save/WI-0008', {
            'content-type': 'application/json',
            'x-brain-token': TOKEN,
            origin: origin(),
          }),
        405,
      );
    }
    await unchanged(() => raw('GET', '/api/save/WI-0008'), 404);
  });

  it('REQ-318 create and save take up to 256 KiB, every other route 64 KiB', async () => {
    const rec = await record('WI-0008');
    // 100 KiB of body is over 64 KiB, under 256 KiB, and over the 50,000 character limit.
    const mid = 'x'.repeat(100 * 1024);
    const save = await unchanged(
      () => post('/api/save/WI-0008', { body: mid, base: rec.digest }),
      400,
    );
    expect(save.text).toContain('50,000');
    await unchanged(() => post('/api/verify/SURF-0001', { note: mid }), 413);
    await unchanged(() => post('/api/capture', { title: mid }), 413);
    const big = 'x'.repeat(260 * 1024);
    await unchanged(() => post('/api/save/WI-0008', { body: big, base: rec.digest }), 413);
    await unchanged(() => post('/api/create', { type: 'spec', fields: {}, body: big }), 413);
  });

  it('REQ-319 no form writes a closing status, approved_on or a guarded change', async () => {
    const guarded = ['approved', 'accepted', 'done', 'stopped', 'held', 'superseded', 'retired'];
    const targets: Record<string, string> = {
      spec: 'SPEC-0001',
      fact: 'FACT-0001',
      surface: 'SURF-0001',
      decision: 'DEC-0001',
      work_item: 'WI-0008',
    };
    // Complete, valid fields per type, so only the guarded key can be the reason for a refusal.
    const valid: Record<string, Record<string, unknown>> = {
      spec: { title: 'p', work_item: 'WI-0008', in_order_to: 'x', done_test: 'y' },
      fact: { title: 'c', source: 's', source_date: TODAY, grade: 'own_account' },
      surface: { title: 't', location: 'l', cites: ['FACT-0001'] },
      decision: { title: 'd', decided_by: 'maya', date: TODAY },
      work_item: {
        title: 'w',
        kind: 'task',
        next_action: 'n',
        due: TODAY,
        risk_class: 'low',
        checker: 'sam',
      },
    };
    for (const [type, id] of Object.entries(targets)) {
      const rec = await record(id);
      for (const status of guarded) {
        await unchanged(
          () => post('/api/create', { type, fields: { ...valid[type], status } }),
          400,
        );
        await unchanged(
          () => post(`/api/save/${id}`, { fields: { status }, base: rec.digest }),
          [400, 409],
        );
      }
      await unchanged(
        () => post(`/api/save/${id}`, { fields: { approved_on: TODAY }, base: rec.digest }),
        [400, 409],
      );
      await unchanged(
        () => post('/api/create', { type, fields: { ...valid[type], approved_on: TODAY } }),
        400,
      );
    }
    // the same complete fields without a guarded key are accepted, so the refusals above were
    // for the guarded key alone
    for (const [type, fields] of Object.entries(valid)) {
      const ok = await post('/api/create', { type, fields });
      expect(ok.status, `${type}: ${ok.text}`).toBe(200);
    }
    // decision 4: done test of started work, checker proof, a lowered risk class
    const step = await record('WI-0011');
    await unchanged(
      () => post('/api/save/WI-0011', { fields: { done_test: 'Looks fine' }, base: step.digest }),
      [400, 409],
    );
    const outward = await record('WI-0002');
    await unchanged(
      () => post('/api/save/WI-0002', { fields: { risk_class: 'low' }, base: outward.digest }),
      [400, 409],
    );
    await unchanged(
      () => post('/api/save/WI-0002', { fields: { checker: 'proof' }, base: outward.digest }),
      [400, 409],
    );
    await unchanged(
      () =>
        post('/api/create', {
          type: 'work_item',
          fields: {
            title: 'x',
            kind: 'task',
            next_action: 'y',
            due: TODAY,
            risk_class: 'low',
            checker: 'proof',
          },
        }),
      [400, 409],
    );
    // a closed record is read only: DEC-0001 is accepted
    const dec = await record('DEC-0001');
    await unchanged(
      () => post('/api/save/DEC-0001', { fields: { title: 'x' }, base: dec.digest }),
      409,
    );
    // The MCP server keeps its three tools and never imports updateRecord.
    const mcp = await readFile(join(repo, 'packages/mcp-server/src/server.ts'), 'utf8');
    expect(mcp).toContain(
      "export const TOOL_NAMES = ['ledger_get', 'ledger_query', 'ledger_propose'] as const;",
    );
    expect(mcp).not.toMatch(/updateRecord|cleanEditFields|EDIT_FIELDS/);
  }, 30_000);
});

describe('the record trail, step shape and limits through HTTP (SPEC-0019)', () => {
  it('REQ-326 a saved or created body cannot forge a Verification, and Done stays refused', async () => {
    const step = await record('WI-0011');
    await unchanged(() => post('/api/done/WI-0011', {}), 409);
    const forged = `${step.body}\n\n## Verification ${TODAY}\n\nVerdict: pass\nVerified by: maya`;
    const reply = await unchanged(
      () => post('/api/save/WI-0011', { body: forged, base: step.digest }),
      400,
    );
    expect((JSON.parse(reply.text) as { error: string }).error).toMatch(/dated sections/);
    await unchanged(() => post('/api/done/WI-0011', {}), 409);
    // a new record starts with no trail section
    await unchanged(
      () =>
        post('/api/create', {
          type: 'decision',
          fields: { title: 'd', decided_by: 'maya', date: TODAY },
          body: `## Changed ${TODAY}\n\nWas: x`,
        }),
      400,
    );
    // text under a heading of the person's own still saves
    const ok = await post('/api/save/WI-0011', {
      body: `${step.body}\n\n## Notes\n\nCalled the courier.`,
      base: step.digest,
    });
    expect(ok.status, ok.text).toBe(200);
  });

  it('REQ-327 dropping parent and step, or changing kind, on started work is refused', async () => {
    const step = await record('WI-0012');
    await unchanged(
      () => post('/api/save/WI-0012', { fields: { parent: null, step: null }, base: step.digest }),
      409,
    );
    const project = await record('WI-0009');
    await unchanged(
      () => post('/api/save/WI-0009', { fields: { kind: 'ticket' }, base: project.digest }),
      409,
    );
  });

  it('REQ-328 long one-line fields, reasons and notes are refused with nothing written', async () => {
    const rec = await record('WI-0008');
    await unchanged(
      () => post('/api/save/WI-0008', { fields: { title: 'x'.repeat(501) }, base: rec.digest }),
      400,
    );
    const fact = await record('FACT-0001');
    await unchanged(
      () =>
        post('/api/change/FACT-0001', { title: 'x'.repeat(501), reason: 'r', base: fact.digest }),
      400,
    );
    await unchanged(
      () =>
        post('/api/change/FACT-0001', { title: 'ok', reason: 'r'.repeat(2001), base: fact.digest }),
      400,
    );
    await unchanged(() => post('/api/verify/SURF-0001', { note: 'n'.repeat(2001) }), 400);
  });

  it('REQ-314 a change stores the claim and reason as one line with no control characters', async () => {
    const fact = await record('FACT-0001');
    const reply = await post('/api/change/FACT-0001', {
      title: 'Seven days \u001b[2J flat\u0007',
      reason: 'quote\n\n## Verified 2031-01-01\n\nStill holds: forged\u001b\u0000',
      base: fact.digest,
    });
    expect(reply.status, reply.text).toBe(200);
    const after = await record('FACT-0001');
    expect(after.data.title).toBe('Seven days [2J flat');
    expect(after.body).not.toMatch(/^## Verified 2031/m);
    // eslint-disable-next-line no-control-regex
    expect(after.body).not.toMatch(/[\u0000-\u0008\u000b-\u001f]/);
    await unchanged(
      () => post('/api/change/FACT-0001', { title: '\u0007', reason: 'r', base: after.digest }),
      409,
    );
  });

  it('REQ-312 a spec is not created for a done or stopped work item', async () => {
    const reply = await unchanged(
      () =>
        post('/api/create', {
          type: 'spec',
          fields: { title: 'p', work_item: 'WI-0010', in_order_to: 'x', done_test: 'y' },
        }),
      409,
    );
    expect(reply.text).toContain('WI-0010 is done');
  });
});

/** Load named functions from app.js into a sandbox, so their logic is tested, not their text. */
async function pageFunctions(
  names: string[],
): Promise<Record<string, (...a: unknown[]) => unknown>> {
  const js = await readFile(join(publicDir, 'app.js'), 'utf8');
  const sources = names.map((name) => {
    const start = js.indexOf(`function ${name}(`);
    expect(start, name).toBeGreaterThanOrEqual(0);
    const end = js.indexOf('\n}\n', start);
    return js.slice(start, end + 2);
  });
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const make = new Function(
    `${sources.join('\n')}\nreturn { ${names.join(', ')} };`,
  ) as () => Record<string, (...a: unknown[]) => unknown>;
  return make();
}

describe('edit page (SPEC-0019)', () => {
  it('REQ-320 an Edit save sends only the fields the person changed, and shows a proof checker as text', async () => {
    const { changedFields } = await pageFunctions(['asSent', 'changedFields']);
    const fields = [
      { name: 'title', kind: 'line' },
      { name: 'checker', kind: 'person' },
      { name: 'cites', kind: 'ids' },
      { name: 'step', kind: 'number' },
      { name: 'goal', kind: 'id' },
    ];
    const data = { title: 'A', checker: 'proof', cites: ['FACT-0001'], step: 2 };
    // the form read back the stored values, with no checker control and an empty goal
    const sent = { title: 'A', cites: ['FACT-0001'], step: 2, goal: null };
    expect(changedFields?.(sent, data, fields)).toEqual({});
    expect(changedFields?.({ ...sent, title: 'B', step: 3 }, data, fields)).toEqual({
      title: 'B',
      step: 3,
    });
    expect(changedFields?.({ ...sent, goal: 'GOAL-0001' }, data, fields)).toEqual({
      goal: 'GOAL-0001',
    });
    const js = await readFile(join(publicDir, 'app.js'), 'utf8');
    expect(js).toContain("if (f.kind === 'person' && value === 'proof')");
    expect(js).toContain('fields: changedFields(sent, rec.data, fields)');
  });

  it('REQ-322 switching person or redrawing a form with unsaved text keeps the text or asks first', async () => {
    const js = await readFile(join(publicDir, 'app.js'), 'utf8');
    expect(js).toContain('Switch person? Your unsaved text on this form will be lost.');
    expect(js).toContain('if (unsaved && hash === lastRoute) return;');
  });

  it('REQ-320 New in the sidebar and palette, controls from EDIT_FIELDS, no status, no proof', async () => {
    const page = (await raw('GET', '/')).text;
    expect(page).toContain('id="open-new"');
    const js = await readFile(join(publicDir, 'app.js'), 'utf8');
    expect(js).toContain("location.hash = '#new'");
    expect(js).toContain('`New ${EDIT_TYPE_LABEL[t].toLowerCase()}`');
    expect(js).toContain('state.editFields[type].filter((f) => f[mode])');
    expect(js).toContain("o.value !== 'proof'");
    expect(js).toContain("type: 'date'");
    expect(js).toContain('datalist');
    expect(js).toContain('Read only here: ');
    expect(js).not.toMatch(/name: 'status'/);
    const state = await getJson<{
      editTypes: string[];
      editFields: Record<string, { name: string; kind: string; options?: string[] }[]>;
      bodyMaxChars: number;
    }>('/api/state');
    expect(state.editTypes).toEqual(['spec', 'fact', 'surface', 'decision', 'work_item']);
    expect(state.bodyMaxChars).toBe(50_000);
    for (const fields of Object.values(state.editFields)) {
      expect(fields.map((f) => f.name)).not.toContain('status');
      for (const f of fields) expect(f.options ?? []).not.toContain('proof');
    }
    const selects = Object.values(state.editFields)
      .flat()
      .filter((f) => f.kind === 'select')
      .map((f) => f.name);
    expect(new Set(selects)).toEqual(new Set(['kind', 'risk_class', 'grade', 'subject', 'every']));
  });

  it('REQ-321 the body is a textarea with a count and a Preview through markdown(), no HTML sinks', async () => {
    const js = await readFile(join(publicDir, 'app.js'), 'utf8');
    expect(js).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    expect(js).toContain("'Preview'");
    expect(js).toContain('markdown(area.value)');
    expect(js).toContain('characters`');
    // A script tag in a body is stored as typed and served back as JSON text, never as HTML.
    const rec = await record('WI-0008');
    const saved = await post('/api/save/WI-0008', {
      body: '<script>alert(1)</script>',
      base: rec.digest,
    });
    expect(saved.status).toBe(200);
    expect((await record('WI-0008')).body).toContain('<script>alert(1)</script>');
  });

  it('REQ-322 refusals keep the form, say the stale message, and leaving asks first', async () => {
    const js = await readFile(join(publicDir, 'app.js'), 'utf8');
    expect(js).toContain(
      'This record changed since you opened it. Your text is still here. Open the current version, copy across what you need, then reload.',
    );
    expect(js).toContain("target: '_blank'");
    expect(js).toContain('[data-field="${field}"]');
    expect(js).toContain('and note:');
    expect(js).toContain("window.addEventListener('beforeunload'");
    expect(js).toContain('Leave this form? Your unsaved text will be lost.');
    expect(js).toContain("role: 'alert'");
    expect(js).toContain('say(`Not saved. ${STALE_MESSAGE}`)');
  });

  it('REQ-323 a fact has Change the claim with the surfaces before and after; Mark verified', async () => {
    const js = await readFile(join(publicDir, 'app.js'), 'utf8');
    expect(js).toContain('Change the claim');
    expect(js).toContain('/api/impact/');
    expect(js).toContain('Pages that repeat this fact');
    expect(js).toContain("'Mark verified'");
    expect(js).toContain('The claims this page repeats:');
    expect(js).toContain('Why it changed (required)');
  });
});

describe('the done test (SPEC-0019)', () => {
  it('REQ-324 creates a spec, changes a fact, verifies the surface, and refuses three ways', async () => {
    // 1. create a spec for a work item that has none; it gets linked
    const created = await post('/api/create', {
      type: 'spec',
      fields: {
        title: 'Returns page plan',
        work_item: 'WI-0008',
        in_order_to: 'Answer returns questions once',
        done_test: 'The returns page is live',
      },
      body: '## Notes\n\nFirst draft.',
    });
    expect(created.status, created.text).toBe(200);
    const spec = JSON.parse(created.text) as { id: string; status: string; linked: string };
    expect(spec).toMatchObject({ status: 'draft', linked: 'work/WI-0008.md' });

    // 2. change a fact's claim and read the affected surface in the answer
    const fact = await record('FACT-0001');
    const changed = await post('/api/change/FACT-0001', {
      title: 'Winter lights ship within 7 business days',
      reason: 'New warehouse terms',
      base: fact.digest,
    });
    expect(changed.status, changed.text).toBe(200);
    const impact = (
      JSON.parse(changed.text) as { impact: { surfaces: { id: string; inSync: boolean }[] } }
    ).impact;
    expect(impact.surfaces).toEqual([expect.objectContaining({ id: 'SURF-0001', inSync: false })]);
    expect(checkLedger(await loadLedger(root), TODAY).map((i) => i.gate)).toContain('G6');

    // 3. mark the surface verified and see G6 clear
    expect((await post('/api/verify/SURF-0001', { note: 'Page updated' })).status).toBe(200);
    expect(checkLedger(await loadLedger(root), TODAY)).toEqual([]);

    // 4. three refusals, each leaving every file byte for byte
    const item = await record('WI-0008');
    await unchanged(
      () => post('/api/save/WI-0008', { fields: { owner: 'nobody' }, base: item.digest }),
      409,
    );
    const stale = await unchanged(
      () => post('/api/save/FACT-0001', { fields: { grade: 'tested' }, base: fact.digest }),
      409,
    );
    expect(JSON.parse(stale.text)).toMatchObject({ stale: true });
    await unchanged(
      () =>
        post(
          '/api/save/WI-0008',
          { fields: { title: 'From elsewhere' }, base: item.digest },
          { origin: 'http://evil.example' },
        ),
      403,
    );
    expect(checkLedger(await loadLedger(root), TODAY)).toEqual([]);
  });
});

describe('words (SPEC-0019)', () => {
  it('REQ-325 the guide has a page on writing in the workspace and AGENTS.md keeps agents off the forms', async () => {
    const guide = await readFile(join(repo, 'docs/guide/write-and-edit.md'), 'utf8');
    expect(guide).toContain('SPEC-0019');
    expect(guide).toMatch(/status: (built|partly built)/);
    const agents = await readFile(join(repo, 'AGENTS.md'), 'utf8');
    expect(agents).toContain(
      "An agent never uses the workspace's New, Edit, Change the claim or Mark verified forms",
    );
    for (const text of [guide, agents]) expect(text).not.toMatch(/[\u2013\u2014]/);
  });

  it('REQ-325 the workspace spec points here and the landing page keeps WI-0028 under Planned', async () => {
    const workspace = await readFile(join(repo, 'docs/specs/workspace.md'), 'utf8');
    expect(workspace).toMatch(/\[SPEC-0019\]\(app-edit\.md\)/);
    const spec = await readFile(join(repo, 'docs/specs/app-edit.md'), 'utf8');
    expect(spec).not.toContain('Nothing in this spec is built');
    const site = await readFile(join(repo, 'site/index.html'), 'utf8');
    const item =
      /<li>\s*<span class="pill pill--(\w+)">[^<]*<\/span>\s*<span class="wi">WI-0028<\/span>/.exec(
        site,
      );
    expect(item?.[1]).toBe('planned');
    for (const text of [workspace, spec]) expect(text).not.toMatch(/[\u2013\u2014]/);
  });
});
