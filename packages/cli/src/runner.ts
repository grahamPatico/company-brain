/**
 * `brain run` and `brain runs` (SPEC-0022, draft, REQ-395 to REQ-412): hand one step to an adapter
 * the person configured, in a worktree that is always removed, under a wall clock limit that is
 * enforced and a cost limit that is enforced only as far as the adapter reports cost.
 *
 * Git is called with argument lists through execFile and the adapter is started with spawn and no
 * shell. The runner holds no credential: it copies the values of the allowlisted variable names
 * into the child's environment and never inspects, prints, logs or stores them. It writes a Step
 * report or a Verification through the ledger's own functions and nothing else on a record. It
 * never pushes, fetches, merges, rebases, checks out in the main checkout or opens a pull request.
 */
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { StringDecoder } from 'node:string_decoder';
import {
  appendRun,
  COST_LINE_MAX,
  costFromLine,
  findRecord,
  GateError,
  isRunnable,
  loadLedger,
  oneLine,
  parseRunVerdict,
  parseStepReport,
  readRuns,
  reportStep,
  runBudget,
  runName,
  runNamesFor,
  RUNNER_NOTE,
  runStates,
  RUNS_FILE,
  RUN_OUT_MAX_BYTES,
  stepProof,
  taskBrief,
  todayIso,
  verifyBrief,
  verifyStep,
  WORKTREES_FOLDER,
  BRIEF_PLACEHOLDER,
  type RunBudget,
  type RunEndLine,
  type RunnerAdapter,
  type RunOutcome,
  type RunRole,
  type RunStartLine,
  type RunState,
} from '@company-brain/ledger';

/** How long a process group gets between SIGTERM and SIGKILL (REQ-400). */
export const RUN_KILL_GRACE_MS = 5000;

/** The variables every child gets when they are set ("Configuration"). */
export const BASE_ENV = ['PATH', 'HOME', 'USER', 'LANG', 'LC_ALL', 'TERM', 'TMPDIR'] as const;

/** The signals that interrupt a run (REQ-402). */
export const RUN_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
type RunSignal = (typeof RUN_SIGNALS)[number];

/** Where the runner listens for signals; `process` by default, injectable for tests. */
export interface SignalSource {
  on(event: RunSignal, listener: () => void): unknown;
  off(event: RunSignal, listener: () => void): unknown;
}

export interface RunnerIO {
  /** The directory the command runs in. */
  cwd: string;
  /** The ledger folder as the user gave it. */
  ledger: string;
  /** The runner's environment. Read only by `childEnv` and the `BRAIN_RUN_ID` check. */
  env: Record<string, string | undefined>;
  out: (text: string) => void;
  err: (text: string) => void;
  today?: string;
  graceMs?: number;
  platform?: string;
  signals?: SignalSource;
}

export interface RunOptions {
  adapter?: string;
  verify?: boolean;
  thenVerify?: boolean;
  at?: string;
  allowSameAdapter?: boolean;
  maxMinutes?: number;
  maxUsd?: number;
  showOutput?: boolean;
  json?: boolean;
}

export interface RunResult {
  exitCode: number;
  ends: RunEndLine[];
}

/** The exit code of an interrupted run (REQ-402, REQ-412). */
export const EXIT_INTERRUPTED = 130;

const MAX_BUFFER = 64 * 1024 * 1024;

function git(cwd: string, args: readonly string[]): Promise<string> {
  return new Promise((done, fail) => {
    execFile(
      'git',
      [...args],
      { cwd, maxBuffer: MAX_BUFFER, encoding: 'utf8', windowsHide: true },
      (error, stdout) => {
        if (error) fail(error instanceof Error ? error : new Error('git failed'));
        else done(stdout);
      },
    );
  });
}

async function gitOr(cwd: string, args: readonly string[]): Promise<string | undefined> {
  try {
    return await git(cwd, args);
  } catch {
    return undefined;
  }
}

/** True when a process with this id is running (EPERM means it is, under another user). */
export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is already gone.
  }
}

const pause = (ms: number): Promise<void> =>
  new Promise((done) => {
    setTimeout(done, ms);
  });

/**
 * The start time `ps` gives for a process, or undefined when it has none (REQ-411). It is stored
 * with the child's process id so the sweep kills only that process, not one that reused its id.
 */
function startTimeOf(pid: number): Promise<string | undefined> {
  return new Promise((done) => {
    execFile(
      '/bin/ps',
      ['-o', 'lstart=', '-p', String(pid)],
      { encoding: 'utf8', windowsHide: true, env: { LC_ALL: 'C' } },
      (error, stdout) => {
        const text = error ? '' : stdout.trim();
        done(text.length > 0 ? text : undefined);
      },
    );
  });
}

/** The ledger folder's files and a hash of each, apart from runs.jsonl (REQ-404). */
async function ledgerPrint(root: string): Promise<Map<string, string>> {
  const print = new Map<string, string>();
  const walk = async (dir: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const path = join(dir, entry.name);
      const name = relative(root, path);
      if (entry.isDirectory()) await walk(path);
      else if (name !== RUNS_FILE) {
        const hash = createHash('sha256');
        hash.update(entry.isFile() ? await readFile(path) : `not a file: ${entry.name}`);
        print.set(name, hash.digest('hex'));
      }
    }
  };
  await walk(root);
  return print;
}

/** The files that differ between two ledger prints. */
function changedFiles(before: Map<string, string>, after: Map<string, string>): string[] {
  const names = new Set([...before.keys(), ...after.keys()]);
  return [...names].filter((n) => before.get(n) !== after.get(n)).sort();
}

/** All local branch names. */
async function headsOf(top: string): Promise<Set<string>> {
  const list =
    (await gitOr(top, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/'])) ?? '';
  return new Set(list.split('\n').filter((b) => b.length > 0));
}

/** SIGTERM to the whole group, then SIGKILL once the grace is over (REQ-400). */
async function terminateGroup(pid: number, graceMs: number): Promise<void> {
  if (!groupAlive(pid)) return;
  signalGroup(pid, 'SIGTERM');
  const until = performance.now() + graceMs;
  while (performance.now() < until && groupAlive(pid)) await pause(Math.min(25, graceMs));
  if (groupAlive(pid)) signalGroup(pid, 'SIGKILL');
  const hard = performance.now() + 2000;
  while (performance.now() < hard && groupAlive(pid)) await pause(10);
}

/**
 * The child's environment (REQ-398): the base list, the adapter's names and the three
 * `BRAIN_RUN_` variables, nothing else. A value is copied by name and never inspected. Names that
 * are not set are skipped and returned, so the output can name them (the names only).
 */
export function childEnv(
  env: Record<string, string | undefined>,
  names: readonly string[],
  own: { id: string; step: string; out: string },
): { env: Record<string, string>; unset: string[] } {
  const copy: Record<string, string> = {};
  const unset: string[] = [];
  for (const name of [...BASE_ENV, ...names]) {
    const value = env[name];
    if (value === undefined) {
      if (names.includes(name)) unset.push(name);
    } else copy[name] = value;
  }
  copy.BRAIN_RUN_ID = own.id;
  copy.BRAIN_RUN_STEP = own.step;
  copy.BRAIN_RUN_OUT = own.out;
  return { env: copy, unset: [...new Set(unset)] };
}

/** An orphan (REQ-410): a run with no end line whose runner is gone, or an ended run's folder. */
export interface Orphan {
  run: string;
  state: RunState;
  /** Folders under .worktrees/ that belong to it. */
  folders: string[];
  reason: 'runner gone' | 'folder left';
}

export interface Survey {
  states: RunState[];
  live: RunState[];
  orphans: Orphan[];
  /** Folders under .worktrees/ that no start line names: not the runner's, left alone. */
  foreign: string[];
}

/** Read the run record and the .worktrees/ folder and sort runs into live, orphan and foreign. */
async function survey(root: string, top: string | undefined): Promise<Survey> {
  const states = runStates(await readRuns(root));
  const byId = new Map(states.map((s) => [s.run, s]));
  const live: RunState[] = [];
  const orphans = new Map<string, Orphan>();
  for (const state of states) {
    if (state.start === undefined || state.end !== undefined) continue;
    if (pidAlive(state.start.pid)) live.push(state);
    else orphans.set(state.run, { run: state.run, state, folders: [], reason: 'runner gone' });
  }
  const foreign: string[] = [];
  if (top !== undefined) {
    let names: string[] = [];
    try {
      names = (await readdir(join(top, WORKTREES_FOLDER), { withFileTypes: true }))
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort();
    } catch {
      names = [];
    }
    for (const name of names) {
      const id = /^run-(.+?)(?:\.io)?$/.exec(name)?.[1];
      const state = id === undefined ? undefined : byId.get(id);
      if (id === undefined || state?.start === undefined) {
        foreign.push(name);
        continue;
      }
      if (state.end === undefined && pidAlive(state.start.pid)) continue;
      const orphan = orphans.get(id) ?? { run: id, state, folders: [], reason: 'folder left' };
      orphan.folders.push(name);
      orphans.set(id, orphan);
    }
  }
  return { states, live, orphans: [...orphans.values()], foreign };
}

async function topOf(root: string): Promise<string | undefined> {
  return (await gitOr(root, ['rev-parse', '--show-toplevel']))?.trim();
}

/** What cleanup did (REQ-402, REQ-403). */
interface Cleaned {
  snapshot: boolean;
  commit: string | null;
  cleanup: 'removed' | 'failed';
  lost: string[];
  /** What cleanup did about branches the adapter switched to or made (REQ-402). */
  notes: string[];
}

/** What this run made, so cleanup removes only that (REQ-402); the sweep owns all of it. */
export interface Owned {
  tree: boolean;
  io: boolean;
  branch: boolean;
}

const OWNS_ALL: Owned = { tree: true, io: true, branch: true };

/**
 * The one cleanup routine (REQ-402): commit leftover work as one snapshot commit (a worker only),
 * keep the run's branch on the worktree's last commit even when the adapter moved off it, remove
 * the worktree, delete the handoff folder, prune, delete a branch the adapter made and left checked
 * out in the worktree, delete the run's branch when it has no commit. It touches only what this
 * run made (`owned`). Then check the worktree is really gone (REQ-403).
 */
async function cleanUp(
  top: string,
  id: string,
  role: RunRole,
  branch: string | null,
  base: string,
  outcome: RunOutcome,
  owned: Owned = OWNS_ALL,
  before?: Set<string>,
): Promise<Cleaned> {
  const names = runNamesFor(id);
  const tree = join(top, names.worktree);
  let snapshot = false;
  const lost: string[] = [];
  const notes: string[] = [];
  const stray: string[] = [];
  if (owned.tree && existsSync(tree)) {
    const headRef = (await gitOr(tree, ['symbolic-ref', '-q', 'HEAD']))?.trim();
    const onBranch = headRef?.startsWith('refs/heads/')
      ? headRef.slice('refs/heads/'.length)
      : undefined;
    if (onBranch !== undefined && onBranch !== branch && before !== undefined) {
      if (!before.has(onBranch)) stray.push(onBranch);
    }
    if (role === 'worker') {
      const status = (await gitOr(tree, ['status', '--porcelain'])) ?? '';
      const files = status
        .split('\n')
        .filter((l) => l.trim().length > 0)
        .map((l) => l.slice(3));
      if (files.length > 0) {
        try {
          await git(tree, ['add', '-A']);
          await git(tree, [
            'commit',
            '--no-verify',
            '-q',
            '-m',
            `brain run ${id}: uncommitted work at exit (${outcome})`,
          ]);
          snapshot = true;
        } catch {
          lost.push(...files);
        }
      }
      // The adapter may have switched branch, detached HEAD or deleted the run's branch: the
      // run's branch is moved to the worktree's last commit, so the work stays on it.
      const tip = (
        await gitOr(tree, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
      )?.trim();
      if (owned.branch && branch !== null && tip !== undefined && tip.length > 0) {
        const runTip = (
          await gitOr(top, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])
        )?.trim();
        if (onBranch !== branch || runTip !== tip) {
          const moved = await gitOr(top, ['update-ref', `refs/heads/${branch}`, tip]);
          notes.push(
            moved === undefined
              ? `the adapter left ${branch} and the runner could not move it to ${tip}`
              : `the adapter left ${branch} (HEAD was ${onBranch ?? 'detached'}); ${branch} was moved to its last commit ${tip}`,
          );
        }
      }
    }
    await gitOr(top, ['worktree', 'remove', '--force', tree]);
    // A removal git gave up on part way leaves a folder git no longer knows; it is this run's own
    // folder, so the runner removes what is left of it.
    if (existsSync(tree)) await rm(tree, { recursive: true, force: true }).catch(() => undefined);
  }
  if (owned.io) {
    await rm(join(top, names.io), { recursive: true, force: true }).catch(() => undefined);
  }
  await gitOr(top, ['worktree', 'prune']);
  // A branch the adapter made during the run and left checked out in the worktree is its own; a
  // worker's commits on it are on the run's branch now, and a verifier's changes are discarded.
  for (const name of stray) {
    const deleted = await gitOr(top, ['branch', '-D', name]);
    notes.push(
      deleted === undefined
        ? `the adapter made branch ${name}, which could not be deleted`
        : `deleted branch ${name}, which the adapter made`,
    );
  }
  if (before !== undefined) {
    const made = [...(await headsOf(top))].filter((b) => !before.has(b) && b !== branch);
    if (made.length > 0) {
      notes.push(`branches made during the run, left for a person: ${made.join(', ')}`);
    }
  }
  let commit: string | null = null;
  if (branch !== null && owned.branch) {
    const tip = (await gitOr(top, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]))
      ?.trim()
      .toString();
    if (tip !== undefined && tip.length > 0) {
      if (tip === base) await gitOr(top, ['branch', '-D', branch]);
      else commit = tip;
    }
  }
  const listed = (await gitOr(top, ['worktree', 'list', '--porcelain'])) ?? '';
  const named = listed.split('\n').some((l) => l === `worktree ${tree}`);
  const gone = !owned.tree || (!existsSync(tree) && !named);
  return { snapshot, commit, cleanup: gone ? 'removed' : 'failed', lost, notes };
}

/** What a run asked for, after every refusal check of REQ-395 passed. */
interface Prepared {
  root: string;
  top: string;
  step: string;
  role: RunRole;
  adapter: RunnerAdapter;
  budget: RunBudget;
  base: string;
  brief: string;
  sameAdapter: boolean;
  dirty: boolean;
}

function refuse(message: string): never {
  throw new GateError(`${message}; nothing was run or written`);
}

async function prepare(
  io: RunnerIO,
  role: RunRole,
  id: string,
  opts: RunOptions,
): Promise<Prepared> {
  const root = resolve(io.cwd, io.ledger);
  const ledger = await loadLedger(root);
  const runner = ledger.config?.runner;
  if (runner === undefined) {
    refuse(
      `brain run is off: ${ledger.config === undefined ? 'config.yaml did not load (run brain check)' : 'config.yaml has no runner key'}. A person turns it on by adding a runner key that names adapters (docs/guide/runner.md)`,
    );
  }
  if ((io.platform ?? process.platform) === 'win32') refuse('brain run does not run on Windows');
  if (io.env.BRAIN_RUN_ID !== undefined) refuse('BRAIN_RUN_ID is set: a run does not start a run');
  const top = await topOf(root);
  if (top === undefined) refuse(`the ledger ${io.ledger} is not inside a git work tree`);
  const ignored = await gitOr(top, ['check-ignore', '-q', `${WORKTREES_FOLDER}/run-probe`]);
  if (ignored === undefined) {
    refuse(
      `${WORKTREES_FOLDER}/ is not ignored by git in this repository; add the line "${WORKTREES_FOLDER}/" to .gitignore`,
    );
  }
  const record = findRecord(ledger, id);
  if (record === undefined) refuse(`${id} not found`);
  if (!isRunnable(ledger, record) || record.data.type !== 'work_item') {
    refuse(
      `${id} is not a step; a step is a work item under a project with a done_test (or, in checker mode, a work item with checker proof and a done_test)`,
    );
  }
  const item = record.data;
  if (item.status !== 'active') refuse(`${id} is ${item.status}; brain run takes an active step`);
  const proof = stepProof(record.body);
  if (role === 'worker' && proof.waiting) {
    refuse(
      `${id} has a Step report with no Verification after it; check it first with "brain run ${id} --verify"`,
    );
  }
  if (role === 'verifier' && !proof.waiting) {
    refuse(`${id} has no Step report waiting for a Verification; a verifier run checks one`);
  }
  const found = await survey(root, top);
  const live = found.live.find((s) => s.start?.step === id);
  if (live !== undefined) refuse(`run ${live.run} for ${id} is still running`);
  if (found.orphans.length > 0) {
    refuse(
      `an orphan run exists (${found.orphans.map((o) => o.run).join(', ')}); remove it with "brain runs --sweep"`,
    );
  }
  const name = opts.adapter ?? (role === 'worker' ? runner.worker : (runner.verifier ?? undefined));
  if (name === undefined) {
    refuse('config.yaml names no runner.verifier; name one or pass --adapter');
  }
  const adapter = runner.adapters.find((a) => a.name === name);
  if (adapter === undefined) refuse(`no adapter named ${oneLine(name)} in config.yaml`);
  const workerRuns = found.states.filter((s) => s.start?.step === id && s.start.role === 'worker');
  const lastWorker = workerRuns.at(-1);
  let sameAdapter = false;
  if (role === 'verifier' && lastWorker?.start?.adapter === adapter.name) {
    if (opts.allowSameAdapter !== true) {
      refuse(
        `adapter ${adapter.name} ran the worker for ${id}, so it may not verify it; use another adapter (a person may pass --allow-same-adapter, which is labelled)`,
      );
    }
    sameAdapter = true;
  }
  const budget = runBudget(item, ledger.config, {
    ...(opts.maxMinutes !== undefined ? { maxMinutes: opts.maxMinutes } : {}),
    ...(opts.maxUsd !== undefined ? { maxUsd: opts.maxUsd } : {}),
  });
  let base: string | undefined;
  if (role === 'verifier' && opts.at !== undefined) {
    if (opts.at.length === 0 || opts.at.startsWith('-')) refuse('--at must be a git ref');
    base = (await gitOr(top, ['rev-parse', '--verify', '--quiet', `${opts.at}^{commit}`]))?.trim();
    if (base === undefined || base.length === 0) {
      refuse(`--at ${oneLine(opts.at)} is not a commit git knows`);
    }
  } else if (role === 'verifier' && typeof lastWorker?.end?.commit === 'string') {
    base = lastWorker.end.commit;
  } else {
    base = (await gitOr(top, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']))?.trim();
    if (base === undefined || base.length === 0) refuse('the main checkout has no commit yet');
  }
  const dirty = ((await gitOr(top, ['status', '--porcelain'])) ?? '').trim().length > 0;
  const today = io.today ?? todayIso();
  const brief = `${role === 'worker' ? taskBrief(ledger, id, today) : verifyBrief(ledger, id, today)}\n${RUNNER_NOTE}\n`;
  return { root, top, step: id, role, adapter, budget, base, brief, sameAdapter, dirty };
}

/** What happened to the child. */
interface ChildResult {
  exit: number | null;
  signal: string | null;
  cost: number | undefined;
  stopped?: 'timeout' | 'over_cost' | 'interrupted';
  spawnFailed: boolean;
  wallSeconds: number;
}

interface Supervisor {
  stop: (reason: 'timeout' | 'over_cost' | 'interrupted') => void;
}

/** Start the adapter with no shell in its own process group and watch its limits (REQ-397). */
function supervise(
  adapter: RunnerAdapter,
  cwd: string,
  env: Record<string, string>,
  brief: { stdin?: string; file?: string },
  budget: RunBudget,
  graceMs: number,
  show: ((text: string) => void) | undefined,
  pidFile: string,
  onStart: (s: Supervisor) => void,
): Promise<ChildResult> {
  const [program = '', ...rest] = adapter.command.map((arg) =>
    brief.file !== undefined ? arg.replace(BRIEF_PLACEHOLDER, brief.file) : arg,
  );
  return new Promise((done) => {
    const started = performance.now();
    let stopped: ChildResult['stopped'];
    let cost: number | undefined;
    let terminating: Promise<void> | undefined;
    let finished = false;
    const child = spawn(program, rest, {
      cwd,
      env,
      shell: false,
      detached: true,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const pid = child.pid;
    const stop = (reason: 'timeout' | 'over_cost' | 'interrupted'): void => {
      if (stopped !== undefined || pid === undefined) return;
      stopped = reason;
      terminating = terminateGroup(pid, graceMs);
    };
    onStart({ stop });
    const timer = setTimeout(() => {
      stop('timeout');
    }, budget.max_wall_clock_minutes * 60_000);
    // The process id goes with its start time, so the sweep can tell it from a reused id.
    if (pid !== undefined) {
      void startTimeOf(pid)
        .then((time) => writeFile(pidFile, `${String(pid)}\n${time ?? ''}\n`))
        .catch(() => undefined);
    }
    const onLine = (line: string): void => {
      const reported = costFromLine(line.endsWith('\r') ? line.slice(0, -1) : line);
      if (reported !== undefined && (cost === undefined || reported > cost)) cost = reported;
      if (cost !== undefined && cost > budget.max_cost_usd) stop('over_cost');
    };
    // Lines are split by hand so a line with no newline cannot grow without bound: past
    // COST_LINE_MAX characters it is dropped up to the next newline (REQ-389, REQ-399).
    const decoder = new StringDecoder('utf8');
    let pending = '';
    let dropping = false;
    const take = (text: string): void => {
      let rest = text;
      let at = rest.indexOf('\n');
      while (at >= 0) {
        if (!dropping) onLine(pending + rest.slice(0, at));
        pending = '';
        dropping = false;
        rest = rest.slice(at + 1);
        at = rest.indexOf('\n');
      }
      if (dropping) return;
      pending += rest;
      if (pending.length > COST_LINE_MAX) {
        pending = '';
        dropping = true;
      }
    };
    child.stdout.on('data', (chunk: Buffer) => {
      if (show) show(chunk.toString('utf8'));
      take(decoder.write(chunk));
    });
    child.stdout.on('end', () => {
      take(decoder.end());
      if (!dropping && pending.length > 0) onLine(pending);
      pending = '';
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (show) show(chunk.toString('utf8'));
    });
    const closed = new Promise<void>((resolveClosed) => {
      child.stdout.on('close', () => {
        resolveClosed();
      });
    });
    // The brief goes on standard input, which is then closed; with a brief file it is closed empty.
    child.stdin.on('error', () => undefined);
    child.stdin.end(brief.stdin ?? '');
    const finish = async (exit: number | null, signal: string | null, failed: boolean) => {
      if (finished) return;
      finished = true;
      const wallSeconds = (performance.now() - started) / 1000;
      clearTimeout(timer);
      // Whatever the child left in its group goes too, so nothing outlives the worktree.
      if (pid !== undefined && groupAlive(pid)) await terminateGroup(pid, graceMs);
      if (terminating !== undefined) await terminating;
      // Wait for the output to close, at most the grace; the timer is cleared so it does not keep
      // the process alive after the run.
      let waited: NodeJS.Timeout | undefined;
      await Promise.race([
        closed,
        new Promise<void>((resolveWait) => {
          waited = setTimeout(resolveWait, Math.max(200, graceMs));
        }),
      ]);
      clearTimeout(waited);
      child.stdout.destroy();
      child.stderr.destroy();
      done({
        exit,
        signal,
        cost,
        ...(stopped !== undefined ? { stopped } : {}),
        spawnFailed: failed,
        wallSeconds: Math.round(wallSeconds * 1000) / 1000,
      });
    };
    child.on('error', () => {
      void finish(null, null, true);
    });
    child.on('exit', (code, signal) => {
      void finish(code, signal, false);
    });
  });
}

/**
 * Claim the run id by making its handoff folder (REQ-392, REQ-395). The folder is made without
 * `recursive`, so of two runners that picked the same id one gets EEXIST and is refused. A runner
 * that sees a lower id of the same step claimed beside its own yields to it, so two runs of one
 * step that start at the same moment never both go on. A refused claim is removed.
 */
async function claim(top: string, step: string, name: { id: string; n: number; io: string }) {
  try {
    await mkdir(join(top, WORKTREES_FOLDER), { recursive: true });
    await mkdir(join(top, name.io));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST' && existsSync(join(top, name.io))) {
      refuse(`another run of ${step} claimed ${name.id} at the same moment`);
    }
    refuse(
      `the handoff folder ${name.io} could not be made: ${oneLine(error instanceof Error ? error.message : String(error))}`,
    );
  }
  // Plain string checks, not a pattern built from the step id (REQ-392).
  const head = `run-${step}-`;
  const lower = (await readdir(join(top, WORKTREES_FOLDER))).filter((f) => {
    if (!f.startsWith(head) || !f.endsWith('.io')) return false;
    const n = f.slice(head.length, -'.io'.length);
    return /^\d+$/.test(n) && Number(n) < name.n;
  });
  if (lower.length > 0) {
    await rmdir(join(top, name.io)).catch(() => undefined);
    refuse(
      `${lower.map((f) => `${WORKTREES_FOLDER}/${oneLine(f)}`).join(', ')} holds another claim for ${step} (a run starting now, or a folder left by hand, which a person removes)`,
    );
  }
}

/** Why a worker's worktree is no longer on its run branch, or undefined when it is (REQ-404). */
async function leftBranch(tree: string, branch: string): Promise<string | undefined> {
  if (!existsSync(tree)) return 'the run worktree is gone';
  const head = (await gitOr(tree, ['symbolic-ref', '-q', 'HEAD']))?.trim();
  if (head !== `refs/heads/${branch}`) {
    return `the adapter left ${branch} (HEAD is ${head === undefined || head.length === 0 ? 'detached' : oneLine(head.replace(/^refs\/heads\//, ''))})`;
  }
  const tip = await gitOr(tree, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
  if (tip === undefined || tip.trim().length === 0) return `the adapter deleted ${branch}`;
  return undefined;
}

/** One worker or verifier run, from the start line to the end line. */
async function oneRun(
  io: RunnerIO,
  role: RunRole,
  id: string,
  opts: RunOptions,
): Promise<RunEndLine> {
  const p = await prepare(io, role, id, opts);
  const say = (text: string): void => {
    io.err(`${text}\n`);
  };
  if (p.dirty) {
    say(
      'note: the main checkout has uncommitted changes; they are not in the run worktree, which is cut from the last commit',
    );
  }
  const graceMs = io.graceMs ?? RUN_KILL_GRACE_MS;
  const signals = io.signals ?? process;
  const flags = { interrupted: false };
  let current: Supervisor | undefined;
  const onSignal = (): void => {
    if (flags.interrupted) return;
    flags.interrupted = true;
    current?.stop('interrupted');
  };
  const runs = await readRuns(p.root);
  const branchList =
    (await gitOr(p.top, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/brain-run/'])) ??
    '';
  let folders: string[] = [];
  try {
    folders = await readdir(join(p.top, WORKTREES_FOLDER));
  } catch {
    folders = [];
  }
  const name = runName(id, {
    runs,
    branches: branchList.split('\n').filter((b) => b.length > 0),
    worktrees: folders,
  });
  await claim(p.top, id, name);
  const owned: Owned = { tree: false, io: true, branch: false };
  const branch = role === 'worker' ? name.branch : null;
  const startIso = new Date().toISOString();
  const startLine: RunStartLine = {
    v: 1,
    event: 'start',
    run: name.id,
    role,
    step: id,
    adapter: p.adapter.name,
    start: startIso,
    branch,
    base: p.base,
    budget: p.budget,
    pid: process.pid,
  };
  // Handlers go on before the worktree is made and come off after the end line.
  for (const signal of RUN_SIGNALS) signals.on(signal, onSignal);
  let child: ChildResult | undefined;
  let outcome: RunOutcome;
  let report: 'written' | 'none' = 'none';
  let verdict: 'pass' | 'fail' | 'none' = 'none';
  let problem: string | undefined;
  let heads: Set<string> | undefined;
  try {
    await appendRun(p.root, startLine);
    const tree = join(p.top, name.worktree);
    const handoff = join(p.top, name.io);
    heads = await headsOf(p.top);
    // A branch git makes before a failed worktree add is this run's too; one that already
    // existed is not.
    owned.branch = role === 'worker' && !heads.has(name.branch);
    await git(
      p.top,
      role === 'worker'
        ? ['worktree', 'add', '-q', '-b', name.branch, tree, p.base]
        : ['worktree', 'add', '-q', '--detach', tree, p.base],
    );
    owned.tree = true;
    const outFile = join(handoff, 'out.md');
    const made = childEnv(io.env, p.adapter.env ?? [], { id: name.id, step: id, out: outFile });
    for (const unset of made.unset)
      say(`note: ${unset} is not set, so the adapter does not get it`);
    let briefFile: string | undefined;
    if (p.adapter.brief === 'file') {
      briefFile = join(handoff, 'brief.md');
      await writeFile(briefFile, p.brief, 'utf8');
    }
    const printBefore = await ledgerPrint(p.root);
    if (!flags.interrupted) {
      child = await supervise(
        p.adapter,
        tree,
        made.env,
        briefFile !== undefined ? { file: briefFile } : { stdin: p.brief },
        p.budget,
        graceMs,
        opts.showOutput === true ? io.err : undefined,
        join(handoff, 'pid'),
        (s) => {
          current = s;
          if (flags.interrupted) s.stop('interrupted');
        },
      );
    }
    current = undefined;
    // Status was checked before the spawn; the adapter must not have changed the ledger since.
    const changed = changedFiles(printBefore, await ledgerPrint(p.root));
    const left = role === 'worker' ? await leftBranch(tree, name.branch) : undefined;
    if (flags.interrupted) outcome = 'interrupted';
    else if (child?.stopped !== undefined) outcome = child.stopped;
    else if (child === undefined || child.spawnFailed || child.exit !== 0 || child.signal !== null)
      outcome = 'failed';
    else if (changed.length > 0) {
      outcome = 'failed';
      problem = `ledger files changed during the run, so nothing was written to a record: ${changed.map((f) => oneLine(f)).join(', ')}. Any commit stays on the run's branch for a person`;
    } else if (left !== undefined) {
      outcome = 'failed';
      problem = `${left}, so nothing was written to a record. The runner keeps the work on ${name.branch}`;
    } else {
      let text: string | undefined;
      const size = (await stat(outFile).catch(() => undefined))?.size;
      if (size !== undefined && size > RUN_OUT_MAX_BYTES) {
        problem = `the BRAIN_RUN_OUT file is ${String(size)} bytes, over the ${String(RUN_OUT_MAX_BYTES)} byte limit, so it was not read`;
      } else {
        try {
          text = await readFile(outFile, 'utf8');
        } catch {
          text = undefined;
        }
      }
      if (role === 'worker') {
        outcome = 'no_report';
        if (text !== undefined) {
          try {
            await reportStep(
              p.root,
              id,
              parseStepReport(text),
              io.today ? { today: io.today } : {},
            );
            report = 'written';
            outcome = 'ok';
          } catch (error) {
            if (!(error instanceof GateError)) throw error;
            problem = `the Step report was not written: ${error.message}`;
          }
        }
      } else {
        outcome = 'no_verdict';
        const read = text === undefined ? undefined : parseRunVerdict(text);
        if (read !== undefined) {
          const by = `${p.adapter.name} (brain run ${name.id})${p.sameAdapter ? ', same adapter as the worker' : ''}`;
          try {
            await verifyStep(
              p.root,
              id,
              read.verdict,
              by,
              read.evidence,
              io.today ? { today: io.today } : {},
            );
            verdict = read.verdict;
            outcome = 'ok';
          } catch (error) {
            if (!(error instanceof GateError)) throw error;
            problem = `the Verification was not written: ${error.message}`;
          }
        }
      }
    }
    if (flags.interrupted) outcome = 'interrupted';
  } catch (error) {
    outcome = flags.interrupted ? 'interrupted' : 'failed';
    problem = `the runner stopped on an error: ${oneLine(error instanceof Error ? error.message : String(error))}`;
  }
  const cleaned = await cleanUp(p.top, name.id, role, branch, p.base, outcome, owned, heads);
  const cost = child?.cost;
  const end: RunEndLine = {
    v: 1,
    event: 'end',
    run: name.id,
    role,
    step: id,
    adapter: p.adapter.name,
    start: startIso,
    branch,
    base: p.base,
    end: new Date().toISOString(),
    wall_seconds: child?.wallSeconds ?? 0,
    exit: child?.exit ?? null,
    signal: child?.signal ?? null,
    cost_usd: cost ?? null,
    cost: cost === undefined ? 'unknown' : 'reported',
    outcome,
    commit: cleaned.commit,
    snapshot: cleaned.snapshot,
    ...(role === 'worker' ? { report } : { verdict }),
    cleanup: cleaned.cleanup,
  };
  try {
    await appendRun(p.root, end);
  } finally {
    for (const signal of RUN_SIGNALS) signals.off(signal, onSignal);
  }
  if (problem !== undefined) say(problem);
  for (const note of cleaned.notes) say(note);
  if (cleaned.lost.length > 0) {
    say(
      `the snapshot commit failed, so the uncommitted work was lost: ${cleaned.lost.map((f) => oneLine(f)).join(', ')}`,
    );
  }
  if (opts.json === true) io.out(`${JSON.stringify(end)}\n`);
  else io.out(summary(end, p, name.worktree));
  return end;
}

function summary(end: RunEndLine, p: Prepared, tree: string): string {
  const lines = [
    `Run ${end.run} (${end.role}, adapter ${end.adapter}) for ${end.step}: ${end.outcome} after ${String(end.wall_seconds)} s, exit ${end.exit === null ? 'none' : String(end.exit)}${end.signal !== null ? `, signal ${end.signal}` : ''}.`,
  ];
  if (end.cost === 'unknown') {
    lines.push('cost unknown: the adapter reported none, so max_cost_usd was not enforced');
  } else {
    lines.push(
      `cost ${String(end.cost_usd)} USD as the adapter reported it (limit ${String(p.budget.max_cost_usd)} USD)`,
    );
  }
  if (end.outcome === 'over_cost') {
    lines.push(
      "Stopped at the first cost report past the limit: the money was already spent, and the number is only as true as the adapter's own report.",
    );
  }
  if (end.outcome === 'timeout') {
    lines.push(
      `Stopped at the wall clock limit of ${String(p.budget.max_wall_clock_minutes)} minute(s); the whole process group was killed.`,
    );
  }
  if (end.report === 'written') {
    lines.push(`Added a Step report to ${end.step}; a verifier checks it next.`);
  } else if (end.role === 'worker') lines.push('No Step report was written.');
  if (end.verdict === 'pass' || end.verdict === 'fail') {
    lines.push(`Added a Verification (${end.verdict}) to ${end.step}; a person closes the step.`);
  } else if (end.role === 'verifier') lines.push('No Verification was written.');
  if (end.commit !== null && end.branch !== null) {
    lines.push(
      `Branch ${end.branch} holds commit ${end.commit}${end.snapshot ? ' (with a snapshot commit of leftover work)' : ''}. The runner pushes nothing: a person runs "brain guard --base ${end.base}" before merging, then pushes and opens the pull request.`,
    );
  }
  if (end.cleanup === 'failed') {
    lines.push(
      `Cleanup failed: ${tree} could not be removed. Run "brain runs --sweep" to remove it.`,
    );
  }
  return `${lines.join('\n')}\n`;
}

/** `brain run` (REQ-412): one run, or a worker then a verifier with --then-verify (REQ-409). */
export async function brainRun(io: RunnerIO, id: string, opts: RunOptions): Promise<RunResult> {
  const code = (end: RunEndLine): number =>
    end.outcome === 'interrupted'
      ? EXIT_INTERRUPTED
      : end.outcome === 'ok' && end.cleanup === 'removed'
        ? 0
        : 1;
  if (opts.thenVerify === true) await checkThenVerify(io, opts);
  const first = await oneRun(io, opts.verify === true ? 'verifier' : 'worker', id, opts);
  if (opts.thenVerify !== true) return { exitCode: code(first), ends: [first] };
  if (first.outcome !== 'ok') {
    io.err(`The verifier was not started: the worker run ended ${first.outcome}.\n`);
    return { exitCode: code(first), ends: [first] };
  }
  io.err(
    'Starting the verifier as a second run. Each run has the full budget, so the two together may spend up to twice the limits.\n',
  );
  const second = await oneRun(io, 'verifier', id, {
    ...opts,
    adapter: undefined,
    allowSameAdapter: false,
  });
  return { exitCode: Math.max(code(first), code(second)), ends: [first, second] };
}

/**
 * Kill an orphan's child process group (REQ-411), only when the process id in the pid file still
 * names the process the runner started: its start time must match the one stored beside the id,
 * and must not be before the run began. Otherwise nothing is killed and a note says why.
 */
async function killOrphanChild(
  pidFile: string,
  runStart: string,
  graceMs: number,
): Promise<string | undefined> {
  let text: string;
  try {
    text = await readFile(pidFile, 'utf8');
  } catch {
    return undefined;
  }
  const [first = '', stored = ''] = text.split('\n').map((l) => l.trim());
  const pid = /^\d+$/.test(first) ? Number(first) : NaN;
  if (!Number.isSafeInteger(pid) || pid <= 1 || !pidAlive(pid)) return undefined;
  const now = await startTimeOf(pid);
  const started = Date.parse(stored);
  const began = Date.parse(runStart);
  if (
    stored.length === 0 ||
    now !== stored ||
    !Number.isFinite(started) ||
    (Number.isFinite(began) && started < began - 1000)
  ) {
    return `process ${String(pid)} is not the run's child (pid reused, or the pid file was changed), not killed`;
  }
  await terminateGroup(pid, graceMs);
  return `killed the process group of ${String(pid)}`;
}

/**
 * Before a worker of --then-verify spends anything, check that a verifier can follow it (REQ-409):
 * config.yaml names a listed verifier adapter that differs from the worker's.
 */
async function checkThenVerify(io: RunnerIO, opts: RunOptions): Promise<void> {
  const ledger = await loadLedger(resolve(io.cwd, io.ledger));
  const runner = ledger.config?.runner;
  if (runner === undefined) return;
  const worker = opts.adapter ?? runner.worker;
  const verifier = runner.verifier;
  if (verifier === undefined) {
    refuse('--then-verify needs a runner.verifier in config.yaml, and it names none');
  }
  if (!runner.adapters.some((a) => a.name === verifier)) {
    refuse(`no adapter named ${oneLine(verifier)} in config.yaml for runner.verifier`);
  }
  if (verifier === worker) {
    refuse(
      `--then-verify would verify with ${oneLine(worker)}, the adapter of the worker; name a different runner.verifier`,
    );
  }
}

export interface RunsOptions {
  json?: boolean;
  sweep?: boolean;
  dryRun?: boolean;
}

/** `brain runs` (REQ-410) and `brain runs --sweep` (REQ-411). */
export async function brainRuns(io: RunnerIO, opts: RunsOptions): Promise<number> {
  const root = resolve(io.cwd, io.ledger);
  const top = await topOf(root);
  const found = await survey(root, top);
  const ended = found.states.flatMap((s) => (s.end ? [s.end] : [])).slice(-20);
  if (opts.sweep !== true) {
    if (opts.json === true) {
      io.out(
        `${JSON.stringify(
          {
            runs: ended,
            live: found.live.map((s) => s.start),
            orphans: found.orphans.map((o) => ({
              run: o.run,
              reason: o.reason,
              folders: o.folders,
            })),
            foreign: found.foreign,
          },
          null,
          2,
        )}\n`,
      );
      return 0;
    }
    const lines = [`Runs in ${io.ledger} (last ${String(ended.length)})`];
    if (ended.length === 0) lines.push('  none');
    for (const e of ended) {
      lines.push(
        `  ${e.run.padEnd(14)} ${e.role.padEnd(8)} ${e.adapter.padEnd(12)} ${e.outcome.padEnd(11)} ${String(e.wall_seconds).padStart(8)} s  ${e.cost === 'reported' ? `${String(e.cost_usd)} USD` : 'cost unknown'}`,
      );
    }
    lines.push(`Live (${String(found.live.length)})`);
    for (const s of found.live)
      lines.push(`  ${s.run} (${s.start?.role ?? '?'}, adapter ${s.start?.adapter ?? '?'})`);
    lines.push(`Orphans (${String(found.orphans.length)})`);
    for (const o of found.orphans) {
      lines.push(
        `  ${o.run}: ${o.reason}${o.folders.length > 0 ? ` (${o.folders.join(', ')})` : ''}`,
      );
    }
    if (found.orphans.length > 0) lines.push('Remove them with "brain runs --sweep".');
    for (const f of found.foreign) {
      lines.push(`  not the runner's: ${WORKTREES_FOLDER}/${oneLine(f)} (left alone)`);
    }
    io.out(`${lines.join('\n')}\n`);
    return 0;
  }
  if (top === undefined)
    throw new GateError(`the ledger ${io.ledger} is not inside a git work tree`);
  const graceMs = io.graceMs ?? RUN_KILL_GRACE_MS;
  const lines: string[] = [];
  if (found.orphans.length === 0) lines.push('No orphan runs.');
  let failed = false;
  for (const o of found.orphans) {
    const start = o.state.start;
    if (start === undefined) continue;
    const names = runNamesFor(o.run);
    const branch = start.branch;
    const plan = `${o.run}: kill its process group if it still runs, remove ${names.worktree} and ${names.io}, prune, delete ${branch ?? 'no branch'} if it has no commit${o.state.end === undefined ? ', append an end line with outcome crashed' : ''}`;
    if (opts.dryRun === true) {
      lines.push(`would sweep ${plan}`);
      continue;
    }
    const killNote = await killOrphanChild(join(top, names.io, 'pid'), start.start, graceMs);
    const cleaned = await cleanUp(top, o.run, start.role, branch, start.base, 'crashed');
    if (o.state.end === undefined) {
      const now = new Date();
      const wall = Math.max(0, (now.getTime() - Date.parse(start.start)) / 1000);
      await appendRun(root, {
        v: 1,
        event: 'end',
        run: o.run,
        role: start.role,
        step: start.step,
        adapter: start.adapter,
        start: start.start,
        branch,
        base: start.base,
        end: now.toISOString(),
        wall_seconds: Number.isFinite(wall) ? Math.round(wall * 1000) / 1000 : 0,
        exit: null,
        signal: null,
        cost_usd: null,
        cost: 'unknown',
        outcome: 'crashed',
        commit: cleaned.commit,
        snapshot: cleaned.snapshot,
        ...(start.role === 'worker' ? { report: 'none' as const } : { verdict: 'none' as const }),
        cleanup: cleaned.cleanup,
      });
    }
    if (cleaned.cleanup === 'failed') failed = true;
    if (killNote !== undefined) lines.push(`${o.run}: ${killNote}`);
    for (const note of cleaned.notes) lines.push(`${o.run}: ${note}`);
    lines.push(
      `swept ${o.run}: cleanup ${cleaned.cleanup}${cleaned.commit !== null ? `, branch ${branch ?? '?'} kept at ${cleaned.commit}` : ''}${cleaned.lost.length > 0 ? `; uncommitted work lost: ${cleaned.lost.map((f) => oneLine(f)).join(', ')}` : ''}`,
    );
  }
  for (const f of found.foreign) {
    lines.push(`not the runner's: ${WORKTREES_FOLDER}/${oneLine(f)} (left alone)`);
  }
  if (opts.dryRun === true) lines.push('Dry run: nothing changed.');
  if (opts.json === true) {
    io.out(`${JSON.stringify({ dryRun: opts.dryRun === true, lines }, null, 2)}\n`);
  } else io.out(`${lines.join('\n')}\n`);
  return failed ? 1 : 0;
}
