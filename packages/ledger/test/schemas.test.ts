import { describe, expect, it } from 'vitest';
import { isIsoDate, validateRecordData } from '../src/index.js';
import { goal, spec, workItem } from './helpers.js';

function issuesOf(data: unknown): string[] {
  const result = validateRecordData(data);
  return result.ok ? [] : result.issues.map((i) => `${i.path}: ${i.message}`);
}

describe('schemas', () => {
  it('REQ-004 accepts valid records', () => {
    expect(issuesOf(goal())).toEqual([]);
    expect(issuesOf(workItem('WI-0001'))).toEqual([]);
    expect(issuesOf(spec('SPEC-0001', 'WI-0001'))).toEqual([]);
  });

  it('REQ-004 reports a missing required field', () => {
    const data = workItem('WI-0001');
    delete data.next_action;
    expect(issuesOf(data).join('\n')).toMatch(/next_action/);
  });

  it('REQ-004 rejects a bad date', () => {
    expect(issuesOf(workItem('WI-0001', { due: '2026-02-30' })).join()).toMatch(
      /due: must be a date/,
    );
    expect(isIsoDate('2026-11-29')).toBe(true);
    expect(isIsoDate('29/11/2026')).toBe(false);
  });

  it('REQ-004 REQ-005 rejects an unknown status, kind or type', () => {
    expect(issuesOf(workItem('WI-0001', { status: 'in_progress' })).join()).toMatch(/status/);
    expect(issuesOf(workItem('WI-0001', { kind: 'epic' })).join()).toMatch(/kind/);
    expect(issuesOf({ ...goal(), type: 'note' }).join()).toMatch(/type: must be one of/);
  });

  it('REQ-004 rejects unknown fields, so typos do not pass silently', () => {
    expect(issuesOf(workItem('WI-0001', { nxt_action: 'x' })).join()).toMatch(/nxt_action/);
  });

  it('REQ-002 rejects an id with the wrong prefix', () => {
    expect(issuesOf(workItem('TASK-0001')).join()).toMatch(/id: must be an id like WI-0001/);
  });

  it('REQ-005 requires exit and review_date on a project', () => {
    const issues = issuesOf(workItem('WI-0001', { kind: 'project' })).join('\n');
    expect(issues).toMatch(/exit: is required when kind is project/);
    expect(issues).toMatch(/review_date: is required when kind is project/);
  });

  it('REQ-005 validates the budget shape', () => {
    expect(issuesOf(workItem('WI-0001', { budget: { max_cost_usd: 1 } })).join()).toMatch(
      /budget.max_wall_clock_minutes/,
    );
  });
});
