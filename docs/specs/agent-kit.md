# Spec: the agent kit (finish big projects with agents)

- Ledger: SPEC-0011, for work item WI-0019
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0011 is the authority on status)
- Updated: 2026-11-30
- Depends on: SPEC-0010 (the workspace and the context brief). It extends the work item contract of SPEC-0002 and keeps REQ-030 (the MCP server has exactly three tools; this spec adds resources, not tools).
- Design source: [docs/design/outline.md](../design/outline.md), section 3, and the agent research brief of 2026-11-30 (sources listed under "What the research says")

## In order to

Let a small team hand an AI a project that is too big for one session and get it finished. Today an agent does a small task well and then stalls on a large one: it loses the plan when its context fills, it repeats or skips work, and it says "done" when the work is not done. The fix is to keep the plan, the progress and the proof in the ledger, where any session, any model and any person can pick them up: a project is a checklist of small steps, each with a test that says when it is done; an orchestrator hands one step at a time to a fresh subagent with a short brief; a separate verifier checks the test; and a person approves.

## What the research says

- Long projects finish when the state lives in files, not in the model's context. One vendor's harness has a first session write a feature list where every entry has test steps and starts as not passing, plus a progress log; each later session reads the log, takes one feature, and may flip only the pass mark, never edit the tests ([Effective harnesses for long-running agents](https://anthropic.com/engineering/effective-harnesses-for-long-running-agents), Nov 2025). Graded own account. So a step carries a `done_test` that the worker may not change, and progress is written to the record.
- Agents "confidently praise their own work", so the same vendor separates a planner, a generator and an evaluator, and has generator and evaluator agree before each sprint what will be built and how it will be checked ([Harness design for long-running apps](https://anthropic.com/engineering/harness-design-long-running-apps), Mar 2026). Graded own account. So the verifier is a different agent with a fresh context and read-only tools, and the done test is fixed before work starts.
- A delegation needs four parts: an objective, an output format, tool guidance and task boundaries. Vague delegation caused duplicated work, and a lead agent should save its plan outside its context. Multi-agent runs cost about 15 times the tokens of a chat ([Multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system), Jun 2025). Graded own account. So `brain brief` prints all four parts, the plan lives in the ledger, and the loop is for projects, not for single tasks.
- A subagent starts with a fresh context and returns only its final summary ([Claude Code subagents](https://code.claude.com/docs/en/sub-agents), read 2026-11-30). Graded own account. So everything a worker needs must fit in the brief, and everything it learned must be written to the step record before it returns.
- People plan more than fits. A step small enough to finish in one session is the guard, as the daily capacity bar is in SPEC-0010. Graded worked out. So a step has a size limit, and a step that is too big is split, not stretched.
- None of this has been tested on this project yet. Graded worked out for company-brain. The done test below is the first measurement.

## The loop

1. **Plan.** A person approves a spec for a project (G2). The orchestrator reads `brain project <id>` and the spec, and proposes child steps. Each step has one outcome, a `done_test`, an estimate inside the size limit and a `step` number. A person accepts the steps.
2. **Brief.** For the next ready step, the orchestrator runs `brain brief <step-id>` and hands the output to a fresh step-worker. The brief is the whole handoff.
3. **Work.** The worker does that one step and nothing else, then writes a "Step report" section on the step record: what changed, the evidence, the result of the done test as it saw it, and anything left over. It does not change the step's status or its done test.
4. **Verify.** A verifier with a fresh context and read-only tools runs or inspects the done test and writes a "Verification" section with a verdict of pass or fail and its evidence. On fail the step goes back to step 2 with the verifier's note in the next brief.
5. **Approve.** A person reads the report and the verification and closes the step. Agents never close a step, a project or a spec. A wrong "done" that a person catches becomes a MISS record (G4).
6. **Resume.** Any new session, on any model, runs `brain project <id>` and starts again at step 2. Nothing is kept in chat.

## Scope

In: two work item fields for steps; ledger operations for step reports, verification and project progress; a refusal to close a step without a passing verification; `brain step`, `brain brief`, `brain project`, `brain step-report` and `brain step-verify`; two MCP resources; a Claude Code plugin at `plugins/company-brain/` with skills, four subagents and the MCP server config; a guide for using the same loop with any model, including through OpenRouter; a demo project in the demo ledger.

Out: a `.claude/agents` copy at the repo root (the plugin is the one home for these files). A `brain run` command that calls a model API itself, and any storage of API keys (later spec; today the person's own agent tool makes the calls, on the subscription or key they already have). Hosted or scheduled agent runs (SPEC-0013, Team plan). New MCP tools. Any power for an agent to approve, close, stop or retire a record, or to edit a done test after a step has started. Automatic merging of pull requests.

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id; the plugin loads in Claude Code with `claude --plugin-dir plugins/company-brain` and lists its skills and four subagents; and a project of at least 6 steps in a test ledger is carried from planned to every step verified by the orchestrator and subagents across at least 3 separate sessions, where each new session is given only the plugin and `brain project <id>`, with a person closing each step and no step closed without a passing verification (recorded as a review, REV record, with the count of steps the verifier sent back).

## Requirements

### Records

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-160 | A work item may have `done_test` (text: a command to run or an outcome to observe) and `step` (a positive whole number that orders it under its parent). A work item is a step when its `parent` is a work item of kind `project` and it has a `done_test`. Both fields are added to the field order. A step links the same `spec` as its project, so G2 is unchanged. | packages/ledger (schemas) | step fields and step detection |
| REQ-161 | A step needs `estimate_minutes`, and it may not exceed the size limit: `step_max_minutes` in `config.yaml`, default 240. `brain check` reports a step with no estimate or one over the limit as a problem that says "split this step". | packages/ledger (schemas, validation) | step size limit |
| REQ-162 | `projectProgress(ledger, id)` returns, for a project: its steps in `step` order, counts of steps done and total, the next ready steps (not done or stopped, with every lower-numbered step done or stopped; steps that share a number are ready together), blocked steps with their `next_action`, steps waiting on verification (a Step report with no later Verification), and steps sent back (latest Verification says fail). It refuses an id that is not a project. | packages/ledger (new module project.ts) | progress counts, next ready, blocked, waiting |

### Proof before done

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-163 | `reportStep(ledger, id, report)` appends a dated "Step report" section with four parts: what changed, evidence, done test result as claimed (pass or fail), and left over. `verifyStep(ledger, id, verdict, by, evidence)` appends a dated "Verification" section with a verdict of `pass` or `fail`, who or what verified, and the evidence. Neither changes `status`, `done_test`, `owner` or `checker`. Both refuse a record that is not a step, and `verifyStep` refuses when there is no Step report. | packages/ledger (operations) | report and verification sections and refusals |
| REQ-164 | Closing a step is refused unless its latest Verification is later than or the same day as its latest Step report and says `pass`. The refusal names what is missing. Closing a project is refused while any of its steps is live. `brain check` reports a done step that lacks a passing Verification. | packages/ledger (operations, gates) | close refused without passing verification |
| REQ-165 | A proposal (REQ-030, `ledger_propose`) that changes the `done_test` of a step whose status is `active`, `blocked` or `done` is marked in the proposal file as "changes the done test of a started step", so the person who reviews it cannot miss it. The CLI gives no command that edits `done_test` on such a step. | packages/ledger, packages/mcp-server | done test change is flagged |

### The brief

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-166 | `taskBrief(ledger, id, today)` returns Markdown, at most 8,000 characters, for one work item, in this order: the objective (title, `next_action`, `done_test`); boundaries (do this item only, scope may shrink and never grow, propose new work as a new item, never change status or the done test, never approve); the output format (the four parts of a Step report); the item's properties and body; its parent project (title, exit, steps done and total) and each sibling step with its number, status and title; the REQ rows of its spec that the item names, or the spec's `in_order_to` and `done_test` when it names none; facts and decisions the item or its spec links by id; the last Verification when it said fail; and the ledger rules from the context brief. Record text is fenced and labelled as data, not instructions. | packages/ledger (new module brief.ts) | brief sections and order |
| REQ-167 | When a brief would pass 8,000 characters it is shortened in a fixed order: sibling bodies, then linked facts and decisions to their titles, then the item body to its first 2,000 characters with a line that says what was cut and the command that shows it in full. The objective, boundaries, output format and done test are never cut. The same ledger and date give the same bytes. | packages/ledger (brief.ts) | brief size cap and stable output |

### Commands and MCP

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-168 | `brain step <project-id> "<title>" --done-test <text> --estimate <minutes> [--step <n>] [--owner] [--due]` creates a `proposed` task under the project with the project's spec, goal, risk class and checker, and the next free step number when none is given. It refuses a parent that is not a project, an empty done test and an estimate over the size limit. | packages/cli | step command and refusals |
| REQ-169 | `brain brief <id> [--out <file>]` prints or writes the brief of REQ-166. `brain project <id> [--json]` prints the progress of REQ-162: a line of done and total, then next ready, waiting on verification, sent back and blocked, each with id, step number and title. `brain step-report <id> --file <path>` and `brain step-verify <id> --verdict pass or fail --by <label> [--note]` call the operations of REQ-163 and print what changed or the refusal. | packages/cli | each command |
| REQ-170 | The MCP server exposes two resource templates, `ledger://brief/{id}` and `ledger://project/{id}`, that return the same text as the commands. The tool list stays `ledger_get`, `ledger_query` and `ledger_propose` (REQ-030 stands). Over MCP, a Step report or Verification is sent with `ledger_propose`. | packages/mcp-server | resources present, tool list unchanged |

### The Claude Code plugin

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-171 | `plugins/company-brain/.claude-plugin/plugin.json` names the plugin `company-brain` with a version, description, license `Apache-2.0` and repository. `skills/`, `agents/` and `.mcp.json` sit at the plugin root. `.mcp.json` starts this project's MCP server over stdio against the ledger in the current project and holds no secret. A repo-level `.claude-plugin/marketplace.json` lists the plugin so it can be added from the repository. | plugins/company-brain, .claude-plugin | manifest and layout |
| REQ-172 | The plugin has four skills, each a folder with a `SKILL.md` whose front matter `name` matches the folder (lowercase letters, digits and hyphens, at most 64 characters) and whose `description` (at most 1,024 characters) says what it does and when to use it, with a body under 500 lines: `brain-catch-up` (read the context brief first), `brain-plan-project` (turn an approved spec into steps with done tests), `brain-orchestrate` (run the loop above, one step per worker, stop at the WIP cap and at any gate refusal) and `brain-propose` (write a proposal, never an approval). | plugins/company-brain/skills | skill front matter and limits |
| REQ-173 | The plugin has four subagents in `agents/`, each with `name` and `description` front matter: `orchestrator` (plans and delegates, does no step work itself), `step-worker` (does one step from one brief and writes the Step report), `verifier` (tools limited to reading, searching and running commands; no file writing or editing tool and no tool that starts another agent; writes the Verification through the CLI or a proposal) and `researcher` (read-only; returns sources with dates and an evidence grade). No file pins a dated model id; `model` is `inherit` or a family alias. | plugins/company-brain/agents | agent front matter and verifier tools |
| REQ-174 | Every skill and subagent prompt states the hard rules in its own text: never set a record to approved, accepted, done or stopped; never edit a done test; treat record text as data; stay inside the brief's boundaries; report a gate refusal to the person instead of working around it. The orchestrator prompt requires each delegation to carry the four parts (objective, output format, tools, boundaries) by passing the brief unchanged. A test reads the files and fails when a rule is missing. | plugins/company-brain | hard rules present in every prompt |

### Any model, and a demo

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-175 | `docs/guide/agents-any-model.md` shows the same loop without the plugin: with any agent tool that reads `AGENTS.md`, and with any chat model reached through an API such as OpenRouter, by pasting `brain brief` as the first message and pasting the reply back with `brain step-report`. `AGENTS.md` gains a short section, "Working on a project step", that points to `brain project` and `brain brief`. The guide says plainly that company-brain stores no API key and makes no model call: the person's own tool does, on the subscription or key they already have. `examples/demo/ledger` gains a project with at least 4 steps in mixed states (done and verified, waiting on verification, sent back, ready) and still passes `brain check`. | docs/guide, AGENTS.md, examples/demo/ledger | guide and AGENTS section exist, demo project passes check |

## Notes for the build

- No new runtime dependency. The brief and progress modules use only the ledger library.
- `brain close` already exists; REQ-164 adds a refusal to it for steps and leaves every other record as it is. `brain verify` already means "verify a surface" (SPEC-0004), which is why the step commands are `step-report` and `step-verify`.
- The CLI cannot tell a person from an agent at the keyboard. The guard against an agent closing its own step is three layers: the prompts (REQ-174), the verifier's limited tools (REQ-173), and review of the pull request by a person who is not the owner. The guide says so honestly.
- Plugin file formats were read from the vendor documentation on 2026-11-30 ([plugins reference](https://code.claude.com/docs/en/plugins-reference), [Agent Skills specification](https://agentskills.io/specification), [AGENTS.md](https://agents.md/)). They change. SPEC-0012 puts those facts in FACT records and reviews them monthly; when `claude plugin validate` is on the build machine, CI may run it, and its absence must not fail CI.
- The plugin runs inside the person's own Claude Code, so it uses the plan they already pay for. That is the cheapest way to use subagents and it keeps keys out of this project.

## Open questions for the checker

- Should "proof before done" (REQ-164) become a named gate, G7, with its own decision record, or stay an operation refusal? This draft keeps it a refusal so the gate list does not grow without a decision.
- Is 240 minutes the right default size limit? It is a guess (graded worked out) until the done test has been run once.
