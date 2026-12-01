# company-brain

One ledger, one tracker, every agent.

company-brain keeps a company's facts, goals, work, specs and decisions as plain Markdown files in one git repository, and gives people and AI agents one tool, `brain`, to change them. The tool refuses changes that break the company's own rules. Everything else (boards, reviews, the website's shipping line) is treated as a copy of that one record, so it can be checked against it.

It is not another agent, not a blank-canvas workspace and not an enterprise suite. Rent the intelligence, own the context.

## How it works

Four ideas, in order.

**1. Every fact has one home.** Each goal, work item, spec, fact and decision is one Markdown file with a short block of labeled fields at the top. "Supplier lead time is 4 weeks" lives in `ledger/facts/FACT-0001.md`, with an owner, a source and the date it was last true. Git keeps every version and who made it.

**2. Copies are registered.** A *surface* is any place outside the ledger that repeats a fact: the store's product page, the shipping policy, a support macro, a sales deck, a README. Each surface is a record that says where it is, who owns it and which facts it cites. Now the ledger knows every copy.

**3. Changes go through `brain`, and gates check them.** People use the `brain` command; agents use the MCP server, which can read and propose but never approve. Gates are rules enforced in code, not in anyone's instructions:

| Gate | Rule | State |
|---|---|---|
| G1 one owner | Every record has one named owner. | Built |
| G2 spec first | Work cannot start or finish without an approved spec saying what it is for and how done is tested. | Built |
| G3 WIP cap | Nobody has more active work than their stated cap. | Built |
| G4 fix in place | A mistake (a "miss") closes only when a check now runs where it happened. A note is not a fix. | Draft pull request |
| G5 no orphans | Nothing live is owned by someone who has left. Records can be owned by a role. | Draft pull request |
| G6 in sync | A surface fails when a fact it cites changed after the surface was last checked. | Draft pull request |

**4. Everything else is a view, and the views measure.** `brain check` lists every broken rule. `brain impact`, `brain timeline` and `brain metrics` show who must update what, what changed when, and the trend over time. You can't manage what you can't measure, so the measuring is part of the record, not a separate spreadsheet.

## A worked example: the supplier's lead time changes

This is real output from the commands in this repository, run on a small test ledger with three people (ana, ben and cy). The fact `FACT-0001` says the lead time is 4 weeks, and three surfaces repeat it.

The supplier says it is now 10 weeks. Change the fact in its one home, with a reason:

```text
$ brain change FACT-0001 --title "Supplier lead time is 10 weeks" --reason "supplier notice, resin shortage"
Changed FACT-0001 (facts/FACT-0001.md): Supplier lead time is 10 weeks
3 surface(s) cite FACT-0001:
  SURF-0002  OUT OF SYNC 0 day(s)   ana            website: shipping policy
  SURF-0001  OUT OF SYNC 0 day(s)   ben            store: product page, shipping line
  SURF-0003  OUT OF SYNC 0 day(s)   cy             help desk: macro 14
Tell:
  ana: SURF-0002
  ben: SURF-0001
  cy: SURF-0003
```

The old claim and the reason stay in the fact's body. The "Tell" list is who has to update what. Ben updates the store page and records that he checked it:

```text
$ brain verify SURF-0001
Verified SURF-0001 (surfaces/SURF-0001.md): status active
```

Four days later, the weekly review runs the checks. The two copies nobody has fixed fail gate G6, by name, with their age:

```text
$ brain check
[G6 in sync] SURF-0002 (surfaces/SURF-0002.md): website: shipping policy: FACT-0001 changed on 2026-11-20, after this surface was verified on 2026-11-02 (4 days out of sync); update it, then run "brain verify SURF-0002"
[G6 in sync] SURF-0003 (surfaces/SURF-0003.md): help desk: macro 14: FACT-0001 changed on 2026-11-20, after this surface was verified on 2026-11-02 (4 days out of sync); update it, then run "brain verify SURF-0003"
2 problem(s) in ledger

$ brain metrics
Metrics for ledger on 2026-11-24
  work: 0 open, 0 active, 0 overdue
  surfaces: 3 active, 2 out of sync, oldest 4 day(s)
  misses: 0 open, repeat rate 0%
  check problems: G6 2
```

`brain metrics --record` saves that snapshot to `ledger/metrics.jsonl`, and `brain metrics --history` prints one row per recorded snapshot, so a weekly review sees whether things are getting better. `brain timeline` lists every change and check in date order, which is the answer to "what changed, and when did we fix it".

## A week with company-brain

| When | What | Command |
|---|---|---|
| Any time a fact changes | Change it in its one home, with a reason, and tell the owners it lists | `brain change` |
| When you fix a copy | Record that it now matches | `brain verify` |
| Daily | See every broken rule | `brain check` |
| Starting work | Start the next ready item; refused if a gate fails | `brain next` |
| Someone leaves | Move all their live records in one step | `brain handoff` |
| Weekly review | Record the numbers, read the trend and the timeline, look at repeated misses | `brain metrics --record`, `brain metrics --history`, `brain timeline --since`, `brain repeats` |

## What simulations showed

Two runs of 11 simulated companies over five years, with a language model playing the staff. The numbers are simulated, so they are hypotheses for design partners to test, not measurements.

- **Notes do not stop repeats.** 81% of problems repeated an earlier one, and carrying rules forward in notes barely moved it (81.5% to 80.9%). That led to G4 and G5. See [docs/research/company-sim.md](docs/research/company-sim.md).
- **Knowing every copy halves the time a copy is wrong.** With the same people, changes and hours, tracking which surfaces cite which fact cut the average days a surface showed a wrong fact from 166 to 83, and simulated complaints from 577 to 274. `brain check` agreed with the simulation's own count in all 440 company quarters, and a model answered 55 of 55 questions from `brain timeline`, `impact` and `metrics` output alone. See [docs/research/change-propagation-sim.md](docs/research/change-propagation-sim.md).

## Status

**Phase 0, plus the first slice of Phase 1. The design is untested on real teams.** By the evidence grading the design itself uses (tested, measured, own account, worked out), nobody has tested these rules together. The build plan is also the experiment, and results will be published either way.

| Piece | State |
|---|---|
| `@company-brain/ledger`: record schemas, front matter read and write, id allocation, gates G1 to G3, validation | Built, Phase 1 slice |
| `@company-brain/cli`: `init`, `new`, `list`, `next`, `close`, `stop`, `check` | Built, Phase 1 slice |
| `@company-brain/mcp-server`: `ledger_get`, `ledger_query`, `ledger_propose` (read and propose only) | Built, Phase 1 slice |
| Learning loop ([SPEC-0003](docs/specs/learning-loop.md)): G4, G5, role owners, `brain repeats`, `brain handoff` | Built in a draft pull request, waiting on spec approval |
| Change propagation ([SPEC-0004](docs/specs/change-propagation.md)): surfaces, G6, `brain change`, `impact`, `verify`, `timeline`, `metrics` | Built in a draft pull request, waiting on spec approval |
| The ledger site ([SPEC-0005](docs/specs/ledger-site.md)): a generated, read-only website with search, record history and goal KPIs | Spec proposed, not built |
| [`./ledger`](ledger): this project's own tracker, checked in CI with `brain check` | In use |

If something is not in the table above, assume it does not exist yet.

## Architecture

![Architecture: nine layers from connectors to views, with the ledger at the center and gates around it](docs/images/brain-1-architecture.png)

Nine layers sit between outside tools and the people who read the views. The ledger (L3) is the single source of truth. Everything else either feeds it through proposed changes or reads from it. This repository implements a thin slice of L3 (the ledger and its gates) and the first command line and MCP surfaces over it. See section 3 of the [outline](docs/design/outline.md) for every layer and interface.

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

Run `brain --help` for every command and option. `brain check` exits non-zero and names the record id, the file and the gate for every problem it finds.

The MCP server exposes the same ledger to agents over stdio. Agents may read and propose. They may never approve, close or change a gate: `ledger_propose` only ever writes records with status `proposed`, or proposal files under `ledger/proposals/`.

## Record format

One Markdown file per record, at `ledger/<folder>/<ID>.md`. YAML front matter between `---` lines, then a Markdown body. Ids are a prefix, a dash and four digits, allocated as the highest existing number plus one.

| Type | Prefix | Folder | What it is | Status values |
|---|---|---|---|---|
| goal | GOAL | goals | An outcome with a metric and a date | active, done, stopped |
| work_item | WI | work | Any piece of work: project, task, ticket or inquiry | proposed, ready, active, blocked, done, stopped |
| spec | SPEC | specs | What a piece of work is for and how done is tested | draft, approved, superseded |
| decision | DEC | decisions | A choice and why it was made | proposed, accepted, superseded |
| fact | FACT | facts | Something true about the company, with a source and an evidence grade | current, retired |
| surface | SURF | surfaces | A place outside the ledger that repeats facts (draft pull request) | active, retired |
| review | REV | reviews | A review that was held, and what it found | held |
| miss | MISS | misses | Something that went wrong, and the check that now stops it | open, closed |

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

The full contract is in [docs/specs/phase-1.md](docs/specs/phase-1.md), with additions in [SPEC-0003](docs/specs/learning-loop.md) and [SPEC-0004](docs/specs/change-propagation.md).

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
- Generated static board and calendar: now specified as the ledger site ([SPEC-0005](docs/specs/ledger-site.md), draft), a read-only website with a Today page, record history from git, goal KPIs and search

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
