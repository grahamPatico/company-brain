/**
 * `brain guard` (SPEC-0018, draft, REQ-297 to REQ-299): read the ledger folder at two git refs and
 * judge every guarded change. It only reads. Git is called with argument lists through execFile,
 * never through a shell; nothing from a record, a config file or a commit message is run; nothing
 * is checked out or written. The judging is the pure `guardChange` and `guardVerdict`.
 */
import { execFile } from 'node:child_process';
import { isAbsolute, posix, sep } from 'node:path';
import {
  guardPeople,
  guardRange,
  guardVerdict,
  oneLine,
  type JudgedFinding,
} from '@company-brain/ledger';

/** A usage problem: no git repository, an unknown ref or a ref that looks like an option. */
export class GuardUsageError extends Error {
  override name = 'GuardUsageError';
}

/** What `brain guard --json` prints (REQ-298). Adding a key is allowed; renaming one is not. */
export interface GuardReport {
  base: string;
  head: string;
  ledger: string;
  actor?: string;
  findings: JudgedFinding[];
  failed: boolean;
}

export interface GuardOptions {
  /** The directory git runs in. */
  cwd: string;
  /** The ledger folder as the user gave it, relative to `cwd` or absolute. */
  ledger: string;
  base: string;
  head: string;
  actor?: string;
}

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

/** Resolve a ref to a commit id, or throw a usage error (REQ-297). */
async function commitOf(cwd: string, ref: string, flag: string): Promise<string> {
  if (ref.length === 0 || ref.startsWith('-')) {
    throw new GuardUsageError(`${flag} must be a git ref, got "${oneLine(ref)}"`);
  }
  try {
    return (await git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).trim();
  } catch {
    throw new GuardUsageError(`${flag} ${oneLine(ref)} is not a commit git knows`);
  }
}

/**
 * The ledger folder's path inside the repository, with forward slashes and no trailing slash.
 * Git works it out, so a symbolic link in the temporary or home folder path does not matter.
 */
async function ledgerFolder(cwd: string, ledger: string): Promise<string> {
  let inside: string;
  if (isAbsolute(ledger)) {
    try {
      inside = (await git(ledger, ['rev-parse', '--show-prefix'])).trim();
    } catch {
      throw new GuardUsageError(`the ledger folder ${ledger} is not inside a git repository`);
    }
  } else {
    const prefix = (await git(cwd, ['rev-parse', '--show-prefix'])).trim();
    inside = posix.normalize(`${prefix}${ledger.split(sep).join('/')}`);
  }
  let folder = inside;
  while (folder.endsWith('/')) folder = folder.slice(0, -1);
  if (folder === '.') folder = '';
  if (folder === '..' || folder.startsWith('../')) {
    throw new GuardUsageError(`the ledger folder ${ledger} is outside the git repository`);
  }
  return folder;
}

/** Blob ids of every file under the ledger folder at a commit, keyed by path inside the folder. */
async function tree(cwd: string, commit: string, folder: string): Promise<Map<string, string>> {
  const prefix = folder === '' ? '' : `${folder}/`;
  const out = await git(cwd, ['ls-tree', '-r', '-z', '--full-tree', commit, '--', prefix || '.']);
  const blobs = new Map<string, string>();
  for (const entry of out.split('\0')) {
    // <mode> SP <type> SP <object> TAB <path>
    const tab = entry.indexOf('\t');
    if (tab < 0) continue;
    const [, type, object] = entry.slice(0, tab).split(' ');
    const path = entry.slice(tab + 1);
    if (type !== 'blob' || object === undefined || !path.startsWith(prefix)) continue;
    blobs.set(path.slice(prefix.length), object);
  }
  return blobs;
}

async function blob(cwd: string, object: string): Promise<string> {
  return git(cwd, ['cat-file', 'blob', object]);
}

/** True when a commit message names a co-author: a `Co-authored-by:` line anywhere, any case. */
export function namesCoAuthor(message: string): boolean {
  return /^[ \t]*co-authored-by[ \t]*:/im.test(message);
}

/**
 * The ledger paths (relative to the ledger folder) touched by a commit in the range whose message
 * names a co-author. A merge commit counts with the files it changes against each parent.
 */
async function coauthoredPaths(
  top: string,
  from: string,
  head: string,
  folder: string,
): Promise<Set<string>> {
  const prefix = folder === '' ? '' : `${folder}/`;
  const scope = prefix || '.';
  const inside = (path: string): string | undefined =>
    path.startsWith(prefix) && path.length > prefix.length ? path.slice(prefix.length) : undefined;
  const coauthored = new Set<string>();
  const log = await git(top, ['log', '-z', '--format=%H%x1f%B', `${from}..${head}`, '--', scope]);
  for (const entry of log.split('\0')) {
    const cut = entry.indexOf('\x1f');
    if (cut < 0) continue;
    const commit = entry.slice(0, cut).trim();
    if (!/^[0-9a-f]{7,64}$/.test(commit) || !namesCoAuthor(entry.slice(cut + 1))) continue;
    const files = await git(top, [
      'diff-tree',
      '-r',
      '-m',
      '--root',
      '--no-renames',
      '--no-commit-id',
      '--name-only',
      '-z',
      commit,
      '--',
      scope,
    ]);
    for (const name of files.split('\0')) {
      const path = inside(name);
      if (path !== undefined) coauthored.add(path);
    }
  }
  return coauthored;
}

/**
 * Build the snapshots, judge them and return the report (REQ-297). Only files whose content the
 * head changed since the merge base are read, plus config.yaml at the base: a file the head did
 * not change cannot give a finding. Each changed file is judged against the merge base and,
 * through `guardRange`, against the base branch as it is now, so a change the base branch made
 * after the head branched off cannot hide a change the head made. `guard.people` is read from
 * the base ref only.
 */
export async function runGuard(options: GuardOptions): Promise<GuardReport> {
  const { cwd } = options;
  let top: string;
  try {
    top = (await git(cwd, ['rev-parse', '--show-toplevel'])).trim();
  } catch {
    throw new GuardUsageError('brain guard runs inside a git repository');
  }
  const base = await commitOf(cwd, options.base, '--base');
  const head = await commitOf(cwd, options.head, '--head');
  let from = base;
  try {
    from = (await git(cwd, ['merge-base', base, head])).trim() || base;
  } catch {
    // Unrelated histories: compare the two refs as they are.
  }
  const folder = await ledgerFolder(cwd, options.ledger);
  const [fromTree, headTree, baseTree] = await Promise.all([
    tree(top, from, folder),
    tree(top, head, folder),
    tree(top, base, folder),
  ]);
  const mergeBase = new Map<string, string>();
  const baseTip = new Map<string, string>();
  const after = new Map<string, string>();
  const texts = new Map<string, string>();
  const read = async (object: string): Promise<string> => {
    const known = texts.get(object);
    if (known !== undefined) return known;
    const text = await blob(top, object);
    texts.set(object, text);
    return text;
  };
  for (const path of new Set([...fromTree.keys(), ...headTree.keys()])) {
    const a = fromTree.get(path);
    const b = headTree.get(path);
    if (a === b) continue;
    const t = baseTree.get(path);
    if (a !== undefined) mergeBase.set(path, await read(a));
    if (b !== undefined) after.set(path, await read(b));
    if (t !== undefined) baseTip.set(path, await read(t));
  }
  const findings = guardRange(mergeBase, baseTip, after);

  const baseConfig = baseTree.get('config.yaml');
  const people = guardPeople(baseConfig === undefined ? undefined : await read(baseConfig));

  // A finding's file counts as co-authored when a co-authored commit in the range touched it, or
  // touched any ledger path that is gone at head: a later plain commit that renames or moves a
  // file must not wash out the trailer of the commit that wrote it.
  const coauthoredFiles: string[] = [];
  if (findings.length > 0) {
    const coauthored = await coauthoredPaths(top, from, head, folder);
    const vanished = [...coauthored].some((path) => !headTree.has(path));
    for (const file of new Set(findings.map((f) => f.file))) {
      if (vanished || coauthored.has(file)) coauthoredFiles.push(file);
    }
  }

  const verdict = guardVerdict(findings, {
    ...(options.actor !== undefined ? { actor: options.actor } : {}),
    people,
    coauthoredFiles,
  });
  return {
    base: options.base,
    head: options.head,
    ledger: options.ledger,
    ...(options.actor !== undefined ? { actor: options.actor } : {}),
    findings: verdict.findings,
    failed: verdict.failed,
  };
}

/** The guard report as text (REQ-297): a first line, one line per finding, then the outcome. */
export function formatGuard(report: GuardReport): string {
  const lines = [
    `Guard ${oneLine(report.base)}..${oneLine(report.head)} on ${oneLine(report.ledger)}: ${String(report.findings.length)} guarded change(s)`,
  ];
  for (const f of report.findings) {
    const where = f.id !== undefined ? `${f.id} (${f.file})` : f.file;
    const who = f.person
      ? `by a listed person (${oneLine(report.actor ?? '')})`
      : `not shown to be a person's${f.coauthored ? ' (a commit touching it is co-authored)' : ''}`;
    lines.push(`[${f.rule}] ${oneLine(where)}: ${oneLine(f.message)}; ${who}`);
  }
  const notPerson = report.findings.filter((f) => !f.person).length;
  lines.push(
    report.failed
      ? `Failed: ${String(notPerson)} guarded change(s) not shown to be a person's. A person makes these changes in their own commit.`
      : 'Passed.',
  );
  return `${lines.join('\n')}\n`;
}
