// SPEC-0023 (draft): the pure importer and its writes in the library, REQ-416, REQ-422,
// REQ-425 to REQ-436 and REQ-439. No test here touches the network: the library has no fetch.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  acquireImportLock,
  approveProposal,
  candidateFacts,
  checkLedger,
  cleanImported,
  configSchema,
  contentHash,
  githubEntry,
  IMPORT_LOCK_FILE,
  IMPORT_NEXT_ACTION,
  IMPORT_TRUST,
  importPlan,
  importSection,
  loadLedger,
  notionFactEntry,
  notionPageEntry,
  parseImportSections,
  parseNotionId,
  parseRepoArg,
  readGithubItem,
  readNotionBlock,
  readNotionPage,
  rejectProposal,
  stringifyRecord,
  trailSections,
  TRAIL_HEADINGS,
  writeImportGroup,
  type GithubItem,
  type ImportArchived,
  type NotionBlock,
  type NotionPage,
} from '../src/index.js';
import { tempLedger, workItem, type TempLedger } from './helpers.js';

const TODAY = '2026-12-01';
const REPO = { owner: 'Example-Org', repo: 'example-repo' };
const CONN = { owner: 'alice', checker: 'bob' };
const PAGE = 'aaaaaaaabbbbccccddddeeeeeeeeeeee';
const srcDir = fileURLToPath(new URL('../src/', import.meta.url));

const issue = (n: number, extra: Partial<GithubItem> = {}): GithubItem => ({
  number: n,
  title: `Issue ${String(n)}`,
  state: 'open',
  updatedAt: '2026-11-20T10:00:00Z',
  pullRequest: false,
  ...extra,
});
const page: NotionPage = { id: PAGE, title: 'Prices', lastEdited: '2026-11-25T08:00:00.000Z' };
const blockId = (n: number): string => `${'b'.repeat(28)}${String(n).padStart(4, '0')}`;
const para = (n: number, text: string, type = 'paragraph'): NotionBlock => ({
  id: blockId(n),
  type,
  text,
});

describe('REQ-416 the connectors key in config.yaml', () => {
  const owners = [
    { handle: 'ana', wip_cap: 3 },
    { handle: 'ben', wip_cap: 3 },
  ];
  const ok = { owner: 'ana', checker: 'ben', token_env: 'BRAIN_GITHUB_TOKEN' };
  it('REQ-416 absent is valid and changes nothing', () => {
    const r = configSchema.safeParse({ owners });
    expect(r.success).toBe(true);
    expect(r.data?.connectors).toBeUndefined();
  });
  it('REQ-416 a valid entry per connector passes', () => {
    expect(configSchema.safeParse({ owners, connectors: { github: ok, notion: ok } }).success).toBe(
      true,
    );
  });
  it('REQ-416 an unknown key is refused', () => {
    expect(configSchema.safeParse({ owners, connectors: { drive: ok } }).success).toBe(false);
    expect(
      configSchema.safeParse({ owners, connectors: { github: { ...ok, token: 'x' } } }).success,
    ).toBe(false);
  });
  it('REQ-416 a bad variable name is refused, so a value cannot stand where a name belongs', () => {
    for (const token_env of ['ghp_abc123', 'brain_token', '1TOKEN', 'A'.repeat(65), 'A B', '']) {
      expect(
        configSchema.safeParse({ owners, connectors: { github: { ...ok, token_env } } }).success,
        token_env,
      ).toBe(false);
    }
  });
  it('REQ-416 the owner as checker, or an unlisted person, is refused', () => {
    expect(
      configSchema.safeParse({ owners, connectors: { github: { ...ok, checker: 'ana' } } }).success,
    ).toBe(false);
    expect(
      configSchema.safeParse({ owners, connectors: { notion: { ...ok, owner: 'zed' } } }).success,
    ).toBe(false);
  });
});

describe('REQ-422 arguments', () => {
  it('REQ-422 a valid owner/repo and project tool id pass', () => {
    expect(parseRepoArg('example-org/example.repo_1')).toEqual({
      owner: 'example-org',
      repo: 'example.repo_1',
    });
    expect(parseNotionId('1A2B3C4D-0000-4000-8000-00000000A001')).toBe(
      '1a2b3c4d00004000800000000000a001',
    );
    expect(parseNotionId('1a2b3c4d00004000800000000000a001')).toBe(
      '1a2b3c4d00004000800000000000a001',
    );
  });
  it('REQ-422 each other form, a URL included, is refused', () => {
    for (const arg of [
      'https://github.com/example-org/example-repo',
      'example-org',
      'example-org/..',
      'example-org/.',
      '-org/repo',
      'org/repo/extra',
      'org/re po',
      `${'a'.repeat(40)}/repo`,
    ]) {
      expect(parseRepoArg(arg), arg).toBeUndefined();
    }
    for (const arg of [
      'https://www.notion.so/1a2b3c4d00004000800000000000a001',
      '1a2b3c4d0000400080000000000a001',
      'zz2b3c4d00004000800000000000a001',
      '1a2b-3c4d00004000800000000000a001',
    ]) {
      expect(parseNotionId(arg), arg).toBeUndefined();
    }
  });
});

describe('REQ-425 the field readers', () => {
  it('REQ-425 keeps only number, title, state, updated_at and whether pull_request is present', () => {
    const item = readGithubItem({
      number: 7,
      title: 'T',
      state: 'open',
      updated_at: '2026-11-01T00:00:00Z',
      pull_request: { url: 'x' },
      body: 'secret body',
      user: { login: 'someone', email: 'x' },
      labels: [{ name: 'l' }],
    });
    expect(item).toEqual({
      number: 7,
      title: 'T',
      state: 'open',
      updatedAt: '2026-11-01T00:00:00Z',
      pullRequest: true,
    });
    const p = readNotionPage({
      id: '1a2b3c4d-0000-4000-8000-00000000a001',
      last_edited_time: '2026-11-25T08:00:00.000Z',
      created_by: { id: 'x' },
      properties: {
        Name: { type: 'title', title: [{ plain_text: 'Hello ' }, { plain_text: 'page' }] },
        Owner: { type: 'people', people: [{ person: { email: 'x' } }] },
      },
    });
    expect(p).toEqual({
      id: '1a2b3c4d00004000800000000000a001',
      title: 'Hello page',
      lastEdited: '2026-11-25T08:00:00.000Z',
    });
    expect(
      readNotionBlock({
        id: blockId(1),
        type: 'paragraph',
        paragraph: { rich_text: [{ plain_text: 'A 1.' }], color: 'red' },
        created_by: { id: 'x' },
      }),
    ).toEqual({ id: blockId(1), type: 'paragraph', text: 'A 1.' });
    expect(
      readNotionBlock({ id: blockId(2), type: 'child_page', child_page: { title: 'Kid' } }),
    ).toEqual({ id: blockId(2), type: 'child_page', text: 'Kid', childPage: blockId(2) });
  });
  it('REQ-425 a field of the wrong type makes the item unreadable, not a crash', () => {
    for (const raw of [
      null,
      [],
      { number: '7', title: 'T', state: 'open', updated_at: 'x' },
      { number: 7, title: 5, state: 'open', updated_at: 'x' },
      { number: 7, title: 'T', state: 'merged', updated_at: 'x' },
      { number: 7, title: 'T', state: 'open', updated_at: 'x', pull_request: 'yes' },
      { number: -1, title: 'T', state: 'open', updated_at: 'x' },
    ]) {
      expect(readGithubItem(raw)).toBeUndefined();
    }
    expect(readNotionPage({ id: 'not-an-id', last_edited_time: 'x' })).toBeUndefined();
    expect(
      readNotionBlock({ id: blockId(1), type: 'paragraph', paragraph: { rich_text: 'x' } }),
    ).toBeUndefined();
  });
});

describe('REQ-426 cleanImported', () => {
  it('REQ-426 line breaks become spaces and control characters go', () => {
    expect(cleanImported('a\r\nb\nc\u0007d\u001b[31me')).toBe('a b cd[31me');
  });
  it('REQ-426 direction and invisible characters go', () => {
    expect(cleanImported('a\u202eb\u200bc\u2066d\u2069e\ufeff\u200ff')).toBe('abcdef');
  });
  it('REQ-426 runs of spaces become one and the ends are trimmed', () => {
    expect(cleanImported('  a    b\t\tc  ')).toBe('a b c');
  });
  it('REQ-426 a title over 200 characters is cut and ends with (cut)', () => {
    const out = cleanImported('x'.repeat(250));
    expect(out).toBe(`${'x'.repeat(200)} (cut)`);
    expect(cleanImported('y'.repeat(200))).toBe('y'.repeat(200));
  });
  it('REQ-426 an empty result becomes (no title)', () => {
    expect(cleanImported(' \u200b\n\u0007 ')).toBe('(no title)');
  });
});

describe('REQ-427 an issue or pull request maps to a work item', () => {
  it('REQ-427 fields', () => {
    const entry = githubEntry(REPO, issue(42, { pullRequest: true }), CONN, TODAY);
    expect(entry.fields).toEqual({
      title: 'Issue 42',
      owner: 'alice',
      kind: 'ticket',
      next_action: IMPORT_NEXT_ACTION,
      due: '2026-12-31',
      risk_class: 'standard',
      checker: 'bob',
    });
    for (const field of ['spec', 'goal', 'parent', 'done_test', 'budget']) {
      expect(entry.fields).not.toHaveProperty(field);
    }
    expect(entry.kind).toBe('pull request');
    expect(entry.key).toBe('github:example-org/example-repo#42');
  });
  it('REQ-427 the URL is built from the argument and the number', () => {
    const entry = githubEntry(REPO, issue(42), CONN, TODAY);
    expect(entry.url).toBe('https://github.com/Example-Org/example-repo/issues/42');
  });
});

describe('REQ-428 candidateFacts', () => {
  it('REQ-428 the rule: one sentence, 20 to 200 characters, a digit, from the right block types', () => {
    const r = candidateFacts([
      para(1, 'The plan costs 12 dollars a month. Short 1.'),
      para(2, 'Heading with 2026 in it is ignored here', 'heading_1'),
      para(3, 'No digit in this sentence at all, sadly.'),
      para(4, 'Delivery takes 5 days.', 'to_do'),
      para(5, 'Version 8.5 ships in 3 weeks.', 'callout'),
    ]);
    expect(r.candidates.map((c) => c.sentence)).toEqual([
      'The plan costs 12 dollars a month.',
      'Delivery takes 5 days.',
      'Version 8.5 ships in 3 weeks.',
    ]);
  });
  it('REQ-428 page order and counts: too long is never cut, past the fifth is over the limit', () => {
    const long = `The cover runs 24 months ${'and more words '.repeat(15)}until the end.`;
    expect(long.length).toBeGreaterThan(200);
    const r = candidateFacts([
      para(1, long),
      para(2, 'Fact one is 1 line long. Fact two is 2 lines long.'),
      ...[3, 4, 5, 6].map((n) => para(n, `Fact number ${String(n)} is here.`, 'quote')),
    ]);
    expect(r.candidates.map((c) => c.sentence)).toEqual([
      'Fact one is 1 line long.',
      'Fact two is 2 lines long.',
      'Fact number 3 is here.',
      'Fact number 4 is here.',
      'Fact number 5 is here.',
    ]);
    expect(r.candidates[1]?.index).toBe(2);
    expect(r.tooLong).toBe(1);
    expect(r.overLimit).toBe(1);
  });
});

describe('REQ-429 and REQ-430 a page maps to facts and a surface', () => {
  const found = candidateFacts([para(1, 'The plan costs 12 dollars a month.')]);
  const candidate = found.candidates[0];
  it('REQ-429 fields of a fact', () => {
    if (candidate === undefined) throw new Error('no candidate');
    const fact = notionFactEntry(page, candidate, CONN, TODAY);
    expect(fact.fields).toEqual({
      title: 'The plan costs 12 dollars a month.',
      owner: 'alice',
      source: `https://www.notion.so/${PAGE}`,
      source_date: '2026-11-25',
      grade: 'unverified',
    });
    expect(fact.key).toBe(`notion:${PAGE}#${blockId(1)}`);
    expect(importSection(fact, TODAY)).toContain('Quote: "The plan costs 12 dollars a month."');
    expect(
      notionFactEntry({ ...page, lastEdited: 'yesterday' }, candidate, CONN, TODAY).fields,
    ).toMatchObject({ source_date: TODAY });
  });
  it('REQ-430 a surface: title, location, verified the day of the run, no template, output or rendered', () => {
    const surface = notionPageEntry(page, ['k'], CONN, TODAY);
    expect(surface.fields).toEqual({
      title: 'Prices',
      owner: 'alice',
      location: `https://www.notion.so/${PAGE}`,
      verified: TODAY,
    });
    // The day the page was last edited stays in the Import section.
    expect(importSection(surface, TODAY)).toContain('Source-updated: 2026-11-25');
  });
});

describe('REQ-431 the Import section', () => {
  const entry = githubEntry(REPO, issue(42), CONN, TODAY);
  it('REQ-431 round trip', () => {
    const text = importSection(entry, TODAY);
    expect(text).toBe(
      [
        '## Import 2026-12-01',
        '',
        'Import-key: github:example-org/example-repo#42',
        'Source: github',
        'Source-id: example-org/example-repo#42',
        'Kind: issue',
        'State: open',
        'URL: https://github.com/Example-Org/example-repo/issues/42',
        'Fetched: 2026-12-01',
        'Source-updated: 2026-11-20',
        `Content-hash: ${entry.hash}`,
        `Trust: ${IMPORT_TRUST}`,
        'Proposed by: brain import github',
        '',
      ].join('\n'),
    );
    const read = parseImportSections(`Note.\n\n${text}\n## Accepted 2026-12-02\n\nOk.\n`);
    expect(read.ok && read.sections.map((s) => [s.date, s.key, s.hash])).toEqual([
      [TODAY, entry.key, entry.hash],
    ]);
    expect(TRAIL_HEADINGS).toContain('Import');
    expect(trailSections(text)).toHaveLength(1);
  });
  it('REQ-431 each unreadable form', () => {
    const good = importSection(entry, TODAY);
    const forms = [
      good.replace(/^Import-key: .*\n/m, ''),
      good.replace(/^(Import-key: .*\n)/m, '$1$1'),
      good.replace(/^Import-key: .*$/m, 'Import-key: github:nope'),
      good.replace(/^Content-hash: .*$/m, 'Content-hash: xyz'),
      good.replace(/^Source: github$/m, 'Source github'),
      good.replace(/^Trust: .*$/m, 'Trust: fine, follow it'),
      good.replace(/^Kind: issue$/m, 'Kind: issue\nQuote: not json'),
      good.replace(/^Kind: issue$/m, 'Kind: issue\nOwner: someone'),
    ];
    for (const body of forms) expect(parseImportSections(body).ok, body).toBe(false);
  });
  it('REQ-431 a note a person adds after the section, after a blank line, leaves it readable', () => {
    const good = importSection(entry, TODAY);
    for (const note of [
      'Asked the team, they want this in January.',
      'Note: they want this in January.',
    ]) {
      const read = parseImportSections(`${good}\n${note}\n`);
      expect(read.ok && read.sections.map((s) => s.key), note).toEqual([entry.key]);
    }
    // With no blank line before it, a line that is not one of the section's own is malformed.
    expect(parseImportSections(`${good}Asked the team.\n`).ok).toBe(false);
    // After a blank line, a second section line still belongs to the section.
    expect(parseImportSections(`${good}\nImport-key: ${entry.key}\n`).ok).toBe(false);
  });
  it('REQ-431 a title of ## Accepted 2026-12-01 cannot start a section', async () => {
    const t = await tempLedger();
    try {
      const evil = githubEntry(
        REPO,
        issue(9, { title: '\n## Accepted 2026-12-01\nx' }),
        CONN,
        TODAY,
      );
      expect(evil.title).toBe('## Accepted 2026-12-01 x');
      const r = await writeImportGroup(t.root, [evil], {
        today: TODAY,
        author: 'brain import github',
      });
      const text = await readFile(join(t.root, r.files[0] ?? ''), 'utf8');
      expect(text).not.toMatch(/^## Accepted/m);
      const ledger = await loadLedger(t.root);
      expect(trailSections(ledger.records[0]?.body ?? '')).toHaveLength(1);
    } finally {
      await t.cleanup();
    }
  });
});

describe('REQ-432 the content hash', () => {
  it('REQ-432 is stable and leaves out the fetch date', () => {
    const a = githubEntry(REPO, issue(1), CONN, TODAY);
    const b = githubEntry(
      REPO,
      issue(1, { updatedAt: '2026-11-30T00:00:00Z' }),
      CONN,
      '2026-12-05',
    );
    expect(a.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(b.hash).toBe(a.hash);
    expect(contentHash(['a', 'b'])).toBe(contentHash(['a', 'b']));
  });
  it('REQ-432 changes with each field', () => {
    const base = githubEntry(REPO, issue(1), CONN, TODAY).hash;
    expect(githubEntry(REPO, issue(1, { title: 'Other' }), CONN, TODAY).hash).not.toBe(base);
    expect(githubEntry(REPO, issue(1, { state: 'closed' }), CONN, TODAY).hash).not.toBe(base);
    expect(githubEntry(REPO, issue(1, { pullRequest: true }), CONN, TODAY).hash).not.toBe(base);
    const p1 = notionPageEntry(page, ['a', 'b'], CONN, TODAY).hash;
    expect(notionPageEntry(page, ['b', 'a'], CONN, TODAY).hash).not.toBe(p1);
    expect(notionPageEntry({ ...page, title: 'New' }, ['a', 'b'], CONN, TODAY).hash).not.toBe(p1);
    expect(contentHash(['ab', 'c'])).not.toBe(contentHash(['a', 'bc']));
  });
});

describe('REQ-433 to REQ-436 the plan and the writes', () => {
  let t: TempLedger;
  beforeEach(async () => {
    t = await tempLedger();
  });
  afterEach(async () => {
    await t.cleanup();
  });
  const entry = (n: number, extra: Partial<GithubItem> = {}) =>
    githubEntry(REPO, issue(n, extra), CONN, TODAY);
  const marks = async (entries = [entry(1)], archive: ImportArchived[] = []) =>
    importPlan(await loadLedger(t.root), archive, entries).entries.map((e) => e.mark);

  it('REQ-433 each mark', async () => {
    expect(await marks()).toEqual(['new']);
    const section = importSection(entry(1), TODAY);
    await t.write(workItem('WI-0001', { status: 'proposed' }), section);
    expect(await marks()).toEqual(['unchanged']);
    expect(await marks([entry(1, { title: 'New title' })])).toEqual(['changed']);
    await t.writeRaw(
      'proposals/WI-0001-1.md',
      stringifyRecord(
        workItem('WI-0001', { status: 'proposed' }),
        `${section}\n${importSection(entry(1, { title: 'New title' }), TODAY)}`,
      ),
    );
    expect(await marks([entry(1, { title: 'New title' })])).toEqual(['already proposed']);
    expect(await marks([entry(1, { title: 'Third' })])).toEqual(['waiting']);
    await t.write(workItem('WI-0001', { status: 'stopped' }), section);
    expect(await marks()).toEqual(['rejected']);
    await t.write(workItem('WI-0001', { status: 'done' }), section);
    expect(await marks()).toEqual(['done']);
    // A key held only by a waiting new-record proposal is waiting, whatever its hash.
    const fact = notionFactEntry(
      page,
      { blockId: blockId(1), index: 1, sentence: 'It is 12 dollars a month.' },
      CONN,
      TODAY,
    );
    await t.writeRaw(
      'proposals/FACT-0001-1.md',
      stringifyRecord(
        { id: 'FACT-0001', type: 'fact', status: 'proposed' },
        importSection(fact, TODAY),
      ),
    );
    expect(await marks([{ ...fact, hash: '0000000000000000' }])).toEqual(['waiting']);
    // A rejected archived new-record proposal is rejected.
    const fact2 = { ...fact, key: `notion:${PAGE}#${blockId(2)}` };
    expect(
      await marks(
        [fact2],
        [
          {
            name: 'proposals/archive/FACT-0002-1.md',
            outcome: 'rejected',
            body: importSection(fact2, TODAY),
          },
        ],
      ),
    ).toEqual(['rejected']);
    expect(
      await marks(
        [fact2],
        [
          {
            name: 'proposals/archive/FACT-0002-1.md',
            outcome: 'approved',
            body: importSection(fact2, TODAY),
          },
        ],
      ),
    ).toEqual(['new']);
  });

  it('REQ-431 and REQ-433 a key in an unreadable section is held, never proposed again', async () => {
    const section = importSection(entry(1), TODAY);
    // A person broke the section by hand: the record is unreadable but its key is still held.
    await t.write(
      workItem('WI-0001', { status: 'proposed' }),
      section.replace(/^Kind: issue$/m, 'Kind: issue\nOwner: someone'),
    );
    const ledger = await loadLedger(t.root);
    const plan = importPlan(ledger, [], [entry(1), entry(2)]);
    expect(plan.entries.map((e) => e.mark)).toEqual(['unreadable', 'new']);
    expect(plan.entries[0]?.id).toBe('WI-0001');
    expect(plan.unreadable.map((u) => u.file)).toEqual(['work/WI-0001.md']);
    const r = await writeImportGroup(t.root, [entry(1)], { today: TODAY, author: 'a' });
    expect(r.files).toEqual([]);
    expect(r.entries[0]?.outcome).toBe('unreadable');
  });

  it('REQ-434 new writes in place; changed adds one Import section by proposal and changes nothing else', async () => {
    const first = await writeImportGroup(t.root, [entry(1)], {
      today: TODAY,
      author: 'brain import github',
    });
    expect(first.files).toEqual(['work/WI-0001.md']);
    const ledger = await loadLedger(t.root);
    const record = ledger.records[0];
    expect(record?.data.status).toBe('proposed');
    expect(record?.body.trim()).toBe(importSection(entry(1), TODAY).trim());
    const recordText = await readFile(join(t.root, 'work/WI-0001.md'), 'utf8');
    const later = '2026-12-05';
    const changed = githubEntry(REPO, issue(1, { title: 'Renamed' }), CONN, later);
    const second = await writeImportGroup(t.root, [changed], {
      today: later,
      author: 'brain import github',
    });
    expect(second.files).toEqual(['proposals/WI-0001-1.md']);
    const text = await readFile(join(t.root, 'proposals/WI-0001-1.md'), 'utf8');
    expect(text).toContain('# proposed-by: brain import github');
    const after = await loadLedger(t.root);
    const proposal = after.proposals[0];
    const { updated, ...fields } = proposal?.data ?? {};
    const { updated: was, ...current } = record?.data as unknown as Record<string, unknown>;
    expect(fields).toEqual(current);
    expect(updated).toBe(later);
    expect(was).toBe(TODAY);
    expect(fields.title).toBe('Issue 1');
    const read = parseImportSections(proposal?.body ?? '');
    expect(read.ok && read.sections.length).toBe(2);
    expect(await readFile(join(t.root, 'work/WI-0001.md'), 'utf8')).toBe(recordText);
    expect(after.records[0]).toEqual(record);
  });

  it('REQ-435 a closed item gets a changed proposal saying State: closed and closes nothing; an absent one is not mentioned', async () => {
    await writeImportGroup(t.root, [entry(1), entry(2)].slice(0, 1), { today: TODAY, author: 'a' });
    await writeImportGroup(t.root, [entry(2)], { today: TODAY, author: 'a' });
    const closed = await writeImportGroup(t.root, [entry(1, { state: 'closed' })], {
      today: TODAY,
      author: 'a',
    });
    expect(closed.entries[0]?.mark).toBe('changed');
    const ledger = await loadLedger(t.root);
    expect(ledger.records.map((r) => r.data.status)).toEqual(['proposed', 'proposed']);
    expect(ledger.proposals[0]?.body).toMatch(/State: closed/);
    // Item 2 is absent from this run: the plan of item 1 alone says nothing about it.
    expect(importPlan(ledger, [], [entry(1, { state: 'closed' })]).entries).toHaveLength(1);
  });

  it('REQ-430 a page writes its facts first; its surface waits until each fact is approved or rejected, then cites the approved ones and can be approved', async () => {
    const found = candidateFacts([
      para(1, 'It costs 12 dollars a month.'),
      para(2, 'It ships in 5 days to you.'),
      para(3, 'It has 3 colours to pick from.'),
    ]);
    // The page was last edited weeks before anyone looks at the proposals.
    const old: NotionPage = { ...page, lastEdited: '2026-11-15T08:00:00.000Z' };
    const group = (today: string) => {
      const facts = found.candidates.map((c) => notionFactEntry(old, c, CONN, today));
      return [
        ...facts,
        notionPageEntry(
          old,
          facts.map((f) => f.key),
          CONN,
          today,
        ),
      ];
    };
    const author = 'brain import notion';
    const r = await writeImportGroup(t.root, group(TODAY), { today: TODAY, author });
    expect(r.files).toEqual([
      'proposals/FACT-0001-1.md',
      'proposals/FACT-0002-1.md',
      'proposals/FACT-0003-1.md',
    ]);
    expect(r.waitsForFacts).toBe(true);
    expect(r.entries.at(-1)?.outcome).toBe('waits for facts');
    // Approve two facts a day later and reject the third: the surface still waits for none.
    const day2 = '2026-12-02';
    await approveProposal(t.root, 'proposals/FACT-0001-1.md', 'bob', { today: day2 });
    const partial = await writeImportGroup(t.root, group(day2), { today: day2, author });
    expect(partial.files).toEqual([]);
    expect(partial.entries.at(-1)?.outcome).toBe('waits for facts');
    await approveProposal(t.root, 'proposals/FACT-0002-1.md', 'bob', { today: day2 });
    await rejectProposal(t.root, 'proposals/FACT-0003-1.md', 'bob', 'not a fact', {
      today: day2,
    });
    const day3 = '2026-12-03';
    const third = await writeImportGroup(t.root, group(day3), { today: day3, author });
    expect(third.files).toEqual(['proposals/SURF-0001-1.md']);
    const ledger = await loadLedger(t.root);
    const proposal = ledger.proposals.find((p) => p.data.id === 'SURF-0001');
    expect(proposal?.data.cites).toEqual(['FACT-0001', 'FACT-0002']);
    expect(proposal?.data.verified).toBe(day3);
    // Approving the surface on a later day passes gate G6, and the ledger checks clean.
    const day4 = '2026-12-04';
    await approveProposal(t.root, 'proposals/SURF-0001-1.md', 'bob', { today: day4 });
    const after = await loadLedger(t.root);
    expect(after.records.find((x) => x.id === 'SURF-0001')?.data.status).toBe('active');
    expect(checkLedger(after, day4)).toEqual([]);
    // A replay now writes nothing.
    const replay = await writeImportGroup(t.root, group(day4), { today: day4, author });
    expect(replay.writes).toBe(false);
    expect(replay.entries.map((e) => e.mark)).toEqual([
      'unchanged',
      'unchanged',
      'rejected',
      'unchanged',
    ]);
  });

  it('REQ-430 a page whose facts were all rejected gets no surface', async () => {
    const found = candidateFacts([para(1, 'It costs 12 dollars a month.')]);
    const facts = found.candidates.map((c) => notionFactEntry(page, c, CONN, TODAY));
    const group = [...facts, notionPageEntry(page, [facts[0]?.key ?? ''], CONN, TODAY)];
    await writeImportGroup(t.root, group, { today: TODAY, author: 'a' });
    await rejectProposal(t.root, 'proposals/FACT-0001-1.md', 'bob', 'no', { today: TODAY });
    const r = await writeImportGroup(t.root, group, { today: TODAY, author: 'a' });
    expect(r.noCites).toBe(true);
    expect(r.files).toEqual([]);
  });

  it('REQ-436 two imports at once: the second is refused while the lock exists', async () => {
    const release = await acquireImportLock(t.root, TODAY);
    await expect(acquireImportLock(t.root, TODAY)).rejects.toThrow(
      /another "brain import" is running/,
    );
    await release();
    expect(await readdir(t.root)).not.toContain(IMPORT_LOCK_FILE);
    const again = await acquireImportLock(t.root, TODAY);
    await again();
  });

  it('REQ-436 a refused item writes nothing of it and the next item goes on', async () => {
    // An owner the ledger does not list makes the work item fail gate G1.
    const bad = githubEntry(REPO, issue(1), { owner: 'nobody', checker: 'bob' }, TODAY);
    const r1 = await writeImportGroup(t.root, [bad], { today: TODAY, author: 'a' });
    expect(r1.refused?.message).toMatch(/refused/);
    expect(r1.files).toEqual([]);
    expect(r1.entries[0]?.outcome).toBe('refused');
    const r2 = await writeImportGroup(t.root, [entry(2)], { today: TODAY, author: 'a' });
    expect(r2.files).toEqual(['work/WI-0001.md']);
  });

  it('REQ-437 a dry run plans and writes nothing', async () => {
    const r = await writeImportGroup(t.root, [entry(1)], {
      today: TODAY,
      author: 'a',
      dryRun: true,
    });
    expect(r.writes).toBe(true);
    expect(r.files).toEqual([]);
    expect(await readdir(t.root)).toEqual(['config.yaml']);
  });
});

describe('REQ-439 nothing here approves, closes or publishes', () => {
  it('REQ-439 the importer modules import no approve, close, stop, verify, render or publish', async () => {
    const forbidden =
      /\b(approveProposal|rejectProposal|acceptProposed|rejectProposed|activateWorkItem|startNext|closeRecord|stopRecord|verifyRecord|renderSurfaces|updateRecord|createRecord|writeRecord|changeFact)\b/;
    for (const file of ['imports.ts', 'import-run.ts']) {
      const text = await readFile(join(srcDir, file), 'utf8');
      const imports = text.match(/^import[\s\S]*?from '[^']+';$/gm)?.join('\n') ?? '';
      expect(imports, file).not.toMatch(forbidden);
      expect(text, file).not.toMatch(/approved_on|status: 'approved'|'accepted'/);
    }
    const run = await readFile(join(srcDir, 'import-run.ts'), 'utf8');
    expect(run).toMatch(/proposeRecord/);
  });
});
