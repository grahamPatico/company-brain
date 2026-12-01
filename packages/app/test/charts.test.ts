// SPEC-0026 in the workspace (REQ-483 to REQ-486): the read-only chart routes, and charts.js
// drawn on a small stand-in for the DOM (the repository has no browser test runner).
import { cp, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  factGraph,
  freshnessMap,
  goalTimeline,
  loadLedger,
  projectSummaries,
  stringifyRecord,
} from '@company-brain/ledger';
import { startWorkspace, type Workspace } from '../src/index.js';

const demo = fileURLToPath(new URL('../../../examples/demo/ledger', import.meta.url));
const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const TODAY = '2026-12-01';

// ---------- a stand-in DOM: enough of document for charts.js, serialized as markup ----------

class FakeText {
  constructor(readonly text: string) {}
  serialize(): string {
    return this.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  get textContent(): string {
    return this.text;
  }
}

class FakeElement {
  readonly attrs = new Map<string, string>();
  readonly children: (FakeElement | FakeText)[] = [];
  constructor(
    readonly tag: string,
    readonly ns: string,
  ) {}
  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }
  getAttribute(name: string): string | undefined {
    return this.attrs.get(name);
  }
  appendChild(child: FakeElement | FakeText): FakeElement | FakeText {
    this.children.push(child);
    return child;
  }
  get textContent(): string {
    return this.children.map((c) => c.textContent).join('');
  }
  all(tag: string): FakeElement[] {
    const out: FakeElement[] = [];
    for (const c of this.children) {
      if (c instanceof FakeElement) {
        if (c.tag === tag) out.push(c);
        out.push(...c.all(tag));
      }
    }
    return out;
  }
  serialize(): string {
    const attrs = [...this.attrs]
      .map(([k, v]) => ` ${k}="${v.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`)
      .join('');
    return `<${this.tag}${attrs}>${this.children.map((c) => c.serialize()).join('')}</${this.tag}>`;
  }
}

interface Charts {
  goalTimeline: (data: unknown) => FakeElement;
  projectBars: (data: unknown) => FakeElement;
  stepStrip: (data: unknown) => FakeElement;
  freshnessMap: (data: unknown) => FakeElement;
  dependencyGraph: (data: unknown) => FakeElement;
}

async function loadCharts(): Promise<Charts> {
  const source = await readFile(join(publicDir, 'charts.js'), 'utf8');
  const document = {
    createElement: (tag: string) => new FakeElement(tag, 'html'),
    createElementNS: (ns: string, tag: string) => new FakeElement(tag, ns),
    createTextNode: (text: string) => new FakeText(text),
  };
  const window: { BrainCharts?: Charts } = {};
  runInNewContext(source, { window, document });
  if (!window.BrainCharts) throw new Error('charts.js did not set window.BrainCharts');
  return window.BrainCharts;
}

/** The checks every chart passes (REQ-486). */
function accessible(fig: FakeElement): void {
  expect(fig.tag).toBe('figure');
  const region = fig.all('div').find((d) => d.getAttribute('role') === 'region');
  expect(region?.getAttribute('tabindex')).toBe('0');
  expect(region?.getAttribute('aria-label')).toBeTruthy();
  const [svg] = fig.all('svg');
  expect(svg?.ns).toBe('http://www.w3.org/2000/svg');
  expect(svg?.getAttribute('role')).toBe('img');
  const ids = (svg?.getAttribute('aria-labelledby') ?? '').split(' ');
  expect(ids).toHaveLength(2);
  const title = svg?.children[0] as FakeElement;
  const desc = svg?.children[1] as FakeElement;
  expect([title.tag, title.getAttribute('id')]).toEqual(['title', ids[0]]);
  expect([desc.tag, desc.getAttribute('id')]).toEqual(['desc', ids[1]]);
  expect(desc.textContent.length).toBeGreaterThan(10);
  expect(svg?.getAttribute('viewBox')).toMatch(/^0 0 \d+ \d+$/);
  const details = fig.all('details')[0];
  expect(details?.all('summary')[0]?.textContent).toBe('View as table');
  expect(details?.all('table')).toHaveLength(1);
  for (const a of svg?.all('a') ?? [])
    expect(a.getAttribute('href')).toMatch(/^#r\/[A-Z]+-\d{4,}$/);
  // The only URL a chart may carry is the SVG namespace name, which is never requested.
  const urls = fig.serialize().match(/https?:\/\/[^\s"'<>]+/g) ?? [];
  for (const url of urls) expect(url).toBe('http://www.w3.org/2000/svg');
}

// ---------- a ledger with something to draw ----------

let base: string;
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

async function put(data: Record<string, unknown>, body = ''): Promise<void> {
  const folder = { fact: 'facts', work_item: 'work', surface: 'surfaces' }[String(data.type)];
  await writeFile(join(root, String(folder), `${String(data.id)}.md`), stringifyRecord(data, body));
}

const dates = { created: '2026-11-20', updated: '2026-11-20' };

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'brain-app-charts-'));
  root = join(base, 'ledger');
  await cp(demo, root, { recursive: true });
  await put({
    id: 'WI-0020',
    type: 'work_item',
    title: 'Checkpoint <b>one</b>',
    owner: 'maya',
    status: 'ready',
    kind: 'milestone',
    goal: 'GOAL-0001',
    done_test: 'count subscribers',
    next_action: 'count them',
    due: '2026-11-25',
    risk_class: 'standard',
    checker: 'sam',
    ...dates,
  });
  await put({
    id: 'FACT-0002',
    type: 'fact',
    title: 'Landed cost <img src=x onerror=alert(1)>',
    owner: 'sam',
    status: 'current',
    source: 'sheet',
    source_date: '2026-11-20',
    grade: 'measured',
    depends_on: ['FACT-0001'],
    ...dates,
    updated: '2026-11-19',
  });
  ws = await startWorkspace({ root, port: 0, as: 'maya', today: TODAY, token: 't' });
});
afterEach(async () => {
  await ws.close();
  await rm(base, { recursive: true, force: true });
});

async function snapshot(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (rel: string): Promise<void> => {
    for (const e of await readdir(join(root, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(path);
      else
        out[path] =
          `${await readFile(join(root, path), 'utf8')}|${String((await stat(join(root, path))).mtimeMs)}`;
    }
  };
  await walk('');
  return out;
}

describe('the chart routes', () => {
  it('REQ-486 /api/visuals and /api/graph return the library data and write nothing', async () => {
    const before = await snapshot();
    const ledger = await loadLedger(root);
    const visuals = await get('/api/visuals');
    expect(visuals.status).toBe(200);
    expect(JSON.parse(visuals.text)).toEqual(
      JSON.parse(
        JSON.stringify({
          timeline: goalTimeline(ledger, TODAY),
          projects: projectSummaries(ledger, TODAY),
          freshness: freshnessMap(ledger, TODAY),
        }),
      ),
    );
    const graph = await get('/api/graph/FACT-0002');
    expect(JSON.parse(graph.text)).toEqual(
      JSON.parse(JSON.stringify(factGraph(ledger, 'FACT-0002', TODAY))),
    );
    expect((await get('/api/graph/WI-0001')).status).toBe(404);
    expect((await get('/charts.js')).status).toBe(200);
    expect(await snapshot()).toEqual(before);
  });

  it('REQ-486 index.html loads charts.js from this server before app.js', async () => {
    const html = await readFile(join(publicDir, 'index.html'), 'utf8');
    const charts = html.indexOf('<script src="/charts.js" defer></script>');
    expect(charts).toBeGreaterThan(0);
    expect(html.indexOf('<script src="/app.js" defer></script>')).toBeGreaterThan(charts);
    const source = await readFile(join(publicDir, 'charts.js'), 'utf8');
    expect(source).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function/);
    expect(source.match(/https?:\/\/[^'"\s]+/g)).toEqual(['http://www.w3.org/2000/svg']);
    const app = await readFile(join(publicDir, 'app.js'), 'utf8');
    expect(app).toContain("chartBlock('Timeline'");
    expect(app).toContain("chartBlock('Projects'");
    expect(app).toContain("chartBlock('Freshness'");
    expect(app).toContain("chartBlock('Steps'");
    expect(app).toContain("chartBlock('Depends on and feeds'");
    const css = await readFile(join(publicDir, 'app.css'), 'utf8');
    expect(css).toMatch(/\.chart-scroll \{\n {2}overflow-x: auto;/);
    expect(css).toMatch(/prefers-reduced-motion: reduce/);
    expect(css).not.toMatch(/@keyframes|animation:(?! none)/);
  });
});

describe('charts.js', () => {
  it('REQ-483 REQ-486 the goal timeline: bars, Today, review ticks, milestone links, empty text', async () => {
    const charts = await loadCharts();
    const timeline = goalTimeline(await loadLedger(root), TODAY);
    const fig = charts.goalTimeline(timeline);
    accessible(fig);
    const text = fig.serialize();
    expect(text).toContain('>Today</text>');
    expect(text).toContain('>Review</text>');
    expect(text).toContain('href="#r/WI-0020"');
    expect(text).toContain('>Late</text>');
    expect(text).toContain('Checkpoint &lt;b&gt;one&lt;/b&gt;');
    expect(fig.all('polygon')).toHaveLength(1);
    const none = charts.goalTimeline({ goals: [] });
    expect(none.tag).toBe('p');
    expect(none.textContent).toMatch(/No active goals/);
  });

  it('REQ-484 REQ-486 project bars and the step strip write counts, clocks and verdicts in words', async () => {
    const charts = await loadCharts();
    const project = {
      id: 'WI-0007',
      title: 'Launch',
      owner: 'maya',
      clock: { state: 'overdue', days: 2, text: 'OVERDUE by 2 days' },
      counts: { done: 1, waiting: 1, open: 0, blocked: 1, stopped: 0 },
      total: 3,
      steps: [
        { id: 'WI-0008', step: 1, title: 'A', state: 'done', verdict: 'pass', reported: true },
        { id: 'WI-0009', step: 2, title: 'B', state: 'waiting', verdict: 'none', reported: true },
        { id: 'WI-0010', step: 2, title: 'C', state: 'blocked', verdict: 'fail', reported: true },
      ],
    };
    const bars = charts.projectBars([project]);
    accessible(bars);
    const text = bars.serialize();
    expect(text).toContain('OVERDUE by 2 days');
    expect(text).toContain(
      '1 of 3 done; 1 done, 1 waiting verification, 0 active or ready, 1 blocked or sent back, 0 stopped',
    );
    const strip = charts.stepStrip(project);
    accessible(strip);
    const s = strip.serialize();
    expect(s).toContain('>Step 1</text>');
    expect(s).toContain('>Step 2</text>');
    expect(s).toContain('Verified: pass');
    expect(s).toContain('Verified: fail');
    expect(s).toContain('Report waiting');
    expect(charts.projectBars([]).textContent).toBe('No open projects.');
  });

  it('REQ-485 REQ-486 the freshness map and the graph carry G6, G7 and Stale as words', async () => {
    const charts = await loadCharts();
    // FACT-0002 depends on FACT-0001, which changed after it: G7.
    const ledger = await loadLedger(root);
    const map = charts.freshnessMap(freshnessMap(ledger, TODAY));
    accessible(map);
    const text = map.serialize();
    expect(text).toContain('FACT-0002 G7');
    expect(text).toContain('Landed cost &lt;img src=x onerror=alert(1)&gt;');
    expect(text).not.toContain('<img');
    const synthetic = charts
      .freshnessMap({
        counts: { out_of_sync: 1, stale: 1, due_soon: 0, fresh: 0 },
        tiles: [
          {
            id: 'SURF-0001',
            title: 'Page',
            group: 'surface',
            lastConfirmed: '2026-10-01',
            ageDays: 61,
            daysLeft: 29,
            bucket: 'out_of_sync',
            badge: 'G6',
          },
          {
            id: 'FACT-0009',
            title: 'Old',
            group: 'price',
            lastConfirmed: '2026-09-01',
            ageDays: 91,
            daysLeft: -61,
            bucket: 'stale',
            badge: 'Stale',
          },
        ],
      })
      .serialize();
    expect(synthetic).toContain('SURF-0001 G6');
    expect(synthetic).toContain('FACT-0009 Stale');
    expect(synthetic).toContain('1 Out of sync, 1 Stale, 0 Due within 7 days, 0 Fresh');

    const graph = charts.dependencyGraph(factGraph(ledger, 'FACT-0002', TODAY));
    accessible(graph);
    const g = graph.serialize();
    expect(g).toContain('FACT-0002 G7');
    expect(g).toMatch(/class="chart-edge chart-edge-dep"/);
    // FACT-0001 feeds FACT-0002 (depends_on) and SURF-0001 (cites, drawn dashed).
    const both = charts.dependencyGraph(factGraph(ledger, 'FACT-0001', TODAY));
    accessible(both);
    expect(both.serialize()).toMatch(/class="chart-edge chart-edge-cites" stroke-dasharray="6 4"/);
  });

  it('REQ-485 a 40-fact graph is capped at 30 boxes with an overflow label', async () => {
    const charts = await loadCharts();
    const nodes = Array.from({ length: 30 }, (_, i) => ({
      id: `FACT-${String(i + 1).padStart(4, '0')}`,
      type: 'fact',
      title: `F${String(i)}`,
      status: 'current',
      layer: i === 0 ? 0 : 1,
      badge: 'OK',
    }));
    const fig = charts.dependencyGraph({
      id: 'FACT-0001',
      nodes,
      edges: nodes.slice(1).map((n) => ({ from: 'FACT-0001', to: n.id, kind: 'depends_on' })),
      overflow: 10,
      deeper: false,
    });
    accessible(fig);
    expect(fig.all('rect')).toHaveLength(30);
    expect(fig.serialize()).toContain('+10 more; run brain trace FACT-0001');
  });
});
