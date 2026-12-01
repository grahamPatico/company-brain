---
title: Run a step with any agent using brain run
summary: Turn on the opt-in step runner, write an adapter for a coding agent, and learn what its time and cost limits really enforce, how orphans are swept and what it never does.
order: 15
last_reviewed: 2026-12-01
status: partly built
tooling: false
cites: []
sources:
  - title: "Step runner spec (SPEC-0022, draft)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/runner.md
    checked: 2026-12-01
  - title: "Big projects spec (SPEC-0011, draft)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/agent-kit.md
    checked: 2026-12-01
---

`brain run <step-id>` hands one project step to a coding agent you configure, in a fresh git worktree that is always removed, under a wall clock limit and a cost limit. It is built against SPEC-0022, which is still a draft waiting for its owner's review, so details may change; the code was written on the draft at the owner's request, and its work item WI-0032 stays proposed. No agent product is named as supported: the runner only knows the adapter contract below, and the tests use a fake adapter script.

## Turn it on

The runner is off until a person adds a `runner` key to the ledger's `config.yaml`. Each adapter is a command written as a list of arguments. No shell is used, so a string is refused.

```yaml
runner:
  adapters:
    - name: worker-a
      command: ["agent-a", "--print"]
      brief: stdin
      env: [AGENT_A_KEY]
    - name: checker-b
      command: ["agent-b", "run", "--prompt-file", "{brief}"]
      brief: file
      env: [AGENT_B_KEY]
  worker: worker-a
  verifier: checker-b
  budget: { max_wall_clock_minutes: 30, max_cost_usd: 2 }
```

`brain guard` flags every change to `config.yaml`, so a change to what `brain run` executes always shows in review. The repository must ignore `.worktrees/` (the runner refuses and prints the line to add when it does not).

## Write an adapter

- **Input.** The brief of `brain brief` and a fixed runner note arrive on standard input (`brief: stdin`) or in a file whose path replaces `{brief}` (`brief: file`, exactly one argument holds it).
- **Environment.** The child gets `PATH`, `HOME`, `USER`, `LANG`, `LC_ALL`, `TERM`, `TMPDIR`, the names listed in `env`, and `BRAIN_RUN_ID`, `BRAIN_RUN_STEP` and `BRAIN_RUN_OUT`. Nothing else. `env` holds names only; the runner copies each value by name and never prints, logs or stores it.
- **Output.** Write the result to the file named by `BRAIN_RUN_OUT`: a Step report with the four headings for a worker, or a first line `Verdict: pass` or `Verdict: fail` followed by the evidence for a verifier.
- **Cost line.** Print `{"cost_usd": 0.42}` on standard output, as the total spent so far in this run. The highest value seen is the run's cost. Every other line is ignored, and a line over 65,536 characters is dropped.
- **Stay on the branch, leave the ledger alone.** Commit on the run's branch in the worktree. A worker that switches branch, detaches HEAD or deletes the branch ends `failed` with no Step report (the runner moves the branch to its last commit and deletes a branch it made). Any change to a file in the main checkout's ledger folder during the run ends it `failed` with nothing written, whoever made the change. A `BRAIN_RUN_OUT` file over 256 KiB is not read.
- **Exit code.** 0 means the adapter finished; anything else is a failure.

## What is and is not enforced

| Limit | How | Holds when |
|---|---|---|
| Wall clock | The child runs in its own process group. At the limit the group gets SIGTERM, then SIGKILL after a grace of 5 seconds | Always, for every process that stays in the group |
| Cost | The group is killed at the first cost line past `max_cost_usd` | Only as far as the adapter reports. The money was already spent, and the number is only as true as the adapter's own report |
| No cost line | The run ends with cost `unknown` and the output says `max_cost_usd was not enforced` | Never: such a run has no cost limit at all |

The budget is the work item's `budget`, or else `runner.budget`; with neither, no run starts. A wall clock limit over 35,791 minutes is refused, since the timer cannot hold it. `--max-minutes` and `--max-usd` may lower a limit and never raise one. `--then-verify` gives the worker and the verifier each the full budget, so the two together may spend up to twice the limits, and refuses before the worker starts when `runner.verifier` is missing or is the worker's adapter. Two `brain run` commands for the same step started together do not both run: one claims the run id and the other is refused.

## What a run leaves

- **A branch.** A worker works on `brain-run/<step>-<n>`, cut from the commit checked out in the main checkout (uncommitted changes there are not in the worktree, and the runner says so). Leftover uncommitted work is saved as one snapshot commit. A branch with no commit is deleted.
- **A Step report or a Verification, and nothing else.** A Step report is written only when the worker exits 0 and its report parses. A verifier run (`brain run <step> --verify`) works in a detached worktree, needs an adapter other than the worker's (a person may pass `--allow-same-adapter`, and the Verification says so), and writes a Verification only when it gives a verdict. A person still closes the step.
- **Two lines in `runs.jsonl`** in the ledger folder: a `start` line and an `end` line with the outcome, the time, the cost or `unknown`, the commit and whether cleanup worked. No brief, output, command or environment data is stored.
- **A number in `brain metrics`**: cost per closed step over every run of each step. Closed steps with any run of unknown cost are counted apart and left out of the average.

## Orphans and the sweep

The worktree is removed on every exit the runner can catch: the child exits, a limit kills it, SIGINT, SIGTERM or SIGHUP reaches the runner (exit code 130), or the runner hits an error. If the runner itself is killed, its run is an orphan. `brain runs` lists recent runs, live runs and orphans; `brain runs --sweep --dry-run` prints what it would do; `brain runs --sweep` kills a leftover process group, cleans up and records the run as `crashed`. It kills only when the process id still names the child the runner started (its start time is stored beside the id), and otherwise says the id was reused and kills nothing. `brain run` refuses to start while an orphan exists. Folders under `.worktrees/` that no run record names are listed as not the runner's and left alone.

## What the runner never does

- It never pushes, fetches, merges, rebases or opens a pull request, and has no flag for it. It prints the branch, the commit and `brain guard --base <base>` for a person to run before merging.
- It never closes, approves, stops or changes a status, and never edits the done test.
- It never reads, prints or stores a credential. It does not sandbox the child either: the agent runs as you and can read your files and reach the network, and it can read the runner's own environment through `ps eww`. Do not hold keys in the shell that starts `brain run` unless the adapter may have them.
- It never shows the agent's output unless you pass `--show-output`, which sends it to standard error only. An adapter can still print its own key, so use `--show-output` only on a terminal nobody else reads.
