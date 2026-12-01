import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXIT, run, type RunContext } from '../src/index.js';

const demo = fileURLToPath(new URL('../../../examples/demo/ledger', import.meta.url));
let cwd: string;

interface Result {
  code: number;
  stdout: string;
  stderr: string;
  asked: string[];
}

async function brain(
  argv: string[],
  terminal: Partial<Pick<RunContext, 'isTTY' | 'ask'>> = { isTTY: false },
): Promise<Result> {
  let stdout = '';
  let stderr = '';
  const asked: string[] = [];
  const ask = terminal.ask;
  const code = await run(['--today', '2026-11-30', '--ledger', 'ledger', ...argv], {
    cwd,
    env: {},
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    ...(terminal.isTTY !== undefined ? { isTTY: terminal.isTTY } : {}),
    ...(ask
      ? {
          ask: (q: string) => {
            asked.push(q);
            return ask(q);
          },
        }
      : {}),
  });
  return { code, stdout, stderr, asked };
}

/** A terminal where the person types `answer`. */
const typing = (answer: string): Pick<RunContext, 'isTTY' | 'ask'> => ({
  isTTY: true,
  ask: () => Promise.resolve(answer),
});

const read = (file: string): Promise<string> => readFile(join(cwd, 'ledger', file), 'utf8');

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'brain-inbox-'));
  await cp(demo, join(cwd, 'ledger'), { recursive: true });
});
afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

describe('brain proposals, proposal, approve and reject (SPEC-0015)', () => {
  it('REQ-239 lists waiting proposals with author, age and a count, and writes nothing', async () => {
    const before = await read('proposals/FACT-0001-1.md');
    const result = await brain(['proposals']);
    expect(result.code).toBe(EXIT.ok);
    expect(result.stdout).toContain('FACT-0002-1');
    expect(result.stdout).toMatch(
      /FACT-0001-1\s+FACT-0001\s+change\s+says it is from support agent/,
    );
    expect(result.stdout).toContain('3 waiting.');
    expect(result.stdout.indexOf('FACT-0002-1')).toBeLessThan(result.stdout.indexOf('WI-0011-1'));
    expect(await read('proposals/FACT-0001-1.md')).toBe(before);
    const json = JSON.parse((await brain(['proposals', '--json', '--in-place'])).stdout) as {
      proposals: { name: string; kind: string }[];
      inPlace: unknown[];
    };
    expect(json.proposals.map((p) => p.kind)).toEqual(['new', 'change', 'change']);
    expect(json.inPlace).toEqual([]);
  });

  it('REQ-239 says so when nothing is waiting', async () => {
    await rm(join(cwd, 'ledger/proposals'), { recursive: true });
    const result = await brain(['proposals', '--in-place']);
    expect(result.code).toBe(EXIT.ok);
    expect(result.stdout).toContain('No proposals waiting');
    expect(result.stdout).toContain('0 waiting.');
    expect(result.stdout).toContain('0 proposed in place.');
  });

  it('REQ-239 marks a stale proposal with the word STALE', async () => {
    const result = await brain(['proposals'], {});
    expect(result.stdout).not.toContain('STALE');
    // WI-0011 was proposed on 2026-11-30; a later edit of the record makes it stale.
    const text = await read('work/WI-0011.md');
    await writeFile(
      join(cwd, 'ledger/work/WI-0011.md'),
      text.replace('updated: 2026-11-28', 'updated: 2026-12-01'),
    );
    expect((await brain(['proposals'])).stdout).toMatch(/WI-0011-1.*STALE/);
  });

  it('REQ-240 prints the diff for each name form and refuses paths outside proposals/', async () => {
    for (const name of ['FACT-0001-1', 'FACT-0001-1.md', 'proposals/FACT-0001-1.md']) {
      const result = await brain(['proposal', name]);
      expect(result.code).toBe(EXIT.ok);
      expect(result.stdout).toContain('target:  FACT-0001 (change, fact)');
      expect(result.stdout).toContain('author:  says it is from support agent');
      expect(result.stdout).toContain('~ title: Winter lights ship within 5 business days');
      expect(result.stdout).toContain('-> Winter lights ship within 3 business days');
    }
    const step = await brain(['proposal', 'WI-0011-1']);
    expect(step.stdout).toContain('adds section: Step report 2026-11-30');
    expect(step.stdout).not.toContain('Body diff');
    expect((await brain(['proposal', 'WI-0011-1', '--body'])).stdout).toContain(
      '+ ## Step report 2026-11-30',
    );
    for (const bad of ['../config.yaml', 'proposals/../work/WI-0001', '/etc/hosts']) {
      const refused = await brain(['proposal', bad]);
      expect(refused.code).toBe(EXIT.refused);
      expect(refused.stderr).toContain('is not a proposal in proposals/');
    }
  });

  it('REQ-241 refuses to approve or reject when standard input is not a terminal', async () => {
    const approve = await brain(['approve', 'FACT-0002-1', '--as', 'sam']);
    expect(approve.code).toBe(EXIT.refused);
    expect(approve.stderr).toContain('not a terminal');
    const reject = await brain(['reject', 'FACT-0002-1', '--reason', 'no', '--as', 'sam']);
    expect(reject.code).toBe(EXIT.refused);
    expect(existsSync(join(cwd, 'ledger/proposals/FACT-0002-1.md'))).toBe(true);
    expect(existsSync(join(cwd, 'ledger/facts/FACT-0002.md'))).toBe(false);
  });

  it('REQ-241 needs the person to type the target id; anything else cancels', async () => {
    const wrong = await brain(['approve', 'FACT-0002-1', '--as', 'sam'], typing('yes'));
    expect(wrong.asked).toEqual(['Type FACT-0002 to approve it (anything else cancels): ']);
    expect(wrong.code).toBe(EXIT.refused);
    expect(wrong.stderr).toContain('cancelled; nothing changed');
    expect(existsSync(join(cwd, 'ledger/facts/FACT-0002.md'))).toBe(false);
  });

  it('REQ-241 closing the prompt cancels cleanly and changes nothing', async () => {
    const closed = await brain(['approve', 'FACT-0002-1', '--as', 'sam'], {
      isTTY: true,
      ask: () => Promise.reject(new Error('Aborted with Ctrl+D')),
    });
    expect(closed.code).toBe(EXIT.refused);
    expect(closed.stderr).toContain('cancelled; nothing changed');
    expect(existsSync(join(cwd, 'ledger/facts/FACT-0002.md'))).toBe(false);
  });

  it('REQ-241 approves after confirmation: writes the record and archives the proposal', async () => {
    const result = await brain(['approve', 'FACT-0002-1', '--as', 'sam'], typing('FACT-0002'));
    expect(result.stderr).toBe('');
    expect(result.code).toBe(EXIT.ok);
    expect(result.stdout).toContain('+ title: The wide mount fits cargo bike bars up to 35 mm');
    expect(result.stdout).toContain(
      'Approved: wrote facts/FACT-0002.md. Archived the proposal at proposals/archive/FACT-0002-1.md.',
    );
    expect(await read('facts/FACT-0002.md')).toContain('status: current');
    expect(await read('proposals/archive/FACT-0002-1.md')).toContain(
      '# outcome: approved\n# by: sam\n# on: 2026-11-30\n',
    );
    expect((await brain(['check'])).code).toBe(EXIT.ok);
  });

  it('REQ-241 rejects after confirmation with a reason and changes no record', async () => {
    const fact = await read('facts/FACT-0001.md');
    const missing = await brain(['reject', 'FACT-0001-1', '--as', 'maya'], typing('FACT-0001'));
    expect(missing.code).toBe(EXIT.usage);
    const result = await brain(
      ['reject', 'FACT-0001-1', '--reason', 'Not signed yet', '--as', 'maya'],
      typing('FACT-0001'),
    );
    expect(result.code).toBe(EXIT.ok);
    expect(result.stdout).toContain('Rejected: no record changed.');
    expect(await read('facts/FACT-0001.md')).toBe(fact);
    expect(await read('proposals/archive/FACT-0001-1.md')).toContain('# reason: Not signed yet');
  });

  it('REQ-241 exits 1 with the gate named when a gate refuses, and refuses a non-owner', async () => {
    const text = await read('proposals/WI-0011-1.md');
    // Making the owner its own checker on a standard risk step fails G1 one owner.
    await writeFile(
      join(cwd, 'ledger/proposals/WI-0011-1.md'),
      text.replace('checker: sam', 'checker: maya'),
    );
    const result = await brain(['approve', 'WI-0011-1', '--as', 'sam'], typing('WI-0011'));
    expect(result.code).toBe(EXIT.refused);
    expect(result.stderr).toContain('Refused: refused to approve proposals/WI-0011-1.md');
    expect(result.stderr).toContain('[G1 one owner]');
    expect(existsSync(join(cwd, 'ledger/proposals/WI-0011-1.md'))).toBe(true);
    const nobody = await brain(['approve', 'WI-0011-1', '--as', 'nobody'], typing('WI-0011'));
    expect(nobody.code).toBe(EXIT.usage);
  });

  it('REQ-241 asks before approving a stale proposal only with --stale-ok', async () => {
    const text = await read('work/WI-0011.md');
    await writeFile(
      join(cwd, 'ledger/work/WI-0011.md'),
      text.replace('updated: 2026-11-28', 'updated: 2026-12-01'),
    );
    const plain = await brain(['approve', 'WI-0011-1', '--as', 'sam'], typing('WI-0011'));
    expect(plain.stdout).toContain('STALE');
    expect(plain.code).toBe(EXIT.refused);
    expect(plain.stderr).toContain('--stale-ok');
    const ok = await brain(
      ['approve', 'WI-0011-1', '--as', 'sam', '--stale-ok'],
      typing('WI-0011'),
    );
    expect(ok.code).toBe(EXIT.ok);
  });
});
