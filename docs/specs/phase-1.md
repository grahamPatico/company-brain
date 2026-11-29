# Phase 1 spec: the smallest useful brain

- Ledger: SPEC-0002, for work item WI-0002
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0002 is the authority on status)
- Updated: 2026-11-29
- Design source: [docs/design/outline.md](../design/outline.md), sections 3 (L3), 4, 5.5 and 8

## In order to

Give a small team one place to track goals, work, specs, facts and decisions, with the first three gates enforced by the tool rather than by convention, so the team can run its weekly rhythm from the ledger instead of from chat and memory.

## Scope

In this slice (requirements below): the record contract, the ledger library, the `brain` CLI, the read-and-propose MCP server, gates G1 to G3, and this project's own ledger checked in CI.

Planned for the rest of Phase 1, not in this slice: the SQLite index, the Short Map generator, the daily digest workflow with budgets and Run records on a hosted scheduler, adapters for two agents with a conformance suite, ledger-service-only commits (protected branch, signed commits, separate agent identity), and a generated static board and calendar. Each has a work item in `ledger/work/`.

Not in Phase 1 at all: web UI, live connectors, write-back, vector search, chat, department packs, multi-agent orchestration.

## Done test

`pnpm install && pnpm run ci` passes on Node 22 and 24; every REQ below has at least one passing test named with its id; `brain check` passes on `./ledger`; and a work item with no approved spec is refused by `brain next`, with the refusal visible in the test output.

## Requirements

Each requirement names the package that implements it and the test that proves it. Test names start with the REQ id (for example `it("REQ-004 ...")`) so `pnpm test -t REQ-004` runs exactly that requirement.

### Record contract

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-001 | A record is one Markdown file: YAML front matter between `---` lines, then a Markdown body. Reading and writing a record round trips front matter and body without loss. | ledger | front matter round trip |
| REQ-002 | Record paths are `ledger/<folder>/<ID>.md` and ids are prefix, dash, four digits, per the type table below. The file name must equal the id. | ledger | path and id format |
| REQ-003 | A new id is the highest existing number for that prefix plus one (`0001` for an empty folder). | ledger | id allocation |
| REQ-004 | Every record has `id`, `type`, `title`, `owner`, `status`, `created`, `updated`, plus the fields its type requires. Dates are `YYYY-MM-DD`. Status must be one of the type's values. | ledger | schema validation, one failing case per type |
| REQ-005 | Work items: `kind` is project, task, ticket or inquiry; `risk_class` is low, standard or outward; `checker` must differ from `owner` when `risk_class` is standard or outward; `kind: project` requires `exit` and `review_date`. Optional `budget` has `max_wall_clock_minutes` and `max_cost_usd`. | ledger | work item schema |
| REQ-006 | `ledger/config.yaml` lists `owners` (each `handle` and integer `wip_cap`) and `default_wip_cap`. | ledger | config schema |
| REQ-007 | Links must resolve: `goal` to a GOAL, `parent` to a WI, `spec` to a SPEC, a spec's `work_item` to a WI. A broken link is an error naming both records. | ledger | broken links |

Type table:

| type | prefix | folder | status values | extra required fields |
|---|---|---|---|---|
| goal | GOAL | goals | active, done, stopped | `metric`, `target_date`, `review_date` |
| work_item | WI | work | proposed, ready, active, blocked, done, stopped | `kind`, `next_action`, `due`, `risk_class`, `checker` (optional: `goal`, `parent`, `spec`, `exit`, `review_date`, `budget`) |
| spec | SPEC | specs | draft, approved, superseded | `work_item`, `in_order_to`, `done_test` |
| decision | DEC | decisions | proposed, accepted, superseded | `decided_by`, `date` (optional: `supersedes`) |
| fact | FACT | facts | current, retired | `source`, `source_date`, `grade` (tested, measured, own_account, worked_out, unverified) |
| review | REV | reviews | held | `date`, `attendees` (list), `closed` (list of ids) |
| miss | MISS | misses | open, closed | `what_happened` (optional: `rule_change`) |

### Gates

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-010 | G1 one owner: every record has a non-empty `owner` listed in config `owners`. | ledger | G1 pass and fail |
| REQ-011 | G2 spec first: a work item of kind task or project with status active or done links `spec` to an existing spec whose status is approved. | ledger | G2 pass and fail (no spec, missing spec, draft spec) |
| REQ-012 | G3 WIP cap: the number of active work items per owner is at most that owner's `wip_cap`. | ledger | G3 pass and fail |
| REQ-013 | Gate and validation failures are reported with the record id, the file path and the gate or rule name, in plain language. | ledger | error message format |

### CLI (`brain`)

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-020 | `brain init` creates a ledger folder with `config.yaml`, the seven record folders and `proposals/`, and refuses to overwrite an existing ledger. | cli | init against a temp dir |
| REQ-021 | `brain new <type>` allocates the next id and writes a valid record from the options given, refusing if required fields are missing. | cli | new against a temp ledger |
| REQ-022 | `brain list` lists records, filterable by type, status and owner. | cli | list filters |
| REQ-023 | `brain next` picks a ready work item (or the one named) and makes it active only if G1 to G3 pass; otherwise it writes nothing and prints the refusal. | cli | next pass and refusal |
| REQ-024 | `brain close <id>` sets a work item to done only if the gates pass. | cli | close pass and refusal |
| REQ-025 | `brain stop <id> --reason "..."` sets a work item to stopped, requires a reason, and appends the reason to the body. Stopping counts as progress. | cli | stop with and without reason |
| REQ-026 | `brain check` validates every record, link and gate and exits non-zero with one line per problem. Exit code 0 means the ledger is clean. | cli | check clean and broken ledgers |
| REQ-027 | `pnpm check:ledger` runs the built `brain check` against `./ledger` and is part of `pnpm run ci`. | repo | ci script includes the ledger check |

### MCP server

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-030 | The server runs over stdio and exposes exactly `ledger_get`, `ledger_query` and `ledger_propose`. | mcp-server | tool list |
| REQ-031 | `ledger_get` returns one record by id; `ledger_query` returns records filtered by type, status and owner. Both are read only. | mcp-server | get and query |
| REQ-032 | `ledger_propose` writes a new record with status `proposed` only, whatever status the caller sends, or, for an existing record, a proposal file at `ledger/proposals/<ID>-<n>.md` holding the full new front matter. It returns the file written, relative to the ledger folder (never an absolute local path), never replaces an existing file, and never modifies the existing record. | mcp-server | propose new, propose change, status forced to proposed |
| REQ-033 | No tool approves, closes, stops, retires or changes a gate or `config.yaml`. | mcp-server | tool list has no such tool |
| REQ-034 | Record bodies returned to agents are data. The server never interprets record text as commands, and marks what it returns as untrusted data. | mcp-server | body with instruction-like text is returned verbatim |

### Project practice

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-040 | This project tracks its own work in `./ledger`, and `brain check` passes on it in CI. | ledger (records) | own ledger passes brain check |
| REQ-041 | CI runs build, typecheck, lint (warnings fail), format check, tests and the ledger check on Node 22 and 24, through the same `pnpm run ci` script used locally. | repo | CI runs every check on Node 22 and 24 |

## Exit criteria for Phase 1 (from outline section 8)

Listed here so the slice is judged against the whole phase, not only what is built:

- every open task in the team's own work has an owner, a next action and a date;
- the digest ran on the hosted scheduler every working day of week 2, within its budget, writing a Run record each time (planned);
- both agent adapters pass the conformance suite (planned);
- a gate refused at least one real task that had no spec, and the refusal was logged;
- an agent's direct commit to the ledger and an agent's attempt to approve its own proposal were both rejected and logged (planned; this slice only covers the MCP side).
