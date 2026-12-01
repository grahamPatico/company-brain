import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDigest, DIGEST_HEADINGS, listProposals, loadLedger } from '@company-brain/ledger';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startWorkspace, type Workspace } from '../src/index.js';

const demo = fileURLToPath(new URL('../../../examples/demo/ledger', import.meta.url));
const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const TODAY = '2026-11-30';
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
  const end = source.indexOf('\nfunction ', start + 1);
  return source.slice(start, end === -1 ? undefined : end);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'brain-app-digest-'));
  await cp(demo, root, { recursive: true });
  ws = await startWorkspace({ root, port: 0, as: 'maya', today: TODAY, token: 'test-token' });
});
afterEach(async () => {
  await ws.close();
  await rm(root, { recursive: true, force: true });
});

describe('the Digest view', () => {
  it('REQ-284 GET /api/digest returns the digest JSON, filtered with as=<handle>', async () => {
    const ledger = await loadLedger(root);
    const expected = buildDigest(ledger, await listProposals(ledger, TODAY), TODAY);
    const all = await get('/api/digest');
    expect(all.status).toBe(200);
    expect(JSON.parse(all.text)).toEqual(JSON.parse(JSON.stringify(expected)));
    const sam = await get('/api/digest?as=sam');
    const body = JSON.parse(sam.text) as { person: string; wip: { person: string }[] };
    expect(body.person).toBe('sam');
    expect(body.wip.every((w) => w.person === 'sam')).toBe(true);
    expect((await get('/api/digest?as=zed')).status).toBe(400);
  });

  it('REQ-284 an unreadable proposal is plain text, never a link the router cannot open', async () => {
    await writeFile(join(root, 'proposals', 'not a proposal.md'), 'no front matter\n');
    const body = JSON.parse((await get('/api/digest')).text) as {
      proposals: { entries: { name: string; kind?: string }[] };
    };
    const bad = body.proposals.entries.find((e) => e.name === 'not a proposal');
    expect(bad?.kind).toBe('unreadable');
    const source = await readFile(join(publicDir, 'app.js'), 'utf8');
    const named = /const PROPOSAL_NAME = \/\^(.+)\$\/;/.exec(source)?.[1];
    const routed = /const proposalMatch = \/\^p\\\/\((.+)\)\$\/\.exec\(hash\);/.exec(source)?.[1];
    expect(named).toBeDefined();
    expect(named).toBe(routed);
    const view = fnBody(source, 'viewDigest');
    expect(view).toMatch(
      /e\.kind === 'unreadable' \|\| !PROPOSAL_NAME\.test\(e\.name\)\s*\? h\('span'/,
    );
  });

  it('REQ-284 the sidebar has Digest right after Today', async () => {
    const html = await readFile(join(publicDir, 'index.html'), 'utf8');
    const today = html.indexOf('data-view="today"');
    const digest = html.indexOf('data-view="digest"');
    expect(digest).toBeGreaterThan(today);
    const between = html.slice(today, digest);
    expect(between.match(/data-view=/g)).toHaveLength(1);
  });

  it('REQ-284 the view shows the nine sections in order, links ids and has no write call', async () => {
    const source = await readFile(join(publicDir, 'app.js'), 'utf8');
    const view = fnBody(source, 'viewDigest');
    let at = 0;
    for (const heading of DIGEST_HEADINGS) {
      const next = view.indexOf(`'${heading}'`, at);
      expect(next).toBeGreaterThan(at);
      at = next;
    }
    expect(view).toContain('fetch(`/api/digest${qs}`)');
    expect(view).toContain("'Everyone'");
    expect(view).toContain('link(e.name');
    const all = ['viewDigest', 'digestRows', 'digestIssueRows', 'digestSection']
      .map((n) => fnBody(source, n))
      .join('\n');
    expect(all).toContain('link(item.id');
    expect(all).toContain('link(i.id');
    expect(all).not.toMatch(/\bpost\(|\bact\(|\breview\(|method: 'POST'/);
    expect(all).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/);
    expect(source).toContain("prepared: 'Prepared'");
    expect(source).toMatch(/const VIEWS = \{\n {2}today: viewToday,\n {2}digest: viewDigest,/);
    // Today is unchanged: it does not show the digest.
    expect(fnBody(source, 'viewToday')).not.toContain('digest');
  });
});
