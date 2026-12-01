// Tests for the guides, the records that keep them current and the plans pages
// (SPEC-0012 REQ-181, 182, 184, 185, 187, 188, 189; SPEC-0013 REQ-195 to 198).
// Everything is read as text, and the builder is run as a child process, so the
// checks need no parser beyond a few lines here.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const guideDir = join(repo, 'docs/guide');
const read = (rel: string): string => readFileSync(join(repo, rel), 'utf8');

interface Doc {
  head: string;
  body: string;
}

/** Split a Markdown file into its front matter text and its body. */
function split(text: string): Doc {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!m) throw new Error('no front matter');
  return { head: m[1] ?? '', body: m[2] ?? '' };
}

/** The value of one scalar front matter field, without quotes. */
function field(head: string, key: string): string | undefined {
  const m = new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(head);
  return m?.[1]?.trim().replace(/^["']|["']$/g, '');
}

/** The items of a front matter list such as cites. */
function list(head: string, key: string): string[] {
  const m = new RegExp(`^${key}:[ \\t]*\\n((?:[ \\t]+-.*\\n?|[ \\t]{2,}\\S.*\\n?)*)`, 'm').exec(
    `${head}\n`,
  );
  if (!m?.[1]) return [];
  return [...m[1].matchAll(/^[ \t]+-[ \t]*(.+)$/gm)].map((x) => (x[1] ?? '').trim());
}

const guides = readdirSync(guideDir)
  .filter((f) => f.endsWith('.md'))
  .sort()
  .map((f) => ({ name: f.replace(/\.md$/, ''), ...split(read(`docs/guide/${f}`)) }));

function records(folder: string): { id: string; head: string; body: string }[] {
  return readdirSync(join(repo, 'ledger', folder))
    .filter((f) => f.endsWith('.md'))
    .map((f) => ({ id: f.replace(/\.md$/, ''), ...split(read(`ledger/${folder}/${f}`)) }));
}
const facts = records('facts');
const surfaces = records('surfaces');
const fact = (id: string) => facts.find((f) => f.id === id);
const surfaceAt = (location: string) =>
  surfaces.filter(
    (s) => field(s.head, 'location') === location && field(s.head, 'status') === 'active',
  );

const tmp = mkdtempSync(join(tmpdir(), 'brain-guides-'));
afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function node(script: string, args: string[]): { status: number | null; out: string } {
  const r = spawnSync(process.execPath, [join(repo, 'scripts', script), ...args], {
    cwd: repo,
    encoding: 'utf8',
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

describe('the guides', () => {
  it('REQ-181 the guide set is present', () => {
    for (const name of [
      'index',
      'ledger-and-gates',
      'workspace',
      'finish-big-projects',
      'claude-code-plugin',
      'agents-any-model',
      'connect-your-tools',
      'tooling-matrix',
      'open-core-and-plans',
    ]) {
      expect(existsSync(join(guideDir, `${name}.md`)), name).toBe(true);
    }
  });

  it('REQ-182 every guide has the required front matter fields', () => {
    for (const g of guides) {
      for (const key of ['title', 'summary', 'order', 'last_reviewed', 'tooling', 'status']) {
        expect(field(g.head, key), `${g.name} ${key}`).toBeTruthy();
      }
      expect(field(g.head, 'summary')?.length ?? 999, g.name).toBeLessThanOrEqual(200);
      expect(field(g.head, 'order'), g.name).toMatch(/^\d+$/);
      expect(field(g.head, 'last_reviewed'), g.name).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(['built', 'partly built', 'planned'], g.name).toContain(field(g.head, 'status'));
      expect(['true', 'false'], g.name).toContain(field(g.head, 'tooling'));
      expect(g.head, g.name).toMatch(/^sources:/m);
      const sources = [...g.head.matchAll(/^\s+- title:/gm)].length;
      expect([...g.head.matchAll(/^\s+url: https?:\/\//gm)].length, g.name).toBe(sources);
      expect([...g.head.matchAll(/^\s+checked: \d{4}-\d{2}-\d{2}$/gm)].length, g.name).toBe(
        sources,
      );
      if (field(g.head, 'tooling') === 'true') {
        expect(list(g.head, 'cites').length, `${g.name} cites`).toBeGreaterThan(0);
        expect(sources, `${g.name} sources`).toBeGreaterThan(0);
      }
    }
  });

  it('REQ-182 the check refuses a guide whose front matter lacks a required field', () => {
    const src = join(tmp, 'nofield');
    mkdirSync(src, { recursive: true });
    writeFileSync(
      join(src, 'bare.md'),
      '---\ntitle: Bare\norder: 1\nlast_reviewed: 2026-11-30\nstatus: built\ntooling: false\nsources: []\n---\n\n## Bare\n\nText.\n',
    );
    const r = node('check-docs.mjs', ['--src', src, '--today', '2026-11-30']);
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/missing "summary"/);
  });

  describe('rendered pages', () => {
    const out = join(tmp, 'out');
    const built = node('build-docs.mjs', ['--out', out]);
    const page = existsSync(join(out, 'tooling-matrix.html'))
      ? readFileSync(join(out, 'tooling-matrix.html'), 'utf8')
      : '';

    it('REQ-184 a rendered guide has its header, sidebar, contents, meta line, sources, pager and edit link', () => {
      expect(built.status, built.out).toBe(0);
      // Header with the site name and a link home.
      expect(page).toMatch(/<a class="brand" href="\.\.\/index\.html">[\s\S]*?Headway<\/a>/);
      // Sidebar lists every guide, with the current one marked.
      for (const g of guides) expect(page, g.name).toContain(`href="${g.name}.html"`);
      expect(page).toMatch(/href="tooling-matrix\.html" aria-current="page"/);
      expect(page.match(/aria-current="page"/g)?.length).toBe(1);
      // Sidebar order follows the order field.
      const sidebar = /<aside class="doc-sidebar">[\s\S]*?<\/aside>/.exec(page)?.[0] ?? '';
      const shown = [...sidebar.matchAll(/href="([a-z0-9-]+)\.html"/g)].map((m) => m[1]);
      const byOrder = [...guides]
        .sort((a, b) => Number(field(a.head, 'order')) - Number(field(b.head, 'order')))
        .map((g) => g.name);
      expect(shown).toEqual(byOrder);
      // On-page contents from the h2 headings.
      expect(page).toMatch(/aria-label="On this page"/);
      expect(page).toContain('<a href="#the-matrix">The matrix</a>');
      // The line under the title.
      expect(page).toMatch(/Last reviewed<\/span> <time datetime="\d{4}-\d{2}-\d{2}">/);
      expect(page).toMatch(/Status: Built/);
      for (const id of list(guides.find((g) => g.name === 'tooling-matrix')?.head ?? '', 'cites')) {
        expect(page, id).toContain(`>${id}</a>`);
      }
      // Sources, pager and edit link.
      expect(page).toMatch(/<h2 id="sources">Sources<\/h2>/);
      expect(page).toMatch(
        /<a href="https:\/\/agentskills\.io\/specification"[^>]*>[^<]+<\/a> <span class="checked">checked <time/,
      );
      expect(page).toMatch(/rel="prev"/);
      expect(readFileSync(join(out, 'index.html'), 'utf8')).toMatch(/rel="next"/);
      expect(page).toContain(
        'https://github.com/grahamPatico/company-brain/edit/main/docs/guide/tooling-matrix.md',
      );
    });

    it('REQ-185 REQ-206 guides keep the hand-written site.css, the landing page links only headway.css, and nothing loads from another host', () => {
      expect(page).toContain('<link rel="stylesheet" href="../assets/site.css">');
      // SPEC-0014 REQ-206 and REQ-222: the landing page has its own stylesheet.
      const landing = read('site/index.html');
      expect(landing).toMatch(/<link[^>]+href="assets\/headway\.css"/);
      expect(landing).not.toMatch(/<link[^>]+href="assets\/site\.css"/);
      // Nothing but local files is loaded by a guide page.
      for (const m of page.matchAll(
        /<(?:script|link|img|iframe)\b[^>]*\s(?:src|href)="([^"]+)"/g,
      )) {
        expect(m[1], m[0]).not.toMatch(/^(https?:)?\/\//);
      }
      const css = read('site/assets/site.css');
      expect(css).not.toMatch(/@import|url\(\s*["']?https?:/);
      expect(css).toMatch(/--serif:/);
      expect(css).toMatch(/--sans:/);
      expect(css).toMatch(/max-width:\s*72ch/);
      expect(css).toMatch(/\.callout--note/);
      expect(css).toMatch(/\.callout-title/);
      expect(css).toMatch(/prefers-color-scheme:\s*dark/);
      expect(css).toMatch(/prefers-reduced-motion/);
      // The same bar as the landing page: a skip link and a main landmark.
      expect(page).toMatch(/<a class="skip-link" href="#main">/);
      expect(page).toMatch(/<main id="main"/);
      expect(page).toMatch(/<html lang="en">/);
    });
  });
});

describe('staying current', () => {
  const matrix = guides.find((g) => g.name === 'tooling-matrix');

  it('REQ-187 every row of the tooling matrix cites a current FACT with a source and a date', () => {
    expect(matrix).toBeDefined();
    const rows = (matrix?.body ?? '')
      .split('\n')
      .filter((l) => l.startsWith('|') && /FACT-\d{4}/.test(l));
    expect(rows.length).toBeGreaterThanOrEqual(6);
    const cited = list(matrix?.head ?? '', 'cites');
    for (const row of rows) {
      const cells = row.split('|').map((c) => c.trim());
      // tool, pinned version, format, where used, fact, checked (plus the two outer blanks)
      expect(cells.length, row).toBe(8);
      const id = /FACT-\d{4}/.exec(cells[5] ?? '')?.[0] ?? '';
      expect(cells[6], row).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(cited, row).toContain(id);
      const f = fact(id);
      expect(f, id).toBeDefined();
      expect(field(f?.head ?? '', 'status'), id).toBe('current');
      expect(field(f?.head ?? '', 'source'), id).toBeTruthy();
      expect(field(f?.head ?? '', 'source_date'), id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    // The pinned MCP revision of the spec's example is a row.
    expect(matrix?.body).toContain('MCP 2026-07-28');
  });

  it('REQ-188 every guide with cites has an active SURF record with the same cites', () => {
    let withCites = 0;
    for (const g of guides) {
      const cites = list(g.head, 'cites').sort();
      if (cites.length === 0) continue;
      withCites += 1;
      const mine = surfaceAt(`docs/guide/${g.name}.md`);
      expect(mine.length, g.name).toBeGreaterThan(0);
      expect(
        mine.some((s) => list(s.head, 'cites').sort().join(',') === cites.join(',')),
        g.name,
      ).toBe(true);
    }
    expect(withCites).toBeGreaterThanOrEqual(5);
  });

  it('REQ-188 the check reports a guide that cites a fact and has no SURF record', () => {
    const src = join(tmp, 'nosurf');
    mkdirSync(src, { recursive: true });
    writeFileSync(
      join(src, 'lonely.md'),
      '---\ntitle: Lonely\nsummary: Cites a fact with no surface.\norder: 1\nlast_reviewed: 2026-11-30\nstatus: built\ntooling: false\ncites:\n  - FACT-0010\nsources: []\n---\n\n## Lonely\n\nText.\n',
    );
    const r = node('check-docs.mjs', ['--src', src, '--today', '2026-11-30']);
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/no active SURF record/);
  });

  it('REQ-189 a monthly routine owns the review of the AI tooling pages', () => {
    const wi = split(read('ledger/work/WI-0022.md'));
    expect(field(wi.head, 'title')).toBe('Review AI tooling pages');
    expect(field(wi.head, 'kind')).toBe('routine');
    expect(field(wi.head, 'every')).toBe('month');
    expect(field(wi.head, 'owner')).toBeTruthy();
    // An agent wrote it, so it is not marked done or active by this change.
    expect(['proposed', 'ready']).toContain(field(wi.head, 'status'));
    for (const part of [
      'tooling-matrix.md',
      'brain change',
      'last_reviewed',
      '--strict',
      'Complete the routine',
      'a person accepts them and completes the routine',
    ]) {
      expect(wi.body, part).toContain(part);
    }
  });
});

describe('plans and pricing', () => {
  const plans = guides.find((g) => g.name === 'open-core-and-plans');
  const body = plans?.body ?? '';
  const site = read('site/index.html');
  const sitePlans = site.slice(site.indexOf('<section id="plans"'), site.indexOf('id="roadmap"'));

  it('REQ-195 the plans guide shows three plans, links the pledge, and gives no price of its own', () => {
    for (const plan of ['| Core |', '| Team |', '| Enterprise |']) expect(body).toContain(plan);
    expect(body.match(/Planned, pricing set with design partners/g)?.length).toBe(2);
    expect(body).toMatch(/Free and open source, Apache-2\.0/);
    expect(body).toContain('](../open-core.md)');
    expect(existsSync(join(repo, 'docs/open-core.md'))).toBe(true);
    expect(body).toMatch(/Pricing is not set\. It will be set with design partners/);
    // Only the checked comparable range, cited to its facts.
    expect(body).toMatch(/about 3 to 13 US dollars per seat per month/);
    expect(body).toContain('FACT-0018');
    expect(body).toContain('FACT-0019');
    expect(list(plans?.head ?? '', 'cites').sort()).toEqual(['FACT-0018', 'FACT-0019']);
    // Never the working guess, and no currency figure.
    expect(body).not.toMatch(/8 to 15/);
    expect(body).not.toMatch(/[$€£]\s?\d/);
    expect(sitePlans).not.toMatch(/8 to 15/);
  });

  it('REQ-196 each comparable figure is an own_account FACT from a vendor page, and both surfaces cite it', () => {
    for (const id of ['FACT-0018', 'FACT-0019']) {
      const f = fact(id);
      expect(f, id).toBeDefined();
      expect(field(f?.head ?? '', 'source'), id).toMatch(/^https:\/\/\S+pricing/);
      expect(field(f?.head ?? '', 'source_date'), id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(field(f?.head ?? '', 'grade'), id).toBe('own_account');
      expect(field(f?.head ?? '', 'status'), id).toBe('current');
      expect(sitePlans, id).toContain(id);
      expect(read('ledger/work/WI-0022.md'), id).toContain(id);
    }
    for (const location of ['docs/guide/open-core-and-plans.md', 'site/index.html#plans']) {
      const mine = surfaceAt(location);
      expect(mine.length, location).toBe(1);
      expect(list(mine[0]?.head ?? '', 'cites').sort(), location).toEqual([
        'FACT-0018',
        'FACT-0019',
      ]);
    }
    // The unverified figures of the research brief stay off both pages.
    for (const text of [body, sitePlans]) expect(text).not.toMatch(/10 to 28/);
  });

  it('REQ-197 each planned paid feature sits beside the free way to meet the same need', () => {
    const start = body.indexOf('## The free path for every paid need');
    expect(start).toBeGreaterThan(-1);
    const table = body.slice(start, body.indexOf('\n## ', start + 4));
    expect(table).toContain('| Need | Free in core | Team would add |');
    expect(table).toMatch(
      /\| Sync with your tools \| Import and export commands and a documented sync protocol \(planned, not built\)/,
    );
    expect(table).toMatch(/\| Scheduled agent runs \| The plugin in your own agent tool/);
    expect(table).toMatch(/\| A home for the ledger \| Any git remote/);
    expect(body).toMatch(/No paid plan exists/);
    expect(field(plans?.head ?? '', 'status')).toBe('planned');
  });
});

describe('the interest list', () => {
  it('REQ-198 the design partner template asks the five questions, no contact detail, and says it is public', () => {
    const template = read('.github/ISSUE_TEMPLATE/design-partner.yml');
    expect(template).toMatch(/^labels: \[design-partner\]$/m);
    expect(read('.github/labels.yml')).toMatch(/^- name: design-partner$/m);
    const labels = [...template.matchAll(/^\s+label: (.+)$/gm)].map((m) => (m[1] ?? '').trim());
    for (const want of [
      /^Team size$/,
      /^Tools in use$/,
      /^The big project you want finished$/,
      /Team features/,
      /expect to pay per seat/,
    ]) {
      expect(
        labels.some((l) => want.test(l)),
        String(want),
      ).toBe(true);
    }
    for (const l of labels) expect(l).not.toMatch(/e-?mail|phone|contact|your name|address/i);
    // The first lines a person sees say the issue is public.
    const firstText = /value: \|\n\s+(.+)\n/.exec(template)?.[1] ?? '';
    expect(firstText).toBe(
      'This issue is public. Private or customer details do not belong in it.',
    );
    expect(template.indexOf('This issue is public')).toBeLessThan(template.indexOf('type: input'));
    // The site form fills this template.
    expect(read('site/index.html')).toContain('design-partner.yml');
  });
});

describe('the proposal inbox in the docs', () => {
  it('REQ-246 the guide and AGENTS.md name the four commands, a person approving and the archive, and the roadmap keeps WI-0023 planned', () => {
    const guide = read('docs/guide/ledger-and-gates.md');
    const section = guide.slice(guide.indexOf('## Reviewing proposals'));
    for (const text of [section, read('AGENTS.md')]) {
      for (const cmd of ['brain proposals', 'brain proposal ', 'brain approve', 'brain reject'])
        expect(text, cmd).toContain(cmd);
      expect(text).toContain('proposals/archive/');
      expect(text).toMatch(/SPEC-0015/);
      expect(text).toMatch(/draft/);
    }
    expect(section).toMatch(/a person only/);
    expect(section).toMatch(/speed bump, not a lock/);
    const page = read('site/index.html');
    const planned = page.slice(page.indexOf('<h3>Planned</h3>'));
    expect(planned).toContain('WI-0023');
  });
});
