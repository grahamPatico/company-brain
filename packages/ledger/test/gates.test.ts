import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkLedger, formatIssue, loadLedger, type Issue } from '../src/index.js';
import { goal, spec, tempLedger, workItem, type TempLedger } from './helpers.js';

let ledger: TempLedger;

beforeEach(async () => {
  ledger = await tempLedger();
});
afterEach(async () => {
  await ledger.cleanup();
});

async function issues(): Promise<Issue[]> {
  return checkLedger(await loadLedger(ledger.root));
}

async function gates(): Promise<string[]> {
  return (await issues()).map((i) => `${i.gate} ${i.id ?? '-'}`);
}

describe('a clean ledger', () => {
  it('REQ-010 REQ-011 REQ-012 has no issues', async () => {
    await ledger.write(goal());
    await ledger.write(
      workItem('WI-0001', { goal: 'GOAL-0001', spec: 'SPEC-0001', status: 'active' }),
    );
    await ledger.write(spec('SPEC-0001', 'WI-0001'));
    expect(await issues()).toEqual([]);
  });
});

describe('G1 one owner', () => {
  it('REQ-010 fails when the owner is not in config', async () => {
    await ledger.write(goal('GOAL-0001', { owner: 'mallory' }));
    expect(await gates()).toEqual(['G1 GOAL-0001']);
  });

  it('REQ-005 REQ-010 fails when a standard item is checked by its owner', async () => {
    await ledger.write(workItem('WI-0001', { checker: 'alice' }));
    const found = await issues();
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toMatch(/checker who is not the owner/);
  });

  it('REQ-005 REQ-010 passes when a low risk item is checked by its owner', async () => {
    await ledger.write(workItem('WI-0001', { checker: 'alice', risk_class: 'low' }));
    expect(await issues()).toEqual([]);
  });

  it('REQ-010 fails when the checker is unknown', async () => {
    await ledger.write(workItem('WI-0001', { checker: 'nobody' }));
    expect(await gates()).toEqual(['G1 WI-0001']);
  });
});

describe('G2 spec first', () => {
  it('REQ-011 fails for an active task with no spec', async () => {
    await ledger.write(workItem('WI-0001', { status: 'active' }));
    expect(await gates()).toEqual(['G2 WI-0001']);
  });

  it('REQ-011 fails for a done project whose spec is a draft', async () => {
    await ledger.write(
      workItem('WI-0001', {
        kind: 'project',
        status: 'done',
        spec: 'SPEC-0001',
        exit: 'stop at week 2',
        review_date: '2026-12-10',
      }),
    );
    await ledger.write(spec('SPEC-0001', 'WI-0001', 'draft'));
    const found = await issues();
    expect(found.map((i) => i.gate)).toEqual(['G2']);
    expect(found[0]?.message).toMatch(/SPEC-0001 is draft/);
  });

  it('REQ-011 does not apply to ready tasks or to tickets', async () => {
    await ledger.write(workItem('WI-0001'));
    await ledger.write(workItem('WI-0002', { kind: 'ticket', status: 'active' }));
    expect(await issues()).toEqual([]);
  });

  it('REQ-011 fails when the spec does not exist', async () => {
    await ledger.write(workItem('WI-0001', { status: 'active', spec: 'SPEC-0009' }));
    expect(await gates()).toEqual(['link WI-0001', 'G2 WI-0001']);
  });
});

describe('G3 WIP cap', () => {
  it('REQ-012 passes at the cap and fails over it', async () => {
    await ledger.write(spec('SPEC-0001', 'WI-0001'));
    await ledger.write(workItem('WI-0001', { status: 'active', spec: 'SPEC-0001' }));
    await ledger.write(workItem('WI-0002', { status: 'active', spec: 'SPEC-0001' }));
    expect(await issues()).toEqual([]);
    await ledger.write(workItem('WI-0003', { status: 'active', spec: 'SPEC-0001' }));
    const found = await issues();
    expect(found.map((i) => i.gate)).toEqual(['G3']);
    expect(found[0]?.message).toMatch(/alice has 3 active work items, over the WIP cap of 2/);
  });

  it('REQ-012 a cap of zero blocks any active item', async () => {
    const fresh = await tempLedger([{ handle: 'carol', wip_cap: 0 }]);
    try {
      await fresh.write(
        workItem('WI-0001', {
          owner: 'carol',
          checker: 'carol',
          risk_class: 'low',
          kind: 'ticket',
          status: 'active',
        }),
      );
      const found = checkLedger(await loadLedger(fresh.root));
      expect(found.map((i) => i.gate)).toEqual(['G3']);
    } finally {
      await fresh.cleanup();
    }
  });
});

describe('links and schema', () => {
  it('REQ-007 reports broken goal and parent links', async () => {
    await ledger.write(workItem('WI-0001', { goal: 'GOAL-0404', parent: 'WI-0404' }));
    expect(await gates()).toEqual(['link WI-0001', 'link WI-0001']);
  });

  it('REQ-007 reports a link to the wrong type', async () => {
    await ledger.write(goal());
    await ledger.write(spec('SPEC-0001', 'WI-0001'));
    await ledger.write(workItem('WI-0001', { parent: 'WI-0001' }));
    const found = await issues();
    expect(found.map((i) => i.message)).toEqual(['parent points at the record itself']);
  });

  it('REQ-004 REQ-013 reports schema errors with id and file', async () => {
    await ledger.write(workItem('WI-0001', { due: 'soon' }));
    const found = await issues();
    expect(found).toHaveLength(1);
    expect(found.map(formatIssue)[0]).toBe(
      '[schema] WI-0001 (work/WI-0001.md): due: must be a date written as YYYY-MM-DD',
    );
  });

  it('REQ-002 reports a record in the wrong folder or with the wrong file name', async () => {
    await ledger.writeRaw('goals/WI-0001.md', '---\nid: GOAL-0001\n---\n');
    await ledger.write(goal('GOAL-0002'));
    await ledger.writeRaw(
      'goals/GOAL-0003.md',
      (await import('../src/index.js')).stringifyRecord(goal('GOAL-0004'), ''),
    );
    const messages = (await issues()).map((i) => i.message).join('\n');
    expect(messages).toMatch(/does not match the file name GOAL-0003.md/);
  });

  it('REQ-006 reports a missing config', async () => {
    const { rm } = await import('node:fs/promises');
    await rm(`${ledger.root}/config.yaml`);
    expect(await gates()).toEqual(['config -']);
  });

  it('REQ-001 REQ-013 reports a file with no front matter', async () => {
    await ledger.writeRaw('facts/FACT-0001.md', 'no front matter here\n');
    const found = await issues();
    expect(found[0]?.gate).toBe('schema');
    expect(found[0]?.file).toBe('facts/FACT-0001.md');
  });
});

describe('config schema', () => {
  it('REQ-006 rejects a wip_cap that is not a whole number', async () => {
    await ledger.writeRaw('config.yaml', 'owners:\n  - handle: alice\n    wip_cap: two\n');
    const found = await issues();
    expect(found.map((i) => i.gate)).toContain('config');
    expect(found.map(formatIssue).join('\n')).toMatch(/owners\.0\.wip_cap/);
  });

  it('REQ-006 rejects a config with no owners list', async () => {
    await ledger.writeRaw('config.yaml', 'default_wip_cap: 3\n');
    const found = await issues();
    expect(found.some((i) => i.gate === 'config' && i.message.startsWith('owners'))).toBe(true);
  });

  it('REQ-006 fills default_wip_cap when it is left out', async () => {
    await ledger.writeRaw('config.yaml', 'owners:\n  - handle: alice\n    wip_cap: 1\n');
    const loaded = await loadLedger(ledger.root);
    expect(loaded.config?.default_wip_cap).toBe(3);
    expect(checkLedger(loaded)).toEqual([]);
  });
});
