// The checker mode test of SPEC-0018 (REQ-302), plus the CLI side of REQ-292 and REQ-294.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { stringify } from 'yaml';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stringifyRecord } from '@company-brain/ledger';
import { EXIT, run } from '../src/index.js';

const TODAY = '2026-11-30';
const PASS = 'node -e "process.exit(0)"';
const FAIL = 'node -e "process.exit(3)"';
const dates = { created: '2026-11-20', updated: '2026-11-20' };

let cwd: string;
let root: string;

async function brain(
  env: Record<string, string>,
  ...argv: string[]
): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = '';
  let stderr = '';
  const code = await run(['--today', TODAY, ...argv], {
    cwd,
    env,
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
  });
  return { code, stdout, stderr };
}

async function put(file: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), text);
}

async function config(owners = ['ana'], decision = 'DEC-0001'): Promise<void> {
  await put(
    'config.yaml',
    stringify({
      owners: owners.map((handle) => ({ handle, wip_cap: 3 })),
      default_wip_cap: 3,
      checker_mode: { decision },
    }),
  );
}

async function decision(extra: Record<string, unknown> = {}): Promise<void> {
  const data: Record<string, unknown> = {
    id: 'DEC-0001',
    type: 'decision',
    title: 'Checker mode for a team of one',
    owner: 'ana',
    status: 'accepted',
    decided_by: 'ana',
    date: '2026-11-20',
    gate_change: 'checker_mode',
    ...dates,
    ...extra,
  };
  const defined = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
  await put('decisions/DEC-0001.md', stringifyRecord(defined, 'Proof stands in.'));
}

function task(id: string, extra: Record<string, unknown> = {}): string {
  return stringifyRecord(
    {
      id,
      type: 'work_item',
      title: `Task ${id}`,
      owner: 'ana',
      status: 'active',
      kind: 'task',
      spec: 'SPEC-0001',
      next_action: 'finish it',
      due: '2026-12-10',
      risk_class: 'standard',
      checker: 'proof',
      done_test: `Run \`${PASS}\` and see exit code 0; \`${FAIL}\` is the failing twin`,
      ...dates,
      ...extra,
    },
    '',
  );
}

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'brain-proof-'));
  root = join(cwd, 'ledger');
  await config();
  await decision();
  await put(
    'specs/SPEC-0001.md',
    stringifyRecord(
      {
        id: 'SPEC-0001',
        type: 'spec',
        title: 'The task',
        owner: 'ana',
        status: 'approved',
        work_item: 'WI-0001',
        in_order_to: 'finish',
        done_test: 'the task is done',
        ...dates,
      },
      '',
    ),
  );
  await put('work/WI-0001.md', task('WI-0001'));
});
afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

describe('checker mode end to end (REQ-302)', () => {
  it('REQ-302 REQ-289 REQ-290 REQ-292 REQ-293 REQ-294 a one-person ledger closes a standard item on command proof', async () => {
    const env = {};
    const check = async (): ReturnType<typeof brain> => brain(env, 'check');

    // 1. With an accepted decision that carries gate_change, brain check passes.
    let result = await check();
    expect(result.stderr).toBe('');
    expect(result.code).toBe(EXIT.ok);

    // 2. A proposed decision, a decision with no gate_change, or three owners: config and G1.
    const refusedBy = async (arrange: () => Promise<void>): Promise<void> => {
      await arrange();
      const r = await check();
      expect(r.code).toBe(EXIT.refused);
      expect(r.stderr).toMatch(/^\[config\] config\.yaml: .*checker mode is off$/m);
      expect(r.stderr).toMatch(
        /^\[G1 one owner\] WI-0001 \(work\/WI-0001\.md\): checker proof is not listed .*\(checker mode is off\)$/m,
      );
      await config();
      await decision();
    };
    await refusedBy(() => decision({ status: 'proposed' }));
    await refusedBy(() => decision({ gate_change: undefined }));
    await refusedBy(() => config(['ana', 'ben', 'cat']));

    // 3. An outward item with checker proof fails G1 even with the mode on.
    await put('work/WI-0002.md', task('WI-0002', { risk_class: 'outward', status: 'proposed' }));
    result = await check();
    expect(result.code).toBe(EXIT.refused);
    expect(result.stderr).toMatch(/\[G1 one owner\] WI-0002 .*outward needs a second named person/);
    await rm(join(root, 'work/WI-0002.md'));

    // 4. brain close is refused with no Verification.
    result = await brain(env, 'close', 'WI-0001');
    expect(result.code).toBe(EXIT.refused);
    expect(result.stderr).toMatch(/its checker is proof and it has no Verification/);

    // 5. A command the done test does not name is refused, and nothing runs or is written.
    const before = await readFile(join(root, 'work/WI-0001.md'), 'utf8');
    result = await brain(env, 'step-verify', 'WI-0001', '--run', 'node -e "process.exit(0)" ');
    expect(result.code).toBe(EXIT.refused);
    expect(result.stderr).toMatch(/does not name that command word for word/);
    expect(await readFile(join(root, 'work/WI-0001.md'), 'utf8')).toBe(before);

    // 6. The right command writes a passing Verification by command (local).
    result = await brain(env, 'step-verify', 'WI-0001', '--run', PASS);
    expect(result.stderr).toBe('');
    expect(result.code).toBe(EXIT.ok);
    expect(result.stdout).toMatch(/exit code 0\) and added a Verification \(pass\) to WI-0001/);
    const text = await readFile(join(root, 'work/WI-0001.md'), 'utf8');
    expect(text).toContain(
      `## Verification ${TODAY}\n\nVerdict: pass\nVerified by: command (local)`,
    );
    expect(text).toContain(`Command: \`${PASS}\``);
    expect(text).toContain('Exit code: 0');
    expect(text).toContain('status: active');

    // 7. brain close now succeeds; a person runs it.
    result = await brain(env, 'close', 'WI-0001');
    expect(result.stderr).toBe('');
    expect(result.stdout).toMatch(/^Closed WI-0001 .*status done/);
    expect((await check()).code).toBe(EXIT.ok);

    // 8. The review lists it under "Closed on proof, no second person"; the digest marks it.
    result = await brain(env, 'review', '--as', 'ana');
    expect(result.code).toBe(EXIT.ok);
    const review = await readFile(join(root, 'reviews/REV-0001.md'), 'utf8');
    const six = review.split('## 6. ')[1]?.split('\n## ')[0] ?? '';
    expect(six).toContain(
      'Checker mode is on (DEC-0001): proof stands in for a second person on standard-risk work.',
    );
    expect(six).toMatch(
      /Closed on proof, no second person:\n\n- WI-0001 Task WI-0001 \(owner ana, command proof, verified by command \(local\) on 2026-11-30\)/,
    );
    result = await brain(env, 'digest');
    expect(result.stdout).toMatch(
      /WI-0001 Task WI-0001 \(done, owner ana, 2026-11-30\), closed on proof \(command \(local\)\)/,
    );
    const json = JSON.parse((await brain(env, 'digest', '--json')).stdout) as {
      closed: { id: string; proof?: unknown }[];
    };
    expect(json.closed.find((c) => c.id === 'WI-0001')?.proof).toEqual({
      kind: 'command',
      by: 'command (local)',
      date: TODAY,
    });
  });
});

describe('brain step-verify --run (REQ-292)', () => {
  it('REQ-292 a failing command writes fail, labelled command (ci) when CI is true', async () => {
    const result = await brain({ CI: 'true' }, 'step-verify', 'WI-0001', '--run', FAIL);
    expect(result.code).toBe(EXIT.ok);
    expect(result.stdout).toMatch(/exit code 3\) and added a Verification \(fail\)/);
    const text = await readFile(join(root, 'work/WI-0001.md'), 'utf8');
    expect(text).toContain('Verdict: fail\nVerified by: command (ci)');
    expect(text).toContain('Exit code: 3');
  });

  it('REQ-292 --run is not allowed with --verdict or --by', async () => {
    for (const extra of [
      ['--verdict', 'pass'],
      ['--by', 'me'],
    ]) {
      const result = await brain({}, 'step-verify', 'WI-0001', '--run', PASS, ...extra);
      expect(result.code).toBe(EXIT.usage);
    }
    expect((await brain({}, 'step-verify', 'WI-0001')).code).toBe(EXIT.usage);
  });
});
