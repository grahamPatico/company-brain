# Headway

An open-source control plane for company knowledge. One ledger, one tracker, every agent.

Headway (the code lives in this repository, `company-brain`) keeps a company's goals, work, plans, facts and decisions as plain Markdown files in git, and puts a small harness in front of them that people and AI agents must go through to change anything. On top sits **the workspace**: a local web app that feels like a calm, Notion-style home for the day, where every piece of recurring work (the weekly blog post, the monthly newsletter) has one owner and a next date you can see.

The name is new and still a proposal (DEC-0011): no trademark check has been done. The command is still `brain` and the packages are still `@company-brain/*`. Planned, not built: the CLI renamed to `headway` with `brain` kept as an alias, and packages published under an npm scope still to be chosen.

Think of it like [T3 Code](https://github.com/pingdotgg/t3code) for company knowledge: a local, open-source place to steer work that agents and people share, without handing your records to another SaaS. Rent the intelligence, own the context.

```sh
pnpm install && pnpm build
node packages/cli/dist/bin.js app --ledger examples/demo/ledger --as maya
# open the printed http://127.0.0.1:4321/ link
```

## The workspace

`brain app` starts a web app on your own computer (bound to 127.0.0.1, nothing leaves the machine). It is built for a daily loop that research on planning supports: capture everything, sort it once a day, plan a day that fits, do it, and carry the rest over honestly.

| Page | What it is for |
|---|---|
| **Today** | Your agenda: what you planned for today, what carried over, what is due or late, routines due this week, and a capacity bar (planned minutes against your day). One box captures anything to triage. |
| **Triage** | Everything new lands here. Accept it (owner, next step, due, optionally a day), decline it with a reason, merge a duplicate, or snooze it. Modeled on [Linear's triage](https://linear.app/docs/triage). |
| **My work** | Everything you own that is still open, including work owned through a role. |
| **Board** | Open work by state, filtered by owner. Every card names its owner. |
| **Routines** | Recurring work such as the weekly blog: owner, cadence, next due, late or on track, last done. "Mark done" moves it to the next date. |
| **Goals, Plans, Knowledge, Activity** | Goals with their linked work, specs waiting for review, facts with the pages that repeat them, decisions, lessons, and a timeline of every dated change. |
| **Ask an AI** | The context brief (below), a copy button, and how to hand it to Claude, an MCP client or any model through OpenRouter. |

Planning a task asks for an estimate and an optional "when and where" ("right after standup"). That is deliberate: stating when and where you will do something had a medium-to-large effect on follow-through (d = 0.65) across 94 studies ([Gollwitzer and Sheeran, 2006](https://www.socmot.uni-konstanz.de/publications/implementation-intentions-and-goal-achievement-meta-analysis-effects-and-processes)).

Accessibility is part of the spec (REQ-154): landmarks and a skip link, every action usable from the keyboard (`c` captures, `/` or Cmd+K searches), status shown with words and not color alone, light and dark themes, reduced motion respected. Every change the workspace makes is a normal edit to a ledger file, run through the same gates as the CLI.

The same loop works without a browser:

```sh
brain capture "Customer asked about cargo bike mounts"
brain triage WI-0012 accept --next "Reply with the mount list" --plan 2026-12-01
brain plan WI-0012 --estimate 20 --when "after standup"
brain today --as maya
brain routine-done WI-0001 --note "Posted the winter riding guide"
```

## Any AI can catch up

A new Claude session, a teammate's chat window or a script should all start from the same picture. `brain context` prints a Markdown brief of where things stand, rebuilt from the ledger each time and capped at 12,000 characters: the rules every agent must follow, what needs attention (check problems, blocked and late work, specs waiting, triage), goals, the plan, work in motion, routines, open lessons, numbers and the last 7 days.

| You are using | Do this |
|---|---|
| Claude Code, Codex or another coding agent | Nothing: [AGENTS.md](AGENTS.md) tells it to run `brain context` first. |
| Claude Desktop or any MCP client | Connect the company-brain MCP server and read the resource `ledger://context`. |
| A chat app or an API, for example through OpenRouter | Copy the brief from **Ask an AI** (or `brain context --out brief.md`) and paste it as the first message or system prompt. |
| A script | `GET http://127.0.0.1:4321/context.md` while the workspace runs, or `/llms.txt` for a pointer. |

Agents stay read and propose only: the brief says so, the MCP server has no approve tool, and the workspace changes status only through the gates.

## Finish big projects with agents

Big projects stall when an agent loses the plan or says done too early. The agent kit (SPEC-0011, draft) keeps the plan in the ledger and runs one loop: plan, brief, work, verify, approve, resume. An orchestrator breaks the project into small steps, each with a done test; a fresh worker takes one step at a time; a separate verifier checks it; and a person approves. Agents read and propose; they never approve.

- The guide: [docs/guide/finish-big-projects.md](docs/guide/finish-big-projects.md), and [agents-any-model.md](docs/guide/agents-any-model.md) for models other than Claude.
- The Claude Code plugin: [plugins/company-brain](plugins/company-brain), with the skills `brain-catch-up`, `brain-plan-project`, `brain-orchestrate`, `brain-propose` and `brain-retro`, and the subagents orchestrator, researcher, step-worker and verifier.

## Site and guides

The guides live as Markdown in [docs/guide](docs/guide), so they read well here too. Each one carries the date it was last reviewed, its sources and a built, partly built or planned badge. `pnpm site` (or `node scripts/build-docs.mjs`) renders them to `site/docs/` next to the landing page, [site/index.html](site/index.html), using only Node's standard library; open `site/index.html` in a browser to read them. `node scripts/check-docs.mjs` fails on broken front matter, links or dashes, and warns when a guide has not been reviewed for 90 days.

CI builds the site and keeps `site/` as a build artifact. The site is not published until a decision record says where. A workflow that publishes `site/` to GitHub Pages exists, but runs only when a person starts it by hand.

## Plans

| Plan | What it is | State |
|---|---|---|
| **Core** | Everything in this repository: the ledger, the gates, the `brain` CLI, the workspace, the MCP server, the agent kit and the guides. Free and open source, Apache-2.0, forever. No seat caps, license keys or phone-home. | Built, in parts (see Status) |
| **Team** | Hosted: managed sync with your project tool, code host and shared drive, a hosted git remote with backups, hosted routines and agent runs, an audit log | Planned, not built. Pricing set with design partners |
| **Enterprise** | Team, plus SAML and SCIM, a dedicated region or self-hosted copy, and a support contract | Planned, later. Pricing set with design partners |

The rules between them are in the [open core pledge](docs/open-core.md) (its decision record is proposed, not yet accepted), [SPEC-0013](docs/specs/open-core.md) (draft) and the [open core guide](docs/guide/open-core-and-plans.md). No price is set.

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
| Workspace (SPEC-0010, draft): `brain app`, Today, Triage, Routines, Board and the rest; `capture`, `triage`, `plan`, `today`, `routine-done`; the context brief and `ledger://context` | Built in a draft pull request, waiting on spec approval |
| Agent kit (SPEC-0011, draft): the Claude Code plugin in `plugins/company-brain`, its skills and subagents, and the plan, brief, work, verify, approve, resume loop | Built in a draft pull request, waiting on spec approval |
| Site and guides (SPEC-0012, draft): `site/index.html`, the guides in `docs/guide`, `scripts/build-docs.mjs` and `scripts/check-docs.mjs` | Built in a draft pull request, waiting on spec approval |
| Open core (SPEC-0013, draft): the plans and the rules between them, written down; the paid plans themselves are not built | Built in a draft pull request, waiting on spec approval |
| Checker mode and `brain guard` (SPEC-0018, draft): `checker: proof`, `brain step-verify --run`, `brain guard` and the sample workflow in `examples/guard/` | Built on a draft spec, not switched on: waiting on DEC-0012 and spec approval |
| [`examples/demo/ledger`](examples/demo/ledger): a fictional bike-light company to try the workspace on | Built with the workspace |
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
node packages/cli/dist/bin.js app --ledger examples/demo/ledger --as maya
```

To use your own ledger, run `brain init --owner <you>` in an empty folder, then `brain app`.

`brain check` reads every record under a ledger folder, validates it against its schema, checks links between records and runs the gates. It exits non-zero and names the record id, the file and the gate for every problem it finds. Run `brain --help` for every command and option.

The MCP server exposes the same ledger to agents over stdio. Agents may read and propose. They may never approve, close or change a gate: `ledger_propose` only ever writes records with status `proposed`, or proposal files under `ledger/proposals/`.

## Record format

One Markdown file per record, at `ledger/<folder>/<ID>.md`. YAML front matter between `---` lines, then a Markdown body. Ids are a prefix, a dash and four digits, allocated as the highest existing number plus one.

| Type | Prefix | Folder | Status values |
|---|---|---|---|
| goal | GOAL | goals | active, done, stopped |
| work_item | WI | work | triage, proposed, ready, active, blocked, done, stopped |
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

Checker mode and `brain guard` (SPEC-0018, draft) are built but not switched on here: DEC-0012, the decision that would turn checker mode on, is still proposed. In checker mode a team of one or two may name `checker: proof` on standard-risk work; only an accepted decision turns it on, and a person still closes each item once a passing Verification by someone or something other than the owner is on record. `brain guard --base <ref>` flags ledger changes an agent never makes (approving or closing statuses, `config.yaml`, a started done test, a weakened checker or risk class, the proposal archive) unless a listed person made them. It is a speed bump, not a lock, unless the code host requires its check on a protected branch; a sample workflow is in [`examples/guard/`](examples/guard).

## Design partners wanted

The design only counts as tested if teams outside this project run it on their own work. We are looking for small teams (two to ten people) willing to run a weekly review from the ledger for at least four weeks and report what happened, good or bad. Open an issue with the design-partner template to start a conversation.

## Security

Report vulnerabilities privately through GitHub (see [SECURITY.md](SECURITY.md)). Do not open a public issue.

## License

[Apache License 2.0](LICENSE). Copyright 2026 The company-brain authors.
