import { describe, expect, it } from 'vitest';
import { formatId, nextId, parseId } from '../src/index.js';

describe('ids', () => {
  it('REQ-002 formats with four digits', () => {
    expect(formatId('work_item', 7)).toBe('WI-0007');
    expect(formatId('fact', 12345)).toBe('FACT-12345');
  });

  it('REQ-002 parses known prefixes only', () => {
    expect(parseId('SPEC-0002')).toEqual({ type: 'spec', prefix: 'SPEC', number: 2 });
    expect(parseId('XYZ-0001')).toBeUndefined();
    expect(parseId('WI-12')).toBeUndefined();
  });

  it('REQ-003 allocates max existing plus one, per type', () => {
    expect(nextId('work_item', [])).toBe('WI-0001');
    expect(nextId('work_item', ['WI-0001', 'WI-0009', 'WI-0003', 'GOAL-0042'])).toBe('WI-0010');
    expect(nextId('goal', ['WI-0001', 'GOAL-0042'])).toBe('GOAL-0043');
  });

  it('REQ-003 does not fill gaps', () => {
    expect(nextId('decision', ['DEC-0001', 'DEC-0005'])).toBe('DEC-0006');
  });

  it('REQ-002 rejects bad numbers', () => {
    expect(() => formatId('goal', 0)).toThrow(RangeError);
  });
});
