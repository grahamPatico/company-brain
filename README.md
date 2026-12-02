# Headway

An open-source control plane for company knowledge. One ledger, one tracker, every agent.

Headway (the code lives in this repository, `company-brain`) keeps a company's facts, goals, work, specs and decisions as plain Markdown files in one git repository, and gives people and AI agents one tool, `brain`, to change them. The tool refuses changes that break the company's own rules. Everything else (boards, reviews, the website's shipping line, a help desk macro) is treated as a copy of that one record, so it can be checked against it.

On top sits **the workspace**: a local web app that feels like a calm, Notion-style home for the day, where every piece of recurring work (the weekly blog post, the monthly newsletter) has one owner and a next date you can see.

Think of it like [T3 Code](https://github.com/pingdotgg/t3code) for company knowledge: a local, open-source place to steer work that agents and people share, without handing your records to another SaaS. Rent the intelligence, own the context.

## Try it in 60 seconds

Requirements: Node 22 or later and pnpm 10 (`corepack enable` picks up the pinned version).

```sh
git clone https://github.com/grahamPatico/company-brain.git
cd company-brain
pnpm install && pnpm build
node packages/cli/dist/bin.js app --ledger examples/demo/ledger --as maya
# open the printed http://127.0.0.1:4321/ link
```

[`examples/demo/ledger`](examples/demo/ledger) is a fictional bike-light company. Nothing leaves your machine: the app binds to 127.0.0.1. To start your own ledger, run `brain init --owner <you>` in an empty folder, then `brain app`. The [quick start guide](docs/guide/quickstart.md) walks through both.

In the commands below, `brain` means `node packages/cli/dist/bin.js` (or put `packages/cli/dist/bin.js` on your path).

## Contents

- [How it works](#how-it-works)
- [A worked example](#a-worked-example-the-suppliers-lead-time-changes)
- [For teammates: the workspace](#for-teammates-the-workspace)
- [Working with AI agents](#working-with-ai-agents)
- [Command map](#command-map)
- [A week with company-brain](#a-week-with-company-brain)
- [What is built](#what-is-built)
- [Record format](#record-format)
- [Guides, plans and the name](#guides-plans-and-the-name)
- [For contributors](#for-contributors)

## How it works

Four ideas, in order.

**1. Every fact has one home.** Each goal, work item, spec, fact and decision is one Markdown file with a short block of labeled fields at the top. "Supplier lead time is 4 weeks" lives in `ledger/facts/FACT-0001.md`, with an owner, a source and the date it was last true. A fact can also record its source chain (the source, its sub source and deeper, each dated) and the facts it is worked out from (`depends_on`), so when supplier cost changes, the landed cost built on it is flagged too. Git keeps every version and who made it.

**2. Copies are registered.** A *surface* is any place outside the ledger that repeats a fact: the store's product page, the shipping policy, a support macro, a sales deck, a README. Each surface is a record that says where it is, who owns it and which facts it cites. Now the ledger knows every copy, and `brain render` can fill a surface from its facts while `brain scan` searches local files for old claims.

**3. Changes go through `brain`, and gates check them.** People use the `brain` command or the workspace; agents use the MCP server, which can read and propose but never approve. Gates are rules enforced in code, not in anyone's instructions:

| Gate | Rule |
|---|---|
| G1 one owner | Every record has one named owner. |
| G2 spec first | Work cannot start or finish without an approved spec saying what it is for and how done is tested. |
| G3 WIP cap | Nobody has more active work than their stated cap. |
| G4 fix in place | A mistake (a "miss") closes only when a check now runs where it happened. A note is not a fix. |
| G5 no orphans | Nothing live is owned by someone who has left. Records can be owned by a role. |
| G6 in sync | A surface fails when a fact it cites changed after the surface was last checked. |
| G7 upstream in sync | A fact fails when a fact it depends on (`depends_on`) changed or was retired after it was last changed or verified. |

All seven are built (G7 under a draft spec, SPEC-0024). `brain check` also prints date warnings (a fact or page not verified for too long, a project past its review date, scope added to a project without approval). Warnings exit 0 unless you pass `--strict`.

**4. Everything else is a view, and the views measure.** `brain check` lists every broken rule. `brain impact`, `brain timeline` and `brain metrics` show who must update what, what changed when, and the trend over time. `brain digest` and `brain review` turn that into a daily summary and a weekly review page.

![Architecture: nine layers from connectors to views, with the ledger at the center and gates around it](docs/images/brain-1-architecture.png)

The ledger (L3 in the diagram) is the single source of truth. Everything else either feeds it through proposed changes or reads from it. This repository builds the ledger and its gates, the CLI, the workspace, the MCP server, read-in connectors and the agent kit; section 3 of the [outline](docs/design/outline.md) describes every layer, including the ones not built yet.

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

## For teammates: the workspace

`brain app` starts the workspace on your own computer (`--port` picks the port, `--as` picks whose day you see). It is built for a daily loop that research on planning supports: capture everything, sort it once a day, plan a day that fits, do it, and carry the rest over honestly.

| Page | What it is for |
|---|---|
| **Today** | Your agenda: what you planned for today, what carried over, what is due or late, routines due this week, and a capacity bar (planned minutes against your day). A Day / Week / Month switch widens it to a to-do list for the week or month (due work, stalled work, reviews, facts running out), and Copy Markdown copies it as checkboxes. One box captures anything to triage. |
| **Digest** | The daily digest: proposals waiting, check problems, late and stalled work, surfaces out of sync and date warnings. |
| **Triage** | Everything new lands here. Accept it (owner, next step, due, optionally a day), decline it with a reason, merge a duplicate, or snooze it. Modeled on [Linear's triage](https://linear.app/docs/triage). |
| **Proposals** | What agents proposed, with the diff each one would make. A person approves or rejects; the gates run first. |
| **My work** | Everything you own that is still open, including work owned through a role. |
| **Board** | Open work by state, filtered by owner. Every card names its owner. |
| **Routines** | Recurring work such as the weekly blog: owner, cadence, next due, late or on track, last done. "Mark done" moves it to the next date. |
| **Goals, Plans, Knowledge, Activity** | Goals with their linked work, specs waiting for review, facts with the pages that repeat them, decisions, lessons, and a timeline of every dated change. Goals draws a timeline of each goal with its milestones, Plans draws a progress bar per open project with its exit clock, and Knowledge draws a freshness map of facts and tracked pages; a project page shows its steps and a fact page shows what it depends on and feeds. Each chart has a "View as table" equivalent. |
| **Ask an AI** | The context brief (below), a copy button, and how to hand it to Claude, an MCP client or any model through OpenRouter. |

The **New** button (or the `n` key) creates any record from a form. Every record page has **Edit** (fields and body), a fact has **Change the claim**, and a surface or fact has **Mark verified**. Each of these is a normal edit to a ledger file, run through the same gates as the CLI. A current fact or active surface also has **Flag suspect**: it records a local signal on this computer (never an edit) that `brain retro --with-signals` turns into a proposed check. See the [workspace guide](docs/guide/workspace.md) and [write and edit](docs/guide/write-and-edit.md).

Planning a task asks for an estimate and an optional "when and where" ("right after standup"). That is deliberate: stating when and where you will do something had a medium-to-large effect on follow-through (d = 0.65) across 94 studies ([Gollwitzer and Sheeran, 2006](https://www.socmot.uni-konstanz.de/publications/implementation-intentions-and-goal-achievement-meta-analysis-effects-and-processes)).

Accessibility is part of the spec (REQ-154): landmarks and a skip link, every action usable from the keyboard (`c` captures, `n` creates, `/` or Cmd+K searches; results are ranked by where they match, show a snippet and forgive small typos), status shown with words and not color alone, light and dark themes, reduced motion respected.

The same loop works without a browser:

```sh
brain capture "Customer asked about cargo bike mounts"
brain triage WI-0012 accept --next "Reply with the mount list" --plan 2026-12-01
brain plan WI-0012 --estimate 20 --when "after standup"
brain today --as maya
brain routine-done WI-0001 --note "Posted the winter riding guide"
```

## Working with AI agents

### Any AI can catch up

A new Claude session, a teammate's chat window or a script should all start from the same picture. `brain context` prints a Markdown brief of where things stand, rebuilt from the ledger each time and capped at 12,000 characters: the rules every agent must follow, what needs attention (check problems, blocked and late work, specs waiting, triage), goals, the plan, work in motion, routines, open lessons, numbers and the last 7 days.

| You are using | Do this |
|---|---|
| Claude Code, Codex or another coding agent | Nothing: [AGENTS.md](AGENTS.md) tells it to run `brain context` first. |
| Claude Desktop or any MCP client | Connect the company-brain MCP server and read the resource `ledger://context` (or `ledger://digest` for today's digest). |
| A chat app or an API, for example through OpenRouter | Copy the brief from **Ask an AI** (or `brain context --out brief.md`) and paste it as the first message or system prompt. |
| A script | `GET http://127.0.0.1:4321/context.md` while the workspace runs, or `/llms.txt` for a pointer. |

### Agents propose, people approve

The MCP server offers `ledger_get`, `ledger_query` and `ledger_propose`, and has no approve tool. `ledger_propose` only ever writes records with status `proposed`, or proposal files under `ledger/proposals/`. A person reads them with `brain proposals` and `brain proposal <file>`, or on the **Proposals** page, and runs `brain approve` or `brain reject`.

### Finish big projects with agents

Big projects stall when an agent loses the plan or says done too early. The agent kit (SPEC-0011) keeps the plan in the ledger and runs one loop: plan, brief, work, verify, approve, resume. An orchestrator breaks the project into small steps, each with a done test (`brain step`); a fresh worker takes one step at a time (`brain brief`, `brain step-report`); a separate verifier checks it (`brain step-verify`); and a person approves. `brain project` shows where a project stands.

- The guide: [finish big projects](docs/guide/finish-big-projects.md), and [any model](docs/guide/agents-any-model.md) for models other than Claude.
- The Claude Code plugin: [plugins/company-brain](plugins/company-brain), with the skills `brain-catch-up`, `brain-plan-project`, `brain-orchestrate`, `brain-propose` and `brain-retro`, and the subagents orchestrator, researcher, step-worker and verifier. See the [plugin guide](docs/guide/claude-code-plugin.md).
- `brain run <step-id>` runs one step with a configured adapter in a fresh git worktree under its budget, and writes only a Step report or a Verification. It is off unless `config.yaml` has a `runner` key; see the [runner guide](docs/guide/runner.md).

## Command map

Run `brain --help`, or `brain <command> --help`, for every option. Every command takes `--ledger <dir>` (default `ledger`).

| Area | Commands | Guide |
|---|---|---|
| Set up and records | `init`, `new`, `list`, `find` | [quick start](docs/guide/quickstart.md) |
| Work and gates | `next`, `close`, `stop`, `check`, `handoff`, `goal-plan` | [ledger and gates](docs/guide/ledger-and-gates.md) |
| The daily loop | `capture`, `triage`, `plan`, `today`, `todo`, `routine-done`, `app` | [workspace](docs/guide/workspace.md) |
| Facts and copies | `change`, `verify`, `impact`, `trace`, `render`, `scan` | [render and scan](docs/guide/render-and-scan.md) |
| Measure and review | `timeline`, `metrics`, `repeats`, `digest`, `review`, `retro`, `status-page` | [memory and history](docs/guide/memory-and-history.md), [retro](docs/guide/retro.md) |
| Local signals | `flag`, `signals` (`brain flag FACT-0001 --reason outdated` marks a fact suspect; `brain signals --summary` shows this machine's friction; `brain retro --with-signals` turns it into proposals) | [retro](docs/guide/retro.md#local-signals) |
| Agents | `context`, `step`, `brief`, `project`, `step-report`, `step-verify`, `run`, `runs` | [finish big projects](docs/guide/finish-big-projects.md), [runner](docs/guide/runner.md) |
| Proposals and guard | `proposals`, `proposal`, `approve`, `reject`, `guard` | [ledger and gates](docs/guide/ledger-and-gates.md) |
| Outside tools | `import` (off unless `config.yaml` has a `connectors` key) | [import](docs/guide/import.md), [connect your tools](docs/guide/connect-your-tools.md) |

## A week with company-brain

| When | What | Command |
|---|---|---|
| Every morning | Read what needs a person today | `brain digest` (or the **Digest** page) |
| Any time a fact changes | Change it in its one home, with a reason, and tell the owners it lists | `brain change` |
| When you fix a copy | Record that it now matches | `brain verify` |
| Daily | See every broken rule | `brain check` |
| Starting work | Start the next ready item; refused if a gate fails | `brain next` |
| When agents have proposed | Read each diff and decide | `brain proposals`, `brain approve`, `brain reject` |
| Someone leaves | Move all their live records in one step | `brain handoff` |
| Weekly review | Prepare the page, record the numbers, turn repeated misses into proposed checks | `brain review`, `brain metrics --record`, `brain retro` |

## What simulations showed

Two runs of 11 simulated companies over five years, with a language model playing the staff. The numbers are simulated, so they are hypotheses for design partners to test, not measurements.

- **Notes do not stop repeats.** 81% of problems repeated an earlier one, and carrying rules forward in notes barely moved it (81.5% to 80.9%). That led to G4 and G5. See [docs/research/company-sim.md](docs/research/company-sim.md).
- **Knowing every copy halves the time a copy is wrong.** With the same people, changes and hours, tracking which surfaces cite which fact cut the average days a surface showed a wrong fact from 166 to 83, and simulated complaints from 577 to 274. `brain check` agreed with the simulation's own count in all 440 company quarters, and a model answered 55 of 55 questions from `brain timeline`, `impact` and `metrics` output alone. See [docs/research/change-propagation-sim.md](docs/research/change-propagation-sim.md).

## What is built

**The design is untested on real teams.** By the evidence grading the design itself uses (tested, measured, own account, worked out), nobody has tested these rules together. The build plan is also the experiment, and results will be published either way.

Everything marked built below is merged on `main` and covered by tests in CI. Most of it was built against specs that are still drafts: a person has not yet approved them, so details may change.

| Piece | Spec | State |
|---|---|---|
| Ledger, record schemas, gates G1 to G3, `brain` CLI basics, MCP server | [phase 1](docs/specs/phase-1.md) (SPEC-0002) | Built, spec draft |
| Learning loop: G4, G5, role owners, `repeats`, `handoff` | [SPEC-0003](docs/specs/learning-loop.md) | Built, spec draft |
| Change propagation: surfaces, G6, `change`, `impact`, `verify`, `timeline`, `metrics` | [SPEC-0004](docs/specs/change-propagation.md) | Built, spec draft |
| Workspace: `brain app`, its pages, the daily loop commands, `brain context` and `ledger://context` | [SPEC-0010](docs/specs/workspace.md) | Built, spec draft |
| Agent kit: the Claude Code plugin, steps, briefs, reports and verifications | [SPEC-0011](docs/specs/agent-kit.md) | Built, spec draft |
| Site and guides: `site/index.html`, `docs/guide`, the docs build and check scripts | [SPEC-0012](docs/specs/site-and-docs.md) | Built, spec draft |
| Open core: the plans and the rules between them, written down | [SPEC-0013](docs/specs/open-core.md) | Written; paid plans not built |
| The Headway name and landing page | [SPEC-0014](docs/specs/headway.md) | Landing page built; rename planned |
| Proposal inbox: `proposals`, `proposal`, `approve`, `reject`, the **Proposals** page | [SPEC-0015](docs/specs/proposal-inbox.md) | Built, spec draft |
| Freshness and exit-clock date warnings in `brain check` | [SPEC-0016](docs/specs/freshness.md) | Built, spec draft |
| Daily digest and weekly review: `digest`, `review`, `ledger://digest` | [SPEC-0017](docs/specs/review-digest.md) | Built, spec draft |
| Checker mode and `brain guard` | [SPEC-0018](docs/specs/checker-mode.md) | Built, not switched on (see below) |
| Create and edit records in the workspace | [SPEC-0019](docs/specs/app-edit.md) | Built, spec draft |
| `brain render` and `brain scan` | [SPEC-0020](docs/specs/render-scan.md) | Built, spec draft |
| `brain retro` | [SPEC-0021](docs/specs/retro.md) | Built, spec draft |
| `brain run` and `brain runs`, the local step runner | [SPEC-0022](docs/specs/runner.md) | Built, off by default |
| `brain import`, read-in connectors for the code host and project tool | [SPEC-0023](docs/specs/connectors.md) | Built, off by default |
| Fact lineage: `sources`, `depends_on`, G7, `trace` | [SPEC-0024](docs/specs/fact-lineage.md) | Built, spec draft |
| Fast find and to-do: `find`, `todo`, ranked search, Day / Week / Month on Today | [SPEC-0025](docs/specs/find-and-todo.md) | Built, spec draft |
| Milestones, workspace charts, `goal-plan`, `status-page` | [SPEC-0026](docs/specs/visuals-and-milestones.md) | Built, spec draft |
| Local signals: `brain flag`, `brain signals`, `retro --with-signals`, Flag suspect | [SPEC-0027](docs/specs/local-signals.md) | Built, spec draft |
| The ledger site, a generated read-only website | [SPEC-0005](docs/specs/ledger-site.md) | Spec draft, not built |
| The Notion mirror | [SPEC-0006](docs/specs/notion-mirror.md) | Spec draft, not built |
| Instances and upgrades | [SPEC-0007](docs/specs/instances-and-upgrades.md) | Spec draft, not built |
| Backup and recovery | [SPEC-0008](docs/specs/backup-and-recovery.md) | Spec draft, not built |
| [`./ledger`](ledger): this project's own tracker, checked in CI with `brain check` | | In use |

If something is not in the table above, assume it does not exist yet.

### Roadmap

![Roadmap: four timeboxed phases over one quarter](docs/images/brain-2-roadmap.png)

| Phase | Goal | State |
|---|---|---|
| 0 | Run the rhythm by hand from plain files | In progress |
| 1 | The smallest useful brain: ledger, CLI, MCP server, gates, daily digest | Mostly built (see above) |
| 2 | Touch real work: tickets, inquiries, read-in connectors, Approval Inbox | Started: `brain import` and the proposal inbox are built |
| 3 | One front door, department packs, self-improvement | Planned |

Still planned, not built: a SQLite index rebuilt from the ledger, the Short Map generator, the digest on a hosted scheduler, adapters for a second agent and a conformance suite, commits only through a ledger service with a separate agent identity, and the specs above marked not built. Later phases are described in section 8 of the [outline](docs/design/outline.md). The project tracks its own work in [`./ledger`](ledger), starting with [GOAL-0001](ledger/goals/GOAL-0001.md).

## Record format

One Markdown file per record, at `ledger/<folder>/<ID>.md`. YAML front matter between `---` lines, then a Markdown body. Ids are a prefix, a dash and four digits, allocated as the highest existing number plus one.

| Type | Prefix | Folder | What it is | Status values |
|---|---|---|---|---|
| goal | GOAL | goals | An outcome with a metric and a date | active, done, stopped |
| work_item | WI | work | Any piece of work: project, task, ticket, inquiry, routine or milestone (a dated checkpoint toward a goal, with a done test) | triage, proposed, ready, active, blocked, done, stopped |
| spec | SPEC | specs | What a piece of work is for and how done is tested | draft, approved, superseded |
| decision | DEC | decisions | A choice and why it was made | proposed, accepted, superseded |
| fact | FACT | facts | Something true about the company, with a source and an evidence grade | current, retired |
| surface | SURF | surfaces | A place outside the ledger that repeats facts | active, retired |
| review | REV | reviews | A weekly review page, prepared by `brain review` and held by a person | prepared, held |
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

Ready, but it cannot go active until it links an approved spec (gate G2).
```

A fact adds `source`, `source_date` and `grade`, and may add `value`, `sources` (a chain of up to five sources, each with a `via` up to three levels deep) and `depends_on` (the facts it relies on). `brain trace` shows both:

```text
$ brain trace FACT-0002
FACT-0002  Trail camera landed cost is $400 per unit
  status: current  grade: worked_out  owner: bob  value: $400
  updated: 2026-11-15  verified: never  sync: OUT OF SYNC (G7: FACT-0001)

Sources:
  summary: Q4 unit economics sheet (2026-11-15)
  - docs/finance/q4-unit-economics.md (2026-11-15)
    via Factory quote 441 (2026-11-10) [table 2]

Upstream (depends_on):
  - FACT-0001  Supplier unit cost is $370  [value: $370, updated: 2026-12-01]  STALE

Downstream:
  - FACT-0003  Retail price is $800 at 50% margin  (owner: cy, value: $800)  in sync
    - SURF-0001  store: pricing page  (owner: cy, verified: 2026-11-15)  in sync
```

The [render and scan guide](docs/guide/render-and-scan.md#trace-where-a-fact-comes-from) explains the rules.

The full contract is in [docs/specs/phase-1.md](docs/specs/phase-1.md), with additions in each spec listed under [What is built](#what-is-built).

## Guides, plans and the name

### Guides and site

The guides live as Markdown in [docs/guide](docs/guide) (start at the [index](docs/guide/index.md)), so they read well here too. Each one carries the date it was last reviewed, its sources and a built, partly built or planned badge. `pnpm site` (or `node scripts/build-docs.mjs`) renders them to `site/docs/` next to the landing page, [site/index.html](site/index.html), using only Node's standard library. `node scripts/check-docs.mjs` fails on broken front matter, links or dashes, and warns when a guide has not been reviewed for 90 days.

CI builds the site and keeps `site/` as a build artifact. The site is not published until a decision record says where. A workflow that publishes `site/` to GitHub Pages exists, but runs only when a person starts it by hand. [DEC-0013](ledger/decisions/DEC-0013.md) proposes publishing it to the default GitHub Pages address and is waiting on the owner.

### Plans

| Plan | What it is | State |
|---|---|---|
| **Core** | Everything in this repository. Free and open source, Apache-2.0, forever. No seat caps, license keys or phone-home. | Built, in parts (see above) |
| **Team** | Hosted: managed sync with your project tool, code host and shared drive, a hosted git remote with backups, hosted routines and agent runs, an audit log | Planned, not built. Pricing set with design partners |
| **Enterprise** | Team, plus SAML and SCIM, a dedicated region or self-hosted copy, and a support contract | Planned, later. Pricing set with design partners |

The rules between them are in the [open core pledge](docs/open-core.md) (its decision record, DEC-0010, is proposed, not yet accepted), [SPEC-0013](docs/specs/open-core.md) and the [open core guide](docs/guide/open-core-and-plans.md). No price is set.

### The name

Headway is still a proposal (DEC-0011, proposed). A first name check on 2026-11-30 found the plain name crowded: the npm package name is taken, the npm scope `@headway` is taken, and live HEADWAY software marks are held by at least four other owners (FACT-0020 to FACT-0022). Nothing has been filed or registered. The command is still `brain` and the packages are still `@company-brain/*`. Planned, not built: the CLI renamed to `headway` with `brain` kept as an alias, and packages published under an npm scope still to be chosen.

## For contributors

```sh
pnpm install
pnpm build
pnpm check:ledger   # runs `brain check` against ./ledger
pnpm run ci         # build, typecheck, lint, format check, tests, ledger check, docs check and build
```

Read [CONTRIBUTING.md](CONTRIBUTING.md). In short: spec first, one owner per change, small pull requests, Conventional Commits, and DCO sign-off (`git commit -s`). Coding agents should read [AGENTS.md](AGENTS.md). Decisions are recorded as ADRs in [docs/adr](docs/adr) and as decision records in the ledger; see [GOVERNANCE.md](GOVERNANCE.md). The [tooling matrix](docs/guide/tooling-matrix.md) shows which tools and agents work with what.

This project needs a second maintainer to act as checker on standard-risk work. Until one joins, those items name `tbd-checker`.

Checker mode and `brain guard` (SPEC-0018, draft) are built but not switched on here: DEC-0012, the decision that would turn checker mode on, is still proposed. In checker mode a team of one or two may name `checker: proof` on standard-risk work; only an accepted decision turns it on, and a person still closes each item once a passing Verification by someone or something other than the owner is on record. `brain guard --base <ref>` flags ledger changes an agent never makes (approving or closing statuses, `config.yaml`, a started done test, a weakened checker or risk class, the proposal archive) unless a listed person made them. It is a speed bump, not a lock, unless the code host requires its check on a protected branch; a sample workflow is in [`examples/guard/`](examples/guard).

### Design partners wanted

The design only counts as tested if teams outside this project run it on their own work. We are looking for small teams (two to ten people) willing to run a weekly review from the ledger for at least four weeks and report what happened, good or bad. Open an issue with the design-partner template to start a conversation.

### Security

Report vulnerabilities privately through GitHub (see [SECURITY.md](SECURITY.md)). Do not open a public issue.

### License

[Apache License 2.0](LICENSE). Copyright 2026 The company-brain authors.
