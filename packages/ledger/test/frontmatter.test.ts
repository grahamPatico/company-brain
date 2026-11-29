import { describe, expect, it } from 'vitest';
import {
  FrontMatterError,
  parseRecordText,
  splitFrontMatter,
  stringifyRecord,
} from '../src/index.js';
import { workItem } from './helpers.js';

describe('front matter', () => {
  it('REQ-001 round trips data and body', () => {
    const data = workItem('WI-0001', { budget: { max_wall_clock_minutes: 30, max_cost_usd: 1.5 } });
    const body = '# Notes\n\nSome *Markdown* with --- inside a line.\n';
    const text = stringifyRecord(data, body);
    const parsed = parseRecordText(text);
    expect(parsed.data).toEqual(data);
    expect(parsed.body).toBe(body);
    expect(stringifyRecord(parsed.data as Record<string, unknown>, parsed.body)).toBe(text);
  });

  it('REQ-001 keeps dates and ids as strings', () => {
    const parsed = parseRecordText(stringifyRecord(workItem('WI-0007'), ''));
    const data = parsed.data as Record<string, unknown>;
    expect(data.due).toBe('2026-12-10');
    expect(data.id).toBe('WI-0007');
  });

  it('REQ-001 writes fields in a stable order', () => {
    const text = stringifyRecord({ title: 'x', zeta: 1, id: 'WI-0001', type: 'work_item' }, '');
    expect(text.split('\n').slice(1, 5)).toEqual([
      'id: WI-0001',
      'type: work_item',
      'title: x',
      'zeta: 1',
    ]);
  });

  it('REQ-001 accepts CRLF line endings', () => {
    const { yaml, body } = splitFrontMatter('---\r\na: 1\r\n---\r\n\r\nhello\r\n');
    expect(yaml).toBe('a: 1');
    expect(body).toBe('hello\n');
  });

  it('REQ-001 rejects a file without front matter', () => {
    expect(() => parseRecordText('# just markdown\n')).toThrow(FrontMatterError);
  });

  it('REQ-001 rejects unclosed front matter', () => {
    expect(() => parseRecordText('---\na: 1\n')).toThrow(/not closed/);
  });

  it('REQ-001 rejects front matter that is not a mapping', () => {
    expect(() => parseRecordText('---\n- a\n- b\n---\n')).toThrow(/mapping/);
  });

  it('REQ-001 rejects invalid YAML', () => {
    expect(() => parseRecordText('---\na: [1, 2\n---\n')).toThrow(/not valid YAML/);
  });
});
