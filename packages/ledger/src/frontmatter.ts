import { parse, stringify } from 'yaml';
import { FIELD_ORDER } from './schemas.js';

export class FrontMatterError extends Error {
  override name = 'FrontMatterError';
}

export interface SplitDocument {
  /** The raw YAML between the two `---` lines. */
  yaml: string;
  /** Everything after the closing `---` line. */
  body: string;
}

const FENCE = '---';

/**
 * Split a Markdown document into its YAML front matter and body.
 * The document must start with a `---` line and the front matter ends at the next `---` line.
 */
export function splitFrontMatter(text: string): SplitDocument {
  const normalized = text.replace(/^\uFEFF/u, '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (lines[0]?.trimEnd() !== FENCE) {
    throw new FrontMatterError('file must start with a "---" line that opens the front matter');
  }
  const end = lines.findIndex((line, index) => index > 0 && line.trimEnd() === FENCE);
  if (end === -1) {
    throw new FrontMatterError('front matter is not closed with a "---" line');
  }
  const yaml = lines.slice(1, end).join('\n');
  let body = lines.slice(end + 1).join('\n');
  // One blank line after the fence is layout, not content.
  if (body.startsWith('\n')) body = body.slice(1);
  return { yaml, body };
}

/** Parse a record file into its front matter data and Markdown body. */
export function parseRecordText(text: string): { data: unknown; body: string } {
  const { yaml, body } = splitFrontMatter(text);
  let data: unknown;
  try {
    data = parse(yaml);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new FrontMatterError(`front matter is not valid YAML: ${message}`);
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new FrontMatterError('front matter must be a YAML mapping of field: value');
  }
  return { data, body };
}

/** Return a copy of `data` with keys in the canonical field order, unknown keys last. */
export function orderFields(data: Record<string, unknown>): Record<string, unknown> {
  const ordered: Record<string, unknown> = {};
  for (const key of FIELD_ORDER) {
    if (key in data && data[key] !== undefined) ordered[key] = data[key];
  }
  for (const key of Object.keys(data).sort()) {
    if (!(key in ordered) && data[key] !== undefined) ordered[key] = data[key];
  }
  return ordered;
}

/** Render front matter and body back into a record file. */
export function stringifyRecord(data: Record<string, unknown>, body: string): string {
  const yaml = stringify(orderFields(data), { lineWidth: 0 });
  const trimmedBody = body.replace(/\s+$/, '');
  return trimmedBody.length > 0
    ? `${FENCE}\n${yaml}${FENCE}\n\n${trimmedBody}\n`
    : `${FENCE}\n${yaml}${FENCE}\n`;
}
