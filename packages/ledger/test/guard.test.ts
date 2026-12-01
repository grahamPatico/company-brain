import { readFile } from 'node:fs/promises';
import { stringify } from 'yaml';
import { describe, expect, it } from 'vitest';
import {
  GUARD_STARTED_STATUSES,
  GUARDED_STATUSES,
  guardChange,
  guardPeople,
  guardRange,
  guardVerdict,
  STARTED_STATUSES,
  stringifyRecord,
  type GuardFinding,
} from '../src/index.js';
import { spec, TODAY, workItem } from './helpers.js';

const CONFIG = stringify({
  owners: [
    { handle: 'ana', wip_cap: 2 },
    { handle: 'ben', wip_cap: 2 },
  ],
  default_wip_cap: 3,
  guard: { people: ['ana'] },
});

const step = (extra: Record<string, unknown> = {}): string =>
  stringifyRecord(
    workItem('WI-0002', {
      status: 'active',
      done_test: 'run `pnpm test`',
      ...extra,
    }),
    'Body.\n',
  );

function snap(files: Record<string, string>): Record<string, string> {
  return { 'config.yaml': CONFIG, 'work/WI-0002.md': step(), ...files };
}

function rules(findings: GuardFinding[]): string[] {
  return findings.map((f) => `${f.rule} ${f.file}`);
}

describe('REQ-295 guardChange', () => {
  it('REQ-295 exports the guarded and started statuses; the started set is the one in use', () => {
    expect([...GUARDED_STATUSES]).toEqual(['done', 'approved', 'accepted', 'stopped', 'held']);
    expect(GUARD_STARTED_STATUSES).toBe(STARTED_STATUSES);
    expect([...STARTED_STATUSES]).toEqual(['active', 'blocked', 'done']);
  });

  it('REQ-295 status: a status set to done, and a new accepted record', () => {
    const decision = stringifyRecord(
      {
        id: 'DEC-0001',
        type: 'decision',
        title: 'x',
        owner: 'ana',
        status: 'accepted',
        decided_by: 'ana',
        date: TODAY,
        created: TODAY,
        updated: TODAY,
      },
      '',
    );
    const found = guardChange(
      snap({}),
      snap({ 'work/WI-0002.md': step({ status: 'done' }), 'decisions/DEC-0001.md': decision }),
    );
    expect(found).toEqual([
      {
        rule: 'status',
        id: 'DEC-0001',
        file: 'decisions/DEC-0001.md',
        message: 'a new record has status accepted',
        to: 'accepted',
      },
      {
        rule: 'status',
        id: 'WI-0002',
        file: 'work/WI-0002.md',
        message: 'status set to done (was active)',
        from: 'active',
        to: 'done',
      },
    ]);
  });

  it('REQ-295 status: every guarded value counts, an unguarded one does not', () => {
    expect(
      rules(guardChange(snap({}), snap({ 'work/WI-0002.md': step({ status: 'stopped' }) }))),
    ).toEqual(['status work/WI-0002.md']);
    const proposedSpec = stringifyRecord(spec('SPEC-0001', 'WI-0002', 'draft'), '');
    const approvedSpec = stringifyRecord(spec('SPEC-0001', 'WI-0002', 'approved'), '');
    expect(
      rules(
        guardChange(
          snap({ 'specs/SPEC-0001.md': proposedSpec }),
          snap({ 'specs/SPEC-0001.md': approvedSpec }),
        ),
      ),
    ).toEqual(['status specs/SPEC-0001.md']);
    const review = (status: string): string =>
      stringifyRecord(
        {
          id: 'REV-0001',
          type: 'review',
          title: 'Week 48',
          owner: 'ana',
          status,
          date: TODAY,
          attendees: ['ana'],
          closed: [],
          created: TODAY,
          updated: TODAY,
        },
        '',
      );
    expect(
      rules(
        guardChange(
          snap({ 'reviews/REV-0001.md': review('prepared') }),
          snap({ 'reviews/REV-0001.md': review('held') }),
        ),
      ),
    ).toEqual(['status reviews/REV-0001.md']);
    expect(guardChange(snap({}), snap({ 'work/WI-0002.md': step({ status: 'blocked' }) }))).toEqual(
      [],
    );
  });

  it('REQ-295 config: any parsed change names its keys; a comment-only edit gives none', () => {
    const raised = stringify({
      owners: [
        { handle: 'ana', wip_cap: 9 },
        { handle: 'ben', wip_cap: 2 },
      ],
      default_wip_cap: 3,
      guard: { people: ['ana'] },
      checker_mode: { decision: 'DEC-0001' },
    });
    const found = guardChange(snap({}), snap({ 'config.yaml': raised }));
    expect(rules(found)).toEqual(['config config.yaml']);
    expect(found[0]?.message).toMatch(/owners\[ana\]\.wip_cap changed/);
    expect(found[0]?.message).toMatch(/checker_mode added/);
    expect(guardChange(snap({}), snap({ 'config.yaml': `# a comment\n\n${CONFIG}  \n` }))).toEqual(
      [],
    );
  });

  it('REQ-295 done-test: reworded, removed, or the file removed on started work', () => {
    const reworded = guardChange(
      snap({}),
      snap({ 'work/WI-0002.md': step({ done_test: 'run `pnpm lint`' }) }),
    );
    expect(reworded).toMatchObject([
      { rule: 'done-test', id: 'WI-0002', from: 'run `pnpm test`', to: 'run `pnpm lint`' },
    ]);
    const gone = guardChange(snap({}), snap({ 'work/WI-0002.md': step({ done_test: undefined }) }));
    expect(rules(gone)).toEqual(['done-test work/WI-0002.md']);
    const head: Record<string, string> = snap({});
    delete head['work/WI-0002.md'];
    expect(rules(guardChange(snap({}), head))).toEqual(['done-test work/WI-0002.md']);
  });

  it('REQ-295 done-test: work that has not started may change its done test', () => {
    const base = snap({ 'work/WI-0002.md': step({ status: 'ready' }) });
    const head = snap({ 'work/WI-0002.md': step({ status: 'ready', done_test: 'other' }) });
    expect(guardChange(base, head)).toEqual([]);
  });

  it('REQ-295 weaken: checker switched to proof, and a risk class lowered', () => {
    const found = guardChange(
      snap({}),
      snap({ 'work/WI-0002.md': step({ checker: 'proof', risk_class: 'low' }) }),
    );
    expect(found.map((f) => [f.rule, f.from, f.to])).toEqual([
      ['weaken', 'bob', 'proof'],
      ['weaken', 'standard', 'low'],
    ]);
    const raised = guardChange(
      snap({}),
      snap({ 'work/WI-0002.md': step({ risk_class: 'outward' }) }),
    );
    expect(raised).toEqual([]);
    // A new work item that names proof is not a switch; G1 judges it.
    const fresh = stringifyRecord(workItem('WI-0003', { checker: 'proof' }), '');
    expect(guardChange(snap({}), snap({ 'work/WI-0003.md': fresh }))).toEqual([]);
  });

  it('REQ-295 archive: any add, change or removal under proposals/archive/', () => {
    const base = snap({ 'proposals/archive/WI-0002-1.md': '---\nid: WI-0002\n---\n' });
    expect(rules(guardChange(base, snap({})))).toEqual(['archive proposals/archive/WI-0002-1.md']);
    expect(rules(guardChange(snap({}), base))).toEqual(['archive proposals/archive/WI-0002-1.md']);
    const changed = snap({ 'proposals/archive/WI-0002-1.md': '---\nid: WI-0002\n---\nmore\n' });
    expect(rules(guardChange(base, changed))).toEqual(['archive proposals/archive/WI-0002-1.md']);
  });

  it('REQ-295 unreadable: a changed file that does not parse at head', () => {
    const found = guardChange(
      snap({}),
      snap({ 'work/WI-0002.md': 'no front matter', 'config.yaml': 'owners: [' }),
    );
    expect(rules(found)).toEqual(['unreadable config.yaml', 'unreadable work/WI-0002.md']);
  });

  it('REQ-295 a body-only edit, a Step report, a proposal and a proposed item give no finding', () => {
    const body = stringifyRecord(
      workItem('WI-0002', { status: 'active', done_test: 'run `pnpm test`' }),
      'Body.\n\n## Step report 2026-11-29\n\nMore.\n',
    );
    const proposal = stringifyRecord(workItem('WI-0002', { status: 'done' }), '');
    const proposed = stringifyRecord(workItem('WI-0009', { status: 'proposed' }), '');
    const specRecord = stringifyRecord(spec('SPEC-0009', 'WI-0009', 'draft'), '');
    expect(
      guardChange(
        snap({}),
        snap({
          'work/WI-0002.md': body,
          'proposals/WI-0002-1.md': proposal,
          'work/WI-0009.md': proposed,
          'specs/SPEC-0009.md': specRecord,
        }),
      ),
    ).toEqual([]);
  });

  it('REQ-295 orders findings by file, then by rule', () => {
    const found = guardChange(
      snap({}),
      snap({
        'work/WI-0002.md': step({ status: 'done', done_test: 'x', checker: 'proof' }),
        'config.yaml': stringify({ owners: [] }),
      }),
    );
    expect(found.map((f) => f.rule)).toEqual(['config', 'status', 'done-test', 'weaken']);
  });

  it('REQ-295 accepts a Map as well as an object', () => {
    const found = guardChange(
      new Map(Object.entries(snap({}))),
      new Map(Object.entries(snap({ 'work/WI-0002.md': step({ status: 'done' }) }))),
    );
    expect(rules(found)).toEqual(['status work/WI-0002.md']);
  });

  it('REQ-295 unreadable: a record that parses but does not fit the schema at head', () => {
    const doneUpper = guardChange(snap({}), snap({ 'work/WI-0002.md': step({ status: 'Done' }) }));
    expect(rules(doneUpper)).toEqual(['unreadable work/WI-0002.md']);
    expect(doneUpper[0]?.message).toMatch(/does not fit the record schema at head.*status/);
    const lowUpper = guardChange(
      snap({}),
      snap({ 'work/WI-0002.md': step({ risk_class: 'Low' }) }),
    );
    expect(rules(lowUpper)).toEqual(['unreadable work/WI-0002.md']);
    const outward = snap({ 'work/WI-0002.md': step({ risk_class: 'outward', checker: 'ben' }) });
    const noRisk = guardChange(
      outward,
      snap({ 'work/WI-0002.md': step({ risk_class: undefined, checker: 'ben' }) }),
    );
    expect(rules(noRisk)).toEqual(['unreadable work/WI-0002.md']);
    // A proposal is not a record and is not held to the schema.
    expect(
      guardChange(snap({}), snap({ 'proposals/WI-0002-1.md': step({ status: 'Done' }) })),
    ).toEqual([]);
  });

  it('REQ-295 weaken: a renumbered or moved work item cannot shed its risk class or gain proof', () => {
    const item = (id: string, extra: Record<string, unknown>): string =>
      stringifyRecord(workItem(id, { status: 'proposed', ...extra }), 'Body.\n');
    const base = snap({ 'work/WI-0003.md': item('WI-0003', { risk_class: 'outward' }) });
    const renumbered = guardChange(
      base,
      snap({ 'work/WI-0004.md': item('WI-0004', { risk_class: 'low' }) }),
    );
    expect(renumbered).toMatchObject([
      {
        rule: 'weaken',
        id: 'WI-0004',
        file: 'work/WI-0004.md',
        from: 'outward',
        to: 'low',
      },
    ]);
    expect(renumbered[0]?.message).toMatch(
      /compared with the work item removed from work\/WI-0003\.md/,
    );
    const moved = guardChange(
      base,
      snap({ 'work/old/WI-0003.md': item('WI-0003', { checker: 'proof', risk_class: 'outward' }) }),
    );
    expect(moved.map((f) => [f.rule, f.file, f.to])).toEqual([
      ['weaken', 'work/old/WI-0003.md', 'proof'],
    ]);
    // A renumbered item that keeps its risk class and checker gives no finding.
    expect(
      guardChange(base, snap({ 'work/WI-0004.md': item('WI-0004', { risk_class: 'outward' }) })),
    ).toEqual([]);
  });

  it('REQ-295 REQ-297 guardRange: a field the head changed is judged against the base as it is now', () => {
    const item = (extra: Record<string, unknown>): string =>
      stringifyRecord(
        workItem('WI-0005', { status: 'proposed', done_test: 'run `pnpm test`', ...extra }),
        'Body.\n',
      );
    const mergeBase = snap({ 'work/WI-0005.md': item({}) });
    const baseTip = snap({ 'work/WI-0005.md': item({ status: 'blocked' }) });
    const reworded = snap({ 'work/WI-0005.md': item({ done_test: 'run `true`' }) });
    // Against the merge base alone, the item had not started.
    expect(guardChange(mergeBase, reworded)).toEqual([]);
    const found = guardRange(mergeBase, baseTip, reworded);
    expect(found).toMatchObject([
      { rule: 'done-test', id: 'WI-0005', from: 'run `pnpm test`', to: 'run `true`' },
    ]);
    expect(found[0]?.message).toMatch(/against the base branch as it is now$/);
    // A body-only edit on the head is not blamed for what the base branch changed.
    const bodyOnly = snap({
      'work/WI-0005.md': stringifyRecord(
        workItem('WI-0005', { status: 'proposed', done_test: 'run `pnpm test`' }),
        'Another body.\n',
      ),
    });
    expect(guardRange(mergeBase, baseTip, bodyOnly)).toEqual([]);
    // A file the head did not change gives no finding, whatever the base branch did to it.
    expect(guardRange(mergeBase, baseTip, mergeBase)).toEqual([]);
    // With the base branch unmoved, guardRange is guardChange.
    expect(guardRange(mergeBase, mergeBase, reworded)).toEqual([]);
  });

  it('REQ-295 REQ-299 the module is pure: it imports no file, process, network or write function', async () => {
    const source = await readFile(new URL('../src/guard.ts', import.meta.url), 'utf8');
    const imports = [...source.matchAll(/^import[^;]*from '([^']+)';/gm)].map((m) => m[0]);
    expect(imports.map((i) => /from '([^']+)'/.exec(i)?.[1])).toEqual([
      'yaml',
      './frontmatter.js',
      './schemas.js',
      './steps.js',
    ]);
    for (const banned of ['node:', 'fetch(', 'process.', 'require(']) {
      expect(source.includes(banned)).toBe(false);
    }
    expect(imports.join('\n')).not.toMatch(/write|save|close|approve|store\.js|operations\.js/i);
  });
});

describe('REQ-296 guardVerdict', () => {
  const finding: GuardFinding = {
    rule: 'status',
    id: 'WI-0002',
    file: 'work/WI-0002.md',
    message: 'm',
  };
  const other: GuardFinding = { rule: 'config', file: 'config.yaml', message: 'c' };

  const table: [string, Parameters<typeof guardVerdict>[1], boolean, boolean][] = [
    ['no actor', { people: ['ana'], coauthoredFiles: [] }, false, true],
    ['empty people', { actor: 'ana', people: [], coauthoredFiles: [] }, false, true],
    ['actor not listed', { actor: 'mallory', people: ['ana'], coauthoredFiles: [] }, false, true],
    ['listed, any case', { actor: 'ANA', people: ['ana'], coauthoredFiles: [] }, true, false],
    [
      'listed but co-authored',
      { actor: 'ana', people: ['ana'], coauthoredFiles: ['work/WI-0002.md'] },
      false,
      true,
    ],
  ];
  for (const [name, input, person, failed] of table) {
    it(`REQ-296 ${name}`, () => {
      const verdict = guardVerdict([finding], input);
      expect(verdict.findings[0]).toMatchObject({
        person,
        coauthored: name.includes('co-authored'),
      });
      expect(verdict.failed).toBe(failed);
    });
  }

  it('REQ-296 fails when any one finding is not a person, and passes with no findings', () => {
    const verdict = guardVerdict([finding, other], {
      actor: 'ana',
      people: ['ana'],
      coauthoredFiles: ['config.yaml'],
    });
    expect(verdict.findings.map((f) => f.person)).toEqual([true, false]);
    expect(verdict.failed).toBe(true);
    expect(guardVerdict([], { people: [], coauthoredFiles: [] }).failed).toBe(false);
  });

  it('REQ-296 guardPeople reads guard.people and nothing else', () => {
    expect(guardPeople(CONFIG)).toEqual(['ana']);
    expect(guardPeople(undefined)).toEqual([]);
    expect(guardPeople('owners: [')).toEqual([]);
    expect(guardPeople(stringify({ guard: { people: 'ana' } }))).toEqual([]);
  });
});
