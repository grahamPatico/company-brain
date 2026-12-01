---
title: Finish big projects with agents
summary: Break a project into small steps with done tests, hand one step at a time to a fresh worker, have a separate verifier check it, and let a person close it. Works with the Claude Code plugin.
order: 8
last_reviewed: 2026-11-30
status: partly built
tooling: true
cites:
  - FACT-0010
  - FACT-0011
  - FACT-0012
  - FACT-0013
sources:
  - title: "Agent kit spec (SPEC-0011)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/agent-kit.md
    checked: 2026-11-30
  - title: "Effective harnesses for long-running agents"
    url: https://anthropic.com/engineering/effective-harnesses-for-long-running-agents
    checked: 2026-11-30
  - title: "Harness design for long-running apps"
    url: https://anthropic.com/engineering/harness-design-long-running-apps
    checked: 2026-11-30
  - title: "How we built our multi-agent research system"
    url: https://www.anthropic.com/engineering/multi-agent-research-system
    checked: 2026-11-30
  - title: "Claude Code subagents"
    url: https://code.claude.com/docs/en/sub-agents
    checked: 2026-11-30
  - title: "Claude Code plugins reference"
    url: https://code.claude.com/docs/en/plugins-reference
    checked: 2026-11-30
  - title: "Agent Skills specification"
    url: https://agentskills.io/specification
    checked: 2026-11-30
  - title: "Claude Code: create a plugin marketplace"
    url: https://code.claude.com/docs/en/plugin-marketplaces
    checked: 2026-11-30
---

## Why agents stall on big work

An agent does a small task well. On a large one it loses the plan when its context fills, repeats or skips work, and says "done" when the work is not done.

The fix is to keep the plan, the progress and the proof in files, where any session, any model and any person can pick them up. In company-brain those files are ledger records:

- A **project** is a work item of kind `project` with an approved spec.
- A **step** is a work item under the project with one outcome, a `done_test` and a `step` number. It has an estimate at or under the step size limit (`step_max_minutes` in `config.yaml`, default 240). Bigger steps are split, not stretched.
- A **Step report** and a **Verification** are dated sections appended to the step's body.

## The loop

1. **Plan.** A person approves the spec. Steps are proposed with `brain step` and a person accepts them.
2. **Brief.** `brain brief <step-id>` prints the whole handoff: the objective, the boundaries, the output format, the item, its project and sibling steps, the spec rows it names, linked facts and decisions, the last failed verification and the ledger rules. It is at most 8,000 characters and the same ledger gives the same bytes.
3. **Work.** A fresh worker does that one step and writes a Step report with `brain step-report <id> --file report.md`.
4. **Verify.** A different agent, with a fresh context and read-only tools, runs the done test and writes `brain step-verify <id> --verdict pass` or `fail`.
5. **Approve.** A person reads both and closes the step with `brain close <id>`. Close is refused unless a passing Verification follows the latest Step report. A project cannot close while a step is live.
6. **Resume.** Any new session runs `brain project <id>` and carries on. Nothing lives in chat.

## Try it on the demo

```sh
pnpm install && pnpm build
alias brain="node packages/cli/dist/bin.js"
brain project WI-0009 --ledger examples/demo/ledger
brain brief WI-0012 --ledger examples/demo/ledger
```

The demo project has four steps: one done and verified, one waiting on verification, one sent back by the verifier, and one ready.

## Commands

| Command | What it does |
|---|---|
| `brain step <project> "<title>" --done-test <text> --estimate <minutes>` | Propose a step with the project's spec, goal, risk class and checker |
| `brain project <id> [--json]` | Steps done and total, next ready, waiting on verification, sent back, blocked |
| `brain brief <id> [--out <file>]` | The brief for one step, for a fresh worker |
| `brain step-report <id> --file <path>` | Append a Step report: What changed, Evidence, Done test result, Left over |
| `brain step-verify <id> --verdict pass or fail --by <label> [--note]` | Append a Verification |
| `brain close <id>` | A person closes a verified step |

`brain check` also reports a step with no estimate or one over the limit ("split this step"), a step whose spec differs from its project's, and a done step without a passing Verification.

## The Claude Code plugin

The plugin lives in `plugins/company-brain/`. It runs inside your own Claude Code, so subagents use the plan you already pay for and no key is stored here.

- **Skills:** `brain-catch-up`, `brain-plan-project`, `brain-orchestrate`, `brain-propose`, `brain-retro`.
- **Subagents:** `orchestrator` (plans and delegates, does no step work), `step-worker` (one step from one brief), `verifier` (read, search and run commands only, cannot write files or start agents) and `researcher` (read-only, returns dated sources with an evidence grade).
- **MCP:** `.mcp.json` starts `brain-mcp` over stdio against `./ledger`, or the folder in `BRAIN_LEDGER`. Put `brain-mcp` on your path first, for example with `pnpm link --global` inside `packages/mcp-server`.

Load it from a clone:

```sh
claude --plugin-dir plugins/company-brain
```

Or add this repository as a plugin marketplace from inside Claude Code and install from it:

```text
/plugin marketplace add grahamPatico/company-brain
/plugin install company-brain@company-brain
```

Then ask: "Use brain-orchestrate on WI-0009." The orchestrator passes each brief unchanged to a worker, starts a verifier for each report, and asks you to close each verified step.

## What is honest to say today

- Built: the step fields, the checks, the brief, the progress view, the five commands, the close refusal, the plugin files and the demo project.
- Built, not yet tried in a real session: the plugin has passed its file checks but has not been loaded in Claude Code by this project, and the marketplace file has not been installed from. Expect rough edges.
- Claude Code lets a subagent start its own subagents only down to a depth limit, three layers by default (FACT-0012). Run the loop from your main session (the `brain-orchestrate` skill), or start the orchestrator as the main session with `claude --agent company-brain:orchestrator`, so workers and verifiers can always be started.
- Over MCP, the brief and the progress view are the resources `ledger://brief/{id}` and `ledger://project/{id}`.
- Not done yet: a recorded run of the spec's done test (a 6 step project carried across 3 sessions).
- The CLI cannot tell a person from an agent at the keyboard. The guard against an agent closing its own step is the prompts, the verifier's limited tools, and review of the pull request by a person who is not the owner.
- Multi-agent runs cost many times the tokens of one chat. Use the loop for projects, not single tasks.

For the same loop on other models and tools, see [Agents on any model](agents-any-model.md).
