import { TYPE_INFO, typeForPrefix, type RecordType } from './schemas.js';

export interface ParsedId {
  type: RecordType;
  prefix: string;
  number: number;
}

const ID_RE = /^([A-Z]+)-(\d{4,})$/;

/** Parse an id such as `WI-0042`. Returns undefined for anything that is not a known id. */
export function parseId(id: string): ParsedId | undefined {
  const match = ID_RE.exec(id);
  if (!match) return undefined;
  const prefix = match[1] ?? '';
  const type = typeForPrefix(prefix);
  if (!type) return undefined;
  return { type, prefix, number: Number(match[2]) };
}

/** Format an id: prefix, a hyphen and at least four digits. */
export function formatId(type: RecordType, number: number): string {
  if (!Number.isInteger(number) || number < 1) {
    throw new RangeError(`id number must be a positive integer, got ${number}`);
  }
  return `${TYPE_INFO[type].prefix}-${String(number).padStart(4, '0')}`;
}

/** Allocate the next id for `type`: the highest existing number for that type plus one. */
export function nextId(type: RecordType, existingIds: Iterable<string>): string {
  let max = 0;
  for (const id of existingIds) {
    const parsed = parseId(id);
    if (parsed?.type === type && parsed.number > max) max = parsed.number;
  }
  return formatId(type, max + 1);
}
