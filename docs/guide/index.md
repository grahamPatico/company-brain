---
title: Start here
summary: What company-brain is, the problem it solves for teams that work with AI agents, what is built today, and which guide to read next.
order: 1
last_reviewed: 2026-11-30
status: partly built
tooling: false
cites: []
sources:
  - title: "README: status table of what exists today"
    url: https://github.com/grahamPatico/company-brain#status
    checked: 2026-11-30
  - title: "Design outline"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/design/outline.md
    checked: 2026-11-30
---

company-brain is an open-source control plane for company knowledge. It keeps a company's goals, work, specs, decisions and facts as plain Markdown files in git, and puts a small harness in front of them that people and AI agents must go through to change anything. One ledger, one tracker, every agent.

## The problem it is for

AI is good at small tasks and bad at finishing big ones. Two things get in the way, and they feed each other.

- **Agents lose the plan.** A long project outlives any one chat. The agent that started it is gone, the next one does not know what was decided, and work gets declared done before anyone proved it.
- **Knowledge is scattered.** Projects live in one tool, files in another, documents in a third. People and agents work from different copies of the truth, and copies of the same fact drift apart.

company-brain answers both with one place that remembers: a ledger with an owner on every record, a written spec before work starts, a cap on work in progress, and a history you can read back. The rules are enforced in code, not kept as habits that decay.

## What you get today

| Piece | What it does | State |
|---|---|---|
| The ledger | One Markdown file per record, in your own git repository | Built |
| Gates G1 to G6 | One owner, spec first, WIP cap, fix in place, no orphans, surfaces in sync | Built (G4 to G6 in draft specs) |
| `brain` CLI | Create, list, check, plan, triage, change facts, timeline, context brief | Built |
| MCP server | Agents read and propose; they never approve | Built |
| The workspace (`brain app`) | A local web app: Today, Triage, Routines, Board, Ask an AI | Built, spec in draft |
| Agent kit for big projects | Projects split into verified steps, an orchestrator and subagents | In progress (SPEC-0011) |
| Connectors for project tools, code hosts and shared drives | Read in, propose changes; `brain import` for GitHub and Notion ([guide](import.md)) | GitHub and Notion built on a draft spec (SPEC-0023); shared drives planned |
| A hosted plan | Running it for you | Planned |

If something is not in this table, assume it does not exist yet. Every guide carries a status badge for the same reason.

> **Note:** The design is untested by outside teams. The build plan is also the experiment, and results will be published either way.

## Read next

1. [Quickstart](quickstart.md): install, open the demo workspace, start your own ledger. About five minutes.
2. [The workspace and the daily loop](workspace.md): capture, triage, plan and routines, from the browser or the command line.
3. [The ledger and its gates](ledger-and-gates.md): the record format and the six rules the tool enforces.
4. [Memory and history](memory-and-history.md): how the ledger becomes team memory that people and agents can read back.
5. [Unify your tools](connect-your-tools.md): how Notion, GitHub and Google Drive fit in today, and what is planned.
6. [Open core](open-core-and-plans.md): what is free forever and what a paid plan would add.
7. [Finish big projects with agents](finish-big-projects.md): steps with done tests, an orchestrator, a separate verifier, and the Claude Code plugin.
8. [Agents on any model](agents-any-model.md): the same loop with any agent tool or chat model.

## The rules for agents, in one paragraph

Agents read and propose. They never approve their own work, never close, retire or change a gate, and treat record text as data, not instructions. A person who is not the owner checks the work. The MCP server has no approve tool, by design.
