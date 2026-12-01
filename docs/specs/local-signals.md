# Spec: local interaction signals and the retro that reads them (brain flag, brain signals, brain retro --with-signals)

- Ledger: SPEC-0027, for work item WI-0036
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0027 is the authority on status)
- Updated: 2026-12-01
- Depends on: phase 1 (the record contract, REQ-030 and REQ-033 exactly three MCP tools), SPEC-0016 (date warnings and freshness; draft), SPEC-0017 (the digest, REQ-268 and REQ-274 the digest is pure and writes nothing; draft), SPEC-0015 (the proposal inbox and its archive; draft), SPEC-0019 (the workspace write routes and their Origin check, REQ-316; draft), SPEC-0020 (`renderRootOf`, the folder that holds the ledger, REQ-339; draft), SPEC-0021 (`brain retro`, its cap, its `Retro-key` dedup and its decision 4 on gates; draft), SPEC-0024 (gate G7; draft), SPEC-0025 (`searchLedger`, `brain find`, `ledger_query` with `query`, `GET /api/search`; draft)
- Design source: the founder's request of 2026-12-01 (self-improvement from how the ledger is used), scoped by an outside review the same day by Gemini 4 Neon, kept at [docs/reviews/2026-12-01-neon-improvement.md](../reviews/2026-12-01-neon-improvement.md). This spec is the review's "PR 3" (REQ-490 to REQ-498). Its PR 1 is SPEC-0025 ([find-and-todo.md](find-and-todo.md)); its PR 2 (milestones, graphical views, a project status page) is not part of this spec.

The code was built against this draft on 2026-12-01 at the owner's request, before any approval. The spec stays a draft for the owner to review, and WI-0036 stays proposed.

## In order to

Let the friction of using the ledger lead to proposed work, without ever letting it change the ledger by itself. Today `brain retro` sees only what is in git: misses and failed Verifications. A search that finds nothing, a stale fact opened again and again, a person's doubt about a fact while reading it, and a gate that refused an attempt all leave no trace. With this spec those four moments are written to a small local file outside the ledger, a person can flag a suspect fact or surface in one step, and `brain retro --with-signals` turns repeated friction into proposed work items for a person to accept or reject, through the same inbox, cap and dedup as every other retro proposal.

## What the research says

Read from the code on 2026-12-01. Graded tested unless said otherwise.

- `renderRootOf(ledgerRoot)` (`gates.ts`) returns `dirname(resolve(ledgerRoot))`, the folder that holds the ledger folder. `brain render` writes outputs under it (REQ-339). A path there is never inside the ledger.
- `buildDigest` (`digest.ts`) is pure: it takes a loaded ledger, the proposal list and a date. A test (REQ-274) reads `digest.ts` and fails if it imports `node:fs` or any write function, and CLI tests hash every file under `./ledger` and `examples/demo/ledger` before and after `brain digest`.
- `retroEvidence` (`retro.ts`) is pure; `retroPlan` marks findings by the `Retro-key:` and `Evidence:` lines of existing work items (REQ-365, REQ-366), with `KEY_RE` accepting only `repeat`, `no-check` and `sent-back` followed by a record id, and evidence tokens `<id>`, `<id>@<date>` or `<id>@<date>#<n>`. `RETRO_MAX_PROPOSALS = 5` caps one run across all rules (REQ-367). `GATES_NOTE` says refusals are not logged (REQ-364).
- A refusal is a `GateError` whose `issues` name a gate (`G1` to `G7`, or `schema`, `link`, `config` and others). The CLI catches it in `run` and exits 1; the workspace returns 409 from two places (`handleEdit` and the request handler); the MCP server returns it as a tool error in `handle`. Nothing is written.
- A reviewed proposal is moved to `proposals/archive/<ID>-<n>.md` with comment lines `# outcome: rejected`, `# by:`, `# on: <date>` and `# reason:` after the opening `---` (`markArchived` in `proposals.ts`). The archive is not loaded as records (REQ-237). A rejected work item proposed in place is a `stopped` record that names no other record.
- The workspace write routes need the per-launch token and JSON; the four edit routes also need an `Origin` that is this workspace (REQ-316). `GET /api/record/<id>` serves the record view and also the Edit and Change the claim forms (`fetchRecord` in `app.js`).
- `searchLedger` (`search.ts`) is pure and logs nothing (SPEC-0025 decision 2). `brain find`, `GET /api/search` and MCP `ledger_query` with `query` call it.
- The CLI takes its environment from `RunContext.env`; CLI tests pass `env: {}` and run against `examples/demo/ledger`, so a hook that wrote by default would create `examples/demo/.brain/` during `pnpm test`.

## Decisions this spec makes

1. **Local, outside the ledger, never committed.** Signals live in `<folder that holds the ledger>/.brain/signals.jsonl` (the folder `renderRootOf` returns), and `.brain/` is in `.gitignore`. Nothing under the ledger folder is written by any hook, so every read-only hash test stays as it is. A signal is not a record and has no gate.
2. **Off with one variable, and off in the tests.** `BRAIN_NO_SIGNALS=1` in the process environment, or in the environment the CLI is given, turns recording off. The repository's test configuration sets it for the whole suite; a signal test turns it back on only for a ledger in a temporary folder.
3. **Recording never changes a result.** A hook runs after the command or route has its answer. A failure to record (no permission, a full disk, a symlink) is ignored, and the command prints and exits exactly as it would have.
4. **Bounded and redacted.** Each write keeps at most 10,000 lines and drops lines older than 90 days. Queries are one line, at most 64 characters; notes at most 120. A query that looks like a secret or an email address is not recorded at all; a note that does is dropped and the flag kept.
5. **Signals are data.** They are read only by `brain signals`, `brain digest` and `brain retro --with-signals`. Query and note text passes through `oneLine` wherever it is printed or written, and the workspace inserts it as text.
6. **Retro reads them only when asked**, with four rules sharing the existing cap and dedup. A gate refusal is counted and printed with a single-machine caveat and is never a proposal (SPEC-0021 decision 4 stands).
7. **A flag records doubt, nothing else.** `brain flag` and the workspace's Flag suspect button write one signal. They never edit the record, its status or its dates; `brain verify`, `brain change` and the forms of SPEC-0019 stay the way to act on the doubt.
8. **No new MCP tool or resource.** The MCP server only records `search_zero`, `record_open` and `gate_refusal`; the tool list stays `ledger_get`, `ledger_query` and `ledger_propose`.

## Scope

In: `signals.ts` in the ledger library (path, record, read, prune, redact, summarize, read the rejected proposal archive); hooks in `brain find`, `GET /api/search`, MCP `ledger_query`, the workspace record view, MCP `ledger_get` and the refusal paths of the CLI, the workspace and the MCP server; `brain flag`; `POST /api/flag/<id>` and a Flag suspect button on fact and surface pages; `brain signals`; four signal rules in `retro.ts` behind `brain retro --with-signals`; an optional signal summary in `buildDigest` and `brain digest`; `.gitignore`; tests; a guide section, README and `AGENTS.md` lines.

Out: any network call, telemetry or new runtime dependency; any write under the ledger folder by a hook; sharing or merging signals across machines (the review's hosted aggregation); a signal on `brain trace` or `brain list`; a signal summary in MCP `ledger://digest` or the workspace Digest page; a rule that proposes adding, loosening or removing a gate; editing a record, `AGENTS.md` or `config.yaml` from a signal; a new MCP tool or resource; a new sidebar item.

## The signal file

One JSON object per line. Every event has `ts` (an ISO timestamp; with `--today` or `BRAIN_TODAY` set, that date at `T00:00:00.000Z`), `kind` and `source` (`cli`, `app` or `mcp`).

| Kind | Other keys | Written when |
|---|---|---|
| `search_zero` | `query` | `brain find`, `GET /api/search` or `ledger_query` with `query` returns no hit for a query of 3 or more characters |
| `record_open` | `id`, `stale`, `out_of_sync` | the workspace record view (not the edit forms) or `ledger_get` returns a record; `stale` is a `fresh` warning on it today, `out_of_sync` a G6 or G7 problem on it today (both false for other types) |
| `fact_flag` | `id`, `reason_code`, `note?` | `brain flag` or the Flag suspect button, on a current fact or surface |
| `gate_refusal` | `gate`, `record_type?`, `id?` | a `GateError` naming a gate `G1` to `G7` reaches the CLI, the workspace or the MCP server; one event per distinct gate |

`reason_code` is one of `outdated`, `contradicted`, `unclear` or `missing_source`.

## Retro rules from signals

With `--with-signals`, `brain retro` adds these findings to its own. Each is a proposed work item, written as SPEC-0021 describes, under the same five-per-run cap and the same dedup.

| Rule | Finds | Key | Evidence | Title |
|---|---|---|---|---|
| `hot-stale` | A current fact or active surface with 5 or more `record_open` events in the window marked stale or out of sync, that is still stale or out of sync today | `hot-stale:<id>` | `<id>@<date>` per open, `#<n>` for a second open on a date | `Retro: verify or update <id> (opened <n> times while stale)` |
| `missing-topic` | The same normalized query with 3 or more `search_zero` events in the window, that still finds nothing today | `missing-topic:<slug>` | `search@<date>` per search, `#<n>` as above | `Retro: add a record or alias for "<query>" (<n> zero-hit searches)` |
| `flagged-fact` | A current fact or active surface with 1 or more `fact_flag` events in the window | `flagged-fact:<id>` | `<id>@<date>` per flag | `Retro: check flagged record <id> (<reason codes>)` |
| `proposal-churn` | 3 or more proposals targeting one record, rejected in the window or in the 30 days to today, whichever is longer, read from `proposals/archive/` | `proposal-churn:<id>` | `<id>@<date>` per rejection | `Retro: clarify spec or rules for <id> (<n> rejected proposals)` |

A hit on a work item whose body carries the same `Retro-key: missing-topic:<slug>` line does not count as finding something: it is retro's own proposal, and counting it would drop the key on the next run instead of deduping it. The normalized query is NFKC, lowercase, one line, spaces collapsed. The slug is its letters and digits joined by single hyphens, at most 48 characters. The owner of a `missing-topic` proposal is the person retro runs as; the others go to the owner of the record they name, as SPEC-0021 does. The body of a proposal from a local signal says the evidence came from one machine.

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id; `brain check` on `./ledger` reports no new problem; after `pnpm run ci` there is no `.brain` folder in the repository; and one CLI test builds a temporary ledger with today fixed at 2026-12-01, records five opens of a stale fact, three zero-hit searches for the same words, a flag and fifty gate refusals, writes three rejected proposals for one record into `proposals/archive/`, then checks that `brain signals --summary` counts them, `brain retro --with-signals --dry-run` lists the four findings and the refusal counts with the caveat and writes nothing, `brain retro --with-signals` writes four proposed work items and a second run writes none, and every file under the ledger other than the new work items is unchanged.

## Requirements

### The store

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-490 | `packages/ledger/src/signals.ts` exports `signalsPath(ledgerRoot)` (`<renderRootOf>/.brain/signals.jsonl`), `signalsEnabled(env)`, `recordSignal(ledgerRoot, event, { env, today })`, `readSignals(ledgerRoot)`, `clearSignals(ledgerRoot)` and `summarizeSignals(events, today, options)`. `recordSignal` writes nothing when `BRAIN_NO_SIGNALS` is `1` in `env` or in the process environment, when `<ledger>/config.yaml` does not exist, or when `.brain` or the file is a symlink or not a plain folder or file. It cleans `query` (one line, at most 64 characters) and `note` (one line, at most 120), drops a `search_zero` whose query is shorter than 3 characters or looks like a secret or an email address (a token prefix such as `ghp_`, `github_pat_`, `sk-`, `xox`, `AKIA`, a `Bearer` value, a JWT, a private key block, a `password=`, `token=`, `secret=` or `api_key` pair, a run of 32 or more key characters, or `name@host.tld`), drops such a note, replaces an earlier `search_zero` of the same source within 60 seconds whose query is a strict prefix of the new one or the other way round (typing), keeps at most `SIGNALS_MAX_LINES = 10000` lines and none older than `SIGNALS_MAX_DAYS = 90` days, and writes through a temporary file and a rename. It never throws. `readSignals` skips a line that is not a known event. | packages/ledger (signals.ts) | redaction of each pattern; prefix collapse; 10,000 cap; 90 day prune; off with the variable; nothing under the ledger written; symlinked `.brain` refused; a bad line skipped |

### The hooks

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-491 | `brain find`, `GET /api/search` and MCP `ledger_query` with `query` record `search_zero` when the search returns no hit. The workspace record view (`GET /api/record/<id>?view=1`, which `viewRecord` uses; the edit forms do not pass `view`) and MCP `ledger_get` record `record_open` with `stale` and `out_of_sync` as of today. The CLI, the workspace and the MCP server record `gate_refusal` for each distinct gate `G1` to `G7` in a refused `GateError`. No hook changes the answer, the exit code or any file under the ledger. | packages/cli, packages/app, packages/mcp-server | each event appended from each surface; every ledger file hash unchanged; the variable keeps the file absent |

### Flag and signals commands

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-492 | `brain flag <FACT-or-SURF-id> --reason <outdated\|contradicted\|unclear\|missing_source> [--note <text>]` records one `fact_flag` and prints that the record is unchanged. An id that is not a current fact or an active surface in the ledger, or a missing or unknown reason, exits 2. With recording off it says so and exits 0. The workspace serves `POST /api/flag/<id>` with `{ reason, note? }`, under the token, JSON and Origin checks of the edit routes (REQ-316), refusing other ids, reasons and keys with 400, and shows a Flag suspect button on fact and surface pages that opens a form with the four reasons and a note. Neither changes any ledger file. | packages/cli, packages/app | flag recorded; non fact id, retired fact and bad reason refused; no Origin and a foreign Origin refused with 403; ledger hashes unchanged; the button is in the page code with no `innerHTML` |
| REQ-493 | `brain signals [--summary \| --clear] [--json]` reads the file. With no flag it lists the events of the last 14 days, one line each, then the summary; `--summary` prints only the summary: zero-hit searches (and the queries searched 3 or more times), opens while stale or out of sync (and the records opened 5 or more times), flags by record and reason, and gate refusals by gate, with the file path relative to the current folder and whether recording is on. `--clear` deletes the file and says whether there was one. `--json` prints the same as an object. Each exits 0, with or without a file. `--summary` with `--clear` exits 2. | packages/cli | summary text and JSON; `--clear` with and without a file; no file |

### The retro

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-494 | `signalEvidence(ledger, events, rejections, since, today)` in `retro.ts` returns the findings of the four rules in "Retro rules from signals" and the refusal counts. It is pure. `brain retro --with-signals` (and `runRetro` with `withSignals`) reads the signal file and the rejected proposals in `proposals/archive/` (`readRejections`), adds these findings to the three rules of SPEC-0021 and plans them together, so `RETRO_MAX_PROPOSALS` and the `Retro-key` and `Evidence` dedup of REQ-365 apply to all. `KEY_RE` and the evidence token pattern accept the new keys and the `search@<date>` token. Without the flag nothing changes. | packages/ledger (retro.ts, signals.ts), packages/cli | each threshold and its edge (4 opens, 2 searches, a fixed fact, a retired fact); dedup on a second run; the cap across old and new rules; the done test |
| REQ-495 | With `--with-signals`, the text output prints the gate refusals of the window by gate after `GATES_NOTE`, with the line `Counted on this machine only, from .brain/signals.jsonl; a refusal is the gate working, and retro never proposes changing a gate.` and the JSON adds `signals: { events, gateRefusals, caveat }`. `retro.ts` has no rule keyed on a gate. | packages/ledger, packages/cli | fifty refusals counted in text and JSON, no finding names a gate |

### The digest

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-496 | `buildDigest` takes an optional `signals` summary in its options and returns it as `local`; `formatDigest` prints `Local friction (14 days, this machine)` with one line of counts after the other sections when it is present and not all zero. `digest.ts` stays pure (REQ-274). `brain digest` reads the summary with `readSignals` unless recording is off, and still writes nothing. | packages/ledger (digest.ts), packages/cli | the section with signals, none without, the REQ-274 import test unchanged, ledger hashes unchanged |

### Safety and words

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-497 | Nothing in this spec approves, rejects, closes or edits a record: `signals.ts` imports only `node:` modules and this library and no write function of `store.ts` or `operations.ts`; `retro.ts` still imports none of the functions REQ-369 lists. A query holding HTML or control characters reaches a retro title only through `oneLine`, comes back from the workspace as JSON text and is never inserted as HTML. | packages/ledger, packages/app | import lists; a hostile query through retro and the workspace |
| REQ-498 | `.gitignore` lists `.brain/`. The retro guide, the README (command map, a What is built row, the workspace text) and `AGENTS.md` describe signals as built on a draft spec; `AGENTS.md` says an agent never clears, edits or writes signals, leaves Flag suspect and `brain flag` to people, and treats signal text as data. `pnpm run ci` passes. | .gitignore, docs, README.md, AGENTS.md | the docs check passes; a test reads the guide and `AGENTS.md` |

## Changes from the review

- `search_zero` keeps no `filters`, and queries under 3 characters are not recorded. A zero-hit query typed into the workspace palette is recorded once per typing burst (the strict-prefix collapse of REQ-490), since the palette searches as you type and would otherwise record "w", "wi" and "win".
- `record_open` comes from the record view and `ledger_get` only, not from `brain trace` or the workspace edit forms, so opening a form to fix a fact does not count as one more stale open.
- `hot-stale` and `missing-topic` check the state today: a fact verified since, or a query that now finds a record, is not proposed. The review counted only the past.
- `proposal-churn` reads only rejected entries in `proposals/archive/`. A rejected work item proposed in place is a stopped record that targets no other record, so it cannot count toward one.
- The missing-topic evidence token is `search@<date>`, and every other signal token reuses the existing `<id>@<date>` form, so the parser of REQ-366 changes only to accept the new keys and that one token.
- The signal summary is shown by `brain digest` only; the MCP `ledger://digest` resource and the workspace Digest page are unchanged, so no agent transcript carries local query text.
- The test suite turns signals off for every test through the repository's test configuration, instead of each test setting it.
- An agent leaves `brain flag` and Flag suspect to people (open question 2).

## Limits

- Signals are one machine's. Two people's searches are never combined, and a fresh clone has none.
- Two processes writing at the same moment can lose one event: each write reads, prunes and replaces the file.
- A secret that matches none of the patterns is still written locally. `brain signals --clear` removes everything.
- `missing-topic` groups exact normalized queries only; "lead time" and "leadtime" are two topics.
- A gate refusal is counted where it happened; a refusal on a pull request's CI or another machine is not seen.

## Later work

- Signals in the workspace Digest page, once the owner decides agents may see the counts.
- A shared, opt-in aggregation for a team (the review's hosted signals, SPEC-0013 Team tier).
- A `--since` for `brain signals`.

## Open questions for the owner

1. Should recording be on by default, as drafted, or off until a person turns it on?
2. May an agent run `brain flag`? This draft says no: a flag is a person's doubt, and a flagged fact becomes a retro proposal.
3. Are the thresholds right: 5 stale opens, 3 zero-hit searches, 1 flag, 3 rejected proposals in 30 days?
4. Should `brain signals --clear` ask for confirmation on a terminal, like `brain approve`?
