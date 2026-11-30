// Tests for the public site and the guides builder (SPEC-0012).
// The landing page is read as text: no DOM library, so the checks stay dependency free.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const html = readFileSync(join(repo, 'site/index.html'), 'utf8');
const css = readFileSync(join(repo, 'site/assets/site.css'), 'utf8');

const SECTIONS = [
  'hero',
  'problem',
  'how',
  'workspace',
  'agents',
  'plans',
  'roadmap',
  'interested',
];
// Written as a code point so this file itself has no em dash.
const EM_DASH = String.fromCharCode(0x2014);
const ISSUES_NEW = 'https://github.com/grahamPatico/company-brain/issues/new';

/** The text of one section, from its opening tag to its closing tag. */
function section(id: string): string {
  const start = html.indexOf(`<section id="${id}"`);
  if (start === -1) throw new Error(`no section ${id}`);
  const end = html.indexOf('</section>', start);
  return html.slice(start, end + '</section>'.length);
}

/** Strip tags and collapse white space, for checks on the words a reader sees. */
function words(fragment: string): string {
  return fragment
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Every value of one attribute on one kind of tag. */
function attrs(tag: string, attr: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${tag}\\b[^>]*>`, 'gi');
  for (const m of html.matchAll(re)) {
    const a = new RegExp(`\\s${attr}\\s*=\\s*"([^"]*)"`, 'i').exec(m[0]);
    if (a?.[1] !== undefined) out.push(a[1]);
  }
  return out;
}

const isOutside = (url: string): boolean => /^(https?:)?\/\//i.test(url.trim());

describe('the landing page', () => {
  it('REQ-176 is one static page with lang, title, description and exactly one h1', () => {
    expect(html).toMatch(/^<!doctype html>/i);
    expect(html).toMatch(/<html\s+lang="[a-z-]+"/i);
    expect(html).toMatch(/<title>[^<]+<\/title>/);
    expect(html).toMatch(/<meta\s+name="description"\s+content="[^"]+"/);
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
  });

  it('REQ-176 has the eight sections in order, each with its id and a heading', () => {
    const ids = [...html.matchAll(/<section\s+id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toEqual(SECTIONS);
    for (const id of SECTIONS) {
      expect(section(id), id).toMatch(/<h[1-3][\s>]/);
    }
  });

  it('REQ-176 loads scripts, styles, images, fonts and frames only from site/', () => {
    const loaded = [
      ...attrs('script', 'src'),
      ...attrs('link', 'href'),
      ...attrs('img', 'src'),
      ...attrs('source', 'src'),
      ...attrs('source', 'srcset'),
      ...attrs('iframe', 'src'),
      ...attrs('embed', 'src'),
      ...attrs('object', 'data'),
      ...attrs('image', 'href'),
      ...attrs('use', 'href'),
    ];
    expect(loaded.length).toBeGreaterThan(0);
    for (const url of loaded) expect(isOutside(url), url).toBe(false);
    for (const url of attrs('script', 'src')) expect(url).toMatch(/^assets\//);
    expect(html).not.toMatch(/<iframe\b/i);
    // Styles: no @import, and no url() (fonts, images) pointing at another host.
    for (const text of [
      css,
      ...[...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1] ?? ''),
    ]) {
      expect(text).not.toMatch(/@import\b/i);
      for (const m of text.matchAll(/url\(\s*['"]?([^'")]+)/gi)) {
        expect(isOutside(m[1] ?? ''), m[1]).toBe(false);
      }
    }
  });

  it('REQ-177 has a skip link to main, and the stylesheet follows the system theme and motion setting', () => {
    expect(html).toMatch(/<a\s+class="skip-link"\s+href="#main"/);
    expect(html).toMatch(/<main\s+id="main"/);
    expect(html).toMatch(/<footer\b/);
    expect(css).toMatch(/@media\s*\(prefers-color-scheme:\s*dark\)/);
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*(reduce|no-preference)\)/);
    expect(css).toMatch(/:focus-visible/);
  });

  it('REQ-178 labels the agents loop steps and says a person approves', () => {
    const agents = words(section('agents')).toLowerCase();
    for (const step of ['plan', 'brief', 'work', 'verify', 'approve', 'resume']) {
      expect(agents, step).toContain(step);
    }
    const roadmap = words(section('roadmap'));
    for (const label of ['Built', 'In progress', 'Planned']) expect(roadmap).toContain(label);
  });

  it('REQ-179 shows Core free and open source, and Team and Enterprise as planned with pricing set with design partners', () => {
    const plans = words(section('plans'));
    expect(plans).toMatch(/Core/);
    expect(plans).toMatch(/Free and open source, Apache-2\.0/i);
    expect(plans).toMatch(/Team/);
    expect(plans).toMatch(/Enterprise/);
    expect(plans).toMatch(/planned/i);
    expect(plans.match(/pricing set with design partners/gi)?.length ?? 0).toBeGreaterThanOrEqual(
      2,
    );
    // No price is given: SPEC-0013 sets none.
    expect(plans).not.toMatch(/[$€£]\s?\d/);
  });

  it('REQ-180 ends with the interested section, whose form is a GET to a new issue on the code host', () => {
    const last = html.lastIndexOf('<section ');
    expect(html.slice(last)).toMatch(/^<section\s+id="interested"/);
    const after = html.slice(html.indexOf('</section>', last) + '</section>'.length);
    expect(after).toMatch(/^\s*<\/main>\s*<footer\b/);

    const interested = section('interested');
    const form = /<form\b[^>]*>/i.exec(interested)?.[0] ?? '';
    expect(form).toMatch(/method="get"/i);
    expect(form).toContain(`action="${ISSUES_NEW}"`);
    expect(interested).toMatch(/name="template"\s+value="design-partner\.yml"/);
    for (const field of ['team', 'tools', 'project']) {
      const id = new RegExp(`id="([^"]+)"\\s+name="${field}"`).exec(interested)?.[1];
      expect(id, field).toBeDefined();
      expect(interested, field).toContain(`<label for="${id}">`);
    }
    expect(interested).toContain(`href="${ISSUES_NEW}?`);
    expect(interested).not.toMatch(/<script\b/i);
    const text = words(interested);
    expect(text).toMatch(/public/i);
    expect(text).toMatch(/private or customer details/i);
  });
});

// ---------------------------------------------------------------------------
// The guides builder, run as a separate process into temporary folders.
// ---------------------------------------------------------------------------

const tmp = mkdtempSync(join(tmpdir(), 'brain-site-'));
afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function frontMatter(title: string, order: number): string {
  return [
    '---',
    `title: ${title}`,
    'summary: A fixture guide for the builder tests.',
    `order: ${order}`,
    'last_reviewed: 2026-11-30',
    'sources: []',
    'tooling: false',
    'cites: []',
    'status: built',
    '---',
    '',
  ].join('\n');
}

/** Write a folder of fixture guides. Returns its path. */
function fixture(name: string, guides: Record<string, string>): string {
  const dir = join(tmp, name);
  mkdirSync(dir, { recursive: true });
  for (const [file, text] of Object.entries(guides)) writeFileSync(join(dir, file), text);
  return dir;
}

function node(script: string, args: string[]): { status: number | null; out: string } {
  const r = spawnSync(process.execPath, [join(repo, 'scripts', script), ...args], {
    cwd: repo,
    encoding: 'utf8',
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

const GOOD = {
  'alpha.md': `${frontMatter('Alpha', 1)}
## Escaping

Inline code keeps markup as text: \`<script>alert(1)</script>\` and a & b < c.

\`\`\`html
<script>alert("fenced")</script>
\`\`\`

> Note: callouts carry a word as well as a style.

| Column | Value |
|---|---|
| one | **bold** and *italic* |

1. first
2. second
`,
  'beta.md': `${frontMatter('Beta', 2)}
## Second page

- one
- two

[An outside page](https://example.com/page)
`,
};

describe('the guides builder', () => {
  const src = fixture('good', GOOD);

  it('REQ-183 escapes HTML in the source, so a script in a guide never runs', () => {
    const out = join(tmp, 'out-escape');
    const r = node('build-docs.mjs', ['--src', src, '--out', out]);
    expect(r.status, r.out).toBe(0);
    const page = readFileSync(join(out, 'alpha.html'), 'utf8');
    expect(page).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(page).toContain('&lt;script&gt;alert(&quot;fenced&quot;)&lt;/script&gt;');
    expect(page).not.toMatch(/<script>alert/);
    expect(page).toContain('a &amp; b &lt; c');
    expect(page).toMatch(/<strong>bold<\/strong>/);
    expect(page).toMatch(/<em>italic<\/em>/);
    expect(page).toMatch(/<table\b/);
    expect(page).toMatch(/<ol\b/);
    expect(readFileSync(join(out, 'beta.html'), 'utf8')).toContain(
      'href="https://example.com/page"',
    );
  });

  it('REQ-183 gives the same bytes on two runs', () => {
    const a = join(tmp, 'out-a');
    const b = join(tmp, 'out-b');
    expect(node('build-docs.mjs', ['--src', src, '--out', a]).status).toBe(0);
    expect(node('build-docs.mjs', ['--src', src, '--out', b]).status).toBe(0);
    const files = readdirSync(a).sort();
    expect(files).toEqual(['alpha.html', 'beta.html']);
    expect(readdirSync(b).sort()).toEqual(files);
    for (const f of files) {
      expect(readFileSync(join(b, f)).equals(readFileSync(join(a, f))), f).toBe(true);
    }
  });

  it('REQ-183 fails on an unknown construct and names the file and line', () => {
    const bad = fixture('bad-html', {
      'gamma.md': `${frontMatter('Gamma', 1)}
## Raw markup

A paragraph.

<div>raw html is not Markdown</div>
`,
    });
    const r = node('build-docs.mjs', ['--src', bad, '--out', join(tmp, 'out-bad')]);
    expect(r.status).toBe(1);
    // Front matter is 10 lines, then a blank line, so the <div> is on line 16.
    expect(r.out).toMatch(/gamma\.md:16: raw HTML is not allowed/);
  });

  it('REQ-186 check-docs passes a clean guide and fails an em dash with the file and line', () => {
    const ok = node('check-docs.mjs', ['--src', src, '--today', '2026-11-30']);
    expect(ok.status, ok.out).toBe(0);
    const dashed = fixture('dash', {
      'delta.md': `${frontMatter('Delta', 1)}
## Dashes

This line has an em dash ${EM_DASH} which the check refuses.
`,
    });
    const r = node('check-docs.mjs', ['--src', dashed, '--today', '2026-11-30']);
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/delta\.md:14: em dash found/);
  });

  it('REQ-186 warns on a stale review date, and --strict makes it fail', () => {
    const stale = fixture('stale', {
      'old.md': frontMatter('Old', 1).replace('2026-11-30', '2026-07-01') + '\n## Old\n\nText.\n',
    });
    const warn = node('check-docs.mjs', ['--src', stale, '--today', '2026-11-30']);
    expect(warn.status, warn.out).toBe(0);
    expect(warn.out).toMatch(/warning\s+\S*old\.md/);
    const strict = node('check-docs.mjs', ['--src', stale, '--today', '2026-11-30', '--strict']);
    expect(strict.status).toBe(1);
  });

  it('REQ-182 check-docs fails a guide missing order, tooling or status', () => {
    for (const key of ['order', 'tooling', 'status']) {
      const text = frontMatter('Missing', 1)
        .split('\n')
        .filter((l) => !l.startsWith(`${key}:`))
        .join('\n');
      const dir = fixture(`missing-${key}`, { 'missing.md': `${text}\n## Text\n\nBody.\n` });
      const r = node('check-docs.mjs', ['--src', dir, '--today', '2026-11-30']);
      expect(r.status, key).toBe(1);
      expect(r.out).toContain(`front matter is missing "${key}"`);
    }
  });

  it('REQ-186 check-docs fails a dead relative link', () => {
    const dir = fixture('dead-link', {
      'epsilon.md': `${frontMatter('Epsilon', 1)}\n## Links\n\nSee [nowhere](no-such-guide.md).\n`,
    });
    const r = node('check-docs.mjs', ['--src', dir, '--today', '2026-11-30']);
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/epsilon\.md:\d+:.*no-such-guide\.md/);
  });

  it('REQ-186 check-docs fails a cites id that is not a FACT, and a tooling guide with no cites', () => {
    const badCite = fixture('bad-cite', {
      'zeta.md':
        frontMatter('Zeta', 1).replace('cites: []', 'cites: [FACT-9999]') + '\n## Z\n\nText.\n',
    });
    const r1 = node('check-docs.mjs', ['--src', badCite, '--today', '2026-11-30']);
    expect(r1.status).toBe(1);
    expect(r1.out).toContain('FACT-9999');
    const noCites = fixture('no-cites', {
      'eta.md':
        frontMatter('Eta', 1).replace('tooling: false', 'tooling: true') + '\n## E\n\nText.\n',
    });
    const r2 = node('check-docs.mjs', ['--src', noCites, '--today', '2026-11-30']);
    expect(r2.status).toBe(1);
    expect(r2.out).toMatch(/eta\.md:\d+:.*(cites|sources)/);
  });
});

describe('build and release', () => {
  const ci = readFileSync(join(repo, '.github/workflows/ci.yml'), 'utf8');
  const site = readFileSync(join(repo, '.github/workflows/site.yml'), 'utf8');
  const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>;
  };

  it('REQ-190 runs the docs check and build in ci, and keeps site/ as an artifact', () => {
    expect(pkg.scripts.ci).toContain('docs:check');
    expect(pkg.scripts.ci).toContain('docs:build');
    expect(pkg.scripts.site).toContain('build-docs.mjs');
    expect(ci).toMatch(/uses: actions\/upload-artifact@v\d+/);
    expect(ci).toMatch(/path: site\//);
  });

  it('REQ-190 publishes the site only when a person starts the workflow', () => {
    const on = /^on:\n((?: {2}.*\n)+)/m.exec(site)?.[1] ?? '';
    expect(on.trim()).toBe('workflow_dispatch:');
    expect(site).toMatch(/uses: actions\/deploy-pages@v\d+/);
    expect(site).toMatch(/uses: actions\/upload-pages-artifact@v\d+/);
    expect(site).toMatch(/pages: write/);
    expect(site).toMatch(/id-token: write/);
    // Every action is pinned to a major version.
    for (const m of site.matchAll(/uses: (\S+)/g)) expect(m[1]).toMatch(/@v\d+$/);
  });

  it('REQ-190 the README says the site is not published until a decision record says where', () => {
    const readme = readFileSync(join(repo, 'README.md'), 'utf8');
    expect(readme).toMatch(/not published until a decision record/i);
  });
});
