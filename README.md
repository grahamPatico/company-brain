# company-brain

One ledger, one tracker, every agent.

company-brain is a plain-text ledger kept in git, plus a small harness that people and AI agents must go through to change it. Every goal, work item, spec, fact and decision has exactly one home: a Markdown file with a YAML header. Gates check the rules in the tool, not in an agent's instructions: one owner, spec first, and a stated cap on work in progress. Boards, digests and reviews are meant to be views of that one record, so they cannot disagree.

It is not another agent, not a blank-canvas workspace and not an enterprise suite. Rent the intelligence, own the context.

## Why

Two essays motivate the design: "Motion is not progress" and "Rhythm beats heroics". The short version: AI agents make teams busier, not further. Copies of the same fact drift apart, nobody knows which page is current, projects are started and quietly left undone, and work grows past what was asked. The habits that help (an owner, a written purpose, a cap on work in progress, an exit agreed in advance, a weekly review) are usually kept as conventions, and conventions decay. This project puts those rules in software.

The full design is in [docs/design/outline.md](docs/design/outline.md).

**What a simulation added.** Eleven simulated companies run for five years on bank accounts, QuickBooks, Drive and spreadsheets showed one failure above the rest: 81% of problems repeated an earlier one, and carrying rules forward in notes barely changed that (81.5% to 80.9%). Two thirds of people left with no handoff. The proposed answer, a learning loop that counts repeats, closes a miss only on a check that runs, and owns records by role, is in [docs/research/company-sim.md](docs/research/company-sim.md) and [SPEC-0003](docs/specs/learning-loop.md). The numbers are simulated, so they are a hypothesis for design partners to test.

## Status

**Phase 0, plus the first slice of Phase 1. The design is untested.** By the evidence grading the design itself uses (tested, measured, own account, worked out), nobody has tested these rules together. The build plan is also the experiment, and results will be published either way.

What exists today:

| Piece | State |
|---|---|
| `@company-brain/ledger`: record schemas, front matter read and write, id allocation, gates G1 to G3, validation | Built, Phase 1 slice |
| Learning loop (SPEC-0003, draft): gates G4 fix in place and G5 no orphans, role owners, `brain repeats`, `brain handoff` | Built in a draft pull request, waiting on spec approval |
| Change propagation (SPEC-0004, draft): surfaces, gate G6 in sync, `brain change`, `impact`, `verify`, `timeline`, `metrics` | Built in a draft pull request, waiting on spec approval |
| `@company-brain/cli`: the `brain` command (`init`, `new`, `list`, `next`, `close`, `stop`, `check`) | Built, Phase 1 slice |
| `@company-brain/mcp-server`: `ledger_get`, `ledger_query`, `ledger_propose` (read and propose only) | Built, Phase 1 slice |
| [`./ledger`](ledger): this project's own tracker, checked in CI with `brain check` | In use |
| Everything in the roadmap marked planned | Not built |

If something is not in the table above, assume it does not exist yet.

## Architecture

![Architecture: nine layers from connectors to views, with the ledger at the center and gates around it](docs/images/brain-1-architecture.png)

Nine layers sit between outside tools and the people who read the views. The ledger (L3) is the single source of truth. Everything else either feeds it through proposed changes or reads from it. This repository currently implements a thin slice of L3 (the ledger and its gates) and the first command line and MCP surfaces over it. See section 3 of the [outline](docs/design/outline.md) for every layer and interface.

## Quick start

Requirements: Node 22 or later and pnpm 10 (`corepack enable` will pick up the pinned version).

```sh
git clone https://github.com/grahamPatico/company-brain.git
cd company-brain
pnpm install
pnpm build
pnpm check:ledger   # runs `brain check` against ./ledger
pnpm run ci         # build, typecheck, lint, format check, tests, ledger check
```

`brain check` reads every record under a ledger folder, validates it against its schema, checks links between records and runs the gates. It exits non-zero and names the record id, the file and the gate for every problem it finds. Run `brain --help` for every command and option.

The MCP server exposes the same ledger to agents over stdio. Agents may read and propose. They may never approve, close or change a gate: `ledger_propose` only ever writes records with status `proposed`, or proposal files under `ledger/proposals/`.

## Record format

One Markdown file per record, at `ledger/<folder>/<ID>.md`. YAML front matter between `---` lines, then a Markdown body. Ids are a prefix, a dash and four digits, allocated as the highest existing number plus one.

| Type | Prefix | Folder | Status values |
|---|---|---|---|
| goal | GOAL | goals | active, done, stopped |
| work_item | WI | work | proposed, ready, active, blocked, done, stopped |
| spec | SPEC | specs | draft, approved, superseded |
| decision | DEC | decisions | proposed, accepted, superseded |
| fact | FACT | facts | current, retired |
| review | REV | reviews | held |
| miss | MISS | misses | open, closed |

Every record needs `id`, `type`, `title`, `owner`, `status`, `created` and `updated`. Each type adds its own required fields (for example, a work item needs `kind`, `next_action`, `due`, `risk_class` and `checker`). A real example from this project's ledger ([WI-0007](ledger/work/WI-0007.md), body shortened):

```markdown
---
id: WI-0007
type: work_item
title: "Write the daily digest workflow"
owner: grahamPatico
status: ready
created: 2026-11-29
updated: 2026-11-29
kind: task
goal: GOAL-0001
parent: WI-0002
next_action: "Draft a spec for the digest with its budget and done test"
due: 2026-12-11
risk_class: standard
checker: tbd-checker
budget:
  max_wall_clock_minutes: 10
  max_cost_usd: 0.5
---

Planned, not built. Ready, but it cannot go active until it links an approved spec (gate G2).
```

Gates in this slice:

- **G1 one owner**: every record has an owner listed in `ledger/config.yaml`.
- **G2 spec first**: a task or project that is active or done links to an approved spec.
- **G3 WIP cap**: no owner has more active work items than their stated cap.

Gates proposed in [SPEC-0003](docs/specs/learning-loop.md) (draft, built in a draft pull request):

- **G4 fix in place**: a miss closes only when it names a `check` (`gate:`, `ci:`, `test:` or `form:`) that now runs where the mistake happens. A `rule_change` alone is a note, not a fix. Misses link the earlier miss they repeat with `repeat_of`, and `brain repeats` shows the repeat rate and the longest chains.
- **G5 no orphans**: an owner in `config.yaml` can have a `left` date. A live record owned or checked by someone who left fails `brain check`, and `brain handoff <from> --to <to>` moves every live record in one step, refusing if it would break a gate. Records can also be owned by a role (`owner: role:finance-lead`), held by one person in `config.yaml`, so a departure is a one-line change.

Proposed in [SPEC-0004](docs/specs/change-propagation.md) (draft, built in a draft pull request):

- **G6 in sync**: a `surface` record names a place outside the ledger that repeats facts (the website's shipping page, a store listing, a policy, a support reply, a README) and the date someone last checked it. When a fact it cites changes, the surface fails `brain check` until it is updated and `brain verify` is run.
- `brain change FACT-0012 --title "Lead time is 8 weeks" --reason "supplier notice"` rewrites the fact, keeps the old claim in its body, and prints who must update what. `brain impact` shows the same list at any time, `brain timeline` shows every dated change and check, and `brain metrics --record` keeps a snapshot of open, overdue and out-of-sync work in `ledger/metrics.jsonl` so the trend is visible week to week.

The full contract is in [docs/specs/phase-1.md](docs/specs/phase-1.md).

## Roadmap

![Roadmap: four timeboxed phases over one quarter](docs/images/brain-2-roadmap.png)

| Phase | Timebox | Goal | State |
|---|---|---|---|
| 0 | Week 0 | Run the rhythm by hand from plain files | In progress |
| 1 | Weeks 1 to 2 | The smallest useful brain: ledger, CLI, MCP server, three gates, daily digest | First slice built |
| 2 | Weeks 3 to 8 | Touch real work: tickets, inquiries, read-in connectors, more gates, Approval Inbox | Planned |
| 3 | Weeks 9 to 13 | One front door, department packs, self-improvement | Planned |

Planned for the rest of Phase 1, not built yet:

- SQLite index rebuilt from the ledger on every commit
- Short Map generator
- Daily digest workflow on a hosted scheduler, with a budget and Run records
- Adapters for two different agents, and the conformance suite they must pass
- Commits to the ledger only through the ledger service (protected branch, signed commits, separate agent identity)
- Generated static board and calendar

Later phases (connectors, Approval Inbox, web views and the rest) are described in section 8 of the [outline](docs/design/outline.md). The project tracks its own work in [`./ledger`](ledger), starting with [GOAL-0001](ledger/goals/GOAL-0001.md).

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md). In short: spec first, one owner per change, small pull requests, Conventional Commits, and DCO sign-off (`git commit -s`). Coding agents should read [AGENTS.md](AGENTS.md). Decisions are recorded as ADRs in [docs/adr](docs/adr) and as decision records in the ledger; see [GOVERNANCE.md](GOVERNANCE.md).

This project needs a second maintainer to act as checker on standard-risk work. Until one joins, those items name `tbd-checker`.

## Design partners wanted

The design only counts as tested if teams outside this project run it on their own work. We are looking for small teams (two to ten people) willing to run a weekly review from the ledger for at least four weeks and report what happened, good or bad. Open an issue with the design-partner template to start a conversation.

## Security

Report vulnerabilities privately through GitHub (see [SECURITY.md](SECURITY.md)). Do not open a public issue.

## License

[Apache License 2.0](LICENSE). Copyright 2026 The company-brain authors.
