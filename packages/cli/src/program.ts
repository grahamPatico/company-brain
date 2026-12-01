import { execFile, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { relative as relativePath, resolve } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { startWorkspace } from '@company-brain/app';
import {
  activateWorkItem,
  agendaFor,
  captureItem,
  completeRoutine,
  contextBrief,
  createStep,
  formatProgress,
  parseStepReport,
  projectProgress,
  reportStep,
  taskBrief,
  verifyStep,
  planItem,
  triageItem,
  type AgendaItem,
  type Ledger,
  type PlanInput,
  type TriageAction,
  checkLedger,
  checkWarnings,
  closeRecord,
  createRecord,
  formatIssue,
  changeFact,
  GateError,
  handoffRecords,
  impactOf,
  metricsHistory,
  metricsSnapshot,
  recordMetrics,
  timeline,
  todayIso,
  verifyRecord,
  type Impact,
  initLedger,
  isIsoDate,
  isRecordType,
  loadLedger,
  queryRecords,
  RECORD_TYPES,
  repeatReport,
  startNext,
  stopRecord,
  type LedgerRecord,
  type OperationOptions,
  type WriteResult,
  acceptProposed,
  approveProposal,
  diffProposal,
  findRecord,
  listProposals,
  listProposedInPlace,
  oneLine,
  stripControl,
  proposedInPlaceId,
  rejectProposal,
  rejectProposed,
  type ProposalDiff,
  type ProposalEntry,
  buildDigest,
  formatDigest,
  prepareReview,
  addDays,
  GATES_NOTE,
  GATES_NOTE_WITH_SIGNALS,
  RETRO_DEFAULT_DAYS,
  repeatWindows,
  runRetro,
  type RetroResult,
  type RetroResultFinding,
  commandForVerification,
  verifyByCommand,
  type CommandRun,
  invalidSurfaces,
  isRenderedSurface,
  renderSurfaces,
  scanPath,
  ScanPathError,
  type RenderResult,
  type ScanResult,
  readRuns,
  runCosts,
  formatRunCosts,
  traceFact,
  type SourceHop,
  type Trace,
  type TraceDownNode,
  type TraceSurface,
  type TraceUpNode,
  buildTodo,
  buildTodoAll,
  formatTodo,
  formatTodoMarkdown,
  searchLedger,
  SEARCH_MAX_LIMIT,
  type TodoHorizon,
  clearSignals,
  FLAG_REASONS,
  readSignals,
  recordSignal,
  refusalSignals,
  signalsEnabled,
  signalsInWindow,
  signalsPath,
  summarizeSignals,
  SIGNALS_SUMMARY_DAYS,
  type FlagReason,
  type Signal,
  type SignalInput,
  type SignalSummary,
} from '@company-brain/ledger';
import { formatGuard, GuardUsageError, runGuard } from './guard.js';
import { brainRun, brainRuns, type SignalSource } from './runner.js';
import { brainImport, defaultImportDeps, type ImportDeps } from './connectors.js';
import { registerVisualCommands } from './visuals.js';
import { Command, CommanderError, Option } from 'commander';
import { parse as parseYaml } from 'yaml';

export interface RunContext {
  cwd?: string;
  env?: Record<string, string | undefined>;
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  /** Whether standard input is a terminal. Defaults to process.stdin.isTTY (REQ-241). */
  isTTY?: boolean;
  /** Ask one question on the terminal and return the answer. Defaults to readline. */
  ask?: (question: string) => Promise<string>;
  /**
   * Test seams for `brain run` (SPEC-0022): the kill grace in milliseconds, where signals come from
   * and the platform name. Defaults: 5000, the process and process.platform.
   */
  runner?: { graceMs?: number; signals?: SignalSource; platform?: string };
  /**
   * Test seams for `brain import` (SPEC-0023): `fetch`, the clock and `sleep`. Defaults: the
   * built-in fetch, Date.now and a timer. The environment comes from `env`.
   */
  connectors?: Partial<Omit<ImportDeps, 'env'>>;
}

async function askTerminal(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}

/** Show any value from a proposal as one line of data, with control characters removed. */
function shown(value: unknown): string {
  if (value === undefined) return '(none)';
  return oneLine(typeof value === 'string' ? value : JSON.stringify(value));
}

function entryLine(entry: ProposalEntry): string {
  const bits = [
    entry.name.padEnd(14),
    (entry.target || '?').padEnd(10),
    entry.kind.padEnd(10),
    `says it is from ${entry.author}`,
    entry.ageDays !== undefined ? `${String(entry.ageDays)} d` : '',
  ];
  if (entry.stale) bits.push('STALE');
  if (entry.warnings.length > 0) bits.push('WARNING');
  if (entry.reason) bits.push(`(${oneLine(entry.reason)})`);
  return `  ${bits.filter(Boolean).join('  ')}`;
}

/** The diff of one proposal as plain text lines (REQ-240). */
export function formatProposalDiff(diff: ProposalDiff): string[] {
  const { entry } = diff;
  const lines = [
    `Proposal ${entry.file}`,
    `  target:  ${entry.target || '?'} (${entry.kind}${entry.type ? `, ${entry.type}` : ''})`,
    `  title:   ${shown(entry.title)}`,
    `  author:  says it is from ${entry.author}`,
    `  age:     ${entry.ageDays !== undefined ? `${String(entry.ageDays)} days (written ${entry.updated ?? '?'})` : 'unknown'}`,
  ];
  if (entry.stale) {
    lines.push(
      '  STALE: the record changed after this proposal; approving it puts back the old values shown below',
    );
  }
  for (const warning of entry.warnings) lines.push(`  WARNING: ${warning}`);
  if (entry.kind === 'unreadable') {
    lines.push(`  UNREADABLE: ${shown(entry.reason)}. It can only be rejected.`);
    return lines;
  }
  lines.push('', 'Fields');
  if (diff.added.length + diff.removed.length + diff.changed.length === 0) {
    lines.push('  no field changes');
  }
  for (const c of diff.added) lines.push(`  + ${c.field}: ${shown(c.new)}`);
  for (const c of diff.removed) lines.push(`  - ${c.field}: ${shown(c.old)}`);
  for (const c of diff.changed) {
    lines.push(
      `  ~ ${c.field}: ${shown(c.old)}`,
      `  ${' '.repeat(c.field.length + 2)}-> ${shown(c.new)}`,
    );
  }
  lines.push(`  (${String(diff.same)} field(s) unchanged; updated is set by the ledger)`);
  lines.push('', 'Body');
  if (!diff.body.changed) lines.push('  unchanged');
  else {
    lines.push(
      `  ${String(diff.body.added)} line(s) added, ${String(diff.body.removed)} line(s) removed`,
    );
    for (const heading of diff.body.headings) lines.push(`  adds section: ${heading}`);
  }
  if (diff.body.lines) {
    lines.push('', 'Body diff');
    for (const line of diff.body.lines) {
      lines.push(`  ${line.op} ${stripControl(line.text)}`);
    }
  }
  return lines;
}

const { version } = createRequire(import.meta.url)('../package.json') as { version: string };

/** The CLI version, read from this package's package.json. */
export const CLI_VERSION = version;

/** Exit codes: 0 ok, 1 a gate or check refused, 2 a usage error. */
export const EXIT = { ok: 0, refused: 1, usage: 2, interrupted: 130 } as const;

/** A command that ends with a set exit code after printing its own result (SPEC-0022). */
class ExitWith extends Error {
  override name = 'ExitWith';
  constructor(readonly code: number) {
    super(`exit ${String(code)}`);
  }
}

class UsageError extends Error {
  override name = 'UsageError';
}

interface GlobalOptions {
  ledger: string;
  today?: string;
}

/** Field name parts that could reach Object.prototype, so they are never accepted. */
const FORBIDDEN_PARTS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Parse `key=value` pairs. Values are read as YAML, so `3`, `[a, b]` and `{x: 1}` work, except a
 * fact's `value`, which is kept exactly as typed.
 */
/** A nested field tree built in Maps, so no key is ever written onto an object's prototype chain. */
type FieldTree = Map<string, unknown>;

/** Turn a field tree into plain objects; `Object.fromEntries` defines own properties only. */
function treeToObject(tree: FieldTree): Record<string, unknown> {
  return Object.fromEntries(
    [...tree].map(([k, v]) => [k, v instanceof Map ? treeToObject(v as FieldTree) : v]),
  );
}

export function parseAssignments(pairs: readonly string[]): Record<string, unknown> {
  const fields: FieldTree = new Map();
  for (const pair of pairs) {
    const eq = pair.indexOf('=');
    if (eq <= 0) throw new UsageError(`--set expects key=value, got "${pair}"`);
    const key = pair.slice(0, eq).trim();
    const raw = pair.slice(eq + 1);
    const path = key.split('.');
    if (path.some((part) => part === '' || FORBIDDEN_PARTS.has(part))) {
      throw new UsageError(`bad field name "${key}"`);
    }
    let value: unknown;
    if (key === 'value') {
      // A fact's value (SPEC-0020, REQ-329) is text as typed: "8.50" stays "8.50", not 8.5.
      value = raw;
    } else {
      try {
        value = raw === '' ? '' : parseYaml(raw);
      } catch {
        value = raw;
      }
    }
    // Dates and ids stay strings even when YAML would read them otherwise.
    if (typeof value !== 'string' && isIsoDate(raw.trim())) value = raw.trim();
    let target = fields;
    for (const part of path.slice(0, -1)) {
      const existing = target.get(part);
      if (existing instanceof Map) {
        target = existing as FieldTree;
      } else {
        const child: FieldTree = new Map();
        target.set(part, child);
        target = child;
      }
    }
    const last = path[path.length - 1] ?? '';
    target.set(last, value);
  }
  return treeToObject(fields);
}

function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}

function describe(record: LedgerRecord): string {
  const data = record.data as unknown as Record<string, unknown>;
  const extra =
    record.type === 'work_item'
      ? `  next: ${String(data.next_action)}  due: ${String(data.due)}`
      : '';
  return `${record.id}  ${record.data.status.padEnd(10)} ${record.data.owner.padEnd(14)} ${record.data.title}${extra}`;
}

/** Build the `brain` command. Output goes through the context, so tests can capture it. */
export function createProgram(context: RunContext = {}): Command {
  const cwd = context.cwd ?? process.cwd();
  const env = context.env ?? process.env;
  const out = context.stdout ?? ((text: string) => process.stdout.write(text));
  const err = context.stderr ?? ((text: string) => process.stderr.write(text));
  const println = (text = ''): void => {
    out(`${text}\n`);
  };

  const program = new Command('brain');
  program
    .description('Work with a company-brain ledger: plain Markdown records with gates enforced.')
    .version(CLI_VERSION)
    .option('-l, --ledger <dir>', 'ledger folder', env.BRAIN_LEDGER ?? 'ledger')
    .addOption(new Option('--today <date>', 'override today (YYYY-MM-DD)').hideHelp())
    .showHelpAfterError()
    .exitOverride()
    .configureOutput({ writeOut: out, writeErr: err });

  const globals = (): { root: string; options: OperationOptions } => {
    const opts = program.opts<GlobalOptions>();
    const today = opts.today ?? env.BRAIN_TODAY;
    if (today !== undefined && !isIsoDate(today)) {
      throw new UsageError(`--today must be YYYY-MM-DD, got "${today}"`);
    }
    return { root: resolve(cwd, opts.ledger), options: today ? { today } : {} };
  };

  /** The ledger path as the user gave it, so output does not leak absolute local paths. */
  const label = (): string => program.opts<GlobalOptions>().ledger;

  /** Record one local signal (SPEC-0027). Never fails the command; off with BRAIN_NO_SIGNALS=1. */
  const signal = async (input: SignalInput): Promise<void> => {
    const { root, options } = globals();
    await recordSignal(root, input, { env, ...(options.today ? { today: options.today } : {}) });
  };

  const report = (result: WriteResult, verb: string, json: boolean | undefined): void => {
    if (json) {
      println(
        JSON.stringify(
          { id: result.id, file: result.file, linked: result.linked, data: result.data },
          null,
          2,
        ),
      );
    } else {
      println(`${verb} ${result.id} (${result.file}): status ${result.data.status}`);
      if (result.linked) println(`Linked ${result.linked} to ${result.id}`);
    }
  };

  program
    .command('init')
    .description('create the ledger folders and config.yaml')
    .requiredOption('--owner <handle>', 'first owner handle')
    .option('--wip-cap <n>', 'WIP cap for the first owner', '3')
    .action(async (opts: { owner: string; wipCap: string }) => {
      const { root } = globals();
      const cap = Number(opts.wipCap);
      if (!Number.isInteger(cap) || cap < 0)
        throw new UsageError('--wip-cap must be a whole number');
      const { created } = await initLedger(root, [{ handle: opts.owner, wip_cap: cap }]);
      println(
        created.length > 0
          ? `Initialized ledger at ${label()}: ${created.join(', ')}`
          : `Ledger at ${label()} already exists; nothing changed`,
      );
    });

  program
    .command('new')
    .description(`create a record (${RECORD_TYPES.join(', ')})`)
    .argument('<type>', 'record type')
    .requiredOption('--title <text>', 'title')
    .requiredOption('--owner <handle>', 'owner handle')
    .option('--status <status>', 'status (defaults to the first status for the type)')
    .option('--set <key=value>', 'any other field; repeat as needed', collect, [])
    .option('--body <markdown>', 'Markdown body')
    .option('--json', 'print the record as JSON')
    .action(
      async (
        type: string,
        opts: {
          title: string;
          owner: string;
          status?: string;
          set: string[];
          body?: string;
          json?: boolean;
        },
      ) => {
        if (!isRecordType(type)) {
          throw new UsageError(`unknown type "${type}"; use one of ${RECORD_TYPES.join(', ')}`);
        }
        const { root, options } = globals();
        const fields: Record<string, unknown> = {
          ...parseAssignments(opts.set),
          title: opts.title,
          owner: opts.owner,
        };
        if (opts.status !== undefined) fields.status = opts.status;
        const result = await createRecord(
          root,
          { type, fields, ...(opts.body !== undefined ? { body: opts.body } : {}) },
          options,
        );
        report(result, 'Created', opts.json);
      },
    );

  program
    .command('list')
    .description('list records')
    .option('--type <type>', 'only this record type')
    .option('--status <status>', 'only this status')
    .option('--owner <handle>', 'only this owner')
    .option('--text <text>', 'only records containing this text')
    .option('--json', 'print JSON')
    .action(
      async (opts: {
        type?: string;
        status?: string;
        owner?: string;
        text?: string;
        json?: boolean;
      }) => {
        if (opts.type !== undefined && !isRecordType(opts.type)) {
          throw new UsageError(`unknown type "${opts.type}"`);
        }
        const { root } = globals();
        const ledger = await loadLedger(root);
        const records = queryRecords(ledger, {
          ...(opts.type !== undefined && isRecordType(opts.type) ? { type: opts.type } : {}),
          ...(opts.status !== undefined ? { status: opts.status } : {}),
          ...(opts.owner !== undefined ? { owner: opts.owner } : {}),
          ...(opts.text !== undefined ? { text: opts.text } : {}),
        });
        if (opts.json) {
          println(
            JSON.stringify(
              records.map((r) => ({ id: r.id, file: r.file, data: r.data })),
              null,
              2,
            ),
          );
          return;
        }
        if (records.length === 0) {
          println('No records match.');
          return;
        }
        for (const record of records) println(describe(record));
      },
    );

  program
    .command('next')
    .description('start a ready work item: the one named, or the next by due date')
    .argument('[id]', 'work item id')
    .option('--owner <handle>', 'only pick work owned by this handle')
    .option('--json', 'print the started record as JSON')
    .action(async (id: string | undefined, opts: { owner?: string; json?: boolean }) => {
      const { root, options } = globals();
      if (id !== undefined) {
        report(await activateWorkItem(root, id, options), 'Started', opts.json);
        return;
      }
      const result = await startNext(root, {
        ...options,
        ...(opts.owner !== undefined ? { owner: opts.owner } : {}),
      });
      for (const refusal of result.refused) {
        err(`Skipped ${refusal.id}: ${refusal.error.message}\n`);
      }
      if (!result.started) {
        throw new GateError(
          result.refused.length > 0
            ? 'no ready work item passed the gates'
            : 'no ready work item to start',
        );
      }
      report(result.started, 'Started', opts.json);
    });

  program
    .command('close')
    .description('close an active work item or goal (status done)')
    .argument('<id>', 'record id')
    .option('--json', 'print the record as JSON')
    .action(async (id: string, opts: { json?: boolean }) => {
      const { root, options } = globals();
      report(await closeRecord(root, id, options), 'Closed', opts.json);
    });

  program
    .command('stop')
    .description('stop a work item or goal on purpose; stopping counts as progress')
    .argument('<id>', 'record id')
    .requiredOption('--reason <text>', 'why it stopped (appended to the record body)')
    .option('--json', 'print the record as JSON')
    .action(async (id: string, opts: { reason: string; json?: boolean }) => {
      const { root, options } = globals();
      report(await stopRecord(root, id, opts.reason, options), 'Stopped', opts.json);
    });

  program
    .command('repeats')
    .description('count misses that repeat an earlier miss, and show the chains; writes nothing')
    .option('--json', 'print the report as JSON')
    .action(async (opts: { json?: boolean }) => {
      const { root } = globals();
      const report = repeatReport(await loadLedger(root));
      if (opts.json) {
        println(JSON.stringify(report, null, 2));
        return;
      }
      const pct = Math.round(report.rate * 1000) / 10;
      println(
        `${String(report.misses)} misses, ${String(report.repeats)} repeat an earlier miss (${String(pct)}%).`,
      );
      if (report.chains.length === 0) {
        println('No chains of repeats.');
        return;
      }
      for (const chain of report.chains) {
        println(
          `${chain.root}  ${String(chain.length)} times, latest ${chain.latest}  ${
            chain.rootHasCheck ? 'check in place' : 'no check on the first miss'
          }  (${chain.ids.join(', ')})`,
        );
      }
    });

  program
    .command('handoff')
    .description('move every live record owned or checked by one person to another')
    .argument('<from>', 'handle of the person leaving or handing over')
    .requiredOption('--to <handle>', 'handle of the person taking over')
    .option('--json', 'print the changed ids as JSON')
    .action(async (from: string, opts: { to: string; json?: boolean }) => {
      const { root, options } = globals();
      const results = await handoffRecords(root, from, opts.to, options);
      if (opts.json) {
        println(
          JSON.stringify(
            results.map((r) => ({ id: r.id, file: r.file })),
            null,
            2,
          ),
        );
        return;
      }
      if (results.length === 0) {
        println(`${from} owns or checks no live records; nothing changed.`);
        return;
      }
      println(`Handed ${String(results.length)} live record(s) from ${from} to ${opts.to}:`);
      for (const r of results) println(`  ${r.id} (${r.file})`);
    });

  const printImpact = (impact: Impact): void => {
    if (impact.surfaces.length === 0) println(`No active surface cites ${impact.fact}.`);
    else println(`${String(impact.surfaces.length)} surface(s) cite ${impact.fact}:`);
    for (const row of impact.surfaces) {
      const state = row.inSync ? 'in sync' : `OUT OF SYNC ${String(row.daysOutOfSync)} day(s)`;
      // REQ-347: a rendered surface is brought back in sync by brain render.
      const hint =
        row.inSync || row.template === undefined
          ? ''
          : row.stale.some((c) => c.retired)
            ? '  remove or replace the retired cite'
            : `  run "brain render ${row.id}"`;
      println(
        `  ${row.id}  ${state.padEnd(22)} ${row.person.padEnd(14)} ${oneLine(row.location)}${hint}`,
      );
    }
    // SPEC-0024 (REQ-459): facts that depend on this one, and the surfaces that cite them.
    if (impact.dependents.length > 0) {
      println(`${String(impact.dependents.length)} fact(s) depend on ${impact.fact}:`);
      for (const row of impact.dependents) {
        const state = !row.inSync
          ? `OUT OF SYNC ${String(row.daysOutOfSync)} day(s)`
          : row.direct
            ? 'in sync'
            : 'at risk';
        const path = row.direct ? 'direct' : `via ${row.via.join(' -> ')}`;
        const value = row.value === undefined ? '' : ` (value: ${oneLine(row.value)})`;
        println(
          `  ${row.id}  ${state.padEnd(22)} ${row.person.padEnd(14)} ${path}  "${oneLine(row.title)}"${value}`,
        );
      }
    }
    if (impact.downstreamSurfaces.length > 0) {
      println('Downstream surfaces (they cite a dependent fact):');
      for (const row of impact.downstreamSurfaces) {
        const state = row.inSync ? 'at risk' : `OUT OF SYNC ${String(row.daysOutOfSync)} day(s)`;
        println(
          `  ${row.id}  ${state.padEnd(22)} ${row.person.padEnd(14)} via ${row.via.join(' -> ')}  ${oneLine(row.location)}`,
        );
      }
    }
    if (impact.truncated) {
      println('The dependency walk stopped at its limit; these lists are incomplete.');
    }
    if (impact.dependents.some((d) => d.direct && !d.inSync)) {
      println(
        'Each fact out of sync: its owner runs "brain change <id>" if it changed, or "brain verify <id>" if it still holds.',
      );
    }
    if (impact.notify.length > 0) {
      println('Tell:');
      for (const n of impact.notify) {
        println(`  ${n.person}: ${[...n.surfaces, ...(n.facts ?? [])].join(', ')}`);
      }
    }
  };

  const printTrace = (trace: Trace): void => {
    const f = trace.fact;
    println(`${f.id}  ${oneLine(f.title)}`);
    println(
      `  status: ${f.status}  grade: ${f.grade}  owner: ${oneLine(f.owner)}${f.value === undefined ? '' : `  value: ${oneLine(f.value)}`}`,
    );
    const sync =
      f.status !== 'current'
        ? 'not checked (retired)'
        : trace.inSync
          ? 'in sync'
          : `OUT OF SYNC (G7: ${trace.stale.map((s) => s.fact).join(', ')})`;
    println(`  updated: ${f.updated}  verified: ${f.verified ?? 'never'}  sync: ${sync}`);
    println();
    println('Sources:');
    println(`  summary: ${oneLine(f.source)} (${f.source_date})`);
    const hop = (h: SourceHop, depth: number): void => {
      const pad = '  '.repeat(depth + 1);
      const date = h.date === undefined ? '' : ` (${h.date})`;
      const note = h.note === undefined ? '' : ` [${oneLine(h.note)}]`;
      println(`${pad}${depth === 0 ? '- ' : 'via '}${oneLine(h.ref)}${date}${note}`);
      if (h.via !== undefined) hop(h.via, depth + 1);
    };
    for (const h of f.sources ?? []) hop(h, 0);
    println();
    println('Upstream (depends_on):');
    if (trace.upstream.length === 0) println('  none');
    const up = (nodes: TraceUpNode[], depth: number): void => {
      for (const n of nodes) {
        const pad = '  '.repeat(depth + 1);
        if (!n.exists) {
          println(`${pad}- ${n.id}  MISSING (not a fact in this ledger)`);
          continue;
        }
        const value = n.value === undefined ? '' : `value: ${oneLine(n.value)}, `;
        const state = n.status === 'retired' ? 'RETIRED' : n.inSync ? 'in sync' : 'STALE';
        const repeat =
          n.repeat === 'cycle' ? '  (cycle)' : n.repeat === 'shown' ? '  (shown above)' : '';
        println(
          `${pad}- ${n.id}  ${oneLine(n.title ?? '')}  [${value}updated: ${n.updated ?? '?'}]  ${state}${repeat}`,
        );
        up(n.upstream, depth + 1);
      }
    };
    up(trace.upstream, 0);
    println();
    println('Downstream:');
    if (trace.surfaces.length === 0 && trace.downstream.length === 0) println('  none');
    const surf = (s: TraceSurface, depth: number): void => {
      const rendered = s.rendered === undefined ? '' : `, rendered: ${s.rendered}`;
      println(
        `${'  '.repeat(depth + 1)}- ${s.id}  ${oneLine(s.location)}  (owner: ${oneLine(s.owner)}, verified: ${s.verified}${rendered})  ${s.inSync ? 'in sync' : 'OUT OF SYNC'}`,
      );
    };
    for (const s of trace.surfaces) surf(s, 0);
    const down = (nodes: TraceDownNode[], depth: number): void => {
      for (const n of nodes) {
        const value = n.value === undefined ? '' : `, value: ${oneLine(n.value)}`;
        const repeat = n.repeat === 'shown' ? '  (shown above)' : '';
        println(
          `${'  '.repeat(depth + 1)}- ${n.id}  ${oneLine(n.title)}  (owner: ${oneLine(n.owner)}${value})  ${n.inSync ? 'in sync' : 'OUT OF SYNC'}${repeat}`,
        );
        for (const s of n.surfaces) surf(s, depth + 1);
        down(n.downstream, depth + 1);
      }
    };
    down(trace.downstream, 0);
    if (trace.truncated) println('The walk stopped at its limit; the trees are incomplete.');
  };

  program
    .command('change')
    .description(
      "change a fact's claim, keep the old one in its body, and list who must update what",
    )
    .argument('<id>', 'FACT id')
    .requiredOption('--title <claim>', 'the new claim')
    .requiredOption('--reason <text>', 'why it changed')
    .option('--set <key=value>', 'other fact fields, such as source, grade or value', collect, [])
    .option('--render', 'then render every rendered surface that cites the fact (SPEC-0020)')
    .option('--json', 'print the result as JSON')
    .action(
      async (
        id: string,
        opts: { title: string; reason: string; set: string[]; render?: boolean; json?: boolean },
      ) => {
        const { root, options } = globals();
        const { result, impact } = await changeFact(
          root,
          id,
          { title: opts.title, reason: opts.reason, fields: parseAssignments(opts.set) },
          options,
        );
        // REQ-347: the change is written first and kept even when a render is refused.
        const rendered =
          opts.render === true
            ? await renderSurfaces(
                root,
                impact.surfaces.filter((s) => s.template !== undefined).map((s) => s.id),
                options,
              )
            : undefined;
        const refused = rendered?.some((r) => r.state === 'refused') === true;
        if (opts.json) {
          println(
            JSON.stringify(
              {
                id: result.id,
                file: result.file,
                impact,
                ...(rendered ? { rendered: rendered.map(renderJson) } : {}),
              },
              null,
              2,
            ),
          );
        } else {
          println(`Changed ${result.id} (${result.file}): ${oneLine(result.data.title)}`);
          printImpact(impact);
          if (rendered !== undefined) {
            println(
              rendered.length === 0
                ? 'No rendered surface cites it; nothing to render.'
                : 'Rendered:',
            );
            for (const r of rendered) println(renderLine(r));
          }
        }
        if (refused) throw new CheckFailed();
      },
    );

  program
    .command('render')
    .description(
      'fill rendered surfaces from their templates and facts (SPEC-0020); sets rendered, never verified',
    )
    .argument('[id]', 'one SURF id; default every active surface with a template')
    .option('--check', 'write nothing; exit 1 unless every output is current')
    .option('--json', 'print JSON')
    .action(async (id: string | undefined, opts: { check?: boolean; json?: boolean }) => {
      const { root, options } = globals();
      const loaded = await loadLedger(root);
      if (
        id === undefined &&
        !loaded.records.some(isRenderedSurface) &&
        invalidSurfaces(loaded).length === 0
      ) {
        if (opts.json) println(JSON.stringify({ surfaces: [] }, null, 2));
        else println(`No rendered surface in ${label()}: no active surface has a template.`);
        return;
      }
      const results = await renderSurfaces(root, id === undefined ? undefined : [id], {
        ...options,
        ...(opts.check === true ? { check: true } : {}),
      });
      if (opts.json) {
        println(JSON.stringify({ surfaces: results.map(renderJson) }, null, 2));
      } else {
        for (const r of results) println(renderLine(r));
      }
      const failed =
        opts.check === true
          ? results.some((r) => r.state !== 'current')
          : results.some((r) => r.state === 'refused');
      if (failed) throw new CheckFailed();
    });

  program
    .command('scan')
    .description(
      'search local text files for old claims and values of changed facts (SPEC-0020); writes nothing',
    )
    .argument('<path>', 'a folder or one file')
    .option('--ext <list>', 'file types to read, comma separated, replacing the default list')
    .option('--fact <id>', 'only this fact')
    .option('--since <date>', 'only changes on or after this date')
    .option('--json', 'print JSON')
    .action(
      async (
        path: string,
        opts: { ext?: string; fact?: string; since?: string; json?: boolean },
      ) => {
        const { root } = globals();
        if (opts.since !== undefined && !isIsoDate(opts.since)) {
          throw new UsageError(`--since must be YYYY-MM-DD, got "${opts.since}"`);
        }
        if (opts.fact !== undefined && !/^FACT-\d{4,}$/.test(opts.fact)) {
          throw new UsageError(`--fact must be a fact id like FACT-0001, got "${opts.fact}"`);
        }
        let extensions: string[] | undefined;
        if (opts.ext !== undefined) {
          extensions = opts.ext
            .split(',')
            .map((e) => e.trim().toLowerCase())
            .filter((e) => e.length > 0)
            .map((e) => (e.startsWith('.') ? e : `.${e}`));
          if (extensions.length === 0 || extensions.some((e) => !/^\.[a-z0-9]+$/.test(e))) {
            throw new UsageError('--ext expects a list such as md,txt,html');
          }
        }
        const ledger = await loadLedger(root);
        if (opts.fact !== undefined) {
          const named = ledger.records.find((r) => r.id === opts.fact);
          if (named === undefined) {
            throw new UsageError(`--fact ${opts.fact} does not exist in ${label()}`);
          }
          if (named.data.type !== 'fact') {
            throw new UsageError(`--fact ${opts.fact} is a ${named.type}, not a fact`);
          }
        }
        let result: ScanResult;
        try {
          result = await scanPath(ledger, resolve(cwd, path), path, {
            ...(extensions !== undefined ? { extensions } : {}),
            ...(opts.fact !== undefined ? { fact: opts.fact } : {}),
            ...(opts.since !== undefined ? { since: opts.since } : {}),
          });
        } catch (error) {
          if (error instanceof ScanPathError) throw new UsageError(oneLine(error.message));
          throw error;
        }
        if (opts.json) {
          println(JSON.stringify(scanJson(result), null, 2));
        } else {
          printScan(result);
        }
        if (result.matches.length > 0) throw new CheckFailed();
        if (result.incomplete) {
          throw new UsageError(
            'the scan stopped early at a limit and found no match, so a clean result cannot be claimed; scan a smaller folder',
          );
        }
      },
    );

  const printScan = (result: ScanResult): void => {
    // REQ-354: no line of a scanned file is ever printed; only ledger text, made one line.
    for (const m of result.matches) {
      println(
        `${oneLine(m.file)}:${String(m.line)}: ${m.fact} old ${m.kind} "${oneLine(m.needle)}" (changed ${m.date}, now "${oneLine(m.current)}") ${m.match}, ${m.linked ?? 'unlinked'}`,
      );
    }
    for (const note of result.notes) println(`note: ${oneLine(note)}`);
    const skippedFiles = Object.entries(result.files.skipped);
    const skippedTotal = skippedFiles.reduce((n, [, k]) => n + k, 0);
    println(
      `Scanned ${oneLine(result.root)}: ${String(result.files.read)} file(s) read, ${String(skippedTotal)} skipped${
        skippedTotal > 0 ? ` (${skippedFiles.map(([r, n]) => `${r} ${String(n)}`).join(', ')})` : ''
      }; ${String(result.needles.length)} needle(s) used, ${String(result.skipped.length)} skipped; ${String(result.matches.length)} match(es)${
        result.incomplete ? '; INCOMPLETE' : ''
      }.`,
    );
    if (result.needles.length === 0) {
      println(
        'No old claim or value to look for: no current fact has a Changed section with a usable Was line.',
      );
    }
  };

  program
    .command('impact')
    .description('list every surface that repeats a fact and whether it is in sync; writes nothing')
    .argument('<id>', 'FACT id')
    .option('--json', 'print JSON')
    .action(async (id: string, opts: { json?: boolean }) => {
      const { root, options } = globals();
      const impact = impactOf(await loadLedger(root), id, options.today ?? todayIso());
      if (opts.json) println(JSON.stringify(impact, null, 2));
      else printImpact(impact);
    });

  program
    .command('trace')
    .description(
      "show a fact's source chain, the facts it depends on and what depends on it; writes nothing",
    )
    .argument('<id>', 'FACT id')
    .option('--json', 'print JSON')
    .action(async (id: string, opts: { json?: boolean }) => {
      const { root } = globals();
      const ledger = await loadLedger(root);
      const trace = traceFact(ledger, id);
      if (trace === undefined) {
        // SPEC-0024 (REQ-458): exit 1 for anything that is not a loaded fact.
        const record = findRecord(ledger, id);
        const why = ledger.invalidIds.includes(id)
          ? `${id} has schema errors; run "brain check" and fix them first`
          : record
            ? `${id} is a ${record.type}, not a fact`
            : `${oneLine(id)} not found`;
        throw new GateError(why);
      }
      if (opts.json) println(JSON.stringify(trace, null, 2));
      else printTrace(trace);
    });

  program
    .command('verify')
    .description(
      'record that a surface was checked against the facts it cites today, or that a fact still holds',
    )
    .argument('<id>', 'SURF or FACT id')
    .option('--note <text>', 'what was checked or changed')
    .option('--json', 'print the record as JSON')
    .action(async (id: string, opts: { note?: string; json?: boolean }) => {
      const { root, options } = globals();
      report(await verifyRecord(root, id, opts.note ?? '', options), 'Verified', opts.json);
    });

  program
    .command('timeline')
    .description('dated events, oldest first: created, changed, verified, stopped, handed off')
    .option('--since <date>', 'only events on or after this date')
    .option('--id <id>', 'only this record')
    .option('--json', 'print JSON')
    .action(async (opts: { since?: string; id?: string; json?: boolean }) => {
      if (opts.since !== undefined && !isIsoDate(opts.since)) {
        throw new UsageError('--since must be YYYY-MM-DD');
      }
      const { root } = globals();
      const events = timeline(await loadLedger(root), {
        ...(opts.since !== undefined ? { since: opts.since } : {}),
        ...(opts.id !== undefined ? { id: opts.id } : {}),
      });
      if (opts.json) {
        println(JSON.stringify(events, null, 2));
        return;
      }
      if (events.length === 0) println('No events.');
      for (const e of events)
        println(`${e.date}  ${e.id.padEnd(10)} ${e.kind.padEnd(10)} ${e.text}`);
    });

  program
    .command('metrics')
    .description('a snapshot of the ledger: work, WIP, surfaces in sync, misses and check problems')
    .option('--json', 'print JSON')
    .option('--record', 'append the snapshot to metrics.jsonl in the ledger')
    .option('--history', 'print one row per recorded snapshot')
    .action(async (opts: { json?: boolean; record?: boolean; history?: boolean }) => {
      const { root, options } = globals();
      if (opts.history) {
        const rows = await metricsHistory(root);
        if (opts.json) {
          println(JSON.stringify(rows, null, 2));
          return;
        }
        if (rows.length === 0) {
          println('No snapshots recorded yet; run "brain metrics --record".');
          return;
        }
        println(
          'date        open  overdue  out-of-sync  oldest-days  open-misses  repeat-rate  problems',
        );
        for (const r of rows) {
          const problems = Object.values(r.issues).reduce((a, b) => (a ?? 0) + (b ?? 0), 0) ?? 0;
          println(
            `${r.date}  ${String(r.work.open).padStart(4)}  ${String(r.work.overdue).padStart(7)}  ${String(r.surfaces.outOfSync).padStart(11)}  ${String(r.surfaces.oldestDaysOutOfSync).padStart(11)}  ${String(r.misses.open).padStart(11)}  ${String(r.misses.repeatRate).padStart(11)}  ${String(problems).padStart(8)}`,
          );
        }
        return;
      }
      const loadedLedger = await loadLedger(root);
      const snap = metricsSnapshot(loadedLedger, options.today ?? todayIso());
      // SPEC-0022 (REQ-413): a runs part only when runs.jsonl has an ended run.
      const runLines = await readRuns(root);
      if (runLines.some((r) => r.event === 'end')) snap.runs = runCosts(loadedLedger, runLines);
      if (opts.record) await recordMetrics(root, snap);
      if (opts.json) {
        println(JSON.stringify(snap, null, 2));
      } else {
        println(`Metrics for ${label()} on ${snap.date}`);
        println(
          `  work: ${String(snap.work.open)} open, ${String(snap.work.active)} active, ${String(snap.work.overdue)} overdue${snap.work.overdueIds.length ? ` (${snap.work.overdueIds.join(', ')})` : ''}`,
        );
        for (const w of snap.wip)
          println(`  wip: ${w.person} ${String(w.active)} of ${String(w.cap)}`);
        println(
          `  surfaces: ${String(snap.surfaces.active)} active, ${String(snap.surfaces.outOfSync)} out of sync, oldest ${String(snap.surfaces.oldestDaysOutOfSync)} day(s)`,
        );
        println(
          `  misses: ${String(snap.misses.open)} open, repeat rate ${String(Math.round(snap.misses.repeatRate * 1000) / 10)}%`,
        );
        const gates = Object.entries(snap.issues);
        println(
          `  check problems: ${gates.length === 0 ? 'none' : gates.map(([g, n]) => `${g} ${String(n)}`).join(', ')}`,
        );
        if (snap.runs !== undefined) println(formatRunCosts(snap.runs));
      }
      if (opts.record && !opts.json) println(`Recorded in ${label()}/metrics.jsonl`);
    });

  program
    .command('check')
    .description(
      'validate every record and run the gates; exits 1 on any problem. Date warnings (freshness, exit clock, scope lock) are printed but exit 0 unless --strict is given',
    )
    .option('--json', 'print issues and warnings as JSON')
    .option('--strict', 'exit 1 on warnings too')
    .action(async (opts: { json?: boolean; strict?: boolean }) => {
      const { root, options } = globals();
      const ledger = await loadLedger(root);
      const today = options.today ?? todayIso();
      const issues = checkLedger(ledger, today);
      const warnings = checkWarnings(ledger, today);
      const failed = issues.length > 0 || (opts.strict === true && warnings.length > 0);
      if (opts.json) {
        println(
          JSON.stringify(
            { ok: !failed, records: ledger.records.length, issues, warnings },
            null,
            2,
          ),
        );
      } else {
        for (const issue of issues) err(`${formatIssue(issue)}\n`);
        for (const warning of warnings) err(`warning: ${formatIssue(warning)}\n`);
        if (issues.length === 0) {
          println(
            `OK: ${String(ledger.records.length)} records in ${label()} pass schema, links and gates G1 to G6.${
              warnings.length > 0 ? ` ${String(warnings.length)} warning(s).` : ''
            }`,
          );
        } else {
          err(
            `${String(issues.length)} problem(s)${
              warnings.length > 0 ? ` and ${String(warnings.length)} warning(s)` : ''
            } in ${label()}\n`,
          );
        }
        if (failed && issues.length === 0)
          err(`--strict: ${String(warnings.length)} warning(s) in ${label()}\n`);
      }
      if (failed) throw new CheckFailed();
    });

  const person = (ledger: Ledger, as: string | undefined): string => {
    const handle = as ?? env.BRAIN_AS ?? ledger.config?.owners[0]?.handle;
    if (handle === undefined) throw new UsageError('pass --as <handle>; config.yaml has no owners');
    if (!ledger.config?.owners.some((o) => o.handle === handle)) {
      throw new UsageError(`${handle} is not an owner in config.yaml`);
    }
    return handle;
  };
  const dateArg = (value: string | undefined, name: string): string | undefined => {
    if (value !== undefined && !isIsoDate(value))
      throw new UsageError(`${name} must be YYYY-MM-DD, got "${value}"`);
    return value;
  };
  const agendaLine = (item: AgendaItem): string => {
    const bits = [item.status];
    if (item.estimate_minutes) bits.push(`${String(item.estimate_minutes)} min`);
    if (item.when) bits.push(`when: ${item.when}`);
    bits.push(item.late ? `LATE, due ${item.due}` : `due ${item.due}`);
    return `  ${item.id} ${item.title} (${bits.join(', ')})`;
  };

  program
    .command('capture')
    .description('capture one line into triage for its owner to sort')
    .argument('<title>', 'what to capture')
    .option('--owner <handle>', 'whose triage it lands in (default: BRAIN_AS or the first owner)')
    .option('--note <text>', 'a longer note')
    .option('--json', 'print the record as JSON')
    .action(async (title: string, opts: { owner?: string; note?: string; json?: boolean }) => {
      const { root, options } = globals();
      const owner = person(await loadLedger(root), opts.owner);
      const input = { title, owner, ...(opts.note !== undefined ? { note: opts.note } : {}) };
      report(await captureItem(root, input, options), 'Captured', opts.json);
    });

  program
    .command('triage')
    .description('sort a triage item: accept, decline, duplicate or snooze')
    .argument('<id>', 'work item id')
    .argument('<action>', 'accept | decline | duplicate | snooze')
    .option('--owner <handle>', 'accept: who owns it')
    .option('--next <text>', 'accept: the first concrete step')
    .option('--due <date>', 'accept: due date')
    .option('--plan <date>', 'accept: plan it for this day')
    .option('--reason <text>', 'decline: why')
    .option('--of <id>', 'duplicate: the item it duplicates')
    .option('--until <date>', 'snooze: hide until this date')
    .option('--json', 'print the record as JSON')
    .action(
      async (
        id: string,
        action: string,
        opts: {
          owner?: string;
          next?: string;
          due?: string;
          plan?: string;
          reason?: string;
          of?: string;
          until?: string;
          json?: boolean;
        },
      ) => {
        const { root, options } = globals();
        let input: TriageAction;
        if (action === 'accept') {
          const due = dateArg(opts.due, '--due');
          const plan = dateArg(opts.plan, '--plan');
          input = {
            action,
            ...(opts.owner !== undefined ? { owner: opts.owner } : {}),
            ...(opts.next !== undefined ? { next_action: opts.next } : {}),
            ...(due !== undefined ? { due } : {}),
            ...(plan !== undefined ? { planned_for: plan } : {}),
          };
        } else if (action === 'decline') {
          if (opts.reason === undefined) throw new UsageError('decline needs --reason');
          input = { action, reason: opts.reason };
        } else if (action === 'duplicate') {
          if (opts.of === undefined) throw new UsageError('duplicate needs --of <id>');
          input = { action, of: opts.of };
        } else if (action === 'snooze') {
          const until = dateArg(opts.until, '--until');
          if (until === undefined) throw new UsageError('snooze needs --until <date>');
          input = { action, until };
        } else {
          throw new UsageError(`unknown triage action "${action}"`);
        }
        report(await triageItem(root, id, input, options), 'Triaged', opts.json);
      },
    );

  program
    .command('plan')
    .description('plan a work item for a day, with an estimate and a when')
    .argument('<id>', 'work item id')
    .option('--date <date>', 'the day (default today)')
    .option('--clear', 'take it off any day')
    .option('--estimate <minutes>', 'estimate in minutes')
    .option('--when <text>', 'when and where, for example "after standup"')
    .option('--json', 'print the record as JSON')
    .action(
      async (
        id: string,
        opts: { date?: string; clear?: boolean; estimate?: string; when?: string; json?: boolean },
      ) => {
        const { root, options } = globals();
        const date = opts.clear
          ? null
          : (dateArg(opts.date, '--date') ?? options.today ?? todayIso());
        let estimate: number | undefined;
        if (opts.estimate !== undefined) {
          estimate = Number(opts.estimate);
          if (!Number.isInteger(estimate) || estimate <= 0)
            throw new UsageError('--estimate must be a whole number of minutes');
        }
        const input: PlanInput = {
          date,
          ...(estimate !== undefined ? { estimate_minutes: estimate } : {}),
          ...(opts.when !== undefined ? { when: opts.when } : {}),
        };
        report(await planItem(root, id, input, options), 'Planned', opts.json);
      },
    );

  program
    .command('routine-done')
    .description('mark this occurrence of a routine done and move it to its next date')
    .argument('<id>', 'routine id')
    .option('--note <text>', 'a note for the record')
    .option('--json', 'print the record as JSON')
    .action(async (id: string, opts: { note?: string; json?: boolean }) => {
      const { root, options } = globals();
      const result = await completeRoutine(root, id, opts.note ?? '', options);
      if (opts.json) report(result, 'Done', true);
      else
        println(
          `Done ${result.id}. Next due ${result.data.type === 'work_item' ? result.data.due : ''}`,
        );
    });

  program
    .command('today')
    .description("show one person's day: planned, carried over, due, routines and triage")
    .option('--as <handle>', 'whose day (default: BRAIN_AS or the first owner)')
    .option('--json', 'print JSON')
    .action(async (opts: { as?: string; json?: boolean }) => {
      const { root, options } = globals();
      const ledger = await loadLedger(root);
      const who = person(ledger, opts.as);
      const agenda = agendaFor(ledger, who, options.today ?? todayIso());
      if (opts.json) {
        println(JSON.stringify(agenda, null, 2));
        return;
      }
      println(`${who}, ${agenda.date}`);
      println(
        `Planned ${String(agenda.plannedMinutes)} of ${String(agenda.dayMinutes)} min${agenda.overCapacity ? ' (over capacity: move something)' : ''}`,
      );
      const block = (title: string, items: AgendaItem[], empty: string): void => {
        println('');
        println(`${title} (${String(items.length)})`);
        if (items.length === 0) println(`  ${empty}`);
        for (const item of items) println(agendaLine(item));
      };
      if (agenda.carriedOver.length > 0) block('Carried over', agenda.carriedOver, '');
      block('Today', agenda.planned, 'Nothing planned. Use brain plan <id>.');
      block('Due or late', agenda.due, 'Nothing due.');
      block('Routines this week', agenda.routines, 'None due.');
      block('Triage', agenda.triage, 'Empty.');
    });

  // SPEC-0025 (draft): ranked search and the day, week and month list. Both only read.
  program
    .command('find')
    .description('search every record, ranked, with a snippet; forgives a typo; writes nothing')
    .argument('<query...>', 'words to find')
    .option('--type <type>', 'only this record type')
    .option('--status <status>', 'only this status')
    .option('--owner <handle>', 'only this owner (or the holder of a role)')
    .option('--limit <n>', `hits to show, 1 to ${String(SEARCH_MAX_LIMIT)}`, '20')
    .option('--json', 'print JSON')
    .action(
      async (
        words: string[],
        opts: { type?: string; status?: string; owner?: string; limit: string; json?: boolean },
      ) => {
        const query = words.join(' ').trim();
        if (query.length === 0) throw new UsageError('give some words to find');
        if (opts.type !== undefined && !isRecordType(opts.type)) {
          throw new UsageError(`unknown type "${opts.type}"`);
        }
        const limit = Number(opts.limit);
        if (!Number.isInteger(limit) || limit < 1 || limit > SEARCH_MAX_LIMIT) {
          throw new UsageError(`--limit must be 1 to ${String(SEARCH_MAX_LIMIT)}`);
        }
        const { root } = globals();
        const result = searchLedger(await loadLedger(root), query, {
          ...(opts.type !== undefined && isRecordType(opts.type) ? { type: opts.type } : {}),
          ...(opts.status !== undefined ? { status: opts.status } : {}),
          ...(opts.owner !== undefined ? { owner: opts.owner } : {}),
          limit,
        });
        // A zero-hit query is a local signal (SPEC-0027, REQ-491); the output is unchanged.
        if (result.total === 0) await signal({ kind: 'search_zero', source: 'cli', query });
        if (opts.json) {
          println(JSON.stringify(result, null, 2));
          return;
        }
        if (result.hits.length === 0) {
          println('No records match.');
          return;
        }
        for (const hit of result.hits) {
          const where = hit.match === 'field' ? `field ${hit.field ?? ''}` : hit.match;
          println(
            `${hit.id}  ${hit.type} ${hit.status} ${oneLine(hit.owner)}  [${where}${hit.fuzzy ? ', fuzzy' : ''}] ${oneLine(hit.title)}`,
          );
          if (hit.snippet) println(`    ${oneLine(hit.snippet)}`);
        }
        if (result.total > result.hits.length) {
          println(`${String(result.hits.length)} of ${String(result.total)} shown; use --limit.`);
        }
      },
    );

  program
    .command('todo')
    .description(
      "print a person's to-do list for a day, a week or a month, from the ledger's own checks; writes nothing",
    )
    .option('--day', 'today (the default)')
    .option('--week', 'today and the next 6 days')
    .option('--month', 'today and the next 29 days')
    .option('--as <handle>', 'whose list (default: BRAIN_AS or the first owner)')
    .option('--all', 'one list per current owner')
    .option('--format <format>', 'text, md or json', 'text')
    .action(
      async (opts: {
        day?: boolean;
        week?: boolean;
        month?: boolean;
        as?: string;
        all?: boolean;
        format: string;
      }) => {
        const chosen = (['day', 'week', 'month'] as const).filter((h) => opts[h] === true);
        if (chosen.length > 1) throw new UsageError('give one of --day, --week or --month');
        const horizon: TodoHorizon = chosen[0] ?? 'day';
        if (opts.all && opts.as !== undefined) throw new UsageError('give --as or --all, not both');
        if (!['text', 'md', 'json'].includes(opts.format)) {
          throw new UsageError(`--format must be text, md or json, got "${opts.format}"`);
        }
        const { root, options } = globals();
        const ledger = await loadLedger(root);
        const today = options.today ?? todayIso();
        const proposals = await listProposals(ledger, today);
        const lists = opts.all ? buildTodoAll(ledger, proposals, today, horizon) : undefined;
        const todos = lists
          ? lists.people
          : [buildTodo(ledger, proposals, today, { horizon, person: person(ledger, opts.as) })];
        if (opts.format === 'json') {
          println(JSON.stringify(lists ?? todos[0], null, 2));
          return;
        }
        const format = opts.format === 'md' ? formatTodoMarkdown : formatTodo;
        out(todos.map(format).join('\n'));
      },
    );

  program
    .command('context')
    .description('print a Markdown brief of where things stand, for any AI or new teammate')
    .option('--out <file>', 'write it to a file instead')
    .action(async (opts: { out?: string }) => {
      const { root, options } = globals();
      const brief = contextBrief(await loadLedger(root), options.today ?? todayIso());
      if (opts.out !== undefined) {
        await writeFile(resolve(cwd, opts.out), brief, 'utf8');
        println(`Wrote the brief to ${opts.out}`);
      } else out(brief);
    });

  const minutes = (raw: string, name: string): number => {
    const n = Number(raw);
    if (!Number.isInteger(n) || n <= 0) throw new UsageError(`${name} must be a whole number`);
    return n;
  };

  program
    .command('step')
    .description('propose a step under a project: one outcome, a done test and a small estimate')
    .argument('<project-id>', 'the project work item')
    .argument('<title>', 'the one outcome of this step')
    .requiredOption('--done-test <text>', 'a command to run or an outcome to observe')
    .requiredOption('--estimate <minutes>', 'estimate in minutes, inside the step size limit')
    .option('--step <n>', 'step number (default: the next free one)')
    .option('--owner <handle>', "owner (default: the project's owner)")
    .option('--due <date>', "due date (default: the project's due date)")
    .option('--json', 'print the record as JSON')
    .action(
      async (
        projectId: string,
        title: string,
        opts: {
          doneTest: string;
          estimate: string;
          step?: string;
          owner?: string;
          due?: string;
          json?: boolean;
        },
      ) => {
        const { root, options } = globals();
        const due = dateArg(opts.due, '--due');
        const result = await createStep(
          root,
          projectId,
          {
            title,
            doneTest: opts.doneTest,
            estimateMinutes: minutes(opts.estimate, '--estimate'),
            ...(opts.step !== undefined ? { step: minutes(opts.step, '--step') } : {}),
            ...(opts.owner !== undefined ? { owner: opts.owner } : {}),
            ...(due !== undefined ? { due } : {}),
          },
          options,
        );
        report(result, 'Proposed step', opts.json);
      },
    );

  program
    .command('brief')
    .description('print the brief for one work item: the whole handoff to a fresh worker')
    .argument('<id>', 'work item id')
    .option('--out <file>', 'write it to a file instead')
    .action(async (id: string, opts: { out?: string }) => {
      const { root, options } = globals();
      const brief = taskBrief(await loadLedger(root), id, options.today ?? todayIso());
      if (opts.out !== undefined) {
        await writeFile(resolve(cwd, opts.out), brief, 'utf8');
        println(`Wrote the brief for ${id} to ${opts.out}`);
      } else out(brief);
    });

  program
    .command('project')
    .description(
      'show a project: steps done, next ready, waiting on verification, sent back, blocked',
    )
    .argument('<id>', 'project work item id')
    .option('--json', 'print JSON')
    .action(async (id: string, opts: { json?: boolean }) => {
      const { root } = globals();
      const progress = projectProgress(await loadLedger(root), id);
      if (opts.json) println(JSON.stringify(progress, null, 2));
      else out(formatProgress(progress));
    });

  program
    .command('step-report')
    .description('append a Step report to a step; it never changes status or the done test')
    .argument('<id>', 'step id')
    .requiredOption(
      '--file <path>',
      'Markdown with What changed, Evidence, Done test result and Left over',
    )
    .option('--json', 'print the record as JSON')
    .action(async (id: string, opts: { file: string; json?: boolean }) => {
      const { root, options } = globals();
      let text: string;
      try {
        text = await readFile(resolve(cwd, opts.file), 'utf8');
      } catch {
        throw new UsageError(`cannot read ${opts.file}`);
      }
      const result = await reportStep(root, id, parseStepReport(text), options);
      if (opts.json) report(result, 'Reported', true);
      else
        println(`Added a Step report to ${result.id} (${result.file}); a verifier checks it next.`);
    });

  program
    .command('step-verify')
    .description(
      'append a Verification (pass or fail) to a step, or to a work item checked by proof; it never changes status',
    )
    .argument('<id>', 'step id')
    .option('--verdict <verdict>', 'pass or fail')
    .option('--by <label>', 'who or what verified it')
    .option('--note <text>', 'the evidence: what was run or inspected and what it showed')
    .option(
      '--run <command>',
      'run a command named word for word in backticks in the done test; the exit code gives the verdict (not with --verdict or --by)',
    )
    .option('--json', 'print the record as JSON')
    .action(
      async (
        id: string,
        opts: { verdict?: string; by?: string; note?: string; run?: string; json?: boolean },
      ) => {
        const { root, options } = globals();
        if (opts.run !== undefined) {
          if (opts.verdict !== undefined || opts.by !== undefined || opts.note !== undefined) {
            throw new UsageError(
              '--run takes its verdict from the exit code; do not pass --verdict, --by or --note with it',
            );
          }
          // Refused before anything runs unless the done test names the command (REQ-292).
          const command = await commandForVerification(root, id, opts.run);
          const ran = await runCommand(command, cwd);
          const result = await verifyByCommand(
            root,
            id,
            { ...ran, ci: env.CI === 'true' },
            options,
          );
          const verdict = ran.exitCode === 0 ? 'pass' : 'fail';
          if (opts.json) report(result, 'Verified', true);
          else
            println(
              `Ran the done test command (exit code ${String(ran.exitCode)}) and added a Verification (${verdict}) to ${result.id} (${result.file}); ${
                verdict === 'pass'
                  ? 'a person reads it and closes the item.'
                  : 'the item goes back to a worker.'
              }`,
            );
          return;
        }
        if (opts.verdict !== 'pass' && opts.verdict !== 'fail') {
          throw new UsageError('--verdict must be pass or fail (or use --run)');
        }
        if (opts.by === undefined) throw new UsageError('--by is required with --verdict');
        const evidence = opts.note ?? 'Ran the done test as written.';
        const result = await verifyStep(root, id, opts.verdict, opts.by, evidence, options);
        if (opts.json) report(result, 'Verified', true);
        else
          println(
            `Added a Verification (${opts.verdict}) to ${result.id} (${result.file}); ${
              opts.verdict === 'pass'
                ? 'a person reads it and closes the step.'
                : 'the step goes back to a worker.'
            }`,
          );
      },
    );

  const confirm = async (target: string, verb: string): Promise<void> => {
    const tty: boolean = context.isTTY ?? process.stdin.isTTY;
    if (!tty) {
      throw new GateError(
        `brain ${verb} asks a person to type the target id on a terminal, and standard input is not a terminal; nothing changed`,
      );
    }
    const ask = context.ask ?? askTerminal;
    // Closing the prompt (Ctrl+D or Ctrl+C) rejects the question; that is a cancel, not a crash.
    const answer = (
      await ask(`Type ${target} to ${verb} it (anything else cancels): `).catch(() => '')
    ).trim();
    if (answer !== target) throw new GateError(`${verb} cancelled; nothing changed`);
  };

  program
    .command('proposals')
    .description('list proposals waiting for a person (SPEC-0015); writes nothing')
    .option('--in-place', 'also list work items proposed in place')
    .option('--json', 'print JSON')
    .action(async (opts: { inPlace?: boolean; json?: boolean }) => {
      const { root, options } = globals();
      const ledger = await loadLedger(root);
      const today = options.today ?? todayIso();
      const waiting = await listProposals(ledger, today);
      const inPlace = opts.inPlace ? listProposedInPlace(ledger, today) : undefined;
      if (opts.json) {
        println(JSON.stringify({ proposals: waiting, ...(inPlace ? { inPlace } : {}) }, null, 2));
        return;
      }
      if (waiting.length === 0) println(`No proposals waiting in ${label()}/proposals.`);
      else {
        println(`Proposals waiting in ${label()}/proposals, oldest first:`);
        for (const entry of waiting) println(entryLine(entry));
      }
      println(`${String(waiting.length)} waiting.`);
      if (inPlace) {
        println('');
        println('Proposed in place (work items with status proposed):');
        if (inPlace.length === 0) println('  none');
        for (const item of inPlace) {
          println(
            `  ${item.id.padEnd(10)} ${oneLine(item.title)} (owner ${item.owner}, ${String(item.ageDays)} d)`,
          );
        }
        println(`${String(inPlace.length)} proposed in place.`);
      }
      println(
        'Read one with brain proposal <name>. A person approves or rejects; agents never do.',
      );
    });

  const printInPlace = (record: LedgerRecord): void => {
    const data = record.data as unknown as Record<string, unknown>;
    println(`Work item proposed in place: ${record.id} (${record.file})`);
    for (const [key, value] of Object.entries(data)) println(`  ${key}: ${shown(value)}`);
    if (record.body.trim()) {
      println('');
      for (const line of record.body.trimEnd().split('\n')) println(`  ${oneLine(line)}`);
    }
  };

  program
    .command('proposal')
    .description('show what one proposal would change; writes nothing')
    .argument('<file>', 'a name such as WI-0008-1, or the id of a work item proposed in place')
    .option('--body', 'print the full line by line body diff')
    .option('--json', 'print JSON')
    .action(async (file: string, opts: { body?: boolean; json?: boolean }) => {
      const { root, options } = globals();
      const ledger = await loadLedger(root);
      const inPlace = proposedInPlaceId(ledger, file);
      if (inPlace !== undefined) {
        const record = findRecord(ledger, inPlace);
        if (record === undefined) return;
        if (opts.json)
          println(JSON.stringify({ id: record.id, data: record.data, body: record.body }, null, 2));
        else printInPlace(record);
        return;
      }
      const diff = await diffProposal(ledger, file, {
        today: options.today ?? todayIso(),
        body: opts.body === true,
      });
      if (opts.json) println(JSON.stringify(diff, null, 2));
      else for (const line of formatProposalDiff(diff)) println(line);
    });

  program
    .command('approve')
    .description('a person approves one proposal after reading its diff; gates run first')
    .argument('<file>', 'a name such as WI-0008-1, or the id of a work item proposed in place')
    .option('--as <handle>', 'who approves (default: BRAIN_AS or the first owner)')
    .option('--stale-ok', 'approve a stale proposal, putting back the older values it holds')
    .action(async (file: string, opts: { as?: string; staleOk?: boolean }) => {
      const { root, options } = globals();
      const ledger = await loadLedger(root);
      const who = person(ledger, opts.as);
      const inPlace = proposedInPlaceId(ledger, file);
      if (inPlace !== undefined) {
        const record = findRecord(ledger, inPlace);
        if (record) printInPlace(record);
        println('');
        await confirm(inPlace, 'approve');
        const result = await acceptProposed(root, inPlace, who, options);
        println(`Accepted ${result.id} (${result.file}): status ${result.data.status}`);
        return;
      }
      const diff = await diffProposal(ledger, file, { today: options.today ?? todayIso() });
      for (const line of formatProposalDiff(diff)) println(line);
      println('');
      await confirm(diff.entry.target, 'approve');
      const result = await approveProposal(root, file, who, {
        ...options,
        digest: diff.digest,
        ...(opts.staleOk ? { allowStale: true } : {}),
      });
      println(
        result.written
          ? `Approved: wrote ${result.written}. Archived the proposal at ${result.archived}.`
          : `Approved with no differences: no record written. Archived the proposal at ${result.archived}.`,
      );
    });

  program
    .command('reject')
    .description('a person rejects one proposal with a reason; no record changes')
    .argument('<file>', 'a name such as WI-0008-1, or the id of a work item proposed in place')
    .requiredOption('--reason <text>', 'why, in one line')
    .option('--as <handle>', 'who rejects (default: BRAIN_AS or the first owner)')
    .action(async (file: string, opts: { reason: string; as?: string }) => {
      const { root, options } = globals();
      if (oneLine(opts.reason).length === 0) throw new UsageError('reject needs --reason <text>');
      const ledger = await loadLedger(root);
      const who = person(ledger, opts.as);
      const inPlace = proposedInPlaceId(ledger, file);
      if (inPlace !== undefined) {
        const record = findRecord(ledger, inPlace);
        if (record) printInPlace(record);
        println('');
        await confirm(inPlace, 'reject');
        const result = await rejectProposed(root, inPlace, who, opts.reason, options);
        println(`Rejected ${result.id} (${result.file}): status ${result.data.status}`);
        return;
      }
      const diff = await diffProposal(ledger, file, { today: options.today ?? todayIso() });
      for (const line of formatProposalDiff(diff)) println(line);
      println('');
      await confirm(diff.entry.target || diff.entry.name, 'reject');
      const result = await rejectProposal(root, file, who, opts.reason, options);
      println(`Rejected: no record changed. Archived the proposal at ${result.archived}.`);
    });

  // SPEC-0017 (draft): the daily digest only reads and always exits 0 (REQ-272 to REQ-274).
  program
    .command('digest')
    .description(
      'print the daily digest: proposals waiting, check problems, late, stalled, out of sync, date warnings, WIP, closed and the weekly review; writes nothing and exits 0 whatever it finds',
    )
    .option('--person <handle>', "only this person's records (proposals stay unfiltered)")
    .option('--json', 'print JSON')
    .action(async (opts: { person?: string; json?: boolean }) => {
      const { root, options } = globals();
      const ledger = await loadLedger(root);
      if (!ledger.config) {
        throw new GateError(`cannot load the ledger at ${label()}: it has no valid config.yaml`);
      }
      if (
        opts.person !== undefined &&
        !ledger.config.owners.some((o) => o.handle === opts.person)
      ) {
        throw new UsageError(`${opts.person} is not an owner in config.yaml`);
      }
      const today = options.today ?? todayIso();
      // The local friction line (SPEC-0027, REQ-496): read here, so the digest stays pure.
      const local = signalsEnabled(env)
        ? summarizeSignals(await readSignals(root), today)
        : undefined;
      const digest = buildDigest(ledger, await listProposals(ledger, today), today, {
        ...(opts.person !== undefined ? { person: opts.person } : {}),
        ...(local !== undefined ? { signals: local } : {}),
      });
      if (opts.json) println(JSON.stringify(digest, null, 2));
      else out(formatDigest(digest, label()));
    });

  // SPEC-0017 (draft): prepares one review record (status prepared) and at most one metrics line
  // a week. A person holds the review; this command never writes held (REQ-277 to REQ-282).
  program
    .command('review')
    .description(
      "prepare this week's review page: writes one review record with status prepared and at most one metrics line a week; a person holds the review",
    )
    .option('--as <handle>', 'the review owner (default: BRAIN_AS or the first owner)')
    .option('--successor <handle>', 'who runs the review when the owner cannot')
    .option('--since <date>', 'start of the window (default: six days before today)')
    .option('--force', 'write a second review in a week that already has one')
    .option('--json', 'print JSON')
    .action(
      async (opts: {
        as?: string;
        successor?: string;
        since?: string;
        force?: boolean;
        json?: boolean;
      }) => {
        const { root, options } = globals();
        const ledger = await loadLedger(root);
        const owner = person(ledger, opts.as);
        const today = options.today ?? todayIso();
        const since = dateArg(opts.since, '--since');
        if (since !== undefined && since > today) {
          throw new UsageError(`--since must be on or before ${today}, got "${since}"`);
        }
        const result = await prepareReview(
          root,
          {
            owner,
            ...(opts.successor !== undefined ? { successor: opts.successor } : {}),
            ...(since !== undefined ? { since } : {}),
            ...(opts.force ? { force: true } : {}),
          },
          options,
        );
        if (opts.json) {
          println(
            JSON.stringify(
              {
                id: result.id,
                file: result.file,
                week: result.week,
                metrics: result.metrics,
                ...(result.metricsDate !== undefined ? { metricsDate: result.metricsDate } : {}),
              },
              null,
              2,
            ),
          );
          return;
        }
        println(
          `Prepared ${result.id} (${result.file}) for the week of ${result.week}: status prepared`,
        );
        println(
          result.metrics === 'appended'
            ? `Appended a snapshot to ${label()}/metrics.jsonl`
            : `Skipped metrics: ${label()}/metrics.jsonl already has a snapshot dated ${result.metricsDate ?? '?'} in this week`,
        );
        println('A person holds the review, then sets it to held and fills in attendees.');
      },
    );

  // SPEC-0021 (draft): find misses that did not stick and propose work for each (REQ-372 to REQ-375).
  program
    .command('retro')
    .description(
      'find repeated misses, open misses with no check and work sent back twice, and write one proposed work item per finding for a person to accept or reject; approves nothing',
    )
    .option('--since <date>', 'start of the window (default: 14 days before today)')
    .option('--dry-run', 'print what it would propose and write nothing')
    .option('--json', 'print JSON')
    .option('--as <handle>', 'the fallback owner (default: BRAIN_AS or the first owner)')
    .option(
      '--with-signals',
      'also read local signals and rejected proposals (hot-stale, missing-topic, flagged-fact, proposal-churn); gate refusals are only counted',
    )
    .action(
      async (opts: {
        since?: string;
        dryRun?: boolean;
        json?: boolean;
        as?: string;
        withSignals?: boolean;
      }) => {
        const { root, options } = globals();
        const today = options.today ?? todayIso();
        const since = dateArg(opts.since, '--since') ?? addDays(today, -RETRO_DEFAULT_DAYS);
        if (since > today) {
          throw new UsageError(`--since must be on or before ${today}, got "${since}"`);
        }
        const ledger = await loadLedger(root);
        if (!ledger.config) {
          throw new GateError('the ledger has no valid config.yaml; run "brain init" first');
        }
        // A named handle must be a present owner; with none named, runRetro picks the first
        // present owner, so an owner who has left never becomes the fallback (REQ-372).
        const named = opts.as ?? env.BRAIN_AS;
        if (named !== undefined) {
          const entry = ledger.config.owners.find((o) => o.handle === named);
          if (entry === undefined) throw new UsageError(`${named} is not an owner in config.yaml`);
          if (entry.left !== undefined) {
            throw new UsageError(
              `${named} left on ${entry.left}; pass --as with an owner who has not left`,
            );
          }
        }
        const result = await runRetro(root, {
          since,
          today,
          ...(named !== undefined ? { as: named } : {}),
          ...(opts.dryRun ? { dryRun: true } : {}),
          ...(opts.withSignals ? { withSignals: true, env } : {}),
        });
        const after = await loadLedger(root);
        const allTime = repeatReport(after);
        const windows = repeatWindows(after, today);
        if (opts.json) {
          println(
            JSON.stringify(
              {
                since: result.since,
                today: result.today,
                dryRun: result.dryRun,
                findings: result.findings,
                counts: result.counts,
                belowThreshold: result.belowThreshold,
                unreadable: result.unreadable,
                loadProblems: result.loadProblems,
                gatesNote: result.signals !== undefined ? GATES_NOTE_WITH_SIGNALS : GATES_NOTE,
                repeatRate: {
                  allTime: { misses: allTime.misses, repeats: allTime.repeats, rate: allTime.rate },
                  last28: windows.last28,
                  prior28: windows.prior28,
                },
                written: result.written,
                ...(result.signals !== undefined ? { signals: result.signals } : {}),
              },
              null,
              2,
            ),
          );
          return;
        }
        for (const line of retroLines(result, label(), allTime, windows)) println(line);
      },
    );

  // SPEC-0027 (draft): a flag records a person's doubt as a local signal; it never edits a record.
  program
    .command('flag')
    .description(
      'flag a current fact or active surface as suspect; writes one local signal (.brain/signals.jsonl) and never changes the record',
    )
    .argument('<id>', 'a FACT or SURF id')
    .requiredOption('--reason <reason>', FLAG_REASONS.join(', '))
    .option('--note <text>', 'one short line (at most 120 characters)')
    .action(async (id: string, opts: { reason: string; note?: string }) => {
      if (!(FLAG_REASONS as readonly string[]).includes(opts.reason)) {
        throw new UsageError(`--reason must be one of ${FLAG_REASONS.join(', ')}`);
      }
      const { root, options } = globals();
      const ledger = await loadLedger(root);
      const record = findRecord(ledger, id);
      const live =
        (record?.type === 'fact' && record.data.status === 'current') ||
        (record?.type === 'surface' && record.data.status === 'active');
      if (record === undefined || !live) {
        throw new UsageError(
          `${oneLine(id).slice(0, 40)} is not a current fact or an active surface in ${label()}`,
        );
      }
      if (!signalsEnabled(env)) {
        println(`Signals are off (BRAIN_NO_SIGNALS=1); nothing recorded. ${id} is unchanged.`);
        return;
      }
      const written = await recordSignal(
        root,
        {
          kind: 'fact_flag',
          source: 'cli',
          id,
          reason_code: opts.reason as FlagReason,
          ...(opts.note !== undefined ? { note: opts.note } : {}),
        },
        { env, ...(options.today ? { today: options.today } : {}) },
      );
      println(
        written
          ? `Flagged ${id} (${opts.reason}) on this machine. ${id} is unchanged; brain retro --with-signals proposes a check.`
          : `Could not write the local signal file; nothing recorded. ${id} is unchanged.`,
      );
    });

  // SPEC-0027 (draft): read or clear the local signal file (REQ-493). Never touches the ledger.
  program
    .command('signals')
    .description(
      'show the local signals of the last 14 days (zero-hit searches, stale opens, flags, gate refusals), or clear them',
    )
    .option('--summary', 'only the counts')
    .option('--clear', 'delete the local signal file')
    .option('--json', 'print JSON')
    .action(async (opts: { summary?: boolean; clear?: boolean; json?: boolean }) => {
      if (opts.summary && opts.clear) throw new UsageError('give --summary or --clear, not both');
      const { root, options } = globals();
      const path = relativePath(cwd, signalsPath(root));
      if (opts.clear) {
        const had = await clearSignals(root);
        if (opts.json) println(JSON.stringify({ file: path, cleared: had }, null, 2));
        else println(had ? `Cleared ${path}.` : `No signal file at ${path}; nothing to clear.`);
        return;
      }
      const today = options.today ?? todayIso();
      const all = await readSignals(root);
      const summary = summarizeSignals(all, today);
      const recent = signalsInWindow(all, summary.from, today);
      const on = signalsEnabled(env);
      if (opts.json) {
        println(
          JSON.stringify(
            {
              file: path,
              recording: on,
              ...(opts.summary ? {} : { events: recent }),
              summary,
            },
            null,
            2,
          ),
        );
        return;
      }
      println(
        `Local signals in ${path} (${on ? 'recording' : 'recording off: BRAIN_NO_SIGNALS=1'}), ${summary.from} to ${today}`,
      );
      if (!opts.summary) {
        if (recent.length === 0) println('  No events.');
        for (const e of recent) println(`  ${signalLine(e)}`);
        println('');
      }
      for (const line of signalSummaryLines(summary)) println(line);
    });

  // SPEC-0018 (draft): the guard only reads two git refs and exits 0, 1 or 2 (REQ-297 to REQ-299).
  program
    .command('guard')
    .description(
      'list guarded ledger changes between two git refs (statuses an agent never sets, config, started done tests, checker proof, risk class, the proposal archive); exits 1 unless each was made by a listed person; reads only',
    )
    .requiredOption('--base <ref>', 'the ref the change goes into, such as main')
    .option('--head <ref>', 'the ref with the change', 'HEAD')
    .option('--actor <login>', 'the code host login that opened the change')
    .option('--json', 'print JSON')
    .action(async (opts: { base: string; head: string; actor?: string; json?: boolean }) => {
      let result;
      try {
        result = await runGuard({
          cwd,
          ledger: label(),
          base: opts.base,
          head: opts.head,
          ...(opts.actor !== undefined ? { actor: opts.actor } : {}),
        });
      } catch (error) {
        if (error instanceof GuardUsageError) throw new UsageError(error.message);
        throw error;
      }
      if (opts.json) println(JSON.stringify(result, null, 2));
      else out(formatGuard(result));
      if (result.failed) throw new CheckFailed();
    });

  // SPEC-0022 (draft): the opt-in step runner (REQ-395 to REQ-412). Off unless config.yaml has a
  // runner key; it writes a Step report or a Verification and nothing else on a record.
  const runnerIO = () => {
    const opts = program.opts<GlobalOptions>();
    const { options } = globals();
    return {
      cwd,
      ledger: opts.ledger,
      env,
      out,
      err,
      ...(options.today !== undefined ? { today: options.today } : {}),
      ...(context.runner?.graceMs !== undefined ? { graceMs: context.runner.graceMs } : {}),
      ...(context.runner?.signals !== undefined ? { signals: context.runner.signals } : {}),
      ...(context.runner?.platform !== undefined ? { platform: context.runner.platform } : {}),
    };
  };
  const limit = (flag: string, value: string | undefined): number | undefined => {
    if (value === undefined) return undefined;
    const n = Number(value);
    if (value.trim().length === 0 || !Number.isFinite(n) || n < 0) {
      throw new UsageError(`${flag} must be a number of 0 or more, got "${value}"`);
    }
    return n;
  };

  program
    .command('run')
    .description(
      'run one step with a configured adapter in a fresh worktree under its budget (SPEC-0022, draft); off unless config.yaml has a runner key. It writes only a Step report or a Verification, and never pushes',
    )
    .argument('<step-id>', 'the step to run')
    .option('--adapter <name>', 'the adapter to use instead of runner.worker or runner.verifier')
    .option('--verify', 'run the verifier for the latest Step report instead of a worker')
    .option('--then-verify', 'run the worker, then the verifier when the worker ended ok')
    .option('--at <ref>', 'with --verify: the commit to check out')
    .option(
      '--allow-same-adapter',
      'let the verifier use the worker adapter; the Verification says so',
    )
    .option('--max-minutes <n>', 'lower the wall clock limit')
    .option('--max-usd <n>', 'lower the cost limit')
    .option(
      '--show-output',
      "pass the adapter's output to standard error (a private terminal only)",
    )
    .option('--json', 'print the end line of the run record')
    .action(
      async (
        id: string,
        opts: {
          adapter?: string;
          verify?: boolean;
          thenVerify?: boolean;
          at?: string;
          allowSameAdapter?: boolean;
          maxMinutes?: string;
          maxUsd?: string;
          showOutput?: boolean;
          json?: boolean;
        },
      ) => {
        if (opts.verify === true && opts.thenVerify === true) {
          throw new UsageError('use --verify or --then-verify, not both');
        }
        if (opts.at !== undefined && opts.verify !== true) {
          throw new UsageError('--at goes with --verify');
        }
        const maxMinutes = limit('--max-minutes', opts.maxMinutes);
        const maxUsd = limit('--max-usd', opts.maxUsd);
        const result = await brainRun(runnerIO(), id, {
          ...(opts.adapter !== undefined ? { adapter: opts.adapter } : {}),
          ...(opts.verify === true ? { verify: true } : {}),
          ...(opts.thenVerify === true ? { thenVerify: true } : {}),
          ...(opts.at !== undefined ? { at: opts.at } : {}),
          ...(opts.allowSameAdapter === true ? { allowSameAdapter: true } : {}),
          ...(maxMinutes !== undefined ? { maxMinutes } : {}),
          ...(maxUsd !== undefined ? { maxUsd } : {}),
          ...(opts.showOutput === true ? { showOutput: true } : {}),
          ...(opts.json === true ? { json: true } : {}),
        });
        if (result.exitCode !== 0) throw new ExitWith(result.exitCode);
      },
    );

  program
    .command('runs')
    .description(
      'list recent runs, live runs and orphans (SPEC-0022, draft); only reads unless --sweep is given',
    )
    .option('--sweep', 'remove orphan runs: kill, clean up and record them as crashed')
    .option('--dry-run', 'with --sweep: print the plan and change nothing')
    .option('--json', 'print JSON')
    .action(async (opts: { sweep?: boolean; dryRun?: boolean; json?: boolean }) => {
      if (opts.dryRun === true && opts.sweep !== true) {
        throw new UsageError('--dry-run goes with --sweep');
      }
      const code = await brainRuns(runnerIO(), {
        ...(opts.sweep === true ? { sweep: true } : {}),
        ...(opts.dryRun === true ? { dryRun: true } : {}),
        ...(opts.json === true ? { json: true } : {}),
      });
      if (code !== 0) throw new ExitWith(code);
    });

  // SPEC-0023 (draft): read-in connectors (REQ-437, REQ-438). Off unless config.yaml has a
  // connectors key; every write is a proposal, and nothing is ever written to the outside service.
  const importCommand = program
    .command('import')
    .description(
      'propose records from a code host or project tool (SPEC-0023, draft); off unless config.yaml has a connectors key. It only reads the outside service and only proposes in the ledger',
    );
  const importAction =
    (connector: 'github' | 'notion') =>
    async (
      arg: string,
      opts: { max?: string; dryRun?: boolean; json?: boolean; database?: boolean },
    ): Promise<void> => {
      const { options } = globals();
      let max: number | undefined;
      if (opts.max !== undefined) {
        max = /^\d+$/.test(opts.max) ? Number(opts.max) : Number.NaN;
      }
      const code = await brainImport(
        {
          cwd,
          ledger: label(),
          out,
          err,
          today: options.today ?? todayIso(),
          deps: { ...defaultImportDeps(env), ...context.connectors, env },
        },
        connector,
        arg,
        {
          ...(max !== undefined ? { max } : {}),
          ...(opts.dryRun === true ? { dryRun: true } : {}),
          ...(opts.json === true ? { json: true } : {}),
          ...(opts.database === true ? { database: true } : {}),
        },
      );
      if (code !== 0) throw new ExitWith(code);
    };
  importCommand
    .command('github')
    .description('propose a work item for each open issue and pull request of <owner/repo>')
    .argument('<owner/repo>', 'the repository, such as example-org/example-repo')
    .option('--max <n>', 'source items proposed in this run, at most 200', '25')
    .option('--dry-run', 'make the same requests and write nothing')
    .option('--json', 'print JSON after the first line')
    .action(importAction('github'));
  importCommand
    .command('notion')
    .description(
      'propose a surface and up to five unverified facts for a page and its child pages, or with --database for the pages of a database',
    )
    .argument('<id>', 'the page or database id, 32 hexadecimal digits')
    .option('--max <n>', 'source items proposed in this run, at most 200', '25')
    .option('--dry-run', 'make the same requests and write nothing')
    .option('--json', 'print JSON after the first line')
    .option('--database', 'the id is a database: import its pages')
    .action(importAction('notion'));

  // SPEC-0026 (draft): brain goal-plan and brain status-page.
  registerVisualCommands(program, {
    globals,
    label,
    cwd,
    env,
    println,
    usage: (message) => new UsageError(message),
    dateArg,
    commit: currentCommit,
  });

  program
    .command('app')
    .description('open the workspace: a local web app for today, triage, routines and knowledge')
    .option('--port <n>', 'port (0 picks a free one)', '4321')
    .option('--as <handle>', 'whose day to show first')
    .action(async (opts: { port: string; as?: string }) => {
      const { root, options } = globals();
      const port = Number(opts.port);
      if (!Number.isInteger(port) || port < 0 || port > 65535)
        throw new UsageError('--port must be 0 to 65535');
      const who = person(await loadLedger(root), opts.as);
      const workspace = await startWorkspace({ root, port, as: who, env, ...options });
      println(`company-brain workspace for ${label()} at ${workspace.url}`);
      println('Only this computer can reach it. Press Ctrl+C to stop.');
    });

  return program;
}

/** The commit checked out in a directory, or undefined outside a git repository. */
function currentCommit(dir: string): Promise<string | undefined> {
  return new Promise((done) => {
    execFile('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }, (error, stdout) => {
      const sha = stdout.trim();
      done(error || !/^[0-9a-f]{7,64}$/.test(sha) ? undefined : sha);
    });
  });
}

/**
 * Run a done test command (already checked against the done test) in a shell in `dir`, and keep
 * its exit code and combined output (REQ-292).
 */
async function runCommand(command: string, dir: string): Promise<Omit<CommandRun, 'ci'>> {
  const commit = await currentCommit(dir);
  const { exitCode, output } = await new Promise<{ exitCode: number; output: string }>((done) => {
    let text = '';
    const child = spawn(command, { cwd: dir, shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const keep = (chunk: Buffer): void => {
      text += chunk.toString('utf8');
      // Only the tail is kept as evidence; do not hold unbounded output.
      if (text.length > 1_000_000) text = text.slice(-500_000);
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('error', (error) => {
      done({ exitCode: 127, output: `${text}\n${error.message}` });
    });
    child.on('close', (code) => {
      done({ exitCode: code ?? 1, output: text });
    });
  });
  return { command, exitCode, output, ...(commit !== undefined ? { commit } : {}) };
}

class CheckFailed extends Error {
  override name = 'CheckFailed';
}

/** The JSON shape of one render result (REQ-346). */
function renderJson(r: RenderResult): Record<string, unknown> {
  return {
    id: r.id,
    template: r.template,
    output: r.output,
    state: r.state,
    facts: r.facts,
    ...(r.reason !== undefined ? { reason: r.reason } : {}),
  };
}

/** One line per surface: written, unchanged, current, out of date or refused (REQ-344, REQ-345). */
function renderLine(r: RenderResult): string {
  if (r.state === 'refused') return `  ${r.id}  refused: ${oneLine(r.reason ?? '')}`;
  const note = r.reason !== undefined ? ` (${oneLine(r.reason)})` : '';
  return `  ${r.id}  ${r.state.padEnd(11)} templates/${r.template} -> ${r.output}${note}`;
}

/** The JSON shape of a scan (REQ-355). */
function scanJson(result: ScanResult): Record<string, unknown> {
  return {
    root: result.root,
    needles: result.needles,
    skipped: result.skipped,
    files: result.files,
    matches: result.matches.map((m) => ({
      file: m.file,
      line: m.line,
      fact: m.fact,
      kind: m.kind,
      needle: m.needle,
      match: m.match,
      linked: m.linked,
    })),
    incomplete: result.incomplete,
  };
}

/** Fewer misses than this in either 28-day window and the two are not compared (REQ-373). */
const RETRO_COMPARE_MIN = 5;

function pct(rate: number): string {
  return `${String(Math.round(rate * 1000) / 10)}%`;
}

function retroFindingLine(f: RetroResultFinding): string {
  const head: Record<RetroResultFinding['outcome'], string> = {
    proposed: `proposed ${f.id ?? '?'}`,
    'would propose': 'would propose',
    'already proposed': `already proposed as ${f.id ?? '?'}`,
    rejected: `rejected as ${f.id ?? '?'}, no new evidence`,
    done: `done as ${f.id ?? '?'}, no new evidence`,
    'held back': 'held back',
  };
  const earlier =
    f.earlier !== undefined ? ` (after ${f.earlier}, which did not list all of it)` : '';
  return `  ${head[f.outcome]}  ${f.rule}  ${f.key}  evidence ${f.evidence.join(', ')}${earlier}`;
}

/** The text output of brain retro, in the order of REQ-373. */
function retroLines(
  result: RetroResult,
  ledgerLabel: string,
  allTime: { misses: number; repeats: number; rate: number },
  windows: ReturnType<typeof repeatWindows>,
): string[] {
  const c = result.counts;
  const lines = [
    `Retro for ${ledgerLabel}, ${result.since} to ${result.today}${result.dryRun ? ' (dry run, nothing written)' : ''}`,
    `Open misses: ${String(c.openInWindow)} in the window, ${String(c.openOutside)} outside it. Repeat chains: ${String(c.chains)}. Failed verifications: ${String(c.failedVerifications)}.`,
  ];
  if (result.findings.length === 0) lines.push('  No findings.');
  for (const f of result.findings) lines.push(retroFindingLine(f));
  for (const b of result.belowThreshold) {
    lines.push(
      `  below the threshold: ${b.id} ${oneLine(b.title)} failed verification once (${b.dates.join(', ')})`,
    );
  }
  for (const u of result.unreadable) {
    lines.push(`  unreadable: ${u.id} ${oneLine(u.reason)}; ignored for dedup`);
  }
  for (const p of result.loadProblems) {
    lines.push(
      `  cannot read: ${oneLine(p.file)} ${oneLine(p.message)}; retro does not see it, and a run without --dry-run writes nothing until it is fixed`,
    );
  }
  lines.push(result.signals !== undefined ? GATES_NOTE_WITH_SIGNALS : GATES_NOTE);
  if (result.signals !== undefined) {
    // SPEC-0027 (REQ-495): refusals are counted with a caveat and never become a finding.
    const byGate = Object.entries(result.signals.gateRefusals);
    lines.push(
      `Gate refusals (local signals, ${String(result.signals.events)} events in the window): ${
        byGate.length > 0 ? byGate.map(([g, n]) => `${g} ${String(n)}`).join(', ') : 'none'
      }.`,
      result.signals.caveat,
    );
  }
  const { last28, prior28 } = windows;
  const compare =
    last28.misses < RETRO_COMPARE_MIN || prior28.misses < RETRO_COMPARE_MIN
      ? ' too few misses to compare.'
      : '';
  lines.push(
    `Repeat rate, all time (brain repeats): ${String(allTime.repeats)} of ${String(allTime.misses)} (${pct(allTime.rate)}).`,
    `Repeat rate, last 28 days (${last28.from} to ${last28.to}): ${String(last28.repeats)} of ${String(last28.misses)} (${pct(last28.rate)}); the 28 days before (${prior28.from} to ${prior28.to}): ${String(prior28.repeats)} of ${String(prior28.misses)} (${pct(prior28.rate)}).${compare}`,
  );
  const planned = result.findings.filter((f) => f.outcome === 'would propose').length;
  lines.push(
    result.dryRun
      ? `Wrote 0 proposals; a run would write ${String(planned)}.`
      : `Wrote ${String(result.written)} proposal${result.written === 1 ? '' : 's'}.`,
    'Review them with: brain proposals --in-place',
  );
  return lines;
}

/** One local signal as a line of text; query and note are data, printed through oneLine. */
function signalLine(e: Signal): string {
  const head = `${e.ts.slice(0, 10)} ${e.source.padEnd(3)} ${e.kind.padEnd(12)}`;
  switch (e.kind) {
    case 'search_zero':
      return `${head} "${oneLine(e.query)}"`;
    case 'record_open':
      return `${head} ${e.id}${e.stale ? ' stale' : ''}${e.out_of_sync ? ' out of sync' : ''}`;
    case 'fact_flag':
      return `${head} ${e.id} ${e.reason_code}${e.note !== undefined ? `: ${oneLine(e.note)}` : ''}`;
    case 'gate_refusal':
      return `${head} ${e.gate}${e.id !== undefined ? ` ${e.id}` : ''}`;
  }
}

/** The counts of `brain signals --summary` (REQ-493). */
function signalSummaryLines(s: SignalSummary): string[] {
  const repeated = s.zeroHit.queries.filter((q) => q.count >= 3);
  const hot = s.staleOpens.records.filter((r) => r.count >= 5);
  const gates = Object.entries(s.gateRefusals.byGate);
  return [
    `Summary, last ${String(SIGNALS_SUMMARY_DAYS)} days (${String(s.events)} events)`,
    `  Zero-hit searches: ${String(s.zeroHit.count)}${
      repeated.length > 0
        ? `; 3 or more times: ${repeated.map((q) => `"${oneLine(q.query)}" (${String(q.count)})`).join(', ')}`
        : ''
    }`,
    `  Opens while stale or out of sync: ${String(s.staleOpens.count)}${
      hot.length > 0
        ? `; 5 or more times: ${hot.map((r) => `${r.id} (${String(r.count)})`).join(', ')}`
        : ''
    }`,
    `  Flagged records: ${String(s.flags.records.length)}${
      s.flags.records.length > 0
        ? `: ${s.flags.records.map((r) => `${r.id} (${r.reasons.join(', ')})`).join(', ')}`
        : ''
    }`,
    `  Gate refusals: ${String(s.gateRefusals.count)}${
      gates.length > 0 ? ` (${gates.map(([g, n]) => `${g} ${String(n)}`).join(', ')})` : ''
    }; counted on this machine only, never a reason to change a gate`,
  ];
}

/** Record a refused gate attempt as a local signal (SPEC-0027, REQ-491). Never throws. */
async function noteRefusal(program: Command, context: RunContext, error: GateError): Promise<void> {
  const events = refusalSignals(error.issues, 'cli');
  if (events.length === 0) return;
  try {
    const env = context.env ?? process.env;
    const opts = program.opts<GlobalOptions>();
    const today = opts.today ?? env.BRAIN_TODAY;
    const root = resolve(context.cwd ?? process.cwd(), opts.ledger);
    for (const event of events) {
      await recordSignal(root, event, {
        env,
        ...(today !== undefined && isIsoDate(today) ? { today } : {}),
      });
    }
  } catch {
    // Recording never changes the result of a command.
  }
}

/** Run the CLI and return an exit code instead of exiting the process. */
export async function run(argv: readonly string[], context: RunContext = {}): Promise<number> {
  const err = context.stderr ?? ((text: string) => process.stderr.write(text));
  const program = createProgram(context);
  try {
    await program.parseAsync([...argv], { from: 'user' });
    return EXIT.ok;
  } catch (error) {
    if (error instanceof CommanderError) {
      if (error.code === 'commander.helpDisplayed' || error.code === 'commander.version') {
        return EXIT.ok;
      }
      return error.exitCode === 0 ? EXIT.ok : EXIT.usage;
    }
    if (error instanceof CheckFailed) return EXIT.refused;
    if (error instanceof ExitWith) return error.code;
    if (error instanceof GateError) {
      err(`Refused: ${error.message}\n`);
      await noteRefusal(program, context, error);
      return EXIT.refused;
    }
    if (error instanceof UsageError) {
      err(`Error: ${error.message}\n`);
      return EXIT.usage;
    }
    throw error;
  }
}
