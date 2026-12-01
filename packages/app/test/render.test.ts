// SPEC-0020 in the workspace (REQ-357): no Render or Scan route or view, and the forms keep a
// fact's value and a surface's template, output and rendered as stored.
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startWorkspace, type Workspace } from '../src/index.js';

const demo = fileURLToPath(new URL('../../../examples/demo/ledger', import.meta.url));
const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const TOKEN = 'test-token';
let base: string;
let root: string;
let ws: Workspace;

function call(
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; text: string }> {
  return new Promise((done, fail) => {
    const headers: Record<string, string> =
      body === undefined
        ? {}
        : {
            'content-type': 'application/json',
            'x-brain-token': TOKEN,
            origin: `http://127.0.0.1:${String(ws.port)}`,
          };
    const req = request({ host: '127.0.0.1', port: ws.port, method, path, headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (text += chunk));
      res.on('end', () => {
        done({ status: res.statusCode ?? 0, text });
      });
    });
    req.on('error', fail);
    if (body !== undefined) req.write(JSON.stringify(body));
    req.end();
  });
}

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'brain-app-render-'));
  root = join(base, 'ledger');
  await cp(demo, root, { recursive: true });
  const factFile = join(root, 'facts/FACT-0001.md');
  await writeFile(
    factFile,
    (await readFile(factFile, 'utf8')).replace(/^grade: /m, 'value: "8 weeks"\ngrade: '),
  );
  const surfFile = join(root, 'surfaces/SURF-0001.md');
  await writeFile(
    surfFile,
    (await readFile(surfFile, 'utf8')).replace(
      /^verified: /m,
      'template: sheet.md\noutput: docs/sheet.md\nrendered: 2026-11-29\nverified: ',
    ),
  );
  ws = await startWorkspace({ root, port: 0, as: 'maya', today: '2026-11-30', token: TOKEN });
});
afterEach(async () => {
  await ws.close();
  await rm(base, { recursive: true, force: true });
});

describe('the workspace and SPEC-0020', () => {
  it('REQ-357 brain app has no render or scan route and no view for them', async () => {
    for (const path of ['/api/render', '/api/scan', '/render', '/scan']) {
      expect((await call('GET', path)).status, path).toBe(404);
    }
    for (const path of ['/api/render', '/api/scan']) {
      expect((await call('POST', path, {})).status, path).toBeGreaterThanOrEqual(400);
    }
    const js = await readFile(join(publicDir, 'app.js'), 'utf8');
    expect(js).not.toMatch(/api\/render|api\/scan/);
  });

  it('REQ-357 an edit through a form keeps value, template, output and rendered', async () => {
    const surf = JSON.parse((await call('GET', '/api/record/SURF-0001')).text) as {
      digest: string;
    };
    const saved = await call('POST', '/api/save/SURF-0001', {
      fields: { title: 'Renamed from the form' },
      base: surf.digest,
    });
    expect(saved.status, saved.text).toBe(200);
    const text = await readFile(join(root, 'surfaces/SURF-0001.md'), 'utf8');
    expect(text).toContain('title: Renamed from the form');
    expect(text).toMatch(/^template: sheet\.md$/m);
    expect(text).toMatch(/^output: docs\/sheet\.md$/m);
    expect(text).toMatch(/^rendered: 2026-11-29$/m);
    const fact = JSON.parse((await call('GET', '/api/record/FACT-0001')).text) as {
      digest: string;
    };
    const factSaved = await call('POST', '/api/save/FACT-0001', {
      fields: { source: 'a new source' },
      base: fact.digest,
    });
    expect(factSaved.status, factSaved.text).toBe(200);
    expect(await readFile(join(root, 'facts/FACT-0001.md'), 'utf8')).toMatch(/^value: 8 weeks$/m);
    const refused = await call('POST', '/api/save/FACT-0001', {
      fields: { value: '9 weeks' },
      base: (JSON.parse((await call('GET', '/api/record/FACT-0001')).text) as { digest: string })
        .digest,
    });
    expect(refused.status).toBe(400);
  });
});
