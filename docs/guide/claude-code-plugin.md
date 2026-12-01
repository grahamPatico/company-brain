---
title: The Claude Code plugin
summary: What is in the company-brain plugin for Claude Code (five skills, four subagents, the MCP server config), how to load it, and which Claude Code rules it depends on, each checked against a dated fact.
order: 10
last_reviewed: 2026-11-30
status: partly built
tooling: true
cites:
  - FACT-0010
  - FACT-0011
  - FACT-0012
  - FACT-0013
  - FACT-0015
  - FACT-0016
sources:
  - title: "Claude Code plugins reference"
    url: https://code.claude.com/docs/en/plugins-reference
    checked: 2026-11-30
  - title: "Claude Code: create a plugin marketplace"
    url: https://code.claude.com/docs/en/plugin-marketplaces
    checked: 2026-11-30
  - title: "Claude Code subagents"
    url: https://code.claude.com/docs/en/sub-agents
    checked: 2026-11-30
  - title: "Agent Skills specification"
    url: https://agentskills.io/specification
    checked: 2026-11-30
  - title: "MCP specification 2026-07-28, key changes"
    url: https://modelcontextprotocol.io/specification/2026-07-28/changelog
    checked: 2026-11-30
  - title: "Agent kit spec (SPEC-0011)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/agent-kit.md
    checked: 2026-11-30
---

The plugin packages the project loop of [Finish big projects with agents](finish-big-projects.md) for Claude Code. It runs inside your own Claude Code, so its subagents use the plan you already pay for, and company-brain stores no key and makes no model call.

> **Warning:** The plugin files are built and pass this repository's file checks, but this project has not yet loaded the plugin in a real Claude Code session or installed it from the marketplace file. Expect rough edges.

## What is in it

Everything lives in `plugins/company-brain/`, laid out the way Claude Code expects (FACT-0010): the manifest in `.claude-plugin/plugin.json`, and `skills/`, `agents/` and `.mcp.json` at the plugin root.

| Part | Files | What it does |
|---|---|---|
| Manifest | `.claude-plugin/plugin.json` | Names the plugin `company-brain`, version 0.1.0, license Apache-2.0 |
| Skills | `skills/brain-catch-up`, `brain-plan-project`, `brain-orchestrate`, `brain-propose`, `brain-retro` | Catch up from the ledger, turn a spec into steps, run the loop, write proposals (never approvals), run the retro and draft wording for its proposals |
| Subagents | `agents/orchestrator.md`, `step-worker.md`, `verifier.md`, `researcher.md` | Plan and delegate, do one step, check one step, research with dated sources |
| MCP config | `.mcp.json` | Starts `brain-mcp` over stdio against `./ledger`, or the folder in `BRAIN_LEDGER` |
| Marketplace | `.claude-plugin/marketplace.json` at the repository root | Lists the plugin so it can be added from this repository |

Each skill is a folder with a `SKILL.md` whose `name` matches the folder and whose `description` says what it does and when to use it, within the limits of the Agent Skills specification (FACT-0013). Each subagent is a Markdown file with `name` and `description` front matter and `model: inherit`, so no file pins a dated model id (FACT-0012).

## Load it

Put `brain-mcp` on your path first, for example with `pnpm link --global` inside `packages/mcp-server`. Then load the plugin straight from a clone:

```sh
claude --plugin-dir plugins/company-brain
```

Or add this repository as a marketplace and install from it (FACT-0011):

```text
/plugin marketplace add grahamPatico/company-brain
/plugin install company-brain@company-brain
```

Plugin parts are namespaced under the plugin name, so the subagents appear as `company-brain:orchestrator`, `company-brain:step-worker`, `company-brain:verifier` and `company-brain:researcher` (FACT-0010).

## Run a project

1. Catch up: ask Claude to use `brain-catch-up`, or run `brain context` yourself.
2. Plan: with an approved spec, use `brain-plan-project` to propose steps. A person accepts them.
3. Run: "Use brain-orchestrate on WI-0009." The main session passes each `brain brief` unchanged to a fresh `step-worker`, starts a `verifier` for each report, and asks you to close each verified step.
4. Close: you run `brain close <step-id>`. No agent closes a step.

You can also start a whole session as the orchestrator with `claude --agent company-brain:orchestrator` (FACT-0012).

## The Claude Code rules it depends on

| Rule | What the plugin does with it | Fact |
|---|---|---|
| A plugin's manifest is in `.claude-plugin/`, everything else at the plugin root | The layout above | FACT-0010 |
| A marketplace is `.claude-plugin/marketplace.json` with `name`, `owner` and `plugins` | The root marketplace file | FACT-0011 |
| A subagent can start its own subagents, up to three layers by default, unless its `tools` leave out `Agent` | The verifier's tools leave out `Agent`, so it cannot start other agents | FACT-0012 |
| Plugin subagents ignore `hooks`, `mcpServers` and `permissionMode` | The plugin sets none of them on its subagents; the MCP server is in `.mcp.json` | FACT-0012 |
| A skill's `name` is at most 64 characters and matches its folder; `description` at most 1,024 | A test checks each `SKILL.md` | FACT-0013 |
| MCP 2026-07-28 deprecates the HTTP plus SSE transport | The server uses stdio, which is not deprecated | FACT-0015 |
| The MCP SDK this project pins speaks protocol versions up to 2025-11-25 | Clients on 2026-07-28 may need to fall back to an older version | FACT-0016 |

> **Note:** The orchestrator prompt and the `brain-orchestrate` skill tell you to run the loop from the main session. A subagent can start its own subagents only down to the depth limit (FACT-0012), so the main session is where starting a worker and a verifier always works.

## Honest limits

- Built: the plugin files, the marketplace file and the tests that read them.
- Not done: a recorded run of SPEC-0011's done test (a project of at least 6 steps carried across 3 sessions).
- `claude plugin validate plugins/company-brain` passed when run by hand on 2026-11-30, with one warning (no icon). It is not run in CI today. The repository's own test (`packages/cli/test/plugin.test.ts`) checks the layout and front matter instead.
- The CLI cannot tell a person from an agent at the keyboard. The guard against an agent closing its own step is the prompts, the verifier's limited tools and review of the pull request by a person who is not the owner.

These rules change. The [tooling matrix](tooling-matrix.md) lists every one with its pinned version and the date it was checked, and a monthly routine re-checks them.
