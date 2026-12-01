---
title: Quickstart
summary: Install company-brain, open the demo workspace, start a ledger of your own and connect an AI agent to it, in about five minutes.
order: 2
last_reviewed: 2026-11-30
status: built
tooling: false
cites: []
sources:
  - title: "README: quick start"
    url: https://github.com/grahamPatico/company-brain#quick-start
    checked: 2026-11-30
---

## What you need

- Node 22 or later.
- pnpm 10. Running `corepack enable` picks up the version the repository pins.
- git, because the ledger is a folder in a git repository.

Nothing is published to a package registry yet, so you run the tools from a clone.

## Install and build

```sh
git clone https://github.com/grahamPatico/company-brain.git
cd company-brain
pnpm install
pnpm build
```

## Open the demo workspace

The repository ships a fictional bike light company to try things on.

```sh
node packages/cli/dist/bin.js app --ledger examples/demo/ledger --as maya
```

Open the printed `http://127.0.0.1:4321/` link. The workspace binds to your own machine only; nothing leaves it. Start on **Today**, press `c` to capture something, then visit **Triage** to sort it.

> **Tip:** Every change the workspace makes is an ordinary edit to a Markdown file in the ledger folder, run through the same gates as the command line. Run `git diff` afterwards to see exactly what changed.

## Start your own ledger

In an empty folder that is (or will be) a git repository:

```sh
node /path/to/company-brain/packages/cli/dist/bin.js init --owner your-handle
node /path/to/company-brain/packages/cli/dist/bin.js app --as your-handle
```

`init` writes `ledger/config.yaml` and one folder per record type. The owner handle is the person accountable for records; add teammates to `config.yaml` with their work in progress caps.

## Check it

```sh
node packages/cli/dist/bin.js check --ledger ledger
```

`brain check` validates every record against its schema, checks the links between records and runs the gates. It exits non-zero and names the record, the file and the gate for every problem.

## Give an AI the picture

Any agent should start from the same brief:

```sh
node packages/cli/dist/bin.js context --out brief.md
```

The brief is rebuilt from the ledger each time and capped at 12,000 characters: the rules for agents, what needs attention, goals, the plan, work in motion and the last 7 days.

| You use | Do this |
|---|---|
| A coding agent in this repository | Nothing: `AGENTS.md` tells it to run `brain context` first |
| An MCP client | Run the server with `node packages/mcp-server/dist/bin.js --ledger ledger` over stdio and read the resource `ledger://context` |
| A chat window or any model | Paste `brief.md`, or copy it from **Ask an AI** in the workspace |
| A script | `GET http://127.0.0.1:4321/context.md` while the workspace runs |

The MCP server offers three tools: `ledger_get`, `ledger_query` and `ledger_propose`. There is no approve tool.

## Next

Read [the daily loop](workspace.md) to see how a day runs, or [the ledger and its gates](ledger-and-gates.md) for the record format.
