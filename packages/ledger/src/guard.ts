/**
 * The guard against agent self-approval (SPEC-0018, draft, REQ-295 and REQ-296). Two pure
 * functions: `guardChange` compares two snapshots of a ledger folder and lists every guarded
 * change; `guardVerdict` decides which of those were shown to be a listed person's own. This
 * module reads no file, runs no git command and makes no network call. Record text is data.
 */
import { parse as parseYaml } from 'yaml';
import { parseRecordText } from './frontmatter.js';
import { isRecordType, PROOF_CHECKER, RISK_CLASSES, validateRecordData } from './schemas.js';
import { STARTED_STATUSES } from './steps.js';

/** The config file, relative to the ledger folder. */
const CONFIG = 'config.yaml';
/** The proposal archive, relative to the ledger folder. Never edited (REQ-237). */
const ARCHIVE = 'proposals/archive/';
/** Live proposals, relative to the ledger folder. A proposal is not a record. */
const PROPOSALS = 'proposals/';

/** Statuses an agent never sets: the approving and closing values of AGENTS.md (REQ-295). */
export const GUARDED_STATUSES: ReadonlySet<string> = new Set([
  'done',
  'approved',
  'accepted',
  'stopped',
  'held',
]);

/** Statuses after which a work item's done test is fixed: the set operations.ts uses (REQ-165). */
export const GUARD_STARTED_STATUSES: ReadonlySet<string> = STARTED_STATUSES;

/** The guard rules in the order of "Guarded changes"; findings sort by file, then this order. */
export const GUARD_RULES = [
  'status',
  'config',
  'done-test',
  'weaken',
  'archive',
  'unreadable',
] as const;

export type GuardRule = (typeof GUARD_RULES)[number];

/** A ledger folder at one ref: file path relative to the folder, with forward slashes, to text. */
export type GuardSnapshot = ReadonlyMap<string, string> | Readonly<Record<string, string>>;

/** One guarded change (REQ-295). */
export interface GuardFinding {
  rule: GuardRule;
  /** The record id, when the file is a record. */
  id?: string;
  /** Path relative to the ledger folder. */
  file: string;
  message: string;
  /** The old value, when one value changed. */
  from?: string;
  /** The new value, when one value changed. */
  to?: string;
}

/** A finding with the verdict on who made it (REQ-296). */
export interface JudgedFinding extends GuardFinding {
  /** A commit in the range that touches the file has a `Co-Authored-By:` trailer. */
  coauthored: boolean;
  /** Shown to be a listed person's own change. */
  person: boolean;
}

export interface GuardVerdict {
  findings: JudgedFinding[];
  /** At least one finding was not shown to be a person's. */
  failed: boolean;
}

function entries(snapshot: GuardSnapshot): Map<string, string> {
  return snapshot instanceof Map
    ? new Map<string, string>(snapshot as ReadonlyMap<string, string>)
    : new Map(Object.entries(snapshot as Readonly<Record<string, string>>));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

type Parsed = { ok: true; data: Record<string, unknown> } | { ok: false; reason: string };

function parseRecord(text: string): Parsed {
  try {
    const { data } = parseRecordText(text);
    return isPlainObject(data)
      ? { ok: true, data }
      : { ok: false, reason: 'front matter is not a mapping' };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

function parseConfig(text: string): Parsed {
  try {
    const data: unknown = parseYaml(text);
    if (data === null || data === undefined) return { ok: true, data: {} };
    return isPlainObject(data)
      ? { ok: true, data }
      : { ok: false, reason: 'config.yaml is not a mapping' };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

/** A string field of parsed front matter, or undefined. */
function field(data: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = data?.[key];
  return typeof value === 'string' ? value : undefined;
}

/** True for a ledger record: parsed front matter with a known `type`. */
function isRecordData(data: Record<string, unknown> | undefined): boolean {
  return data !== undefined && isRecordType(data.type);
}

/** A stable text form of any parsed YAML value, so key order does not count as a change. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isPlainObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(',')}}`;
  }
  return value === undefined ? 'undefined' : JSON.stringify(value);
}

/** The key that names an entry of a config list: an owner's handle or a role's name. */
function entryKey(value: unknown): string | undefined {
  if (!isPlainObject(value)) return undefined;
  const key = value.handle ?? value.name;
  return typeof key === 'string' ? key : undefined;
}

/** Every path where two parsed config values differ, such as `owners[ana].wip_cap`. */
function configPaths(a: unknown, b: unknown, path: string, out: string[]): void {
  if (canonical(a) === canonical(b)) return;
  if (a === undefined || b === undefined) {
    out.push(`${path} ${a === undefined ? 'added' : 'removed'}`);
    return;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
      configPaths(a[key], b[key], path ? `${path}.${key}` : key, out);
    }
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const keysA = a.map(entryKey);
    const keysB = b.map(entryKey);
    const keyed = [...keysA, ...keysB].every((k) => k !== undefined);
    if (keyed && new Set(keysA).size === a.length && new Set(keysB).size === b.length) {
      const mapA = new Map(a.map((v, i) => [keysA[i] ?? '', v as unknown]));
      const mapB = new Map(b.map((v, i) => [keysB[i] ?? '', v as unknown]));
      for (const key of [...new Set([...mapA.keys(), ...mapB.keys()])].sort()) {
        configPaths(mapA.get(key), mapB.get(key), `${path}[${key}]`, out);
      }
      return;
    }
  }
  out.push(`${path} changed`);
}

function riskRank(value: string | undefined): number | undefined {
  const rank = (RISK_CLASSES as readonly string[]).indexOf(value ?? '');
  return rank >= 0 ? rank : undefined;
}

/** One line of record text, short enough to print. */
function short(text: string): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > 80 ? `${one.slice(0, 77)}...` : one;
}

/** The `weaken` findings between two versions of a work item: checker to proof, risk lowered. */
function weakenFindings(
  oldRecord: Record<string, unknown>,
  newRecord: Record<string, unknown>,
  at: { id?: string; file: string },
  note: string,
): GuardFinding[] {
  const out: GuardFinding[] = [];
  const oldChecker = field(oldRecord, 'checker');
  const newChecker = field(newRecord, 'checker');
  if (newChecker === PROOF_CHECKER && oldChecker !== PROOF_CHECKER) {
    out.push({
      rule: 'weaken',
      ...at,
      message: `checker switched to ${PROOF_CHECKER} (was ${oldChecker ?? 'none'})${note}`,
      ...(oldChecker !== undefined ? { from: oldChecker } : {}),
      to: newChecker,
    });
  }
  const oldRisk = field(oldRecord, 'risk_class');
  const newRisk = field(newRecord, 'risk_class');
  const oldRank = riskRank(oldRisk);
  const newRank = riskRank(newRisk);
  if (oldRank !== undefined && newRank !== undefined && newRank < oldRank) {
    out.push({
      rule: 'weaken',
      ...at,
      message: `risk_class lowered from ${oldRisk ?? ''} to ${newRisk ?? ''}${note}`,
      ...(oldRisk !== undefined ? { from: oldRisk } : {}),
      ...(newRisk !== undefined ? { to: newRisk } : {}),
    });
  }
  return out;
}

/**
 * Compare a ledger folder at two refs and list every guarded change (SPEC-0018, REQ-295):
 * `status`, `config`, `done-test`, `weaken`, `archive` and `unreadable`, ordered by file and then
 * by rule. A file in neither snapshot, or the same text in both, gives no finding. Pure.
 */
export function guardChange(base: GuardSnapshot, head: GuardSnapshot): GuardFinding[] {
  const before = entries(base);
  const after = entries(head);
  const findings: GuardFinding[] = [];
  const files = [...new Set([...before.keys(), ...after.keys()])].sort();
  const removedItems: { file: string; data: Record<string, unknown> }[] = [];
  const addedItems: {
    file: string;
    at: { id?: string; file: string };
    data: Record<string, unknown>;
  }[] = [];

  for (const file of files) {
    const old = before.get(file);
    const now = after.get(file);
    if (old === now) continue;

    if (file.startsWith(ARCHIVE)) {
      findings.push({
        rule: 'archive',
        file,
        message:
          old === undefined
            ? 'a file was added to the proposal archive, which only brain approve and brain reject write'
            : now === undefined
              ? 'a file was removed from the proposal archive, which is never edited'
              : 'a file in the proposal archive was changed; the archive is never edited',
      });
      continue;
    }

    if (file === CONFIG) {
      const a = old === undefined ? undefined : parseConfig(old);
      const b = now === undefined ? undefined : parseConfig(now);
      if (b !== undefined && !b.ok) {
        findings.push({
          rule: 'unreadable',
          file,
          message: `config.yaml cannot be parsed at head, so the guard cannot tell what changed: ${short(b.reason)}`,
        });
        continue;
      }
      if (a === undefined || b === undefined) {
        findings.push({
          rule: 'config',
          file,
          message: a === undefined ? 'config.yaml was added' : 'config.yaml was removed',
        });
        continue;
      }
      const paths: string[] = [];
      configPaths(a.ok ? a.data : undefined, b.data, '', paths);
      if (!a.ok) paths.splice(0, paths.length, 'config.yaml could not be parsed at base');
      if (paths.length > 0) {
        findings.push({
          rule: 'config',
          file,
          message: `config.yaml changed: ${paths.join(', ')}`,
        });
      }
      continue;
    }

    if (!file.endsWith('.md') || /(^|\/)readme\.md$/i.test(file)) continue;

    const a = old === undefined ? undefined : parseRecord(old);
    const b = now === undefined ? undefined : parseRecord(now);
    if (b !== undefined && !b.ok) {
      findings.push({
        rule: 'unreadable',
        file,
        message: `cannot be parsed at head, so the guard cannot tell what changed: ${short(b.reason)}`,
      });
      continue;
    }
    // Proposals are not records: an agent may write them, and a person reviews them.
    if (file.startsWith(PROPOSALS)) continue;

    // A record that parses but does not fit the schema (a status spelled `Done`, a risk class
    // removed or misspelled) cannot be judged: `brain check` would refuse it, but the guard must
    // not depend on the head's own code to say so.
    if (b?.ok) {
      const valid = validateRecordData(b.data);
      if (!valid.ok) {
        findings.push({
          rule: 'unreadable',
          file,
          message: `does not fit the record schema at head, so the guard cannot judge it: ${short(
            valid.issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join('; '),
          )}`,
        });
        continue;
      }
    }

    const oldData = a?.ok ? a.data : undefined;
    const newData = b?.ok ? b.data : undefined;
    const id = field(newData, 'id') ?? field(oldData, 'id');
    const at = id !== undefined ? { id, file } : { file };
    const oldRecord = isRecordData(oldData) ? oldData : undefined;
    const newRecord = isRecordData(newData) ? newData : undefined;
    if (oldRecord?.type === 'work_item' && newRecord === undefined) {
      removedItems.push({ file, data: oldRecord });
    }
    if (newRecord?.type === 'work_item' && oldRecord === undefined) {
      addedItems.push({ file, at, data: newRecord });
    }

    // status: an approving or closing status that is new, or that the record did not have before.
    const oldStatus = field(oldRecord, 'status');
    const newStatus = field(newRecord, 'status');
    if (newStatus !== undefined && GUARDED_STATUSES.has(newStatus) && newStatus !== oldStatus) {
      findings.push({
        rule: 'status',
        ...at,
        message:
          oldRecord === undefined
            ? `a new record has status ${newStatus}`
            : `status set to ${newStatus} (was ${oldStatus ?? 'none'})`,
        ...(oldStatus !== undefined ? { from: oldStatus } : {}),
        to: newStatus,
      });
    }

    // done-test: the done test of started work changed, went away, or its file did.
    const oldTest = field(oldRecord, 'done_test');
    if (
      oldRecord?.type === 'work_item' &&
      oldTest !== undefined &&
      oldStatus !== undefined &&
      STARTED_STATUSES.has(oldStatus)
    ) {
      const newTest = field(newRecord, 'done_test');
      if (newRecord === undefined || newTest !== oldTest) {
        findings.push({
          rule: 'done-test',
          ...at,
          message:
            newRecord === undefined
              ? `the record of started work (${oldStatus}) with a done test was removed`
              : newTest === undefined
                ? `the done test of started work (${oldStatus}) was removed`
                : `the done test of started work (${oldStatus}) changed`,
          from: oldTest,
          ...(newTest !== undefined ? { to: newTest } : {}),
        });
      }
    }

    // weaken: an existing work item's checker becomes proof, or its risk class goes down.
    if (oldRecord?.type === 'work_item' && newRecord?.type === 'work_item') {
      findings.push(...weakenFindings(oldRecord, newRecord, at, ''));
    }
  }

  // weaken across a rename: a work item removed in the change and one added in it may be the same
  // item under a new file name or id. The added item is compared with the removed item of the
  // same id when there is one, else with every removed work item, so a renumbered item cannot
  // shed its risk class or gain checker proof unseen. Fails closed: an unrelated pair also counts.
  for (const added of addedItems) {
    const addedId = field(added.data, 'id');
    const sameId = removedItems.filter((r) => field(r.data, 'id') === addedId);
    const candidates = sameId.length > 0 ? sameId : removedItems;
    const seen = new Set<string>();
    for (const removed of candidates) {
      const note = ` (compared with the work item removed from ${removed.file}${
        field(removed.data, 'id') !== undefined ? `, ${field(removed.data, 'id') ?? ''}` : ''
      })`;
      for (const finding of weakenFindings(removed.data, added.data, added.at, note)) {
        const kind = finding.message.startsWith('checker') ? 'checker' : 'risk';
        if (seen.has(kind)) continue;
        seen.add(kind);
        findings.push(finding);
      }
    }
  }

  return sortFindings(findings);
}

/** Findings ordered by file, then by rule, keeping the order of equal ones. */
function sortFindings(findings: readonly GuardFinding[]): GuardFinding[] {
  const order = (rule: GuardRule): number => GUARD_RULES.indexOf(rule);
  return findings
    .map((finding, index) => ({ finding, index }))
    .sort(
      (x, y) =>
        x.finding.file.localeCompare(y.finding.file) ||
        order(x.finding.rule) - order(y.finding.rule) ||
        x.index - y.index,
    )
    .map((x) => x.finding);
}

/** The record front matter of a file's text, when it parses as a record; else undefined. */
function recordOf(text: string | undefined): Record<string, unknown> | undefined {
  if (text === undefined) return undefined;
  const parsed = parseRecord(text);
  return parsed.ok && isRecordData(parsed.data) ? parsed.data : undefined;
}

/** The fields each record rule looks at, for deciding whether the head changed them. */
const RULE_FIELDS: Partial<Record<GuardRule, readonly string[]>> = {
  status: ['status'],
  'done-test': ['done_test'],
  weaken: ['checker', 'risk_class'],
};

/**
 * Judge a branch against both ends of its base (SPEC-0018, REQ-295 and REQ-297). `mergeBase` is
 * where the head branched off, `baseTip` the base branch as it is now, `head` the branch under
 * review; each is a snapshot as `guardChange` takes it. The findings are those of
 * `guardChange(mergeBase, head)` on the files the head changed, plus, for those same files, the
 * `status`, `done-test` and `weaken` findings of `guardChange(baseTip, head)` on a field the head
 * itself changed. The second set catches a change that is harmless against the merge base but
 * not against the base as it is now: a done test reworded on a branch while the base branch
 * started that item would otherwise reach the merge unseen. Pure.
 */
export function guardRange(
  mergeBase: GuardSnapshot,
  baseTip: GuardSnapshot,
  head: GuardSnapshot,
): GuardFinding[] {
  const from = entries(mergeBase);
  const tip = entries(baseTip);
  const to = entries(head);
  const changed = [...new Set([...from.keys(), ...to.keys()])].filter(
    (file) => from.get(file) !== to.get(file),
  );
  const only = (snapshot: Map<string, string>): Map<string, string> => {
    const out = new Map<string, string>();
    for (const file of changed) {
      const text = snapshot.get(file);
      if (text !== undefined) out.set(file, text);
    }
    return out;
  };
  const first = guardChange(only(from), only(to));
  if (changed.every((file) => tip.get(file) === from.get(file))) return first;

  const key = (f: GuardFinding): string =>
    `${f.rule}\0${f.file}\0${f.rule === 'weaken' ? (f.message.split(' ')[0] ?? '') : ''}`;
  const seen = new Set(first.map(key));
  const extra: GuardFinding[] = [];
  for (const finding of guardChange(only(tip), only(to))) {
    const keys = RULE_FIELDS[finding.rule];
    if (keys === undefined || seen.has(key(finding))) continue;
    const before = recordOf(from.get(finding.file));
    const after = recordOf(to.get(finding.file));
    const headChanged =
      before === undefined ||
      after === undefined ||
      keys.some((key) => canonical(before[key]) !== canonical(after[key]));
    if (!headChanged) continue;
    seen.add(key(finding));
    extra.push({ ...finding, message: `${finding.message}, against the base branch as it is now` });
  }
  return sortFindings([...first, ...extra]);
}

/** The logins in `guard.people` of a config file's text; empty when absent or unreadable. */
export function guardPeople(configText: string | undefined): string[] {
  if (configText === undefined) return [];
  const parsed = parseConfig(configText);
  if (!parsed.ok) return [];
  const guard = parsed.data.guard;
  if (!isPlainObject(guard) || !Array.isArray(guard.people)) return [];
  return guard.people.filter((p): p is string => typeof p === 'string' && p.length > 0);
}

export interface GuardVerdictInput {
  /** The code host login of whoever opened the change, when known. */
  actor?: string;
  /** `guard.people` as read from the base ref only. */
  people: readonly string[];
  /** Files (relative to the ledger folder) touched by a commit with a `Co-Authored-By:` trailer. */
  coauthoredFiles: Iterable<string>;
}

/**
 * Decide who made each finding (REQ-296). A finding is a person's only when the actor matches an
 * entry of `people` ignoring case and no co-authored commit touched its file. With no actor or no
 * people every finding fails. `failed` is true when any finding is not a person's. Pure.
 */
export function guardVerdict(
  findings: readonly GuardFinding[],
  input: GuardVerdictInput,
): GuardVerdict {
  const coauthored = new Set(input.coauthoredFiles);
  const actor = input.actor?.trim().toLowerCase();
  const listed =
    actor !== undefined &&
    actor.length > 0 &&
    input.people.some((p) => p.trim().toLowerCase() === actor);
  const judged = findings.map((finding): JudgedFinding => {
    const co = coauthored.has(finding.file);
    return { ...finding, coauthored: co, person: listed && !co };
  });
  return { findings: judged, failed: judged.some((f) => !f.person) };
}
