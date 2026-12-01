// Tests for the public site and the guides builder (SPEC-0012), and for the
// Headway landing page that replaces its section list and look (SPEC-0014).
// The landing page is read as text: no DOM library, so the checks stay dependency free.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const html = readFileSync(join(repo, 'site/index.html'), 'utf8');
// The landing page's own stylesheet (REQ-206). site.css is the guides' file.
const css = readFileSync(join(repo, 'site/assets/headway.css'), 'utf8');
const guideCss = readFileSync(join(repo, 'site/assets/site.css'), 'utf8');
const program = readFileSync(join(repo, 'packages/cli/src/program.ts'), 'utf8');

const SECTIONS = [
  'hero',
  'problem',
  'how-it-works',
  'gates',
  'agents',
  'workspace',
  'plans',
  'roadmap',
  'interested',
];
// Written as code points so this file itself has no em dash or mark symbol.
const EM_DASH = String.fromCharCode(0x2014);
const MARKS = [String.fromCharCode(0x2122), String.fromCharCode(0x00ae)];
const REPO = 'https://github.com/grahamPatico/company-brain';
const ISSUES_NEW = `${REPO}/issues/new`;
const PILLS = ['BUILT', 'PARTLY BUILT', 'PLANNED'];

/** The text of one section, from its opening tag to its closing tag. */
function section(id: string): string {
  const start = html.indexOf(`<section id="${id}"`);
  if (start === -1) throw new Error(`no section ${id}`);
  const end = html.indexOf('</section>', start);
  return html.slice(start, end + '</section>'.length);
}

/** The top bar: the first header element on the page. */
function topBar(): string {
  const start = html.indexOf('<header');
  return html.slice(start, html.indexOf('</header>', start));
}

/** Strip tags and collapse white space, for checks on the words a reader sees. */
function words(fragment: string): string {
  return fragment
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Every value of one attribute on one kind of tag. */
function attrs(tag: string, attr: string, text = html): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${tag}\\b[^>]*>`, 'gi');
  for (const m of text.matchAll(re)) {
    const a = new RegExp(`\\s${attr}\\s*=\\s*"([^"]*)"`, 'i').exec(m[0]);
    if (a?.[1] !== undefined) out.push(a[1]);
  }
  return out;
}

/** Every element with one class, as its full outer text (the element must not nest itself). */
function byClass(tag: string, cls: string, text = html): string[] {
  const re = new RegExp(
    `<${tag}\\b[^>]*class="[^"]*\\b${cls}\\b[^"]*"[^>]*>[\\s\\S]*?</${tag}>`,
    'g',
  );
  return [...text.matchAll(re)].map((m) => m[0]);
}

/** The words inside every code element of a fragment. */
function codes(fragment: string): string[] {
  return [...fragment.matchAll(/<code\b[^>]*>([\s\S]*?)<\/code\s*>/g)].map((m) =>
    words(m[1] ?? ''),
  );
}

const isOutside = (url: string): boolean => /^(https?:)?\/\//i.test(url.trim());
const COMMANDS = new Set([...program.matchAll(/\.command\('([a-z-]+)/g)].map((m) => m[1]));

describe('the Headway landing page (SPEC-0014)', () => {
  it('REQ-204 is one static page with lang, title, description and exactly one h1', () => {
    expect(html).toMatch(/^<!doctype html>/i);
    expect(html).toMatch(/<html\s+lang="[a-z-]+"/i);
    expect(html).toMatch(/<title>[^<]+<\/title>/);
    expect(html).toMatch(/<meta\s+name="description"\s+content="[^"]+"/);
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
  });

  it('REQ-204 has the nine sections in order, each with its id and a heading', () => {
    const ids = [...html.matchAll(/<section\s+id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toEqual(SECTIONS);
    for (const id of SECTIONS) {
      expect(section(id), id).toMatch(/<h[1-3][\s>]/);
    }
  });

  it('REQ-204 loads scripts, styles, images, fonts and frames only from site/', () => {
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
    expect(attrs('link', 'href')).toContain('assets/headway.css');
    // Styles: no @import, and no url() (fonts, images) pointing at another host.
    for (const text of [
      css,
      guideCss,
      ...[...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1] ?? ''),
    ]) {
      expect(text).not.toMatch(/@import\b/i);
      for (const m of text.matchAll(/url\(\s*['"]?([^'")]+)/gi)) {
        expect(isOutside(m[1] ?? ''), m[1]).toBe(false);
      }
    }
  });

  it('REQ-204 the guides stylesheet applies its element rules to guide pages only', () => {
    // A bare body, h1 or a rule in site.css would restyle any page that links it by mistake.
    for (const m of guideCss.matchAll(/^(body|h[1-4]|p|a|code|pre|table|th|td)\b[^{]*\{/gm)) {
      expect(m[0], m[0]).toContain(':where(.doc-page)');
    }
  });

  it('REQ-200 shows the name Headway, and the first mention names the company-brain repository', () => {
    const title = /<title>([^<]+)<\/title>/.exec(html)?.[1] ?? '';
    expect(title).toMatch(/^Headway\b/);
    expect(title).not.toContain('company-brain');
    expect(words(topBar())).toMatch(/\bHeadway\b/);
    const hero = section('hero');
    const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(hero)?.[1] ?? '';
    expect(h1).not.toContain('company-brain');
    const text = words(hero);
    const first = text.indexOf('Headway');
    expect(first).toBeGreaterThanOrEqual(0);
    expect(text.slice(first, first + 120)).toMatch(/company-brain\s+repository/);
  });

  it('REQ-200 the README title and the guide header say Headway, and the README names the repository first', () => {
    const readme = readFileSync(join(repo, 'README.md'), 'utf8');
    expect(readme).toMatch(/^# Headway\n/);
    const first = readme.indexOf('Headway', 10);
    expect(readme.slice(first, first + 160)).toContain('`company-brain`');
    const builder = readFileSync(join(repo, 'scripts/build-docs.mjs'), 'utf8');
    expect(builder).toMatch(/SITE_NAME = 'Headway'/);
  });

  it('REQ-202 REQ-203 the README keeps brain, labels headway as planned and carries no mark symbol', () => {
    const readme = readFileSync(join(repo, 'README.md'), 'utf8');
    expect(readme).not.toMatch(/(npm|pnpm|npx)\s+(install|add|i|dlx)?\s*(-g\s+)?headway\b/);
    expect(readme).toMatch(/scope still to be chosen/);
    for (const line of readme.split('\n').filter((l) => l.includes('`headway`')))
      expect(line, line).toMatch(/planned/i);
    for (const mark of MARKS) expect(readme).not.toContain(mark);
  });

  it('REQ-203 DEC-0011 and FACT-0020 exist, and the decision asks a person to check the trademark', () => {
    const dec = readFileSync(join(repo, 'ledger/decisions/DEC-0011.md'), 'utf8');
    expect(dec).toMatch(/^status: proposed$/m);
    expect(dec).toMatch(/A person must check it before launch/);
    expect(readFileSync(join(repo, 'ledger/facts/FACT-0020.md'), 'utf8')).toMatch(/headway/i);
  });

  it('REQ-220 REQ-221 WI-0023 to WI-0032 are proposed, owned and link no spec, and WI-0024 corrects the review', () => {
    for (let n = 23; n <= 32; n++) {
      const wi = readFileSync(join(repo, `ledger/work/WI-00${String(n)}.md`), 'utf8');
      expect(wi, String(n)).toMatch(/^status: proposed$/m);
      expect(wi, String(n)).toMatch(/^owner: \S+$/m);
      expect(wi, String(n)).not.toMatch(/^spec:/m);
    }
    const run = readFileSync(join(repo, 'ledger/work/WI-0024.md'), 'utf8');
    expect(run).toMatch(/already wired in `packages\/cli\/src\/program\.ts`/);
  });

  it('REQ-201 every link to the code points at the company-brain repository', () => {
    const github = attrs('a', 'href').filter((h) => {
      try {
        return new URL(h).hostname === 'github.com';
      } catch {
        return false;
      }
    });
    expect(github.length).toBeGreaterThan(0);
    for (const href of github) expect(href.startsWith(REPO), href).toBe(true);
    const action = attrs('form', 'action');
    for (const a of action) expect(a.startsWith(REPO), a).toBe(true);
  });

  it('REQ-202 every brain command shown exists, and headway appears only where labelled PLANNED', () => {
    // Commands under the roadmap's Planned heading are planned, so they are left out.
    const roadmap = section('roadmap');
    const planned = roadmap.slice(roadmap.indexOf('<h3>Planned</h3>'));
    const shown = codes(html.replace(planned, ''))
      .map((c) => /^brain ([a-z-]+)/.exec(c)?.[1])
      .filter((c): c is string => c !== undefined);
    expect(shown.length).toBeGreaterThan(10);
    for (const c of shown) expect(COMMANDS.has(c), `brain ${c}`).toBe(true);
    // Any list item that shows headway as code carries a PLANNED pill.
    for (const li of html.match(/<li\b[^>]*>[\s\S]*?<\/li>/g) ?? []) {
      if (codes(li).some((c) => /^headway\b/.test(c))) expect(words(li), li).toContain('PLANNED');
    }
    expect(html).not.toMatch(/npm\s+(i|install)\s+(-g\s+)?headway\b/i);
    expect(words(section('roadmap'))).toMatch(/renamed to headway , with brain kept as an alias/);
  });

  it('REQ-203 carries no trademark or registered symbol', () => {
    for (const mark of MARKS) expect(html).not.toContain(mark);
    expect(html).not.toMatch(/&(trade|reg);/);
  });

  it('REQ-205 the sticky top bar holds the wordmark, nav, guides, theme switch and star link', () => {
    const bar = topBar();
    expect(bar).toMatch(/^<header\b/);
    for (const target of ['#how-it-works', '#gates', '#workspace', '#plans', 'docs/index.html']) {
      expect(attrs('a', 'href', bar), target).toContain(target);
    }
    expect(bar).toMatch(/<button\b[^>]*data-theme-toggle/);
    expect(bar).toContain('Star on GitHub');
    expect(css).toMatch(/\.bar\s*\{[^}]*position:\s*sticky/);
    expect(css).toMatch(/\.bar\s*\{[^}]*border-bottom:\s*1px solid/);
    expect(css).toMatch(/\.bar-inner\s*\{[^}]*flex-wrap:\s*wrap/);
  });

  it('REQ-206 uses its own stylesheet with a dark base and light from the system or the switch', () => {
    const base = /:root\.hw\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    for (const token of [
      '#0a0a0a',
      '#111111',
      '#242424',
      '#ededed',
      '#22c55e',
      '#f59e0b',
      '#ef4444',
    ]) {
      expect(base.toLowerCase(), token).toContain(token);
    }
    expect(base).toMatch(/color-scheme:\s*dark/);
    expect(css).toMatch(/@media\s*\(prefers-color-scheme:\s*light\)/);
    expect(css).toMatch(/:root\.hw\[data-theme='light'\]/);
    for (const token of ['#fafafa', '#ffffff', '#e5e5e5', '#111111']) {
      expect(css.toLowerCase(), token).toContain(token);
    }
  });

  it('REQ-206 the landing stylesheet stands alone: one stylesheet link and its own box-sizing reset', () => {
    expect(attrs('link', 'href').filter((h) => h.endsWith('.css'))).toEqual(['assets/headway.css']);
    expect(css).toMatch(/\.hw \*::after\s*\{\s*box-sizing:\s*border-box/);
  });

  it('REQ-207 uses only the two system font stacks and no web font', () => {
    expect(css).toMatch(/--hw-sans:\s*Geist, Inter, ui-sans-serif, system-ui/);
    expect(css).toMatch(/--hw-mono:\s*'Geist Mono', 'JetBrains Mono', ui-monospace/);
    for (const text of [css, guideCss]) expect(text).not.toMatch(/@font-face/i);
    const assets = readdirSync(join(repo, 'site/assets'));
    for (const f of assets) expect(f, f).not.toMatch(/\.(woff2?|ttf|otf|eot)$/i);
  });

  it('REQ-208 has the grid marks, dot field, a numbered schematic and a terminal frame', () => {
    expect(css).toMatch(/radial-gradient\(var\(--hw-dot\) 1px/);
    expect(css).toMatch(/background-size:\s*16px 16px/);
    expect(css).toMatch(/\.band > \.frame::before/);
    const schematic = /<svg\b[^>]*class="schematic"[\s\S]*?<\/svg>/.exec(html)?.[0] ?? '';
    expect(schematic).toMatch(/role="img"/);
    expect(schematic).toMatch(/<title\b/);
    expect(schematic).toMatch(/<desc\b/);
    for (const n of ['01', '02', '03', '04', '05', '06']) expect(schematic, n).toContain(`>${n}<`);
    expect(byClass('figure', 'term').length).toBeGreaterThan(0);
    // Every other svg is decoration and hidden from assistive technology.
    for (const svg of html.match(/<svg\b[^>]*>/g) ?? []) {
      if (!svg.includes('role="img"')) expect(svg, svg).toMatch(/aria-hidden="true"/);
    }
  });

  it('REQ-209 every status pill reads BUILT, PARTLY BUILT or PLANNED', () => {
    const pills = byClass('span', 'pill');
    expect(pills.length).toBeGreaterThan(20);
    for (const p of pills) {
      const word = words(p);
      expect(PILLS, p).toContain(word);
      const kind = /pill--(built|partly|planned)/.exec(p)?.[1];
      expect(kind, p).toBe({ BUILT: 'built', 'PARTLY BUILT': 'partly', PLANNED: 'planned' }[word]);
    }
    // Signal colors elsewhere also carry a word.
    for (const r of byClass('span', 'refused')) expect(words(r)).toBe('REFUSED');
    for (const l of byClass('span', 'readout-lamp')) expect(words(l)).toBe('PASS');
  });

  it('REQ-210 has a skip link, landmarks, focus styles, reduced motion and darker light signals', () => {
    expect(html).toMatch(/<a\s+class="skip-link"\s+href="#main"/);
    expect(html).toMatch(/<main\s+id="main"/);
    expect(html).toMatch(/<footer\b/);
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
    expect(css).toMatch(/:focus-visible/);
    // The animation only runs when the system allows motion.
    const anim = css.indexOf('animation: lamp-on');
    expect(css.lastIndexOf('@media (prefers-reduced-motion: no-preference)', anim)).toBeGreaterThan(
      -1,
    );
    // The light theme uses darker signal variants, never the dark theme's text colors.
    const light = /:root\.hw\[data-theme='light'\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(light).not.toMatch(/#22c55e|#f59e0b/i);
    // The theme switch starts hidden, so the page is whole with scripts off.
    expect(html).toMatch(/<button\b[^>]*data-theme-toggle[^>]*hidden/);
  });

  it('REQ-211 the hero has the h1, a get started action, the interested link, the star link and real check output', () => {
    const hero = section('hero');
    expect(hero).toMatch(/<h1[\s>]/);
    expect(words(hero)).toMatch(/Get started/);
    expect(attrs('a', 'href', hero)).toContain('#interested');
    expect(attrs('a', 'href', hero)).toContain(REPO);
    expect(words(hero)).toContain('I am interested');
    // The exact line brain check prints on this repository and on the demo ledger.
    expect(hero).toMatch(/OK: \d+ records in ledger pass schema, links and gates G1 to G6\./);
    expect(hero).toMatch(
      /OK: \d+ records in examples\/demo\/ledger pass schema, links and gates G1 to G6\./,
    );
    expect(hero).toContain('alias brain="node packages/cli/dist/bin.js"');
  });

  it('REQ-212 how-it-works shows five numbered steps, each with a real command, and labels the retro PLANNED', () => {
    const how = section('how-it-works');
    const steps = byClass('li', 'step', how);
    expect(steps).toHaveLength(5);
    const titles = steps.map((s) => words(/<h3>([\s\S]*?)<\/h3>/.exec(s)?.[1] ?? ''));
    expect(titles).toEqual([
      'Write it down once',
      'Check the rules before work starts',
      'Hand an agent one clear step',
      'Someone else checks, a person approves',
      'Changes travel, lessons stick',
    ]);
    steps.forEach((s, i) => {
      expect(s).toContain(`>0${String(i + 1)}<`);
      const cmds = codes(s).filter((c) => c.startsWith('brain '));
      expect(cmds.length, titles[i]).toBeGreaterThan(0);
    });
    expect(words(steps[4] ?? '')).toMatch(/PLANNED A weekly retro/);
  });

  it('REQ-213 the star link is a plain link to the repository, in the top bar and near interested', () => {
    const stars = byClass('a', 'star');
    expect(stars.length).toBeGreaterThanOrEqual(2);
    for (const a of stars) {
      expect(attrs('a', 'href', a)).toEqual([REPO]);
      expect(words(a)).toBe('Star on GitHub');
      expect(a).toMatch(/<svg\b[^>]*aria-hidden="true"/);
      expect(a).not.toMatch(/<(img|iframe|script)\b/i);
    }
    expect(byClass('a', 'star', topBar())).toHaveLength(1);
    expect(byClass('a', 'star', section('interested')).length).toBeGreaterThanOrEqual(1);
    // No widget: the only script is the local theme switch, and no live count.
    expect(attrs('script', 'src')).toEqual(['assets/site.js']);
    expect(html.match(/<script\b/g)).toHaveLength(1);
    const hosts = [...attrs('a', 'href'), ...attrs('script', 'src'), ...attrs('iframe', 'src')]
      .map((u) => {
        try {
          return new URL(u).hostname;
        } catch {
          return '';
        }
      })
      .filter(Boolean);
    expect(hosts).not.toContain('api.github.com');
    expect(hosts).not.toContain('buttons.github.io');
  });

  it('REQ-214 gates shows G1 to G6 with a refusal line each, and only G1 to G3 as BUILT', () => {
    const cells = byClass('li', 'gate', section('gates'));
    expect(cells).toHaveLength(6);
    const names = ['one owner', 'spec first', 'WIP cap', 'fix in place', 'no orphans', 'in sync'];
    cells.forEach((cell, i) => {
      const g = `G${String(i + 1)}`;
      expect(cell).toContain(`>${g}<`);
      // The refusal is the line formatIssue prints: [G<n> <name>] ...
      expect(codes(cell).join(' '), g).toContain(`[${g} ${names[i] ?? ''}]`);
      const pill = words(byClass('span', 'pill', cell)[0] ?? '');
      expect(pill, g).toBe(i < 3 ? 'BUILT' : 'PARTLY BUILT');
    });
    const gates = readFileSync(join(repo, 'packages/ledger/src/gates.ts'), 'utf8');
    expect(gates).toContain('must link an approved spec');
    expect(gates).toContain("'a closed miss must name its check (gate, ci, test or form)");
  });

  it('REQ-215 labels the agents loop steps, says a person approves and works with any model', () => {
    const agents = words(section('agents')).toLowerCase();
    for (const step of ['plan', 'brief', 'work', 'verify', 'approve', 'resume']) {
      expect(agents, step).toContain(step);
    }
    expect(agents).toContain('agents read and propose');
    expect(agents).toContain('a person approves');
    expect(agents).toContain('works with any model');
    for (const id of ['problem', 'workspace']) {
      expect(
        codes(section(id)).some((c) => c.startsWith('brain ')),
        id,
      ).toBe(true);
    }
  });

  it('REQ-216 shows Core free and open source, and Team and Enterprise as planned with pricing set with design partners', () => {
    const plans = words(section('plans'));
    expect(plans).toMatch(/Core/);
    expect(plans).toMatch(/Free and open source, Apache-2\.0/i);
    expect(plans).toMatch(/Team/);
    expect(plans).toMatch(/Enterprise/);
    expect(plans).toMatch(/planned/i);
    expect(plans.match(/pricing set with design partners/gi)?.length ?? 0).toBeGreaterThanOrEqual(
      2,
    );
    expect(plans).toContain('FACT-0018');
    expect(plans).toContain('FACT-0019');
    // No price is given: SPEC-0013 sets none.
    expect(plans).not.toMatch(/[$€£]\s?\d/);
  });

  it('REQ-217 the roadmap lists Built, In progress and Planned, with WI-0023 to WI-0032 under Planned', () => {
    const roadmap = section('roadmap');
    for (const label of ['Built', 'In progress', 'Planned'])
      expect(words(roadmap)).toContain(label);
    const planned = roadmap.slice(roadmap.indexOf('<h3>Planned</h3>'));
    for (let n = 23; n <= 32; n++)
      expect(planned, `WI-00${String(n)}`).toContain(`WI-00${String(n)}`);
    const text = words(planned);
    expect(text).toMatch(/scope still to be chosen/);
    expect(text).toMatch(/star count written into this page at build time/);
    expect(text).toMatch(/Team plan and the Enterprise plan/);
  });

  it('REQ-218 ends with the interested section, whose form is a GET to a new issue on the code host', () => {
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
      expect(interested, field).toContain(`<label for="${id ?? ''}">`);
    }
    expect(interested).toContain(`href="${ISSUES_NEW}?`);
    expect(interested).not.toMatch(/<script\b/i);
    const text = words(interested);
    expect(text).toMatch(/public/i);
    expect(text).toMatch(/private or customer details/i);
  });

  it('REQ-219 the footer links the guides, the repository and the license, with a review date', () => {
    const footer = html.slice(html.indexOf('<footer'));
    const hrefs = attrs('a', 'href', footer);
    expect(hrefs).toContain('docs/index.html');
    expect(hrefs).toContain(REPO);
    expect(hrefs).toContain(`${REPO}/blob/main/LICENSE`);
    expect(footer).toMatch(/Apache License 2\.0/);
    expect(footer).toMatch(/<time datetime="\d{4}-\d{2}-\d{2}">/);
    expect(words(footer)).toMatch(/PLANNED commit stamp/);
  });

  it('REQ-204 every guide link on the landing page has a source guide', () => {
    for (const href of attrs('a', 'href').filter((h) => h.startsWith('docs/'))) {
      const name = href.replace(/^docs\//, '').replace(/\.html(#.*)?$/, '');
      expect(readdirSync(join(repo, 'docs/guide')), href).toContain(`${name}.md`);
    }
  });
});

// ---------------------------------------------------------------------------
// The industrial theme and the factory floor (SPEC-0014 REQ-224 to REQ-229).
// ---------------------------------------------------------------------------

const siteJs = readFileSync(join(repo, 'site/assets/site.js'), 'utf8');
const BUILDINGS = [
  'File Cabinet',
  'Spec Drafting Room',
  'Gate Checkpoint',
  'Agent Workshop',
  'Verifier Bench',
  'Review Desk',
  'Blog Press',
  'Customer Service Office',
];
const PLANNED_BUILDINGS = {
  blog: 'Blog Press',
  cso: 'Customer Service Office',
  rev: 'Review Desk',
};

/** The factory floor picture: the one svg in the hero with role="img". */
function factory(): string {
  return /<svg\b[^>]*class="ff-svg"[\s\S]*?<\/svg>\s*<\/div>/.exec(section('hero'))?.[0] ?? '';
}

/** One building's group in the picture. */
function building(key: string): string {
  const svg = factory();
  const start = svg.indexOf(`<g class="ff-bldg ff-bldg--${key}">`);
  if (start === -1) throw new Error(`no building ${key}`);
  const next = svg.indexOf('<g class="ff-bldg ', start + 1);
  return svg.slice(start, next === -1 ? svg.indexOf('ff-barrier-wrap', start) : next);
}

/** The body of the first rule whose selector matches exactly. */
function rule(selector: string): string {
  const i = css.indexOf(`${selector} {`);
  if (i === -1) throw new Error(`no rule ${selector}`);
  return css.slice(i, css.indexOf('}', i));
}

/** The css with every reduced-motion no-preference block removed (braces matched). */
function outsideMotionQuery(text: string): string {
  const open = '@media (prefers-reduced-motion: no-preference) {';
  let out = '';
  let at = 0;
  for (;;) {
    const i = text.indexOf(open, at);
    if (i === -1) return out + text.slice(at);
    out += text.slice(at, i);
    let depth = 0;
    let j = i + open.length - 1;
    for (; j < text.length; j++) {
      if (text[j] === '{') depth++;
      else if (text[j] === '}' && --depth === 0) break;
    }
    at = j + 1;
  }
}

/** WCAG 2.2 contrast ratio of two #rrggbb colors. */
function contrast(a: string, b: string): number {
  const lum = (hex: string): number => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (bl ?? 0);
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

describe('the industrial theme and the factory floor (SPEC-0014)', () => {
  const industrial = rule(":root.hw[data-theme='industrial']");
  const token = (name: string): string =>
    new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(industrial)?.[1]?.toLowerCase() ?? '';

  it('REQ-224 the switch has four choices in order, the same storage key, and industrial only on the landing page', () => {
    expect(siteJs).toContain("['system', 'light', 'dark', 'industrial']");
    expect(siteJs).toContain("industrial: 'Theme: industrial'");
    expect(siteJs).toContain("var KEY = 'company-brain-theme'");
    expect(siteJs).toContain("root.setAttribute('data-theme', v)");
    // Only the landing page (html.hw) offers industrial; the guides cycle three.
    expect(siteJs).toContain("root.classList.contains('hw')");
    expect(siteJs).toContain(": ['system', 'light', 'dark']");
    // Nothing is sent anywhere, and scripts off leaves the switch hidden and no theme set.
    expect(siteJs).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon/);
    expect(html).toMatch(/<html lang="en" class="hw">/);
    expect(html).toMatch(/<button\b[^>]*data-theme-toggle[^>]*hidden/);
    expect(html).not.toMatch(/data-theme="industrial"/);
  });

  it('REQ-225 the industrial tokens are set and every text, pill, label and button pair meets AA', () => {
    expect(token('hw-canvas')).toBe('#1b1d1f');
    expect(token('hw-surface')).toBe('#26292c');
    expect(token('hw-line')).toBe('#3a3e42');
    expect(token('hw-fg')).toBe('#ece8df');
    expect(token('hw-fg-2')).toBe('#a9a59c');
    expect(token('hw-yellow')).toBe('#ffc400');
    expect(token('hw-orange')).toBe('#ff8a1f');
    expect(token('hw-red')).toBe('#ff6b6b');
    const grounds = [token('hw-canvas'), token('hw-surface'), token('ff-plate')];
    for (const fg of ['hw-fg', 'hw-fg-2', 'hw-green', 'hw-amber', 'hw-red', 'ff-label']) {
      for (const bg of grounds)
        expect(contrast(token(fg), bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(token('hw-btn-fg'), token('hw-btn-bg'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token('ff-crate-fg'), token('ff-crate-tag'))).toBeGreaterThanOrEqual(4.5);
    // Yellow and orange never stand for a status: no pill or lamp takes them.
    for (const sel of [
      '.pill--built',
      '.pill--partly',
      '.pill--planned',
      '.readout-lamp',
      '.ff-lamp',
    ]) {
      expect(rule(sel), sel).not.toMatch(/--hw-(yellow|orange)/);
    }
  });

  it('REQ-226 industrial motifs: three hazard stripes at most, rivets, tracked labels and a tile grid', () => {
    const stripes =
      (css.match(/repeating-linear-gradient\(/g) ?? []).length +
      (factory().match(/url\(#ff-hazard\)/g) ?? []).length / 2;
    expect(stripes).toBeLessThanOrEqual(3);
    expect(css).toMatch(
      /\.hw\[data-theme='industrial'\] \.hero::before,\s*\.hw\[data-theme='industrial'\] \.foot::before/,
    );
    expect(css).toMatch(/\.hw\[data-theme='industrial'\] \.dots \{[^}]*background-size: 32px 32px/);
    expect(css).toMatch(
      /\.hw\[data-theme='industrial'\] \.band > \.frame::before[\s\S]*?border-radius: 50%/,
    );
    expect(css).toMatch(/\.hw\[data-theme='industrial'\] \.tag,[\s\S]*?letter-spacing: 0\.12em/);
    expect(css).not.toMatch(/@font-face/i);
  });

  it('REQ-227 the hero picture labels the eight buildings, the four crates and the reject chute in real text', () => {
    const svg = factory();
    expect(svg).not.toBe('');
    const texts = [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map((m) =>
      words(m[1] ?? ''),
    );
    const all = texts.join(' ');
    for (const name of BUILDINGS) {
      const [first, ...rest] = name.split(' ');
      // A long name may wrap onto a second text line; the words stay in order.
      expect(all, name).toMatch(new RegExp(`${first}\\s+${rest.join('\\s+')}`));
    }
    for (const label of ['FACT', 'SPEC', 'WI', 'SURF']) expect(texts, label).toContain(label);
    expect(all).toContain('G2 SPEC FIRST: REFUSED');
    for (let g = 1; g <= 6; g++) expect(texts).toContain(`G${g}`);
    // The Review Desk shows a person; no agent sits there.
    expect(building('rev')).toMatch(/class="ff-head"/);
    expect(building('rev')).not.toMatch(/agent/i);
    // Drawn here: nothing loaded from a file or another host, and no game named.
    expect(svg).not.toMatch(/<image\b|xlink:href|href="(?!#)/);
    expect(words(html)).not.toMatch(/factorio|satisfactory|shapez|minecraft|simcity/i);
  });

  it('REQ-228 the hero keeps its h1, subhead, actions, star link and terminal, and planned buildings carry PLANNED', () => {
    const hero = section('hero');
    const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(hero)?.[1] ?? '';
    expect(words(h1)).toBe('A company brain that keeps making headway.');
    expect(words(hero)).toContain(
      'keeps your goals, specs, facts and tasks as small text files in your own git, and checks six rules before any person or AI agent changes them. Docs stay true, projects stay in scope, and work gets finished.',
    );
    expect(words(hero)).toContain(
      'For small teams who want AI agents to finish big projects, not just small tasks.',
    );
    expect(byClass('figure', 'term', hero).length).toBe(1);
    expect(attrs('a', 'href', hero)).toContain(REPO);
    // The text comes before the picture and never sits on it.
    expect(hero.indexOf('<h1')).toBeLessThan(hero.indexOf('class="ff-svg"'));
    for (const [key, name] of Object.entries(PLANNED_BUILDINGS)) {
      expect(words(building(key)), name).toContain('PLANNED');
    }
    for (const key of ['spec', 'gate', 'shop', 'file', 'ver']) {
      expect(words(building(key)), key).not.toContain('PLANNED');
    }
  });

  it('REQ-229 the picture has role, title and desc, moves only under the motion query and fits at 360', () => {
    const svg = factory();
    const open = /<svg\b[^>]*class="ff-svg"[^>]*>/.exec(svg)?.[0] ?? '';
    expect(open).toMatch(/role="img"/);
    expect(open).toMatch(/aria-labelledby="ff-title ff-desc"/);
    expect(svg).toMatch(/<title id="ff-title">[^<]+<\/title>/);
    const desc = /<desc id="ff-desc">([\s\S]*?)<\/desc>/.exec(svg)?.[1] ?? '';
    for (const part of [...BUILDINGS, 'REFUSED', 'a person, not an agent', 'PLANNED']) {
      expect(words(desc), part).toContain(part);
    }
    // Motion is CSS only and only when the system allows it.
    const rest = outsideMotionQuery(css);
    expect(rest).not.toMatch(/@keyframes/);
    expect(rest.replace(/animation:\s*none\s*!important/g, '')).not.toMatch(/animation(-name)?:/);
    expect(css).toMatch(/@keyframes ff-ride/);
    expect(html).not.toMatch(/<script\b(?![^>]*src="assets\/site\.js")/);
    // With motion off every crate has a resting place on the floor.
    const crates = [
      ...svg.matchAll(/<g transform="translate\((\d+) (\d+)\)">\s*<g\s+class="ff-ride/g),
    ];
    expect(crates.length).toBeGreaterThanOrEqual(9);
    for (const [, x, y] of crates) {
      expect(Number(x)).toBeGreaterThan(0);
      expect(Number(x)).toBeLessThan(640);
      expect(Number(y)).toBeGreaterThan(0);
      expect(Number(y)).toBeLessThan(590);
    }
    // Labels at 11 CSS pixels or more: 13 units in a 640 wide view, drawn at least 548px wide.
    expect(open).toMatch(/viewBox="0 0 640 590"/);
    expect(rule('.ff-svg text')).toMatch(/font-size: 13px/);
    expect(rule('.ff-svg')).toMatch(/min-width: 548px/);
    expect((13 * 548) / 640).toBeGreaterThanOrEqual(11);
    // On a narrow screen it scrolls inside its own labelled, focusable frame.
    expect(section('hero')).toMatch(
      /<div\s+class="ff-frame"\s+tabindex="0"\s+role="region"\s+aria-label="[^"]+"/,
    );
    expect(rule('.ff-frame')).toMatch(/overflow-x: auto/);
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
