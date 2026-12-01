/**
 * Render docs from facts (SPEC-0020, REQ-333 to REQ-348).
 *
 * A rendered doc is a surface record with a `template` (a Markdown file in `<ledger>/templates/`)
 * and an `output` (where the filled-in file goes, relative to the folder that holds the ledger).
 * Rendering writes local files only: no network, no git, no upload. It sets the surface's
 * `rendered` date and never `verified`, `status` or any fact.
 */
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  factFingerprint,
  formatIssue,
  renderedProblem,
  renderRootOf,
  staleCites,
} from './gates.js';
import { GateError, oneLine, todayIso, type OperationOptions } from './operations.js';
import { appendSection } from './propagation.js';
import { validateRecordData, type Surface } from './schemas.js';
import {
  isInside,
  LedgerPathError,
  loadLedger,
  writeFileAtomic,
  writeRecord,
  type Issue,
  type Ledger,
  type LedgerRecord,
} from './store.js';

/** The fixed templates folder inside the ledger (decision 1). */
export const TEMPLATES_FOLDER = 'templates';
/** The largest template read, in bytes (REQ-338). */
export const TEMPLATE_MAX_BYTES = 256 * 1024;
/** The fact fields a placeholder may name (REQ-333). The bare form is `title`. */
export const PLACEHOLDER_FIELDS = [
  'title',
  'value',
  'source',
  'source_date',
  'updated',
  'verified',
] as const;
export type PlaceholderField = (typeof PLACEHOLDER_FIELDS)[number];

/** What happened to one surface: a write run says written or unchanged, `--check` current or out of date. */
export type RenderState = 'written' | 'unchanged' | 'current' | 'out of date' | 'refused';

export interface RenderedFact {
  id: string;
  /** The fact's `updated` date when it was rendered. */
  updated: string;
  /** The fact's fingerprint when it was rendered, so G6 can see a same-day change (REQ-332). */
  fingerprint: string;
}

export interface RenderResult {
  id: string;
  template: string;
  output: string;
  state: RenderState;
  /** The facts the template uses, in first-use order. */
  facts: RenderedFact[];
  /**
   * Why the render was refused, as one line naming the record, file and rule (REQ-348), or why an
   * output is out of date when that is not plain from the state (line ends changed).
   */
  reason?: string;
}

export interface RenderOptions extends OperationOptions {
  /** Write nothing; report current or out of date (REQ-345). */
  check?: boolean;
}

/** A refused render, reported as REQ-013 asks: record id, file, rule and plain language. */
export class RenderError extends GateError {
  override name = 'RenderError';
  constructor(readonly issue: Issue) {
    super(`refused to render ${issue.id ?? ''}`.trim(), [issue]);
  }
}

/** A problem found while reading or filling a template; turned into a RenderError. */
class Problem extends Error {}

function refuse(surface: LedgerRecord<Surface>, message: string): RenderError {
  return new RenderError({
    gate: 'render',
    id: surface.id,
    file: surface.file,
    message: oneLine(message),
  });
}

/** Text from a template or fact, made one short line before it is printed (REQ-348). */
function shown(text: string, max = 80): string {
  const line = oneLine(text);
  return line.length > max ? `${line.slice(0, max)}...` : line;
}

// ---------- templates ----------

/** One placeholder found in a template. */
export interface Placeholder {
  fact: string;
  field: PlaceholderField;
  /** The template line it is on, from 1. */
  line: number;
}

export type TemplatePiece = string | Placeholder;

const PLACEHOLDER_RE = /^\{\{(FACT-\d+)(?:\.([A-Za-z0-9_]+))?\}\}/;

function isField(value: string): value is PlaceholderField {
  return (PLACEHOLDER_FIELDS as readonly string[]).includes(value);
}

/** Why a `{{` that is not a placeholder was refused (REQ-334). */
function badPlaceholder(rest: string): { text: string; why: string } {
  const lineEnd = rest.indexOf('\n');
  const onLine = lineEnd === -1 ? rest : rest.slice(0, lineEnd);
  const close = onLine.indexOf('}}', 2);
  if (close === -1) return { text: onLine, why: 'an unclosed {{ (no }} on the same line)' };
  const text = onLine.slice(0, close + 2);
  const inner = text.slice(2, -2);
  if (/\s/.test(inner)) return { text, why: 'a space inside a placeholder' };
  const field = /^FACT-\d+\.(.*)$/.exec(inner);
  if (field !== null) {
    return { text, why: `an unknown field; use one of ${PLACEHOLDER_FIELDS.join(', ')}` };
  }
  return { text, why: 'not a placeholder; write {{FACT-0001}} or {{FACT-0001.value}}' };
}

/**
 * Split a template into text and placeholders in one pass (REQ-333, REQ-334). `\{{` is a literal
 * `{{`. Any other `{{` that is not exactly a placeholder throws, naming the line and the text.
 */
export function parseTemplate(text: string): TemplatePiece[] {
  const pieces: TemplatePiece[] = [];
  let buf = '';
  let line = 1;
  let i = 0;
  while (i < text.length) {
    const ch = text[i] ?? '';
    if (ch === '\\' && text.startsWith('{{', i + 1)) {
      buf += '{{';
      i += 3;
      continue;
    }
    if (ch === '{' && text[i + 1] === '{') {
      const m = PLACEHOLDER_RE.exec(text.slice(i, i + 200));
      const bad = (): Problem => {
        const found = badPlaceholder(text.slice(i, i + 200));
        return new Problem(`line ${String(line)}: "${shown(found.text, 60)}" is ${found.why}`);
      };
      if (m === null) throw bad();
      const field = m[2] ?? 'title';
      if (!isField(field)) throw bad();
      if (buf.length > 0) pieces.push(buf);
      buf = '';
      pieces.push({ fact: m[1] ?? '', field, line });
      i += m[0].length;
      continue;
    }
    if (ch === '\n') line += 1;
    buf += ch;
    i += 1;
  }
  if (buf.length > 0) pieces.push(buf);
  return pieces;
}

/**
 * Escape fact text before it is placed (REQ-337): one line, then `&`, `<` and `>` as entities,
 * then a backslash before `\`, `[`, `]`, backtick and `|`. Fact text cannot open an HTML tag, a
 * link, an image, a code span or a table cell.
 */
export function escapeFactText(text: string): string {
  return oneLine(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\\[\]`|]/g, '\\$&');
}

/** Fill a parsed template from the ledger. Every placeholder is computed before anything is written. */
export function fillTemplate(
  pieces: readonly TemplatePiece[],
  ledger: Ledger,
  surface: LedgerRecord<Surface>,
): { content: string; facts: RenderedFact[] } {
  const used = new Map<string, RenderedFact>();
  let content = '';
  for (const piece of pieces) {
    if (typeof piece === 'string') {
      content += piece;
      continue;
    }
    const at = `line ${String(piece.line)}`;
    const record = ledger.records.find((r) => r.id === piece.fact);
    if (record === undefined) throw new Problem(`${at}: ${piece.fact} does not exist`);
    if (record.data.type !== 'fact') {
      throw new Problem(`${at}: ${piece.fact} is a ${record.type}, not a fact`);
    }
    const fact = record.data;
    if (fact.status !== 'current') {
      throw new Problem(`${at}: ${piece.fact} is retired; cite the fact that replaced it`);
    }
    const value = fact[piece.field];
    if (value === undefined) {
      throw new Problem(`${at}: ${piece.fact} has no ${piece.field}`);
    }
    content += escapeFactText(value);
    if (!used.has(piece.fact)) {
      used.set(piece.fact, {
        id: piece.fact,
        updated: fact.updated,
        fingerprint: factFingerprint(fact),
      });
    }
  }
  // REQ-336: the template may use only facts the surface cites; render never edits cites.
  const missing = [...used.keys()].filter((id) => !surface.data.cites.includes(id));
  if (missing.length > 0) {
    throw new Problem(
      `the template uses ${missing.join(', ')}, which ${surface.id} does not cite; add ${
        missing.length === 1 ? 'it' : 'them'
      } to cites`,
    );
  }
  return { content, facts: [...used.values()] };
}

function errnoCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code;
}

/**
 * Read `<ledger>/templates/<template>` (REQ-338): a real file inside that folder with no symbolic
 * link in the path, valid UTF-8 and at most 256 KiB.
 */
export async function readTemplate(ledgerRoot: string, template: string): Promise<string> {
  const dir = join(ledgerRoot, TEMPLATES_FOLDER);
  const name = `${TEMPLATES_FOLDER}/${template}`;
  let current = dir;
  const steps = [dir, ...template.split('/').map((part) => (current = join(current, part)))];
  for (const [k, path] of steps.entries()) {
    let stats;
    try {
      stats = await lstat(path);
    } catch (error) {
      if (errnoCode(error) === 'ENOENT') {
        throw new Problem(
          k === 0 ? `the ${TEMPLATES_FOLDER}/ folder does not exist` : `${name} does not exist`,
        );
      }
      throw error;
    }
    if (stats.isSymbolicLink()) {
      throw new Problem(`${name}: a template path may not hold a symbolic link`);
    }
    if (k < steps.length - 1 && !stats.isDirectory()) throw new Problem(`${name} does not exist`);
    if (k === steps.length - 1) {
      if (!stats.isFile()) throw new Problem(`${name} is not a file`);
      if (stats.size > TEMPLATE_MAX_BYTES) {
        throw new Problem(
          `${name} is ${stats.size.toLocaleString('en-US')} bytes, over the limit of ${TEMPLATE_MAX_BYTES.toLocaleString('en-US')}`,
        );
      }
    }
  }
  if (!isInside(await realpath(dir), await realpath(current))) {
    throw new Problem(`${name} lies outside the ${TEMPLATES_FOLDER}/ folder`);
  }
  const bytes = await readFile(current);
  if (bytes.length > TEMPLATE_MAX_BYTES) {
    throw new Problem(
      `${name} is over the limit of ${TEMPLATE_MAX_BYTES.toLocaleString('en-US')} bytes`,
    );
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Problem(`${name} is not valid UTF-8`);
  }
}

// ---------- output files ----------

const MARKER_RE =
  /^<!-- Generated by brain render from templates\/(\S+) for (SURF-\d{4,})\. Do not edit this file: change the fact or the template\. sha256:([0-9a-f]{64}) -->$/;

/** The generated marker line (REQ-340). */
export function markerLine(template: string, surfaceId: string, digest: string): string {
  return `<!-- Generated by brain render from templates/${template} for ${surfaceId}. Do not edit this file: change the fact or the template. sha256:${digest} -->`;
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * The file `brain render` writes (REQ-340, REQ-342): LF line ends, one final newline, and the
 * marker as the first line, or the first line after a leading `---` front matter block. The
 * digest is of the file's text without the marker line. Nothing about the date, user or host.
 */
export function composeOutput(content: string, template: string, surfaceId: string): string {
  const text = `${content.replace(/\r\n?/g, '\n').replace(/\n+$/, '')}\n`;
  const marker = markerLine(template, surfaceId, sha256(text));
  const lines = text.split('\n');
  let at = 0;
  if (lines[0] === '---') {
    const close = lines.indexOf('---', 1);
    // The last element is the empty string after the final newline.
    if (close > 0 && close < lines.length - 1) at = close + 1;
  }
  lines.splice(at, 0, marker);
  return lines.join('\n');
}

/** The marker of a rendered file and whether the rest of the file still matches its digest. */
export function readMarker(
  text: string,
): { template: string; surface: string; digest: string; intact: boolean } | undefined {
  const lines = text.split('\n');
  const k = lines.findIndex((l) => MARKER_RE.test(l));
  if (k === -1) return undefined;
  const m = MARKER_RE.exec(lines[k] ?? '');
  if (m === null) return undefined;
  const rest = [...lines.slice(0, k), ...lines.slice(k + 1)].join('\n');
  const digest = m[3] ?? '';
  return { template: m[1] ?? '', surface: m[2] ?? '', digest, intact: sha256(rest) === digest };
}

/**
 * Where an output is written (REQ-339): `<render root>/<output>`, refused when any existing part
 * of the path is a symbolic link, when its real path leaves the render root, or when it lies
 * inside the ledger folder. Creates nothing.
 */
export async function outputPath(ledgerRoot: string, output: string): Promise<string> {
  const base = renderRootOf(ledgerRoot);
  const realBase = await realpath(base);
  const realLedger = await realpath(ledgerRoot);
  const parts = output.split('/').filter((p) => p !== '' && p !== '.');
  let existing = base;
  let rest: string[] = [];
  for (const [k, part] of parts.entries()) {
    const next = join(existing, part);
    let stats;
    try {
      stats = await lstat(next);
    } catch (error) {
      if (errnoCode(error) !== 'ENOENT') throw error;
      rest = parts.slice(k);
      break;
    }
    if (stats.isSymbolicLink()) {
      throw new Problem(`output ${output}: ${parts.slice(0, k + 1).join('/')} is a symbolic link`);
    }
    if (k === parts.length - 1 && !stats.isFile()) {
      throw new Problem(`output ${output} exists and is not a file`);
    }
    existing = next;
  }
  const real = join(await realpath(existing), ...rest);
  if (!isInside(realBase, real)) {
    throw new Problem(`output ${output} leaves the folder that holds the ledger`);
  }
  if (isInside(realLedger.toLowerCase(), real.toLowerCase())) {
    throw new Problem(`output ${output} lies inside the ledger folder`);
  }
  return join(base, ...parts);
}

async function readExisting(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (errnoCode(error) === 'ENOENT') return undefined;
    throw error;
  }
}

/** REQ-341: only a file this surface rendered, untouched since, may be replaced. */
function checkExisting(text: string, surface: LedgerRecord<Surface>, template: string): void {
  const output = surface.data.output ?? '';
  const marker = readMarker(text);
  if (marker === undefined) {
    throw new Problem(
      `output ${output} exists and was not generated by brain render (no marker line); move or delete it, or choose another output`,
    );
  }
  if (marker.surface !== surface.id) {
    throw new Problem(
      `output ${output} was generated for ${marker.surface}, not ${surface.id}; choose another output`,
    );
  }
  if (!marker.intact) {
    throw new Problem(
      `output ${output} was edited by hand since it was rendered; move the edit into templates/${template} or delete the file, then render again`,
    );
  }
}

// ---------- rendering a surface ----------

function isSurface(record: LedgerRecord): record is LedgerRecord<Surface> {
  return record.data.type === 'surface';
}

/** True for an active surface with a template: the surfaces `brain render` renders. */
export function isRenderedSurface(record: LedgerRecord): record is LedgerRecord<Surface> {
  return isSurface(record) && record.data.status === 'active' && record.data.template !== undefined;
}

/** The load problem of a record file that failed validation, as one line, or undefined. */
function invalidRecord(ledger: Ledger, id: string): string | undefined {
  const issue = ledger.loadIssues.find((i) => i.gate === 'schema' && i.id === id);
  if (issue === undefined) return undefined;
  return `${id} (${issue.file}) is not a valid record (${oneLine(issue.message)}), so it is not rendered; run "brain check" and fix the record`;
}

/**
 * The surface files under `surfaces/` that failed validation, by id. Plain `brain render` reports
 * each as refused, since it cannot tell whether the record names a template (defect: an invalid
 * record was skipped and the run exited 0).
 */
export function invalidSurfaces(ledger: Ledger): string[] {
  const ids = ledger.loadIssues
    .filter((i) => i.gate === 'schema' && i.id !== undefined && i.file.startsWith('surfaces/'))
    .map((i) => i.id ?? '');
  return [...new Set(ids)].sort();
}

/** The surface a render id names, or a plain refusal when it is not an active rendered surface. */
export function renderTarget(ledger: Ledger, id: string): LedgerRecord<Surface> {
  const record = ledger.records.find((r) => r.id === id);
  if (record === undefined) throw new GateError(invalidRecord(ledger, id) ?? `${id} not found`);
  if (!isSurface(record)) throw new GateError(`${id} is a ${record.type}, not a surface`);
  if (record.data.status !== 'active') {
    throw new GateError(`${id} is ${record.data.status}; only an active surface is rendered`);
  }
  if (record.data.template === undefined) {
    throw new GateError(`${id} has no template and output, so there is nothing to render`);
  }
  return record;
}

async function renderLoaded(
  root: string,
  ledger: Ledger,
  surface: LedgerRecord<Surface>,
  options: RenderOptions,
): Promise<RenderResult> {
  const today = options.today ?? todayIso();
  const template = surface.data.template ?? '';
  const output = surface.data.output ?? '';
  try {
    // A retired cite the template does not use would leave the surface out of sync forever, and
    // render cannot fix it, so it is refused before anything is written.
    const retired = staleCites(ledger, surface)
      .filter((c) => c.retired)
      .map((c) => c.fact);
    if (retired.length > 0) {
      throw new Problem(
        `${surface.id} cites ${retired.join(', ')}, which ${retired.length === 1 ? 'is' : 'are'} retired; remove or replace the retired cite, then render again`,
      );
    }
    const text = await readTemplate(root, template);
    let filled: { content: string; facts: RenderedFact[] };
    try {
      filled = fillTemplate(parseTemplate(text), ledger, surface);
    } catch (error) {
      // REQ-334, REQ-335: a template refusal names the template as well as the line.
      if (error instanceof Problem) throw new Problem(`templates/${template}: ${error.message}`);
      throw error;
    }
    const { content, facts } = filled;
    const file = composeOutput(content, template, surface.id);
    const target = await outputPath(root, output);
    const existing = await readExisting(target);
    // A checkout that turned LF into CRLF (git autocrlf on Windows) did not edit the content: the
    // marker and digest are read with LF line ends, and the file is rewritten with LF.
    const lineEnds = existing?.includes('\r\n') === true;
    if (existing !== undefined) {
      checkExisting(lineEnds ? existing.replace(/\r\n/g, '\n') : existing, surface, template);
    }
    const changed = existing !== file;
    const outOfSync =
      staleCites(ledger, surface).length > 0 || renderedProblem(surface, today) !== undefined;
    const result = {
      id: surface.id,
      template,
      output,
      facts,
      ...(lineEnds ? { reason: `output ${output} has CRLF line ends; render writes LF` } : {}),
    };
    if (options.check === true) {
      return { ...result, state: changed || outOfSync ? 'out of date' : 'current' };
    }
    if (!changed && !outOfSync) return { ...result, state: 'unchanged' };
    // The file first, then the record, so a failed record write is repaired by the next run.
    if (changed) {
      await mkdir(dirname(target), { recursive: true });
      await outputPath(root, output);
      await writeFileAtomic(target, file);
    }
    const checked = validateRecordData({ ...surface.data, rendered: today, updated: today });
    if (!checked.ok) {
      throw new Problem(checked.issues.map((i) => `${i.path}: ${i.message}`).join('; '));
    }
    const used =
      facts.length > 0
        ? facts
            .map((f) => `${f.id} (updated ${f.updated}, fingerprint ${f.fingerprint})`)
            .join(', ')
        : 'no fact';
    const section = `## Rendered ${today}\n\nFrom templates/${template} to ${output}, using ${used}.`;
    await writeRecord(root, checked.data, appendSection(surface.body, section));
    return { ...result, state: 'written' };
  } catch (error) {
    if (error instanceof Problem) throw refuse(surface, error.message);
    if (error instanceof LedgerPathError) throw refuse(surface, error.message);
    throw error;
  }
}

/**
 * Render one active surface that has a template (REQ-343). Sets `rendered` and `updated` and
 * appends a `Rendered` section only when the output bytes changed or the surface was out of
 * sync; with nothing changed it writes nothing at all. Never sets `verified` or `status`, and
 * never touches a fact. With `check` it writes nothing and reports current or out of date.
 */
export async function renderSurface(
  root: string,
  id: string,
  options: RenderOptions = {},
): Promise<RenderResult> {
  const ledger = await loadLedger(root);
  return renderLoaded(root, ledger, renderTarget(ledger, id), options);
}

/**
 * Render the given surfaces, or every active surface with a template in id order (REQ-344). Each
 * is independent: a refusal is reported in its result and the others still run. A named id that
 * is not an active rendered surface throws a plain GateError before anything runs.
 */
export async function renderSurfaces(
  root: string,
  ids: readonly string[] | undefined,
  options: RenderOptions = {},
): Promise<RenderResult[]> {
  const ledger = await loadLedger(root);
  const targets =
    ids === undefined
      ? ledger.records
          .filter(isRenderedSurface)
          .map((r) => r.id)
          .sort()
      : ids.map((id) => renderTarget(ledger, id).id);
  const results: RenderResult[] = [];
  if (ids === undefined) {
    for (const id of invalidSurfaces(ledger)) {
      results.push({
        id,
        template: '',
        output: '',
        state: 'refused',
        facts: [],
        reason: invalidRecord(ledger, id) ?? `${id} is not a valid record; run "brain check"`,
      });
    }
  }
  for (const id of targets) {
    try {
      results.push(await renderSurface(root, id, options));
    } catch (error) {
      if (!(error instanceof GateError)) throw error;
      const record = ledger.records.find((r) => r.id === id);
      const data = record?.data.type === 'surface' ? record.data : undefined;
      results.push({
        id,
        template: data?.template ?? '',
        output: data?.output ?? '',
        state: 'refused',
        facts: [],
        reason: error instanceof RenderError ? formatIssue(error.issue) : oneLine(error.message),
      });
    }
  }
  return results.sort((a, b) => a.id.localeCompare(b.id));
}
