#!/usr/bin/env node
// Build the guides in docs/guide/*.md into site/docs/*.html (SPEC-0012, REQ-181 to REQ-186).
//
// Zero dependencies: only Node's standard library. The Markdown subset is small on purpose:
// headings, paragraphs, bold, italic, inline code, links, images (relative only), ordered and
// unordered lists (nested by indentation), tables, fenced code, block quotes, callouts
// (a block quote that starts with Note, Tip or Warning) and horizontal rules. Anything else, such
// as raw HTML, fails the build with the file and line. All source text is HTML escaped, links are
// limited to http, https, fragments and relative paths, and the same input gives the same bytes.
//
// Usage:
//   node scripts/build-docs.mjs [--src docs/guide] [--out site/docs]
//   node scripts/build-docs.mjs --check [--today YYYY-MM-DD] [--strict]   (same as check-docs.mjs)

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_URL = 'https://github.com/grahamPatico/company-brain';
export const BRANCH = 'main';
// The display name (SPEC-0014, REQ-200). The repository is still company-brain.
export const SITE_NAME = 'Headway';
export const STATUSES = ['built', 'partly built', 'planned'];

/** An error tied to a file and line, so the build can say where it failed. */
export class DocError extends Error {
  constructor(file, line, message) {
    super(`${file}:${line}: ${message}`);
    this.file = file;
    this.line = line;
    this.detail = message;
  }
}

// ---------------------------------------------------------------------------
// Front matter: a small YAML subset (scalars, inline lists, block lists of scalars or maps).
// ---------------------------------------------------------------------------

function parseScalar(raw) {
  const v = raw.trim();
  if (v === '') return '';
  if (
    (v.startsWith('"') && v.endsWith('"') && v.length >= 2) ||
    (v.startsWith("'") && v.endsWith("'") && v.length >= 2)
  ) {
    const inner = v.slice(1, -1);
    return v.startsWith('"')
      ? inner.replace(/\\"/g, '"').replace(/\\\\/g, '\\')
      : inner.replace(/''/g, "'");
  }
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^-?\d+$/.test(v)) return Number(v);
  if (v.startsWith('[') && v.endsWith(']')) {
    const inner = v.slice(1, -1).trim();
    return inner === '' ? [] : inner.split(',').map((s) => parseScalar(s));
  }
  return v;
}

/**
 * Split a Markdown file into front matter (an object) and body. Returns { data, body, bodyLine }
 * where bodyLine is the 1-based line number of the body's first line. data is null when the file
 * has no front matter.
 */
export function splitFrontMatter(text, file) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines[0] !== '---') return { data: null, body: lines.join('\n'), bodyLine: 1 };
  const end = lines.indexOf('---', 1);
  if (end === -1) throw new DocError(file, 1, 'front matter starts with --- but never ends');
  const data = {};
  let key = null;
  for (let i = 1; i < end; i++) {
    const line = lines[i];
    const n = i + 1;
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    const top = /^([A-Za-z_][\w-]*):(.*)$/.exec(line);
    if (top) {
      key = top[1];
      const rest = top[2].trim();
      data[key] = rest === '' ? [] : parseScalar(rest);
      continue;
    }
    const item = /^(\s*)-\s*(.*)$/.exec(line);
    if (item && key !== null && Array.isArray(data[key])) {
      const content = item[2];
      const pair = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(content);
      if (pair && !/^https?:/.test(content)) {
        data[key].push({ [pair[1]]: parseScalar(pair[2]) });
      } else {
        data[key].push(parseScalar(content));
      }
      continue;
    }
    const nested = /^\s+([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (nested && key !== null && Array.isArray(data[key])) {
      const last = data[key][data[key].length - 1];
      if (last && typeof last === 'object') {
        last[nested[1]] = parseScalar(nested[2]);
        continue;
      }
    }
    throw new DocError(file, n, `front matter line not understood: ${line.trim()}`);
  }
  return { data, body: lines.slice(end + 1).join('\n'), bodyLine: end + 2 };
}

// ---------------------------------------------------------------------------
// HTML helpers
// ---------------------------------------------------------------------------

export function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function slugify(text) {
  const slug = text
    .toLowerCase()
    .replace(/`/g, '')
    .replace(/&[a-z#0-9]+;/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/[\s-]+/g, '-');
  return slug === '' ? 'section' : slug;
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** 2026-11-30 -> 30 November 2026. Deterministic, no locale. */
export function formatDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso));
  if (!m) return escapeHtml(String(iso));
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

// ---------------------------------------------------------------------------
// Links: allowed schemes, and rewriting relative links for the site.
// ---------------------------------------------------------------------------

/**
 * Classify a link target. Returns { kind: 'external' | 'fragment' | 'guide' | 'repo', ... } or
 * throws when the scheme is not allowed.
 * - guide: another file in docs/guide (x.md or x.md#frag), rendered as x.html.
 * - repo: any other relative path, resolved inside the repository and linked on the code host.
 */
export function classifyLink(url, srcRel, file, line) {
  if (/^https?:\/\//i.test(url)) return { kind: 'external', href: url };
  if (url.startsWith('#')) return { kind: 'fragment', href: url };
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//')) {
    throw new DocError(
      file,
      line,
      `link scheme not allowed (http, https or relative only): ${url}`,
    );
  }
  const [pathPart, frag = ''] = url.split('#', 2);
  const fromDir = posix.dirname(srcRel);
  const target = posix.normalize(posix.join(fromDir, pathPart));
  if (target.startsWith('..')) {
    throw new DocError(file, line, `relative link leaves the repository: ${url}`);
  }
  const hash = frag ? `#${frag}` : '';
  if (posix.dirname(target) === fromDir && target.endsWith('.md')) {
    return { kind: 'guide', target, href: `${posix.basename(target, '.md')}.html${hash}` };
  }
  const isDir = pathPart.endsWith('/') || !posix.extname(target);
  return {
    kind: 'repo',
    target,
    href: `${REPO_URL}/${isDir ? 'tree' : 'blob'}/${BRANCH}/${target}${hash}`,
  };
}

// ---------------------------------------------------------------------------
// Inline Markdown
// ---------------------------------------------------------------------------

/**
 * Render inline Markdown. ctx collects links (for the dead link check) and knows the file.
 * Order: code spans are cut out first, then links and images, then bold and italic on what is
 * left. Every piece of source text passes through escapeHtml exactly once.
 */
export function renderInline(text, ctx, line) {
  const slots = [];
  const hold = (html) => {
    slots.push(html);
    return `\u0000${slots.length - 1}\u0000`;
  };
  let s = text;

  // Code spans.
  s = s.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, _ticks, code) =>
    hold(`<code>${escapeHtml(code.trim() === '' ? code : code.replace(/^ (.*) $/, '$1'))}</code>`),
  );
  if (s.includes('`')) throw new DocError(ctx.file, line, 'unclosed inline code span');

  // Images: relative paths only.
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, url) => {
    const link = classifyLink(url, ctx.srcRel, ctx.file, line);
    if (link.kind !== 'repo') {
      throw new DocError(ctx.file, line, `images must be relative paths in the repository: ${url}`);
    }
    if (alt.trim() === '') throw new DocError(ctx.file, line, `image needs alt text: ${url}`);
    if (!link.target.startsWith('docs/images/')) {
      throw new DocError(ctx.file, line, `images must live in docs/images: ${url}`);
    }
    ctx.links.push({ url, line, link });
    ctx.assets.push(link.target);
    const local = `images/${posix.basename(link.target)}`;
    return hold(`<img src="${escapeHtml(local)}" alt="${escapeHtml(alt)}" loading="lazy">`);
  });

  // Links.
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
    const link = classifyLink(url, ctx.srcRel, ctx.file, line);
    ctx.links.push({ url, line, link });
    const ext = link.kind === 'external' || link.kind === 'repo';
    const inner = renderEmphasis(escapeHtml(label));
    const rel = ext ? ' rel="noopener"' : '';
    const mark = ext ? '<span class="ext" aria-hidden="true">&#8599;</span>' : '';
    return hold(`<a href="${escapeHtml(link.href)}"${rel}>${inner}${mark}</a>`);
  });

  if (/\]\(/.test(s)) throw new DocError(ctx.file, line, 'link not understood (check the URL)');
  if (/<[A-Za-z/!]/.test(s)) {
    throw new DocError(ctx.file, line, 'raw HTML is not allowed in guides; write Markdown');
  }

  s = renderEmphasis(escapeHtml(s));
  // eslint-disable-next-line no-control-regex
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => slots[Number(i)]);
}

function renderEmphasis(escaped) {
  return escaped
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*(?=\S)([^*]*?\S)\*(?![\w*])/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_(?=\S)([^_]*?\S)_(?!\w)/g, '$1<em>$2</em>');
}

// ---------------------------------------------------------------------------
// Block Markdown
// ---------------------------------------------------------------------------

const CALLOUTS = {
  note: {
    word: 'Note',
    icon: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  },
  tip: {
    word: 'Tip',
    icon: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z"/>',
  },
  warning: {
    word: 'Warning',
    icon: '<path d="M12 3 2 20h20L12 3z"/><path d="M12 10v4M12 17v.5"/>',
  },
};

const RE_HEADING = /^(#{1,4})\s+(.+?)\s*#*\s*$/;
const RE_FENCE = /^(\s*)(```+|~~~+)\s*([\w+-]*)\s*$/;
const RE_LIST = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
const RE_HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const RE_TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function isBlank(l) {
  return l.trim() === '';
}

function splitRow(row) {
  let r = row.trim();
  if (r.startsWith('|')) r = r.slice(1);
  if (r.endsWith('|') && !r.endsWith('\\|')) r = r.slice(0, -1);
  const cells = [];
  let cur = '';
  let inCode = false;
  for (let i = 0; i < r.length; i++) {
    const ch = r[i];
    if (ch === '`') inCode = !inCode;
    if (ch === '\\' && r[i + 1] === '|') {
      cur += '|';
      i++;
      continue;
    }
    if (ch === '|' && !inCode) {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

/**
 * Render a list of { text, n } lines (n = source line number) into HTML blocks.
 * ctx: { file, srcRel, links, headings, ids }
 */
export function renderBlocks(lines, ctx) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const { text, n } = lines[i];
    if (isBlank(text)) {
      i++;
      continue;
    }

    // Fenced code.
    const fence = RE_FENCE.exec(text);
    if (fence) {
      const indent = fence[1].length;
      const marker = fence[2];
      const lang = fence[3];
      const body = [];
      i++;
      while (i < lines.length && !lines[i].text.trim().startsWith(marker)) {
        body.push(lines[i].text.slice(Math.min(indent, lines[i].text.search(/\S|$/))));
        i++;
      }
      if (i >= lines.length) throw new DocError(ctx.file, n, 'code fence never closes');
      i++;
      const label = lang ? escapeHtml(lang) : 'text';
      const langAttr = lang ? ` class="language-${escapeHtml(lang)}"` : '';
      out.push(
        `<div class="code-block"><pre tabindex="0" aria-label="Code, ${label}"><code${langAttr}>${escapeHtml(body.join('\n'))}</code></pre></div>`,
      );
      continue;
    }

    // Headings.
    const h = RE_HEADING.exec(text);
    if (h) {
      const level = h[1].length;
      if (level === 1) {
        throw new DocError(ctx.file, n, 'use the front matter title for the page heading, not #');
      }
      const html = renderInline(h[2], ctx, n);
      let id = slugify(h[2]);
      let k = 2;
      while (ctx.ids.has(id)) id = `${slugify(h[2])}-${k++}`;
      ctx.ids.add(id);
      if (level === 2) ctx.headings.push({ id, html });
      out.push(
        `<h${level} id="${id}">${html}<a class="anchor" href="#${id}" aria-label="Link to this section">#</a></h${level}>`,
      );
      i++;
      continue;
    }

    if (/^\s*(=+|-+)\s*$/.test(text) && !RE_HR.test(text)) {
      throw new DocError(ctx.file, n, 'underlined headings are not supported; use ## headings');
    }

    // Horizontal rule.
    if (RE_HR.test(text)) {
      out.push('<hr>');
      i++;
      continue;
    }

    // Block quotes and callouts.
    if (/^\s*>/.test(text)) {
      const inner = [];
      while (i < lines.length && /^\s*>/.test(lines[i].text)) {
        inner.push({ text: lines[i].text.replace(/^\s*>\s?/, ''), n: lines[i].n });
        i++;
      }
      const first = inner[0].text;
      const call = /^\s*(?:\*\*)?(Note|Tip|Warning)(?::\*\*|\*\*:|:)\s*/i.exec(first);
      if (call) {
        const kind = call[1].toLowerCase();
        const def = CALLOUTS[kind];
        inner[0] = { text: first.slice(call[0].length), n: inner[0].n };
        const icon =
          `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" ` +
          `fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${def.icon}</svg>`;
        out.push(
          `<aside class="callout callout--${kind}" aria-label="${def.word}">` +
            `<p class="callout-title">${icon}${def.word}</p>` +
            `${renderBlocks(inner, ctx)}</aside>`,
        );
      } else {
        out.push(`<blockquote>${renderBlocks(inner, ctx)}</blockquote>`);
      }
      continue;
    }

    // Lists.
    if (RE_LIST.test(text)) {
      const [html, next] = renderList(lines, i, ctx);
      out.push(html);
      i = next;
      continue;
    }

    // Tables.
    if (text.includes('|') && i + 1 < lines.length && RE_TABLE_SEP.test(lines[i + 1].text)) {
      const head = splitRow(text);
      const aligns = splitRow(lines[i + 1].text).map((c) =>
        c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : '',
      );
      if (aligns.length !== head.length) {
        throw new DocError(
          ctx.file,
          lines[i + 1].n,
          'table separator and header differ in columns',
        );
      }
      const al = (k) => (aligns[k] ? ` style="text-align:${aligns[k]}"` : '');
      let html =
        '<div class="table-wrap" role="region" tabindex="0" aria-label="Table"><table><thead><tr>';
      html += head
        .map((c, k) => `<th scope="col"${al(k)}>${renderInline(c, ctx, n)}</th>`)
        .join('');
      html += '</tr></thead><tbody>';
      i += 2;
      while (i < lines.length && !isBlank(lines[i].text) && lines[i].text.includes('|')) {
        const cells = splitRow(lines[i].text);
        if (cells.length !== head.length) {
          throw new DocError(
            ctx.file,
            lines[i].n,
            `table row has ${cells.length} cells, header has ${head.length}`,
          );
        }
        html += `<tr>${cells.map((c, k) => `<td${al(k)}>${renderInline(c, ctx, lines[i].n)}</td>`).join('')}</tr>`;
        i++;
      }
      html += '</tbody></table></div>';
      out.push(html);
      continue;
    }

    if (/^\s*<\/?[A-Za-z!]/.test(text)) {
      throw new DocError(ctx.file, n, 'raw HTML is not allowed in guides; write Markdown');
    }
    if (/^\s{4,}\S/.test(text)) {
      throw new DocError(ctx.file, n, 'indented code is not supported; use a ``` fence');
    }
    if (/^\s*\[[^\]]+\]:\s*\S/.test(text)) {
      throw new DocError(ctx.file, n, 'reference-style links are not supported; use [text](url)');
    }

    // Paragraph: until a blank line or the start of another block.
    const para = [];
    while (i < lines.length) {
      const t = lines[i].text;
      if (isBlank(t)) break;
      if (
        para.length > 0 &&
        (RE_HEADING.test(t) ||
          RE_FENCE.test(t) ||
          /^\s*>/.test(t) ||
          RE_LIST.test(t) ||
          RE_HR.test(t))
      ) {
        break;
      }
      para.push(renderInline(t.trim(), ctx, lines[i].n));
      i++;
    }
    out.push(`<p>${para.join('\n')}</p>`);
  }
  return out.join('\n');
}

function renderList(lines, start, ctx) {
  const first = RE_LIST.exec(lines[start].text);
  const baseIndent = first[1].length;
  const ordered = /\d/.test(first[2]);
  const startNum = ordered ? parseInt(first[2], 10) : 1;
  const items = [];
  let i = start;
  let cur = null;
  let sawBlank = false;
  while (i < lines.length) {
    const { text, n } = lines[i];
    if (isBlank(text)) {
      sawBlank = true;
      if (cur) cur.lines.push({ text: '', n });
      i++;
      continue;
    }
    const m = RE_LIST.exec(text);
    const indent = text.search(/\S/);
    if (m && m[1].length === baseIndent) {
      if (/\d/.test(m[2]) !== ordered) break;
      cur = { lines: [{ text: m[3], n }], contentIndent: baseIndent + m[0].length - m[3].length };
      items.push(cur);
      sawBlank = false;
      i++;
      continue;
    }
    if (indent > baseIndent && cur) {
      cur.lines.push({ text: text.slice(Math.min(indent, cur.contentIndent)), n });
      i++;
      continue;
    }
    if (
      !sawBlank &&
      cur &&
      indent <= baseIndent &&
      !m &&
      !RE_HEADING.test(text) &&
      !RE_FENCE.test(text)
    ) {
      // Lazy continuation of the item's paragraph.
      cur.lines.push({ text: text.trim(), n });
      i++;
      continue;
    }
    break;
  }
  // Trim trailing blanks.
  for (const it of items) {
    while (it.lines.length && isBlank(it.lines[it.lines.length - 1].text)) it.lines.pop();
  }
  const loose = items.some((it) => it.lines.some((l, k) => k > 0 && isBlank(l.text)));
  const body = items
    .map((it) => {
      let html = renderBlocks(it.lines, ctx);
      if (!loose) html = html.replace(/^<p>([\s\S]*?)<\/p>/, '$1');
      return `<li>${html}</li>`;
    })
    .join('\n');
  const tag = ordered ? 'ol' : 'ul';
  const startAttr = ordered && startNum !== 1 ? ` start="${startNum}"` : '';
  return [`<${tag}${startAttr}>\n${body}\n</${tag}>`, i];
}

// ---------------------------------------------------------------------------
// Guides
// ---------------------------------------------------------------------------

/** Read every guide in srcDir. Returns guides sorted by order, then name. */
export function loadGuides(srcDir = join(REPO_ROOT, 'docs/guide')) {
  if (!existsSync(srcDir)) return [];
  const files = readdirSync(srcDir)
    .filter((f) => f.endsWith('.md'))
    .sort();
  const guides = files.map((f) => {
    const abs = join(srcDir, f);
    const rel = relative(REPO_ROOT, abs).split('\\').join('/');
    const text = readFileSync(abs, 'utf8');
    const { data, body, bodyLine } = splitFrontMatter(text, rel);
    return {
      name: f.slice(0, -3),
      file: rel,
      abs,
      text,
      data: data ?? {},
      hasFrontMatter: data !== null,
      body,
      bodyLine,
    };
  });
  const ord = (g) => (Number.isInteger(g.data.order) ? g.data.order : 1000);
  guides.sort((a, b) => ord(a) - ord(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return guides;
}

/** Render one guide's body. Returns { html, headings, links }. Throws DocError on bad input. */
export function renderGuideBody(guide) {
  const ctx = {
    file: guide.file,
    srcRel: guide.file,
    links: [],
    assets: [],
    headings: [],
    ids: new Set(['main', 'sources', 'top']),
  };
  const lines = guide.body.split('\n').map((text, k) => ({ text, n: guide.bodyLine + k }));
  const html = renderBlocks(lines, ctx);
  return { html, headings: ctx.headings, links: ctx.links, assets: ctx.assets };
}

// The same mark and theme switch as the landing page (site/index.html), so the header matches.
const ICON_MARK =
  '<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false">' +
  '<rect x="1" y="1" width="30" height="30" rx="8" fill="var(--accent)"/>' +
  '<rect x="9" y="8" width="14" height="16" rx="2.5" fill="none" stroke="var(--accent-ink)" stroke-width="2"/>' +
  '<path d="M12.5 13h7M12.5 16.5h7M12.5 20h4" stroke="var(--accent-ink)" stroke-width="2" stroke-linecap="round"/></svg>';

// Hidden until site.js runs: with scripts off the page follows the system theme.
const THEME_TOGGLE =
  '<button class="theme-toggle" type="button" data-theme-toggle hidden>' +
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" focusable="false">' +
  '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none"/></svg>' +
  '<span data-theme-label>Theme: system</span></button>';

const BADGE_CLASS = { built: 'built', 'partly built': 'partly', planned: 'planned' };

function statusBadge(status) {
  const s = STATUSES.includes(status) ? status : 'built';
  const word = s.charAt(0).toUpperCase() + s.slice(1);
  return `<span class="badge badge--${BADGE_CLASS[s]}">Status: ${word}</span>`;
}

function asList(v) {
  if (v === undefined || v === null || v === '') return [];
  return Array.isArray(v) ? v : [v];
}

/** Build the full HTML page for one guide. */
export function renderPage(guide, guides, index) {
  const { html, headings } = renderGuideBody(guide);
  const d = guide.data;
  const title = String(d.title ?? guide.name);
  const summary = String(d.summary ?? '');
  const cites = asList(d.cites).map(String);
  const sources = asList(d.sources).filter((s) => s && typeof s === 'object');
  const prev = index > 0 ? guides[index - 1] : null;
  const next = index < guides.length - 1 ? guides[index + 1] : null;
  const num = String(index + 1).padStart(2, '0');

  const nav = guides
    .map((g, k) => {
      const current = g === guide;
      const label = escapeHtml(String(g.data.title ?? g.name));
      return (
        `<li><a href="${escapeHtml(g.name)}.html"${current ? ' aria-current="page"' : ''}>` +
        `<span class="num" aria-hidden="true">${String(k + 1).padStart(2, '0')}</span>${label}</a></li>`
      );
    })
    .join('\n');

  const tocItems = [...headings, { id: 'sources', html: 'Sources' }];
  const toc = tocItems
    .map(
      (h) =>
        `<li><a href="#${h.id}">${h.html.replace(/<a [^>]*>|<\/a>|<span class="ext"[^>]*>[^<]*<\/span>/g, '')}</a></li>`,
    )
    .join('\n');

  const citeHtml =
    cites.length === 0
      ? ''
      : `<span class="meta-item"><span class="meta-label">Cites</span> ${cites
          .map(
            (c) =>
              `<a class="chip" href="${REPO_URL}/blob/${BRANCH}/ledger/facts/${escapeHtml(c)}.md" rel="noopener">${escapeHtml(c)}</a>`,
          )
          .join(' ')}</span>`;

  const sourceHtml =
    sources.length === 0
      ? '<p class="muted">This guide rests on the repository itself. It cites no outside sources.</p>'
      : `<ol>${sources
          .map((s) => {
            const t = escapeHtml(String(s.title ?? s.url ?? 'Source'));
            const url = String(s.url ?? '');
            const link = /^https?:\/\//.test(url)
              ? `<a href="${escapeHtml(url)}" rel="noopener">${t}</a>`
              : t;
            const checked = s.checked
              ? ` <span class="checked">checked <time datetime="${escapeHtml(String(s.checked))}">${formatDate(s.checked)}</time></span>`
              : '';
            return `<li>${link}${checked}</li>`;
          })
          .join('\n')}</ol>`;

  const pager = (g, rel) =>
    g
      ? `<a class="${rel}" href="${escapeHtml(g.name)}.html" rel="${rel}"><small>${rel === 'prev' ? 'Previous' : 'Next'}</small>${escapeHtml(String(g.data.title ?? g.name))}</a>`
      : '';

  const reviewed = d.last_reviewed
    ? `<span class="meta-item"><span class="meta-label">Last reviewed</span> <time datetime="${escapeHtml(String(d.last_reviewed))}">${formatDate(d.last_reviewed)}</time></span>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} | ${SITE_NAME} guides</title>
<meta name="description" content="${escapeHtml(summary)}">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="../assets/mark.svg" type="image/svg+xml">
<link rel="stylesheet" href="../assets/site.css">
<script src="../assets/site.js"></script>
</head>
<body class="doc-page">
<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header">
<div class="wrap">
<a class="brand" href="../index.html">${ICON_MARK}${SITE_NAME}</a>
<nav class="site-nav" aria-label="Site">
<ul>
<li class="nav-optional"><a href="index.html">Guides</a></li>
<li class="nav-optional"><a href="../index.html#plans">Plans</a></li>
<li class="nav-optional"><a href="../index.html#interested">Interested?</a></li>
<li><a href="${REPO_URL}" rel="noopener">GitHub</a></li>
</ul>
${THEME_TOGGLE}
</nav>
</div>
</header>
<div class="wrap doc-layout">
<aside class="doc-sidebar">
<nav aria-label="Guides">
<p class="doc-nav-title">Guides</p>
<ol>
${nav}
</ol>
</nav>
</aside>
<main id="main" class="doc-main" tabindex="-1">
<article>
<header>
<p class="eyebrow">Guide ${num}</p>
<h1>${escapeHtml(title)}</h1>
<p class="doc-summary">${escapeHtml(summary)}</p>
<p class="doc-meta">${reviewed}${statusBadge(d.status)}${citeHtml}</p>
</header>
<details class="doc-toc-inline">
<summary>On this page</summary>
<ol>
${toc}
</ol>
</details>
<div class="prose">
${html}
</div>
<section class="sources" aria-labelledby="sources">
<h2 id="sources">Sources</h2>
${sourceHtml}
</section>
<nav class="pager" aria-label="Previous and next guides">
${pager(prev, 'prev')}
${pager(next, 'next')}
</nav>
<p class="edit-link"><a href="${REPO_URL}/edit/${BRANCH}/${escapeHtml(guide.file)}" rel="noopener">Edit this page on GitHub</a> <span class="muted">Source: <code>${escapeHtml(guide.file)}</code></span></p>
</article>
</main>
<aside class="doc-toc">
<nav aria-label="On this page">
<p class="doc-nav-title">On this page</p>
<ol>
${toc}
</ol>
</nav>
</aside>
</div>
<footer class="site-footer">
<div class="wrap">
<div>
<p><strong>${SITE_NAME}</strong>. Apache License 2.0. These pages are built from <code>docs/guide</code> by <code>scripts/build-docs.mjs</code>; the Markdown is the source of truth.</p>
<p>This page is plain files: it loads nothing from other sites, runs no analytics and sets no cookies.</p>
</div>
<nav aria-label="Footer">
<ul>
<li><a href="../index.html">Home</a></li>
<li><a href="index.html">Guides</a></li>
<li><a href="${REPO_URL}" rel="noopener">GitHub</a></li>
</ul>
</nav>
</div>
</footer>
</body>
</html>
`;
}

/** Build every guide into outDir. Returns the list of written files. */
export function build({
  srcDir = join(REPO_ROOT, 'docs/guide'),
  outDir = join(REPO_ROOT, 'site/docs'),
} = {}) {
  const guides = loadGuides(srcDir);
  if (guides.length === 0) throw new Error(`no guides found in ${relative(REPO_ROOT, srcDir)}`);
  const pages = guides.map((g, k) => [join(outDir, `${g.name}.html`), renderPage(g, guides, k)]);
  const assets = new Set(guides.flatMap((g) => renderGuideBody(g).assets));
  mkdirSync(outDir, { recursive: true });
  for (const [path, html] of pages) writeFileSync(path, html);
  if (assets.size > 0) mkdirSync(join(outDir, 'images'), { recursive: true });
  for (const a of [...assets].sort()) {
    copyFileSync(join(REPO_ROOT, a), join(outDir, 'images', posix.basename(a)));
  }
  return pages.map(([p]) => relative(REPO_ROOT, p));
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function argValue(args, name) {
  const k = args.indexOf(name);
  return k === -1 ? undefined : args[k + 1];
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--check')) {
    const { runCheck } = await import('./check-docs.mjs');
    process.exitCode = runCheck(args.filter((a) => a !== '--check'));
    return;
  }
  const src = argValue(args, '--src');
  const out = argValue(args, '--out');
  try {
    const written = build({
      srcDir: src ? resolve(src) : undefined,
      outDir: out ? resolve(out) : undefined,
    });
    process.stdout.write(`Built ${written.length} guides into ${posix.dirname(written[0])}\n`);
  } catch (err) {
    process.stderr.write(`build-docs: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main();
}
