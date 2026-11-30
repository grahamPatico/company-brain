#!/usr/bin/env node
// Check the guides in docs/guide (SPEC-0012, REQ-182, REQ-186, REQ-188).
//
// Prints one line per finding and exits 1 on any error.
// Errors:
//   - a guide with no front matter, or missing title, summary, order, last_reviewed,
//     sources, tooling or status (REQ-182)
//   - a summary longer than 200 characters, a bad date, a bad order or status
//   - last_reviewed more than 180 days before today
//   - an em dash or en dash anywhere in docs/guide
//   - a cites id that is not a current FACT in ledger/facts
//   - a tooling guide with no cites or no sources
//   - a guide with cites and no active SURF record for it, or one whose cites differ
//   - a relative link to a file that does not exist, a disallowed link, or Markdown the
//     builder does not understand
// Warnings (errors with --strict):
//   - last_reviewed more than 90 days before today
//   - a source checked more than 90 days before today
//
// Usage: node scripts/check-docs.mjs [--today YYYY-MM-DD] [--strict]

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  DocError,
  REPO_ROOT,
  STATUSES,
  loadGuides,
  renderGuideBody,
  splitFrontMatter,
} from './build-docs.mjs';

export const WARN_DAYS = 90;
export const FAIL_DAYS = 180;
const DASHES = /[\u2013\u2014]/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function daysBetween(fromIso, toIso) {
  return Math.round(
    (Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86400000,
  );
}

function localToday() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function validDate(v) {
  return typeof v === 'string' && DATE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
}

/** Read the ledger's records of one folder as { id: data }. Missing folder gives {}. */
function readRecords(ledgerDir, folder) {
  const dir = join(ledgerDir, folder);
  const out = {};
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).sort()) {
    if (!f.endsWith('.md')) continue;
    try {
      const { data } = splitFrontMatter(readFileSync(join(dir, f), 'utf8'), `${folder}/${f}`);
      if (data && data.id) out[String(data.id)] = data;
    } catch {
      // Ledger records are validated by `brain check`; skip what this small parser cannot read.
    }
  }
  return out;
}

function fieldLine(guide, key) {
  const k = guide.text.split('\n').findIndex((l) => l.startsWith(`${key}:`));
  return k === -1 ? 1 : k + 1;
}

/**
 * Check every guide. Returns { errors, warnings }, each a list of strings "file:line: message".
 */
export function checkGuides({
  srcDir = join(REPO_ROOT, 'docs/guide'),
  ledgerDir = join(REPO_ROOT, 'ledger'),
  today = localToday(),
} = {}) {
  const errors = [];
  const warnings = [];
  const err = (file, line, msg) => errors.push(`${file}:${line}: ${msg}`);
  const warn = (file, line, msg) => warnings.push(`${file}:${line}: ${msg}`);

  let guides;
  try {
    guides = loadGuides(srcDir);
  } catch (e) {
    if (e instanceof DocError) {
      errors.push(e.message);
      return { errors, warnings };
    }
    throw e;
  }
  if (guides.length === 0) err('docs/guide', 1, 'no guides found');

  const facts = readRecords(ledgerDir, 'facts');
  const surfaces = Object.values(readRecords(ledgerDir, 'surfaces'));

  // Dashes: every file in docs/guide, not only the guides.
  if (existsSync(srcDir)) {
    const srcRel = relative(REPO_ROOT, srcDir).split('\\').join('/');
    for (const f of readdirSync(srcDir).sort()) {
      if (!f.endsWith('.md')) continue;
      const text = readFileSync(join(srcDir, f), 'utf8');
      text.split('\n').forEach((l, k) => {
        if (DASHES.test(l)) {
          const ch = l.match(DASHES)[0] === '\u2014' ? 'em dash' : 'en dash';
          err(`${srcRel}/${f}`, k + 1, `${ch} found; use a comma, colon or parentheses`);
        }
      });
    }
  }

  for (const g of guides) {
    const d = g.data;
    if (!g.hasFrontMatter) {
      err(
        g.file,
        1,
        'missing front matter (title, summary, order, last_reviewed, sources, tooling, status)',
      );
      continue;
    }
    for (const key of [
      'title',
      'summary',
      'order',
      'last_reviewed',
      'sources',
      'tooling',
      'status',
    ]) {
      if (!(key in d) || d[key] === '') err(g.file, 1, `front matter is missing "${key}"`);
    }
    if ('summary' in d && String(d.summary).length > 200) {
      err(
        g.file,
        fieldLine(g, 'summary'),
        `summary is ${String(d.summary).length} characters; the limit is 200`,
      );
    }
    if ('order' in d && !Number.isInteger(d.order)) {
      err(g.file, fieldLine(g, 'order'), 'order must be a whole number');
    }
    if ('status' in d && !STATUSES.includes(d.status)) {
      err(g.file, fieldLine(g, 'status'), `status must be one of: ${STATUSES.join(', ')}`);
    }
    if ('tooling' in d && typeof d.tooling !== 'boolean') {
      err(g.file, fieldLine(g, 'tooling'), 'tooling must be true or false');
    }

    // Freshness.
    if ('last_reviewed' in d) {
      if (!validDate(d.last_reviewed)) {
        err(g.file, fieldLine(g, 'last_reviewed'), 'last_reviewed must be a date (YYYY-MM-DD)');
      } else {
        const age = daysBetween(d.last_reviewed, today);
        if (age < 0) {
          err(
            g.file,
            fieldLine(g, 'last_reviewed'),
            `last_reviewed ${d.last_reviewed} is after today (${today})`,
          );
        } else if (age > FAIL_DAYS) {
          err(
            g.file,
            fieldLine(g, 'last_reviewed'),
            `last reviewed ${age} days ago; review it (limit ${FAIL_DAYS})`,
          );
        } else if (age > WARN_DAYS) {
          warn(
            g.file,
            fieldLine(g, 'last_reviewed'),
            `last reviewed ${age} days ago; due for review`,
          );
        }
      }
    }

    // Sources.
    const sources = d.sources;
    if ('sources' in d && !Array.isArray(sources)) {
      err(g.file, fieldLine(g, 'sources'), 'sources must be a list');
    } else if (Array.isArray(sources)) {
      sources.forEach((s, k) => {
        const line = fieldLine(g, 'sources');
        if (!s || typeof s !== 'object') {
          err(g.file, line, `source ${k + 1} must have title, url and checked`);
          return;
        }
        if (!s.title) err(g.file, line, `source ${k + 1} has no title`);
        if (!/^https?:\/\//.test(String(s.url ?? '')))
          err(g.file, line, `source ${k + 1} needs an http or https url`);
        if (!validDate(s.checked)) {
          err(g.file, line, `source ${k + 1} needs a checked date (YYYY-MM-DD)`);
        } else if (daysBetween(s.checked, today) > WARN_DAYS) {
          warn(
            g.file,
            line,
            `source "${s.title}" last checked ${daysBetween(s.checked, today)} days ago`,
          );
        }
      });
    }

    // Cites, tooling and surfaces.
    const cites = Array.isArray(d.cites) ? d.cites.map(String) : d.cites ? [String(d.cites)] : [];
    for (const c of cites) {
      const fact = facts[c];
      if (!fact)
        err(g.file, fieldLine(g, 'cites'), `cites ${c}, which is not a FACT in ledger/facts`);
      else if (fact.status !== 'current')
        err(g.file, fieldLine(g, 'cites'), `cites ${c}, which is ${fact.status}, not current`);
    }
    if (d.tooling === true) {
      if (cites.length === 0)
        err(g.file, fieldLine(g, 'tooling'), 'a tooling guide must cite at least one FACT');
      if (!Array.isArray(sources) || sources.length === 0) {
        err(g.file, fieldLine(g, 'tooling'), 'a tooling guide must list its sources');
      }
    }
    if (cites.length > 0) {
      const mine = surfaces.filter(
        (s) => s.status === 'active' && String(s.location ?? '').trim() === g.file,
      );
      if (mine.length === 0) {
        err(
          g.file,
          fieldLine(g, 'cites'),
          `cites facts but has no active SURF record with location "${g.file}"`,
        );
      } else {
        const want = [...cites].sort().join(',');
        const ok = mine.some(
          (s) => (Array.isArray(s.cites) ? s.cites.map(String) : []).sort().join(',') === want,
        );
        if (!ok) {
          err(
            g.file,
            fieldLine(g, 'cites'),
            `cites differ from its SURF record (${mine.map((s) => s.id).join(', ')})`,
          );
        }
      }
    }

    // Body: render it to catch unknown constructs, then check relative links.
    try {
      const { links } = renderGuideBody(g);
      for (const { link, line, url } of links) {
        if (link.kind === 'guide' || link.kind === 'repo') {
          if (!existsSync(join(REPO_ROOT, link.target)))
            err(g.file, line, `dead relative link: ${url}`);
        }
      }
    } catch (e) {
      if (e instanceof DocError) errors.push(e.message);
      else throw e;
    }
  }
  return { errors, warnings };
}

function argValue(args, name) {
  const k = args.indexOf(name);
  return k === -1 ? undefined : args[k + 1];
}

/** Run the check from CLI arguments. Returns the exit code. */
export function runCheck(args) {
  const today = argValue(args, '--today') ?? localToday();
  if (!validDate(today)) {
    process.stderr.write(`check-docs: --today must be a date (YYYY-MM-DD), got ${today}\n`);
    return 2;
  }
  const strict = args.includes('--strict');
  const src = argValue(args, '--src');
  const { errors, warnings } = checkGuides({ today, srcDir: src ? resolve(src) : undefined });
  for (const e of errors) process.stdout.write(`error   ${e}\n`);
  for (const w of warnings) process.stdout.write(`${strict ? 'error  ' : 'warning'} ${w}\n`);
  const failed = errors.length > 0 || (strict && warnings.length > 0);
  const count = loadGuidesSafe(src);
  process.stdout.write(
    failed
      ? `FAILED: ${errors.length + (strict ? warnings.length : 0)} errors, ${strict ? 0 : warnings.length} warnings in ${count} guides (today ${today}).\n`
      : `OK: ${count} guides pass front matter, freshness, links and dash checks (${warnings.length} warnings, today ${today}).\n`,
  );
  return failed ? 1 : 0;
}

function loadGuidesSafe(src) {
  try {
    return loadGuides(src ? resolve(src) : undefined).length;
  } catch {
    return 0;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = runCheck(process.argv.slice(2));
}
