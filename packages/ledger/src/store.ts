import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  link,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, isAbsolute, join, posix, relative, sep } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { z } from 'zod';
import { FrontMatterError, parseRecordText, stringifyRecord } from './frontmatter.js';
import { parseId } from './ids.js';
import {
  budgetSchema,
  handle,
  idPattern,
  isoDate,
  RECORD_TYPES,
  roleName,
  TYPE_INFO,
  validateRecordData,
  type RecordData,
  type RecordType,
} from './schemas.js';

export const CONFIG_FILE = 'config.yaml';
export const PROPOSALS_FOLDER = 'proposals';
/** Where reviewed proposals are kept as a trail (SPEC-0015, REQ-235 to REQ-237). Never live data. */
export const PROPOSALS_ARCHIVE_FOLDER = 'proposals/archive';
/** A proposal file name: the target id, a hyphen and a number, such as WI-0008-1.md. */
export const PROPOSAL_NAME_RE = /^([A-Z]+-\d{4,})-(\d+)\.md$/;

/** An environment variable name an adapter may receive (SPEC-0022, REQ-387). Never a value. */
export const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** The placeholder an adapter's command uses for the brief file (SPEC-0022, REQ-387). */
export const BRIEF_PLACEHOLDER = '{brief}';

/**
 * One adapter of the step runner (SPEC-0022, draft, REQ-387): a command written as an argument
 * list, how the brief reaches it, and the names (never the values) of the environment variables
 * it needs. A command written as one string is refused, so nothing is ever run through a shell.
 */
export const adapterSchema = z
  .strictObject({
    name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]*$/, {
      error: 'must be letters, digits and hyphens',
    }),
    command: z
      .array(z.string().min(1, { error: 'an argument may not be empty' }), {
        error: 'must be a list of arguments, not one string (no shell is used)',
      })
      .min(1, { error: 'needs at least one argument' }),
    brief: z.enum(['stdin', 'file']),
    env: z
      .array(
        z.string().regex(ENV_NAME_RE, {
          error: 'must be the name of an environment variable, never a value',
        }),
      )
      .optional(),
  })
  .superRefine((adapter, ctx) => {
    const holders = adapter.command.filter((arg) => arg.includes(BRIEF_PLACEHOLDER)).length;
    if (adapter.brief === 'file' && holders !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['command'],
        message: `with brief: file exactly one argument must contain ${BRIEF_PLACEHOLDER}`,
      });
    }
    if (adapter.brief === 'stdin' && holders !== 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['command'],
        message: `with brief: stdin no argument may contain ${BRIEF_PLACEHOLDER}`,
      });
    }
  });

export type RunnerAdapter = z.infer<typeof adapterSchema>;

/**
 * The `runner` key of config.yaml (SPEC-0022, draft, REQ-386). Absent means `brain run` is off.
 * `worker` and `verifier` name listed adapters, and adapter names are unique.
 */
export const runnerSchema = z
  .strictObject({
    adapters: z.array(adapterSchema).min(1, { error: 'name at least one adapter' }),
    worker: z.string(),
    verifier: z.string().optional(),
    budget: budgetSchema.optional(),
  })
  .superRefine((runner, ctx) => {
    const names = runner.adapters.map((a) => a.name);
    names.forEach((name, i) => {
      if (names.indexOf(name) !== i) {
        ctx.addIssue({
          code: 'custom',
          path: ['adapters', i, 'name'],
          message: `adapter ${name} is listed more than once`,
        });
      }
    });
    for (const key of ['worker', 'verifier'] as const) {
      const name = runner[key];
      if (name !== undefined && !names.includes(name)) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `names ${name}, which is not a listed adapter`,
        });
      }
    }
  });

export type RunnerConfig = z.infer<typeof runnerSchema>;

/**
 * The name of the environment variable that holds a connector's token (SPEC-0023, draft,
 * REQ-416): capitals, digits and `_`, at most 64 characters. A value cannot pass, so a token is
 * never written where a name belongs.
 */
export const TOKEN_ENV_RE = /^[A-Z][A-Z0-9_]{0,63}$/;

/** One read-in connector of `brain import` (SPEC-0023, draft, REQ-416). Never holds a token. */
export const connectorSchema = z.strictObject({
  /** Owns every record this connector proposes. */
  owner: handle,
  /** Checks the work items it proposes; a listed owner who is not `owner` (gate G1). */
  checker: handle,
  /** The name of the variable that holds the token, never its value. */
  token_env: z.string().regex(TOKEN_ENV_RE, {
    error:
      'must be the name of an environment variable (A to Z, 0 to 9 and _, starting with a letter), never a value',
  }),
});

export type ConnectorConfig = z.infer<typeof connectorSchema>;

/** The `connectors` key of config.yaml (SPEC-0023, draft, REQ-416). Absent means `brain import` is off. */
export const connectorsSchema = z.strictObject({
  github: connectorSchema.optional(),
  notion: connectorSchema.optional(),
});

export const configSchema = z
  .strictObject({
    owners: z.array(
      z.strictObject({
        handle,
        wip_cap: z.number().int().nonnegative(),
        /** The date this person left. Live records they own or check fail gate G5. */
        left: isoDate.optional(),
        /** Minutes of planned work that fit in this person's day (SPEC-0010). Default 360. */
        day_minutes: z.number().int().positive().optional(),
      }),
    ),
    default_wip_cap: z.number().int().nonnegative().default(3),
    /** Roles a record may name as `role:<name>`; each is held by one listed owner. */
    roles: z.array(z.strictObject({ name: roleName, holder: handle })).optional(),
    /** The most minutes one project step may be estimated at before it must be split (SPEC-0011). */
    step_max_minutes: z.number().int().positive().optional(),
    /**
     * Checker mode (SPEC-0018, REQ-288): names the accepted decision that lets proof stand in for a
     * second person. Absent means off. `checkerMode` in gates.ts decides whether it counts as on.
     */
    checker_mode: z
      .strictObject({
        decision: z.string().regex(idPattern('DEC'), { error: 'must be an id like DEC-0001' }),
      })
      .optional(),
    /**
     * The code host logins of the people whose own changes `brain guard` accepts (SPEC-0018,
     * REQ-288, REQ-296). The guard reads this list from the base ref only.
     */
    guard: z.strictObject({ people: z.array(handle) }).optional(),
    /** The opt-in step runner (SPEC-0022, draft, REQ-386). Absent means `brain run` is off. */
    runner: runnerSchema.optional(),
    /** The read-in connectors of `brain import` (SPEC-0023, draft, REQ-416). Absent means off. */
    connectors: connectorsSchema.optional(),
  })
  .superRefine((config, ctx) => {
    // REQ-416: each connector names a listed owner and a listed checker who is not that owner.
    const listed = new Set(config.owners.map((o) => o.handle));
    for (const name of ['github', 'notion'] as const) {
      const connector = config.connectors?.[name];
      if (connector === undefined) continue;
      for (const field of ['owner', 'checker'] as const) {
        if (!listed.has(connector[field])) {
          ctx.addIssue({
            code: 'custom',
            path: ['connectors', name, field],
            message: `${connector[field]} is not a listed owner`,
          });
        }
      }
      if (connector.checker === connector.owner) {
        ctx.addIssue({
          code: 'custom',
          path: ['connectors', name, 'checker'],
          message: 'must not be the owner (gate G1)',
        });
      }
    }
  });

export type LedgerConfig = z.infer<typeof configSchema>;

/**
 * Which rule a problem breaks. G1 to G3 are the Phase 1 gates; G4 and G5 are SPEC-0003; G6 is
 * SPEC-0004 and G7 is SPEC-0024. `fresh`, `clock` and `scope` are the date warnings of SPEC-0016 and have no G number.
 * `proof` is the checker proof check of SPEC-0018 (REQ-293).
 */
export type IssueGate =
  | 'G1'
  | 'G2'
  | 'G3'
  | 'G4'
  | 'G5'
  | 'G6'
  | 'G7'
  | 'schema'
  | 'link'
  | 'config'
  | 'step'
  | 'proof'
  | 'fresh'
  | 'clock'
  | 'scope'
  /** A refused render (SPEC-0020, REQ-348). Never reported by `brain check`. */
  | 'render';

export interface Issue {
  gate: IssueGate;
  /** Record id, when the problem belongs to one record. */
  id?: string;
  /** Path relative to the ledger root, using forward slashes. */
  file: string;
  message: string;
  /**
   * `'warning'` for a date warning from `checkWarnings` (SPEC-0016, REQ-250). An issue with no
   * level is a problem.
   */
  level?: 'warning';
}

export interface LedgerRecord<T extends RecordData = RecordData> {
  id: string;
  type: RecordType;
  /** Path relative to the ledger root, using forward slashes. */
  file: string;
  data: T;
  body: string;
}

export interface ProposalFile {
  file: string;
  data: Record<string, unknown>;
  body: string;
}

export interface Ledger {
  /** Absolute or caller-relative path to the ledger folder. */
  root: string;
  config: LedgerConfig | undefined;
  /** Records whose front matter passed schema validation. */
  records: LedgerRecord[];
  /**
   * Ids seen in record files or proposal file names that failed validation, so ids are never
   * reused.
   */
  invalidIds: string[];
  proposals: ProposalFile[];
  /**
   * File names in proposals/archive/. Their contents are never read as live data, but their
   * ids and numbers are never reused (REQ-237).
   */
  archived?: string[];
  /** Problems found while reading files (schema, config, file layout). */
  loadIssues: Issue[];
}

export function recordFile(type: RecordType, id: string): string {
  return posix.join(TYPE_INFO[type].folder, `${id}.md`);
}

/**
 * List the Markdown files in one ledger folder. A folder or file that is a symbolic link is
 * reported as an issue and skipped, so reads and writes never leave the ledger folder.
 */
async function listMarkdown(root: string, folder: string, issues: Issue[]): Promise<string[]> {
  const dir = join(root, folder);
  let stats;
  try {
    stats = await lstat(dir);
  } catch {
    return [];
  }
  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    issues.push({
      gate: 'schema',
      file: `${folder}/`,
      message: `${folder}/ must be a real folder inside the ledger, not a symbolic link or a file`,
    });
    return [];
  }
  const entries = await readdir(dir, { withFileTypes: true });
  const names: string[] = [];
  for (const entry of entries) {
    if (!entry.name.endsWith('.md') || entry.name.toLowerCase() === 'readme.md') continue;
    if (entry.isSymbolicLink()) {
      issues.push({
        gate: 'schema',
        file: posix.join(folder, entry.name),
        message: 'record files must be real files, not symbolic links',
      });
      continue;
    }
    if (entry.isFile()) names.push(entry.name);
  }
  return names.sort();
}

async function loadConfig(root: string, issues: Issue[]): Promise<LedgerConfig | undefined> {
  const path = join(root, CONFIG_FILE);
  if (!existsSync(path)) {
    issues.push({ gate: 'config', file: CONFIG_FILE, message: 'config.yaml is missing' });
    return undefined;
  }
  let raw: unknown;
  try {
    raw = parseYaml(await readFile(path, 'utf8'));
  } catch (error) {
    issues.push({
      gate: 'config',
      file: CONFIG_FILE,
      message: `config.yaml is not valid YAML: ${error instanceof Error ? error.message : String(error)}`,
    });
    return undefined;
  }
  const result = configSchema.safeParse(raw);
  if (!result.success) {
    for (const issue of result.error.issues) {
      issues.push({
        gate: 'config',
        file: CONFIG_FILE,
        message: `${issue.path.map(String).join('.') || 'config'}: ${issue.message}`,
      });
    }
    return undefined;
  }
  const seen = new Set<string>();
  for (const owner of result.data.owners) {
    if (seen.has(owner.handle)) {
      issues.push({
        gate: 'config',
        file: CONFIG_FILE,
        message: `owner ${owner.handle} is listed more than once`,
      });
    }
    seen.add(owner.handle);
  }
  return result.data;
}

/** Read a whole ledger folder. Never throws for bad records: problems come back as issues. */
export async function loadLedger(root: string): Promise<Ledger> {
  const loadIssues: Issue[] = [];
  const config = await loadConfig(root, loadIssues);
  const records: LedgerRecord[] = [];
  const invalidIds: string[] = [];
  const fileById = new Map<string, string>();

  for (const type of RECORD_TYPES) {
    const folder = TYPE_INFO[type].folder;
    for (const name of await listMarkdown(root, folder, loadIssues)) {
      const file = posix.join(folder, name);
      const stem = name.slice(0, -'.md'.length);
      let parsed: { data: unknown; body: string };
      try {
        parsed = parseRecordText(await readFile(join(root, folder, name), 'utf8'));
      } catch (error) {
        if (!(error instanceof FrontMatterError)) throw error;
        loadIssues.push({ gate: 'schema', id: stem, file, message: error.message });
        invalidIds.push(stem);
        continue;
      }
      const result = validateRecordData(parsed.data);
      if (!result.ok) {
        for (const issue of result.issues) {
          loadIssues.push({
            gate: 'schema',
            id: stem,
            file,
            message: issue.path ? `${issue.path}: ${issue.message}` : issue.message,
          });
        }
        invalidIds.push(stem);
        continue;
      }
      const data = result.data;
      let layoutOk = true;
      if (data.type !== type) {
        loadIssues.push({
          gate: 'schema',
          id: data.id,
          file,
          message: `a ${data.type} record must live in ${TYPE_INFO[data.type].folder}/, not ${folder}/`,
        });
        layoutOk = false;
      }
      if (data.id !== stem) {
        loadIssues.push({
          gate: 'schema',
          id: data.id,
          file,
          message: `id ${data.id} does not match the file name ${name}`,
        });
        layoutOk = false;
      }
      const earlier = fileById.get(data.id);
      if (earlier !== undefined) {
        loadIssues.push({
          gate: 'schema',
          id: data.id,
          file,
          message: `id ${data.id} is already used by ${earlier}`,
        });
        layoutOk = false;
      }
      fileById.set(data.id, file);
      if (!layoutOk) {
        invalidIds.push(data.id);
        continue;
      }
      records.push({ id: data.id, type, file, data, body: parsed.body });
    }
  }

  const proposals: ProposalFile[] = [];
  for (const name of await listMarkdown(root, PROPOSALS_FOLDER, loadIssues)) {
    const file = posix.join(PROPOSALS_FOLDER, name);
    try {
      const parsed = parseRecordText(await readFile(join(root, PROPOSALS_FOLDER, name), 'utf8'));
      proposals.push({ file, data: parsed.data as Record<string, unknown>, body: parsed.body });
    } catch (error) {
      if (!(error instanceof FrontMatterError)) throw error;
      loadIssues.push({ gate: 'schema', file, message: error.message });
      // A proposal that does not parse still reserves the id in its file name.
      const reserved = PROPOSAL_NAME_RE.exec(name)?.[1];
      if (reserved !== undefined && parseId(reserved)) invalidIds.push(reserved);
    }
  }

  const archived = await archivedProposalNames(root);
  return { root, config, records, invalidIds, proposals, archived, loadIssues };
}

/**
 * The Markdown file names in proposals/archive/. Only the names are read (REQ-237): the archive
 * is a trail, not live data, so its contents are never loaded or validated. A symbolic link in
 * place of the folder is ignored.
 */
export async function archivedProposalNames(root: string): Promise<string[]> {
  const dir = join(root, PROPOSALS_ARCHIVE_FOLDER);
  try {
    const stats = await lstat(dir);
    if (stats.isSymbolicLink() || !stats.isDirectory()) return [];
  } catch {
    return [];
  }
  return (await readdir(dir)).filter((name) => name.endsWith('.md')).sort();
}

/** Every id in use, including invalid records and ids reserved by new-record proposals. */
export function allIds(ledger: Ledger): string[] {
  const ids = [...ledger.records.map((r) => r.id), ...ledger.invalidIds];
  for (const proposal of ledger.proposals) {
    const id = proposal.data.id;
    if (typeof id === 'string' && parseId(id)) ids.push(id);
  }
  // An id once given to a new-record proposal stays taken after the proposal is archived.
  for (const name of ledger.archived ?? []) {
    const id = PROPOSAL_NAME_RE.exec(name)?.[1];
    if (id !== undefined && parseId(id)) ids.push(id);
  }
  return ids;
}

export function findRecord(ledger: Ledger, id: string): LedgerRecord | undefined {
  return ledger.records.find((record) => record.id === id);
}

/** Thrown when a write would land outside the ledger folder (for example through a symlink). */
export class LedgerPathError extends Error {
  override name = 'LedgerPathError';
}

/** True when `path` is `root` or inside it. Both should already be real paths. */
export function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/**
 * Make sure a folder resolves (after following symbolic links) to a place inside the ledger
 * root, creating it if needed. Throws LedgerPathError otherwise.
 */
async function ensureFolderInside(root: string, dir: string): Promise<void> {
  const realRoot = await realpath(root);
  let existing = dir;
  while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing);
  if (!isInside(realRoot, await realpath(existing))) {
    throw new LedgerPathError(`refused to write outside the ledger folder: ${relative(root, dir)}`);
  }
  await mkdir(dir, { recursive: true });
  const stats = await lstat(dir);
  if (stats.isSymbolicLink() || !isInside(realRoot, await realpath(dir))) {
    throw new LedgerPathError(`refused to write outside the ledger folder: ${relative(root, dir)}`);
  }
}

function tempPath(path: string): string {
  return `${path}.${randomUUID()}.tmp`;
}

/** Write a file atomically: write a new temporary file next to it, then rename over the target. */
export async function writeFileAtomic(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temp = tempPath(path);
  await writeFile(temp, content, { encoding: 'utf8', flag: 'wx' });
  try {
    await rename(temp, path);
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}

/**
 * Create a file that must not exist yet. Fails with an EEXIST error if it does, so two writers
 * that picked the same id cannot overwrite each other.
 */
export async function writeFileExclusive(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temp = tempPath(path);
  await writeFile(temp, content, { encoding: 'utf8', flag: 'wx' });
  try {
    await link(temp, path);
  } finally {
    await unlink(temp).catch(() => undefined);
  }
}

/** True when an error is the "file already exists" error from writeFileExclusive. */
export function isFileExistsError(error: unknown): boolean {
  return error instanceof Error && (error as NodeJS.ErrnoException).code === 'EEXIST';
}

export type WriteMode = 'replace' | 'create';

/**
 * Write a file at a path relative to the ledger root. `create` refuses to replace an existing
 * file; `replace` swaps it atomically. Both refuse to write outside the ledger folder.
 */
export async function writeLedgerFile(
  root: string,
  file: string,
  content: string,
  mode: WriteMode,
): Promise<void> {
  const path = join(root, file);
  await ensureFolderInside(root, dirname(path));
  if (mode === 'create') await writeFileExclusive(path, content);
  else await writeFileAtomic(path, content);
}

/** Write a validated record to its canonical path and return that path relative to the root. */
export async function writeRecord(
  root: string,
  data: RecordData,
  body: string,
  mode: WriteMode = 'replace',
): Promise<string> {
  const file = recordFile(data.type, data.id);
  await writeLedgerFile(root, file, stringifyRecord({ ...data }, body), mode);
  return file;
}

/**
 * File names in proposals/ and proposals/archive/, including ones that do not parse, so numbers
 * are never reused (REQ-237).
 */
export async function proposalFileNames(root: string): Promise<string[]> {
  const dir = join(root, PROPOSALS_FOLDER);
  if (!existsSync(dir)) return [];
  const live = (await readdir(dir)).filter((name) => name.endsWith('.md'));
  return [...live, ...(await archivedProposalNames(root))];
}

export function renderConfig(config: LedgerConfig): string {
  return stringifyYaml(config);
}

/** Create the ledger folder layout and a config.yaml if they do not exist yet. */
export async function initLedger(
  root: string,
  owners: { handle: string; wip_cap: number }[],
): Promise<{ created: string[] }> {
  const created: string[] = [];
  await mkdir(root, { recursive: true });
  for (const folder of [...RECORD_TYPES.map((t) => TYPE_INFO[t].folder), PROPOSALS_FOLDER]) {
    const dir = join(root, folder);
    if (!existsSync(dir)) {
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, '.gitkeep'), '', 'utf8');
      created.push(`${folder}/`);
    }
  }
  const configPath = join(root, CONFIG_FILE);
  if (!existsSync(configPath)) {
    const config = configSchema.parse({ owners, default_wip_cap: 3 });
    await writeFileAtomic(configPath, renderConfig(config));
    created.push(CONFIG_FILE);
  }
  return { created };
}
