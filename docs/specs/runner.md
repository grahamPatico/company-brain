# Spec: an opt-in local step runner (brain run)

- Ledger: SPEC-0022, for work item WI-0032
- Owner: grahamPatico
- Status: draft; built on the draft at the owner's request on 2026-12-01, before review, and revised the same day after an independent check (the ledger record SPEC-0022 is the authority on status)
- Updated: 2026-12-01
- Depends on: phase 1 (the record contract, the `budget` field, REQ-013 the message format), SPEC-0011 (`brain brief`, Step reports, Verifications, the verifier rules; draft), SPEC-0018 (proof by a verifier session, `brain guard`; draft), SPEC-0017 (`metrics.jsonl`, the digest; draft)
- Design source: the outside review of 2026-11-30, [docs/reviews/2026-11-30-neon.md](../reviews/2026-11-30-neon.md) (section 3, improvement 10), recorded as WI-0032 by SPEC-0014 (REQ-220); the design outline, [docs/design/outline.md](../design/outline.md) (L7 Workspace Manager, Loop Runner, Agent Adapters; C5 Job Contract; C6 Run Record; section 5.5 gate 5, budget and exit)

The code was built on this draft at the owner's request on 2026-12-01, before the owner reviewed it. It is still a draft for the owner to review, its open questions are unanswered, and WI-0032 stays proposed. Building it answers none of the open questions: each choice the draft makes is what the code does until the owner decides otherwise. An independent check of the build on 2026-12-01 found ten defects; the fixes tightened REQ-388, REQ-389, REQ-392, REQ-395, REQ-399, REQ-402, REQ-404, REQ-408, REQ-409 and REQ-411 and the Limits, and loosened nothing.

## In order to

Hand one project step to any coding agent without copy and paste, in a workspace that is always removed, under a time limit that is really enforced and a cost limit that is enforced as far as the agent reports cost, and leave a record of every run so that cost per closed step can be counted.

## What the research says

Read from the code on 2026-12-01. Graded tested unless said otherwise.

- `taskBrief(ledger, id, today)` (`brief.ts`) returns the whole handoff for one work item, at most 8,000 characters. Its output section tells the worker to return four headings and save them with `brain step-report`.
- `parseStepReport` and `reportStep` (`project.ts`) append a dated Step report and never change status, the done test, the owner or the checker. `verifyStep` appends a Verification, refuses a step with no Step report, and refuses the `command (ci)` and `command (local)` labels. A person closes; `closeRecord` refuses a step without a passing Verification.
- `budgetSchema` (`schemas.ts`) is `{ max_wall_clock_minutes: positive number, max_cost_usd: number of 0 or more }`, an optional field on a work item. Nothing reads it today. There is no Run record type (SPEC-0017 says so and leaves it to later work).
- `configSchema` (`store.ts`) is a strict object, so a new `config.yaml` key needs a schema change, and `brain guard` flags every `config.yaml` change (REQ-288). An agent cannot turn the runner on, or change what it executes, without that showing.
- `metricsSnapshot` (`propagation.ts`) is a pure function of the ledger. `metrics.jsonl` sits in the ledger folder beside `config.yaml`, is read by `metricsHistory`, and a damaged line is skipped.
- The only child process the CLI starts today is the done test command of `brain step-verify --run`, through a shell, with no time limit. The ledger library starts none.
- `.worktrees/` is already in this repository's `.gitignore`. The maintainer's own rule is to nest worktrees inside the repository under `.worktrees/` and remove them when the work is done, after 68 stale ones piled up beside a repository (the outline calls the Workspace Manager "the direct fix for the 68 leftovers").
- WI-0005 (proposed) plans adapters for two agents with a conformance suite, and says an adapter that cannot report cost fails conformance. It has no spec.
- The outline (C5) is plain about cost: it is enforced through a metering proxy where one exists, and otherwise only from what the adapter reports, at the next report past the budget. Graded own account.

## Decisions this spec makes

1. **Off unless configured.** With no `runner` key in `config.yaml`, `brain run` refuses and says how to turn it on. The key names adapters; an adapter is a command the person writes as an argument list. No shell string, no built-in adapter for any product, no model call or network call in the runner itself.
2. **No credentials in the runner.** The runner holds no key. An adapter lists the names of the environment variables its command needs; the child gets those and a short fixed base list, and nothing else. The runner copies a value by name from its own environment into the child's and never inspects, compares, prints, logs or stores it. Run records hold the adapter's name, never its command.
3. **One worktree per run, always removed.** `<repo>/.worktrees/run-<step>-<n>` on a new branch `brain-run/<step>-<n>`, removed on every exit path the runner can catch. A run the runner could not clean up (the runner itself was killed) is an orphan: `brain runs` lists it, `brain runs --sweep` removes it, and `brain run` refuses to start while one exists.
4. **Wall clock is enforced; cost is enforced only as reported.** The child runs in its own process group and the whole group is killed at the limit. Cost comes from lines the adapter prints, `{"cost_usd": n}`, the total so far. Past the limit the group is killed. With no such line the run finishes with cost `unknown`, the output says the cost limit was not enforced, and the run is left out of cost per closed step. The runner never says a limit held when it could not check it.
5. **Run records are two appended lines.** `runs.jsonl` in the ledger folder, one `start` line and one `end` line per run, append only, no brief, prompt or output text.
6. **The runner writes a Step report and nothing else on the worker's behalf.** Through `reportStep`, only after the child exits 0 and its report parses. It never closes, approves, stops or changes a status.
7. **The verifier is a second run.** `brain run <step> --verify` starts a new process in a new worktree with a verify brief and a different adapter, and writes its verdict through `verifyStep`. A run never verifies itself, and a verifier that gives no verdict writes none.
8. **Commits stay on the branch.** The runner never pushes, fetches or opens a pull request, and there is no flag for it in this spec. It prints the branch, the commit and the guard command; a person pushes and opens the pull request.
9. **Overlap with WI-0005.** This spec defines the adapter contract (argument list, brief delivery, environment allowlist, cost line) and the runner. WI-0005 keeps what is left: adapters for two named agents and the conformance suite, built on this contract. Here an adapter that reports no cost may still run and is marked `unknown`; whether it may take jobs at all stays WI-0005's rule. This spec does not edit WI-0005.

## Scope

In: a `runner` key in `configSchema`; a pure module `runs.ts` in the ledger library (config and record types, the cost line parser, names, `runCosts`, the verify brief); `packages/cli/src/runner.ts` (git, the child process, signals, cleanup); `brain run`, `brain runs`; a `runs` part in `brain metrics`; a fake adapter script and tests; one guide page and one paragraph in `AGENTS.md` once built.

Out: any adapter for a named product; a model call, a network call, `git push`, `git fetch` or a pull request; a metering proxy; a new runtime dependency; a Run record type in the schema; reading, storing or printing a credential; storing the brief or the child's output; running on Windows; a schedule, a queue or running more than one step per command; the Router, Subagent Broker and Agent Registry (outline L7); logging a Miss on a hard stop (outline 5.5); any change to a status, a gate, `closeRecord`, the MCP server or `brain app`; anything under `.github/`.

## Configuration

```yaml
runner:
  adapters:
    - name: worker-a
      command: ["agent-a", "--print"] # argument list; the brief arrives on standard input
      brief: stdin
      env: [AGENT_A_KEY] # names only
    - name: checker-b
      command: ["agent-b", "run", "--prompt-file", "{brief}"]
      brief: file
      env: [AGENT_B_KEY]
  worker: worker-a
  verifier: checker-b
  budget: { max_wall_clock_minutes: 30, max_cost_usd: 2 } # used when the work item has no budget
```

The child's environment is the base list `PATH`, `HOME`, `USER`, `LANG`, `LC_ALL`, `TERM`, `TMPDIR`, the adapter's `env` names, and three the runner sets: `BRAIN_RUN_ID`, `BRAIN_RUN_STEP` and `BRAIN_RUN_OUT` (the file the child writes its result to).

## The adapter contract

- Input: the brief, on standard input or in a file named by `{brief}`, followed by one fixed runner note: work only in the current directory, commit your work on the current branch, write the Step report (or the verification) to the file in `BRAIN_RUN_OUT`, and do not run `brain step-report`, `brain step-verify` or `brain run`.
- Output: the file at `BRAIN_RUN_OUT`. For a worker it is a Step report with the four headings `parseStepReport` reads. For a verifier its first line is `Verdict: pass` or `Verdict: fail` and the rest is the evidence.
- Cost: any line on standard output that is a JSON object with a number `cost_usd` of 0 or more is the total spent so far in this run. The highest value seen is the run's cost. Every other line is ignored, never parsed further and never stored.
- Exit code 0 means the adapter finished; anything else is a failure.

## The run record

`<ledger>/runs.jsonl`. The `start` line is appended before the worktree is made, the `end` line after cleanup.

| Field | On | Value |
|---|---|---|
| `v` | both | `1` |
| `event` | both | `start` or `end` |
| `run` | both | `<step>-<n>`, for example `WI-0040-2` |
| `role` | both | `worker` or `verifier` |
| `step`, `adapter` | both | the work item id and the adapter's name |
| `start` | both | ISO time the run began |
| `branch`, `base` | both | the branch (`null` for a verifier) and the commit the worktree was cut from |
| `budget` | start | the two limits in force |
| `pid` | start | the runner's process id, used only to tell a live run from an orphan |
| `end`, `wall_seconds` | end | ISO time and seconds from start to the child's exit or kill |
| `exit`, `signal` | end | the child's exit code or `null`, and the signal that ended it or `null` |
| `cost_usd`, `cost` | end | the highest reported total and `reported`, or `null` and `unknown` |
| `outcome` | end | `ok`, `no_report`, `no_verdict`, `failed`, `timeout`, `over_cost`, `interrupted` or `crashed` |
| `commit` | end | the branch tip when it is past `base`, else `null` |
| `snapshot` | end | `true` when the runner committed leftover changes (REQ-402) |
| `report`, `verdict` | end | `written` or `none` for a worker; `pass`, `fail` or `none` for a verifier |
| `cleanup` | end | `removed`, or `failed` when the worktree could not be removed |

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id; no test calls a model, a paid API or the network; and one CLI test builds a temporary git repository (local `user.name` and `user.email`, `.worktrees/` ignored, one commit) holding a ledger with owners `ana` and `ben`, a project with an active step `WI-0002` (`budget` of 0.05 minutes and 1 USD), and a `runner` key whose adapters all run `packages/cli/test/fixtures/runner/fake-adapter.mjs` through the Node binary with a mode argument. The kill grace is set to 200 ms for the test. After every step the test asserts: no directory is left under `.worktrees/`, `git worktree list` names only the main checkout, `brain runs` lists no orphan, and the `start` and `end` lines of the run are in `runs.jsonl`.

| Step | Fake adapter mode | Expected |
|---|---|---|
| 1. Succeeds | `ok`: reads the brief, commits one file, writes a Step report, prints `{"cost_usd": 0.25}` | Exit 0. Outcome `ok`, cost 0.25 `reported`, `commit` set, branch `brain-run/WI-0002-1` exists and holds the commit. `WI-0002` has one new Step report and the same status. |
| 2. Times out | `hang`: starts a child of its own, then both sleep | Exit 1. Outcome `timeout`, `signal` set. Neither process is alive after the grace. No Step report added. The branch is deleted, since it has no commit. |
| 3. Exceeds a reported cost | `spend`: prints `{"cost_usd": 1.5}`, then sleeps | Exit 1. Outcome `over_cost`, cost 1.5 `reported`. Killed before the wall clock limit. No Step report added. |
| 4. Crashes | `crash`: writes an uncommitted file, exits 3 | Exit 1. Outcome `failed`, `exit` 3, `snapshot` true, the branch holds one snapshot commit. No Step report added. |
| 5. Reports no cost | `silent`: as `ok` with no cost line | Outcome `ok`, cost `null` and `unknown`. The output contains "cost unknown" and "not enforced". |
| 6. Interrupted | `hang`, then the test sends SIGINT to the runner | Exit 130. Outcome `interrupted`. |
| 7. Verifies | `verify-pass` under a second adapter name | One Verification with verdict `pass` and `Verified by` naming that adapter and run. With the worker's adapter name the run is refused and nothing is written. |
| 8. Orphan | The test writes a `start` line with a dead `pid` and makes its worktree by hand | `brain run` refuses and names the sweep. `brain runs --sweep --dry-run` changes nothing. `brain runs --sweep` removes it and appends an `end` line with outcome `crashed`. |
| 9. Secrets | The runner's environment holds `FAKE_ALLOWED` (listed) and `FAKE_OTHER` (not listed), each with a sentinel value; the adapter writes the names it sees to its report | The child saw `FAKE_ALLOWED` and not `FAKE_OTHER`. Neither sentinel appears in `runs.jsonl`, the runner's output or any ledger file. |
| 10. Metrics | With `WI-0002` set to `done` by the test through `closeRecord` after step 7 | `brain metrics --json` has `runs.closedSteps` 0 with known cost and 1 under `unknown` (step 5 had no cost); with step 5 left out of the fixture it reports the sum of the other runs as cost per closed step. |

The outcome in WI-0032 (the same four-step project finished on two different models under budget) needs two real agents and a person's keys. A person checks it after the build, not CI.

## Requirements

### The library

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-386 | `configSchema` gains an optional `runner` key, a strict object with `adapters`, `worker`, and optional `verifier` and `budget` (`budgetSchema`). With no `runner` key the runner is off, and nothing else in the product changes. `worker` and `verifier` must name listed adapters, and adapter names are unique. | packages/ledger (store.ts) | absent, valid, unknown name, duplicate name |
| REQ-387 | An adapter is a strict object: `name` (letters, digits and hyphens), `command` (an array of one or more non-empty strings), `brief` (`stdin` or `file`) and optional `env` (an array of names matching `^[A-Za-z_][A-Za-z0-9_]*$`). A string `command` is refused. With `brief: file` exactly one element of `command` contains `{brief}`; with `stdin` none does. An `env` entry that contains `=` or any other character outside the pattern is refused, so a value cannot be written where a name belongs. | packages/ledger (store.ts) | each refusal |
| REQ-388 | `runBudget(item, config, lower)` returns the work item's `budget` when it has one, else `runner.budget`, else refuses: no run starts without both limits (outline C5). `--max-minutes` and `--max-usd` may lower a limit and never raise one. A `max_wall_clock_minutes` over `MAX_RUN_MINUTES = 35791` is refused, since a longer limit does not fit a Node timer and would fire at once. | packages/ledger (runs.ts) | each source, a raise is refused, a limit over the cap |
| REQ-389 | `costFromLine(line)` returns a number only for a line that is a JSON object with a finite `cost_usd` of 0 or more. Lines over 65,536 characters, other JSON and other text return nothing. The run's cost is the highest value returned, or unknown when none was. | packages/ledger (runs.ts) | valid, negative, text, array, long line |
| REQ-390 | `runs.ts` exports `RUNS_FILE = 'runs.jsonl'`, the types of "The run record" and `readRuns(root)`, which returns the parsed lines oldest first and skips a damaged line as `metricsHistory` does. `runStates(runs)` pairs each `start` with its `end`. | packages/ledger (runs.ts) | read, damaged line, unpaired start |
| REQ-391 | `appendRun(root, line)` appends one line with an append-mode write and never rewrites or truncates the file. A run line holds only the fields of "The run record": never the adapter's command, the brief, the report, any output of the child, an environment value or an environment name. | packages/ledger (runs.ts) | earlier bytes unchanged, field list |
| REQ-392 | `runName(step, taken)` returns the run id `<step>-<n>` with the lowest `n` of 1 or more not used by a run in `runs.jsonl`, a branch or a worktree, and from it the branch `brain-run/<id>`, the worktree `.worktrees/run-<id>` and the handoff folder `.worktrees/run-<id>.io` (the brief file, the `BRAIN_RUN_OUT` file and the child's process id live there, outside the checkout, so the agent cannot commit them). The runner claims the id by making the handoff folder without `recursive` before the `start` line: of two runners that picked the same id, the one that gets `EEXIST` is refused, and a runner that finds a lower id of the same step claimed beside its own yields to it, removes its claim and is refused. | packages/ledger (runs.ts), packages/cli | first, next free, a taken branch, two runs started together, a lower claim |
| REQ-393 | `runCosts(ledger, runs)` returns `{ closedSteps, unknown, totalUsd, perClosedStepUsd, openUsd, runs, unknownRuns }`. A closed step is a work item with status `done` and at least one ended run. Its cost is the sum of `cost_usd` over all its runs, worker and verifier, whatever their outcome. A closed step with any run of unknown cost is counted in `unknown` and left out of `closedSteps`, `totalUsd` and `perClosedStepUsd`. `perClosedStepUsd` is `null` when `closedSteps` is 0. `openUsd` is reported cost on work items not `done`. | packages/ledger (runs.ts) | known, mixed, none closed |
| REQ-394 | `verifyBrief(ledger, id, today)` returns the objective (check the done test, change nothing), the item's done test, its last Step report as fenced data, the verdict format and the ledger rules, within `BRIEF_MAX_CHARS`. `RUNNER_NOTE` is the fixed text of "The adapter contract". Neither contains a path outside the worktree other than `BRAIN_RUN_OUT`. | packages/ledger (runs.ts) | parts present, report is fenced |

### Starting a run

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-395 | `brain run <step-id>` refuses, writes nothing and creates nothing when: there is no `runner` key; the platform is Windows; `BRAIN_RUN_ID` is set (a run does not start a run); the ledger is not inside a git work tree; `.worktrees/` is not ignored by git there (the message gives the line to add); the id is not a step or a proof-checked item with a done test (the rule of `reportStep`); its status is not `active`; its latest section is a Step report with no later Verification (the message names `--verify`); a run for the same step is live or claimed (REQ-392); an orphan exists (the message names `brain runs --sweep`); no budget can be found (REQ-388); the handoff folder cannot be made; or, with `--then-verify`, no listed verifier adapter other than the worker's is named (REQ-409). | packages/cli (runner.ts) | each refusal leaves the tree and `runs.jsonl` unchanged |
| REQ-396 | The runner appends the `start` line, then makes the worktree with `git worktree add -b <branch> <path> <base>`, where `base` is the commit checked out in the main checkout. Git is always called with an argument list through `execFile`, never through a shell. When the main checkout has uncommitted changes the runner says they are not in the worktree, and goes on. | packages/cli | worktree and branch exist during the run, warning |
| REQ-397 | The child is started with `spawn(command[0], rest, { shell: false, detached: true, cwd: <worktree> })`, so it leads its own process group. The brief is `taskBrief` for the step followed by `RUNNER_NOTE`, written to standard input (then closed) or to the handoff folder with `{brief}` replaced by its path. No element of `command` is passed through a shell or split. | packages/cli | an argument with spaces and `$(...)` arrives as one literal argument |
| REQ-398 | The child's environment is exactly the base list, the adapter's `env` names and the three `BRAIN_RUN_` variables of "Configuration". A value is copied by name and never inspected, compared, printed, logged or stored. A listed name that is not set is skipped and the output names it (the name only). `runner.ts` contains no other read of the environment than the copy and `BRAIN_RUN_ID`. | packages/cli | done test step 9, unset name |
| REQ-399 | The child's standard output is read line by line for REQ-389 only, by a splitter that drops a line past 65,536 characters up to the next newline, so a line with no newline cannot grow the runner's memory without bound. Its standard output and standard error are otherwise discarded. With `--show-output` they are passed to the runner's standard error, and to no file. The runner cannot stop an adapter from printing its own key, so the guide says to use `--show-output` only on a terminal nobody else reads. | packages/cli | default prints none of the child's text |

### Limits

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-400 | At `max_wall_clock_minutes` the runner sends SIGTERM to the child's process group and SIGKILL after `RUN_KILL_GRACE_MS = 5000`. The outcome is `timeout`. Time is measured by the runner's monotonic clock from the spawn. | packages/cli | done test step 2, the grandchild is dead |
| REQ-401 | When the run's cost (REQ-389) is greater than `max_cost_usd` the runner kills the group the same way and the outcome is `over_cost`. The output and the guide say what this is: a stop at the first report past the limit, after the money was spent, and only as true as the adapter's own numbers. When no cost line arrived the `end` line has `cost_usd: null` and `cost: "unknown"`, and the runner prints `cost unknown: the adapter reported none, so max_cost_usd was not enforced`. No output, record or doc line says the cost limit was enforced for such a run. | packages/cli | done test steps 3 and 5 |

### Leaving

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-402 | One cleanup routine runs on every way out the runner can catch: the child exits, a limit kills it, the runner gets SIGINT, SIGTERM or SIGHUP (it kills the group first; outcome `interrupted`, exit 130), or the runner throws. In order: if the worktree has uncommitted changes, commit them on the run's branch as one snapshot commit with the message `brain run <id>: uncommitted work at exit (<outcome>)`, without hooks; remove the worktree with `git worktree remove --force`; delete the handoff folder; run `git worktree prune`; delete the branch when its tip is `base`; append the `end` line. A verifier's worktree is detached, has no branch, and its changes are discarded, not committed. Cleanup touches only what this run made: a worktree its own `git worktree add` made, its claimed handoff folder, and a branch that did not exist before the run. When `git worktree remove` gives up part way, the runner removes what is left of the run's own worktree folder. When a worker's worktree is no longer on the run branch (the adapter switched branch, detached HEAD or deleted the branch), the snapshot commit is made where HEAD is and the run branch is moved to the worktree's last commit with `git update-ref`. A branch the adapter made during the run and left checked out in the worktree is deleted, for a worker after its commits are on the run branch and for a verifier because its changes are discarded; other branches made during the run are named in the output and left for a person. | packages/cli | done test steps 1 to 6, a worker and a verifier that switch branch, a failed worktree add |
| REQ-403 | After cleanup the runner checks that the worktree path is gone and that `git worktree list` does not name it. If not, the `end` line has `cleanup: "failed"`, the output names the path and the sweep, and the exit code is 1. If the snapshot commit fails, the output says the uncommitted work was lost and names the files. | packages/cli | a removal made to fail |
| REQ-404 | A Step report is written only when the child exited 0, no file in the ledger folder other than `runs.jsonl` changed between the spawn and the child's exit (the runner hashes them before and after, and on any difference ends `failed`, writes nothing to a record and names the files), a worker's worktree is still on its run branch, the file at `BRAIN_RUN_OUT` is at most `RUN_OUT_MAX_BYTES = 262144` bytes (a larger one is not read), and it passes `parseStepReport`: the runner calls `reportStep` on the ledger of the main checkout and the outcome is `ok`. Exit 0 with no file or a file that does not parse is `no_report` and writes nothing. Any other outcome writes nothing to any record, even when a report file exists. `runner.ts` imports no function that closes, stops, approves, rejects or changes a record or a status (`closeRecord`, `stopRecord`, `applyStatus`, `updateRecord`, `writeRecord`, `approveProposal`, `rejectProposal`, `acceptProposed`, `rejectProposed`), and after any run the step's front matter is byte for byte the same apart from `updated`. | packages/cli | done test, import list |
| REQ-405 | The branch and its commits are left for a person. The runner never runs `git push`, `git fetch`, `git merge`, `git rebase` or `git checkout` in the main checkout, never opens a pull request and has no flag that does. After a run with a commit it prints the branch, the commit and `brain guard --base <base>` to run before merging. `runner.ts` opens no socket and imports no network module. | packages/cli | import list, no remote is contacted (the test repository has none) |

### The verifier

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-406 | `brain run <step-id> --verify [--adapter <name>]` is a separate run with role `verifier`: a new process, a new detached worktree at the `commit` of the step's latest worker run (or at `--at <ref>`, or the main checkout's commit when there is none), `verifyBrief` and the verifier adapter. It refuses unless the step's latest section is a Step report with no later Verification. It is never given the worker's output, only what is in the step record. | packages/cli | done test step 7 |
| REQ-407 | The verifier adapter's name must differ from the adapter of the step's latest worker run in `runs.jsonl`; the same name is refused. A person may pass `--allow-same-adapter`, and then `Verified by` says `same adapter as the worker`. No option lets a worker run write a Verification, and no run writes both a Step report and a Verification. | packages/cli | refused, allowed and labelled |
| REQ-408 | When the verifier exits 0 and its file starts with `Verdict: pass` or `Verdict: fail`, the runner calls `verifyStep` with that verdict, `by` of `<adapter> (brain run <id>)` and the rest of the file as evidence. A file over `RUN_OUT_MAX_BYTES` is not read, and a change to the ledger during the run ends it `failed`, as in REQ-404. Otherwise the outcome is `no_verdict` (or `failed`, `timeout`, `over_cost`) and no Verification is written: a verifier that did not finish has not judged the step. `verifyStep` still refuses a command label, and a person still closes the step. | packages/cli | pass, fail, no verdict, killed |
| REQ-409 | `brain run <step-id> --then-verify` runs the worker and, only when its outcome is `ok`, the verifier of REQ-406 as a second child process with its own run id, worktree, record lines and limits. The output says that each run has the full budget, so the two together may spend up to twice the limits. Before the worker starts, the runner checks that `runner.verifier` names a listed adapter other than the worker's, and refuses otherwise, so the worker never spends for a verifier that cannot follow. | packages/cli | two run ids, verifier skipped after a failed worker, refused before the worker |

### Orphans

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-410 | An orphan is a `start` line with no `end` line whose `pid` is not a running process, or a directory `.worktrees/run-*` whose run has ended. `brain runs [--json]` lists the last runs with outcome, wall seconds and cost, then live runs, then orphans; it only reads and exits 0. | packages/cli | live, ended, orphan |
| REQ-411 | `brain runs --sweep [--dry-run]` handles each orphan: kill the child's process group if the process id in the handoff folder is still running and still names the runner's child (the runner stores the child's start time from `ps -o lstart=` beside the id; the sweep kills only when the start time still matches and is not before the run began, and otherwise says `not the run's child (pid reused, or the pid file was changed), not killed`), then the cleanup of REQ-402, then an `end` line with outcome `crashed` and `end` set to the sweep time. It touches only worktrees and branches named by a `start` line in `runs.jsonl`; any other directory under `.worktrees/` is listed as not the runner's and left alone. `--dry-run` prints the same plan and changes nothing. | packages/cli | done test step 8, a foreign worktree is untouched |

### The command and the numbers

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-412 | `brain run <step-id> [--adapter <name>] [--verify] [--then-verify] [--at <ref>] [--allow-same-adapter] [--max-minutes <n>] [--max-usd <n>] [--show-output] [--json]`. Exit codes follow `EXIT`: 0 when the outcome is `ok` (for a verifier, when a verdict was written, pass or fail); 1 for any other outcome or a refusal, in the message form of REQ-013; 2 for a usage error; 130 when interrupted. `--json` prints the `end` line. It asks no question. | packages/cli | each exit code |
| REQ-413 | `brain metrics` prints one more line when `runs.jsonl` has an ended run: closed steps with known cost, total, cost per closed step, closed steps with unknown cost, and spend on open work. `--json` and `--record` add the object of REQ-393 under `runs`. With no ended run the output and the snapshot are as they are today. `metricsSnapshot` stays a pure function with the same arguments. | packages/cli, packages/ledger | with and without runs |

### Words and proof

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-414 | Once built: `docs/guide/runner.md` covers turning it on, writing an adapter, the cost line, what is and is not enforced, the sweep and what the runner never does; `AGENTS.md` gains one paragraph: an agent never adds or edits `runner` in `config.yaml`, never runs `brain run` from inside a run, and never pushes a `brain-run/` branch. Neither names a product as supported until WI-0005's suite passes on it. | docs, AGENTS.md | the guide and the paragraph name the rules |
| REQ-415 | Every test of this spec uses the fake adapter script, a temporary repository with no remote, and no environment value from the real machine other than what Node and git need. No test, fixture, record or log holds a credential, and the fixture's sentinel values are plain words. | packages/cli, packages/ledger | a scan of the fixtures and of `runs.jsonl` after the done test |

## How to tell it worked

The done test proves the mechanics with a fake adapter. The outcome in WI-0032 needs a person: configure two different agents, run the same four-step project on each with `--then-verify`, close each step by hand, then read `brain runs` (no orphan, every run under its limits) and `brain metrics` (cost per closed step, with the unknown count at 0 if both adapters report cost).

## Limits

- The wall clock kill reaches the child's process group. A child that moves itself to a new session or group escapes it, and so does anything it started on another machine.
- Cost is the adapter's word. The runner cannot meter a model call, cannot refund one, and stops only at the first report past the limit. An adapter that reports nothing is not limited on cost at all, and the output says so each time.
- The environment allowlist limits what the runner hands over. It does not sandbox the child, which runs as the person, can read their files and can reach the network.
- If the runner itself is killed with SIGKILL or the machine stops, nothing is cleaned up and the child may keep running until the sweep. `brain run` refuses to start until the sweep has run.
- `pid` checks can be wrong when the system reuses a process id: an orphan may read as live until that process ends. The sweep's start time check stops it killing a reused id, but the pid file sits in the handoff folder the child can write, so a child that writes another of the person's own processes started during the run, with its start time, can still have that process group killed by the sweep.
- The allowlist limits the child's environment, not what it can see: a child can read the runner's own environment, names and values, through `ps eww` or `/proc`. Do not hold keys in the shell that starts `brain run` unless the adapter may have them.
- Any change to a ledger file during a run, by the adapter or by anyone else (a person editing, another `brain run` writing its report), ends the run `failed` with no Step report or Verification. The run's commits stay on its branch, but the `BRAIN_RUN_OUT` file is removed with the handoff folder, so the step is run again.
- The snapshot commit was tested only with an empty git configuration; commit signing or other settings in the person's own configuration may make it fail, and then the output names the lost files (REQ-403).
- The agent works on a branch cut from the last commit, and the Step report is written to the main checkout's ledger, uncommitted, for the person to commit. An agent that edits ledger files on its branch is caught only by `brain guard` and the person's review.
- The snapshot commit carries the person's git identity and skips hooks. It exists so that a killed run does not lose work, and a person squashes or drops it.
- `runs.jsonl` is a plain file a person commits. Append only is a rule of the code, not a lock; a hand edit shows in `git diff`.
- The adapter's command lives in `config.yaml`, so merging a change to it changes what `brain run` executes. `brain guard` flags every `config.yaml` change; nothing stronger protects it.

## Notes for the build

- Reuse `taskBrief`, `parseStepReport`, `reportStep`, `verifyStep`, `stepProof`, `budgetSchema`, `fence`, `inertText`, `closedBetween`, `metricsHistory`'s line reader and the `execFile` pattern of `packages/cli/src/guard.ts`.
- Keep `child_process` out of the ledger library: `runs.ts` is pure, and git, spawn and signals live in `packages/cli/src/runner.ts`.
- Confirm that `brain check`, `brain guard` and `brain app` ignore `runs.jsonl` in the ledger folder as they ignore `metrics.jsonl`.
- Kill with `process.kill(-pid, signal)`, and make the grace and the clock injectable so the tests run in about a second.
- Register the signal handlers before the worktree is made and remove them after the `end` line.

## Open questions for the owner

1. Should the `runner` key live in the ledger's `config.yaml` (this draft: schema checked, flagged by `brain guard`, shared by the team) or in a local file that is never committed, so that one person's adapter commands are not everyone's?
2. May an adapter that reports no cost run at all? This draft runs it and marks the cost `unknown`; WI-0005 says such an adapter fails conformance. A `require_cost` setting that refuses the Step report of an unknown-cost run is the stricter choice.
3. Is the snapshot commit of leftover changes right, or should a killed run's uncommitted work be discarded, or saved as a patch file outside git?
4. Should a hard stop (`timeout` or `over_cost`) log a Miss, as outline 5.5 says? This draft only writes the run record; a Miss would be a proposed record, since the runner never writes one directly.
5. Should the runner require status `active` (this draft, so G2 and G3 have already run) or also take a `ready` step?
6. Is `runs.jsonl` in the ledger folder, committed like `metrics.jsonl`, the right home, or should run records stay local and only the totals reach `metrics.jsonl`?
7. Should `--then-verify` share one budget between the worker and the verifier instead of giving each the full limits?
8. Do you want an `--open-pr` flag later? It needs the network and the person's code host login, which this draft keeps out of the runner entirely.
9. WI-0005: narrow it to "adapters for two named agents and the conformance suite on the SPEC-0022 contract", or keep it as written? This spec does not touch it.
10. Should the digest and the weekly review page show orphans and spend against budget (outline, daily digest), or is `brain runs` and `brain metrics` enough for now?
