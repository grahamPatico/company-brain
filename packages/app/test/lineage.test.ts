// SPEC-0024 in the workspace (REQ-460): the forms keep a fact's sources and depends_on as stored,
// and do not offer them.
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startWorkspace, type Workspace } from '../src/index.js';

const demo = fileURLToPath(new URL('../../../examples/demo/ledger', import.meta.url));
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
  base = await mkdtemp(join(tmpdir(), 'brain-app-lineage-'));
  root = join(base, 'ledger');
  await cp(demo, root, { recursive: true });
  const one = await readFile(join(root, 'facts/FACT-0001.md'), 'utf8');
  await writeFile(
    join(root, 'facts/FACT-0002.md'),
    one
      .replace(/FACT-0001/g, 'FACT-0002')
      .replace(
        /^grade: (.*)$/m,
        'sources:\n  - ref: warehouse sheet\n    via:\n      ref: carrier contract\ngrade: $1\ndepends_on:\n  - FACT-0001',
      ),
  );
  ws = await startWorkspace({ root, port: 0, as: 'maya', today: '2026-11-30', token: TOKEN });
});
afterEach(async () => {
  await ws.close();
  await rm(base, { recursive: true, force: true });
});

describe('the workspace and SPEC-0024', () => {
  it('REQ-460 an edit through a form keeps sources and depends_on, and cannot set them', async () => {
    const fact = JSON.parse((await call('GET', '/api/record/FACT-0002')).text) as {
      digest: string;
    };
    const saved = await call('POST', '/api/save/FACT-0002', {
      fields: { source: 'a new source' },
      base: fact.digest,
    });
    expect(saved.status, saved.text).toBe(200);
    const text = await readFile(join(root, 'facts/FACT-0002.md'), 'utf8');
    expect(text).toContain('source: a new source');
    expect(text).toMatch(/^depends_on:\n {2}- FACT-0001$/m);
    expect(text).toMatch(
      /^sources:\n {2}- ref: warehouse sheet\n {4}via:\n {6}ref: carrier contract$/m,
    );
    for (const fields of [{ depends_on: ['FACT-0001'] }, { sources: [{ ref: 'x' }] }]) {
      const again = JSON.parse((await call('GET', '/api/record/FACT-0002')).text) as {
        digest: string;
      };
      const refused = await call('POST', '/api/save/FACT-0002', { fields, base: again.digest });
      expect(refused.status, JSON.stringify(fields)).toBe(400);
    }
  });
});
