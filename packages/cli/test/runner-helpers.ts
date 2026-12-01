// Shared set-up for the SPEC-0022 runner tests (REQ-415): a temporary git repository outside the
// working tree with its own identity, no remote, no global or system git config, a ledger with
// owners ana and ben, a project WI-0001 with an active step WI-0002, and a runner key whose
// adapters all run the fake adapter script through the Node binary with a mode argument.
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify } from 'yaml';
import { stringifyRecord, type RunEndLine, type RunLine } from '@company-brain/ledger';
import { run } from '../src/index.js';
import type { SignalSource } from '../src/runner.js';

export const TODAY = '2026-12-01';
export const FAKE = fileURLToPath(new URL('./fixtures/runner/fake-adapter.mjs', import.meta.url));
export const GRACE_MS = 200;
/** Sentinel values for the environment test: plain words, never credentials (REQ-415). */
export const SENTINEL_ALLOWED = 'sentinelalpha';
export const SENTINEL_OTHER = 'sentinelbeta';

const dates = { created: '2026-11-20', updated: '2026-11-20' };

/** The modes of the fake adapter, as adapter name, mode and extra arguments. */
const ADAPTERS: [string, string, string[]?, 'file'?][] = [
  ['worker-ok', 'ok'],
  ['worker-hang', 'hang'],
  ['worker-spend', 'spend'],
  ['worker-crash', 'crash'],
  ['worker-silent', 'silent'],
  ['worker-env', 'env'],
  ['worker-args', 'args', ['two words', '$(echo injected)', ';touch injected', '`id`']],
  ['worker-noisy', 'noisy'],
  ['worker-noreport', 'noreport'],
  ['worker-lock', 'lock'],
  ['worker-indexlock', 'indexlock'],
  ['worker-auto', 'auto'],
  ['worker-file', 'ok', ['--brief', '{brief}'], 'file'],
  ['worker-missing', 'ok'],
  ['worker-longline', 'longline'],
  ['worker-tamper', 'tamper'],
  ['worker-bigreport', 'bigreport'],
  ['worker-switch', 'switch'],
  ['checker-switch', 'verify-switch'],
  ['checker-b', 'verify-pass'],
  ['checker-fail', 'verify-fail'],
  ['checker-none', 'verify-none'],
  ['checker-hang', 'verify-hang'],
];

export interface Repo {
  dir: string;
  repo: string;
  ledger: string;
  home: string;
  pids: string;
  signals: EventEmitter;
  /** The environment the runner is given: what Node and git need, plus two sentinels. */
  env: Record<string, string | undefined>;
  git: (...args: string[]) => string;
  brain: (...argv: string[]) => Promise<Result>;
  /** Start `brain` without waiting for it. */
  start: (...argv: string[]) => { done: Promise<Result> };
  stepText: () => string;
  writeStep: (text: string) => Promise<void>;
  runs: () => RunLine[];
  runsText: () => string;
  lastEnd: () => RunEndLine;
  cleanup: () => Promise<void>;
}

export interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

export function adapterList(pids: string): Record<string, unknown>[] {
  // The tamper mode edits the main checkout's copy of the step, beside the pids file.
  const stepFile = join(dirname(pids), 'repo/ledger/work/WI-0002.md');
  return ADAPTERS.map(([name, mode, extra = [], brief]) => ({
    name,
    command: [
      process.execPath,
      FAKE,
      mode,
      '--pids',
      pids,
      ...(mode === 'tamper' ? ['--step-file', stepFile] : []),
      ...extra,
    ],
    brief: brief ?? 'stdin',
    env: [
      'GIT_CONFIG_GLOBAL',
      'GIT_CONFIG_NOSYSTEM',
      'FAKE_ALLOWED',
      ...(name === 'worker-env' || name === 'worker-missing' ? ['FAKE_MISSING'] : []),
    ],
  }));
}

export function configText(
  pids: string,
  runner = true,
  extra: Record<string, unknown> = {},
): string {
  return stringify({
    owners: [
      { handle: 'ana', wip_cap: 3 },
      { handle: 'ben', wip_cap: 3 },
    ],
    default_wip_cap: 3,
    ...(runner
      ? {
          runner: {
            adapters: adapterList(pids),
            worker: 'worker-ok',
            verifier: 'checker-b',
            ...extra,
          },
        }
      : {}),
  });
}

export function stepRecord(extra: Record<string, unknown> = {}, body = ''): string {
  return stringifyRecord(
    {
      id: 'WI-0002',
      type: 'work_item',
      title: 'Write the page',
      owner: 'ana',
      status: 'active',
      kind: 'task',
      parent: 'WI-0001',
      step: 1,
      spec: 'SPEC-0001',
      next_action: 'run it',
      due: '2026-12-20',
      risk_class: 'standard',
      checker: 'ben',
      done_test: 'run `node check.mjs` and see it pass',
      estimate_minutes: 30,
      budget: { max_wall_clock_minutes: 0.05, max_cost_usd: 1 },
      ...dates,
      ...extra,
    },
    body,
  );
}

let globalConfig: string | undefined;

/** Point git at an empty global config and no system config for this test process. */
export async function isolateGit(): Promise<void> {
  if (globalConfig !== undefined) return;
  const dir = await mkdtemp(join(tmpdir(), 'brain-run-git-'));
  globalConfig = join(dir, 'gitconfig');
  await writeFile(globalConfig, '');
  process.env.GIT_CONFIG_GLOBAL = globalConfig;
  process.env.GIT_CONFIG_NOSYSTEM = '1';
}

export async function makeRepo(options: { runner?: boolean } = {}): Promise<Repo> {
  await isolateGit();
  const dir = await mkdtemp(join(tmpdir(), 'brain-run-'));
  const repo = join(dir, 'repo');
  const home = join(dir, 'home');
  const pids = join(dir, 'pids.txt');
  await mkdir(home, { recursive: true });
  await mkdir(repo, { recursive: true });
  const git = (...args: string[]): string =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test Person');
  git('config', 'user.email', 'nobody');
  git('config', 'commit.gpgsign', 'false');
  const put = async (file: string, text: string): Promise<void> => {
    await mkdir(dirname(join(repo, file)), { recursive: true });
    await writeFile(join(repo, file), text);
  };
  await put('.gitignore', '.worktrees/\n');
  await put('ledger/config.yaml', configText(pids, options.runner ?? true));
  await put(
    'ledger/specs/SPEC-0001.md',
    stringifyRecord(
      {
        id: 'SPEC-0001',
        type: 'spec',
        title: 'The page',
        owner: 'ana',
        status: 'approved',
        work_item: 'WI-0001',
        in_order_to: 'have a page',
        done_test: 'the page exists',
        ...dates,
      },
      '',
    ),
  );
  await put(
    'ledger/work/WI-0001.md',
    stringifyRecord(
      {
        id: 'WI-0001',
        type: 'work_item',
        title: 'The page project',
        owner: 'ana',
        status: 'active',
        kind: 'project',
        spec: 'SPEC-0001',
        next_action: 'run the steps',
        due: '2026-12-31',
        risk_class: 'standard',
        checker: 'ben',
        exit: 'the page is live',
        review_date: '2026-12-31',
        ...dates,
      },
      '',
    ),
  );
  await put('ledger/work/WI-0002.md', stepRecord());
  git('add', '-A');
  git('commit', '-q', '--no-verify', '-m', 'start');

  const signals = new EventEmitter();
  const env: Record<string, string | undefined> = {
    PATH: process.env.PATH,
    HOME: home,
    GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL,
    GIT_CONFIG_NOSYSTEM: '1',
    FAKE_ALLOWED: SENTINEL_ALLOWED,
    FAKE_OTHER: SENTINEL_OTHER,
  };
  const start = (...argv: string[]) => {
    let stdout = '';
    let stderr = '';
    const done = run(['--today', TODAY, '--ledger', 'ledger', ...argv], {
      cwd: repo,
      env,
      stdout: (t) => (stdout += t),
      stderr: (t) => (stderr += t),
      runner: { graceMs: GRACE_MS, signals: signals as unknown as SignalSource },
    }).then((code) => ({ code, stdout, stderr }));
    return { done };
  };
  const stepPath = join(repo, 'ledger/work/WI-0002.md');
  const runsPath = join(repo, 'ledger/runs.jsonl');
  const runsText = (): string => (existsSync(runsPath) ? readFileSync(runsPath, 'utf8') : '');
  const runs = (): RunLine[] =>
    runsText()
      .split('\n')
      .filter((l) => l.trim().length > 0)
      .map((l) => JSON.parse(l) as RunLine);
  return {
    dir,
    repo,
    ledger: join(repo, 'ledger'),
    home,
    pids,
    signals,
    env,
    git,
    brain: (...argv) => start(...argv).done,
    start,
    stepText: () => readFileSync(stepPath, 'utf8'),
    writeStep: (text) => writeFile(stepPath, text),
    runs,
    runsText,
    lastEnd: () => {
      const end = runs()
        .filter((r): r is RunEndLine => r.event === 'end')
        .at(-1);
      if (end === undefined) throw new Error('no end line');
      return end;
    },
    cleanup: async () => {
      // A locked folder from the cleanup failure test must be writable before it is removed.
      try {
        execFileSync('chmod', ['-R', 'u+w', dir]);
      } catch {
        // Nothing to unlock.
      }
      await rm(dir, { recursive: true, force: true });
    },
  };
}

/** True when a process with this id is running. */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The start time `ps` gives for a process, as the runner stores it beside the pid. */
export function startTime(pid: number): string {
  return execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], {
    encoding: 'utf8',
    env: { LC_ALL: 'C' },
  }).trim();
}

/** The pids the fake adapter wrote on its last hang run: [child, grandchild]. */
export function lastPids(r: Repo): number[] {
  const lines = readFileSync(r.pids, 'utf8').trim().split('\n');
  return (lines.at(-1) ?? '').split(' ').map(Number);
}

/** A fingerprint of everything a run might touch: ledger files, worktrees, branches, folders. */
export function fingerprint(r: Repo): string {
  const hash = createHash('sha256');
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else hash.update(`${path}\n`).update(readFileSync(path));
    }
  };
  walk(r.ledger);
  hash.update(r.git('worktree', 'list', '--porcelain'));
  hash.update(r.git('branch', '--list'));
  hash.update(String(existsSync(join(r.repo, '.worktrees'))));
  return hash.digest('hex');
}

/** The checks the done test makes after every step. */
export async function expectClean(
  r: Repo,
  expect: (value: unknown, message?: string) => { toEqual: (v: unknown) => void },
  runId?: string,
): Promise<void> {
  const tree = join(r.repo, '.worktrees');
  expect(existsSync(tree) ? readdirSync(tree) : [], 'folders under .worktrees').toEqual([]);
  const listed = r
    .git('worktree', 'list', '--porcelain')
    .split('\n')
    .filter((l) => l.startsWith('worktree '));
  expect(listed.length, 'git worktree list').toEqual(1);
  const list = await r.brain('runs', '--json');
  expect((JSON.parse(list.stdout) as { orphans: unknown[] }).orphans, 'orphans').toEqual([]);
  if (runId !== undefined) {
    const events = r
      .runs()
      .filter((l) => l.run === runId)
      .map((l) => l.event);
    expect(events, `run lines of ${runId}`).toEqual(['start', 'end']);
  }
}

export async function readText(path: string): Promise<string> {
  return readFile(path, 'utf8');
}
