---
title: The ledger and its gates
summary: One Markdown file per record in your own git repository, and six rules enforced in code that keep every record owned, specified, capped, fixed in place, handed off and in sync.
order: 4
last_reviewed: 2026-11-30
status: built
tooling: false
cites: []
sources:
  - title: "Phase 1 spec: record contract and gates"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/phase-1.md
    checked: 2026-11-30
  - title: "Learning loop spec (G4, G5)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/learning-loop.md
    checked: 2026-11-30
  - title: "Change propagation spec (G6)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/change-propagation.md
    checked: 2026-11-30
  - title: "Daily digest and weekly review spec (draft)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/review-digest.md
    checked: 2026-11-30
  - title: "Checker mode and brain guard spec (draft)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/checker-mode.md
    checked: 2026-11-30
---

## Plain files you own

The ledger is a folder in a git repository. Each record is one Markdown file at `ledger/<folder>/<ID>.md`: YAML front matter between `---` lines, then a Markdown body. Ids are a prefix, a dash and four digits.

There is no database to export from and no vendor to leave. Any editor can read it, git keeps its history, and a pull request is a review.

## Record types

| Type | Prefix | Folder | Status values |
|---|---|---|---|
| goal | GOAL | goals | active, done, stopped |
| work item | WI | work | triage, proposed, ready, active, blocked, done, stopped |
| spec | SPEC | specs | draft, approved, superseded |
| decision | DEC | decisions | proposed, accepted, superseded |
| fact | FACT | facts | current, retired |
| review | REV | reviews | held |
| miss | MISS | misses | open, closed |
| surface | SURF | surfaces | active, retired |

Every record needs `id`, `type`, `title`, `owner`, `status`, `created` and `updated`. Each type adds its own fields; a work item, for example, needs `kind`, `next_action`, `due`, `risk_class` and `checker`.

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
next_action: "Draft a spec for the digest with its budget and done test"
due: 2026-12-11
risk_class: standard
checker: tbd-checker
---

Ready, but it cannot go active until it links an approved spec (gate G2).
```

## The six gates

A gate is a rule `brain check` enforces. It names the record, the file and the gate for every problem, and exits non-zero, so CI can block a merge.

| Gate | Rule | Why it exists |
|---|---|---|
| G1 one owner | Every record has exactly one owner listed in `config.yaml`, and the owner is a person, not an agent | Shared ownership means nobody owns it |
| G2 spec first | A task or project cannot be active or done without a linked, approved spec | Work grows past what was asked when nothing says what was asked |
| G3 WIP cap | No owner has more active work items than their cap | Queues explode near full load |
| G4 fix in place | A miss closes only when it names a check that now runs where the mistake happens | A note in a doc does not stop a repeat |
| G5 no orphans | A live record owned or checked by someone who left fails the check | Two thirds of departures in the simulation left no handoff |
| G6 in sync | A surface that repeats a fact fails when the fact changes, until someone updates and verifies it | Copies of one fact drift apart |

G1 to G3 are part of the Phase 1 spec. G4 and G5 come from the learning loop spec and G6 from the change propagation spec; both specs are still drafts, and the code for them is built.

> **Warning:** If a gate refuses something, that is the system working. Do not edit files by hand to get around it, do not raise a cap to make room, and do not weaken a gate's code or tests. Report the refusal to the person you are working for.

## Checker mode and the guard

Checker mode and `brain guard` are built from a spec that is still a draft (SPEC-0018), so treat them as a preview. **Checker mode** lets a team of one or two name `checker: proof` on standard-risk or low-risk work in place of a second person. Only an accepted decision turns it on: `checker_mode: { decision: <DEC id> }` in `config.yaml` counts only when that decision is `accepted` and carries `gate_change: checker_mode`, and when at most two owners are present. Outward work never takes proof. A person still closes the item, and `brain close` refuses it until a passing Verification by someone or something other than the owner is on record, written by a verifier or by `brain step-verify <id> --run "<command>"` with a command named in its done test. Every item closed on proof is listed in the weekly review and marked in the digest. **`brain guard --base <ref>`** compares the ledger at two git refs and flags a status set to `done`, `approved`, `accepted`, `stopped` or `held`, any `config.yaml` change, a changed done test on started work, a checker switched to `proof`, a lowered risk class and edits to the proposal archive, and fails unless a person listed in `guard.people` made them. It is a speed bump, not a lock: it binds only as a required check on a protected branch, and an agent running under a person's own login looks like that person. A sample workflow is in `examples/guard/`.

## Date warnings

`brain check` also runs three date checks (SPEC-0016, still a draft; the code is built). They are warnings, not gates: they never refuse a write, an approve, a close or a stop, and `brain check` exits 0 on them unless you pass `--strict`. They show in `brain check` (and its `--json` as a `warnings` list), under "Needs attention" in `brain context`, and in a "Needs a look" section on Today in `brain app`.

| Warning | When | How to clear it |
|---|---|---|
| freshness | A current fact nobody has confirmed for 30 days (subject `price`, `lead_time` or `product_spec`) or 90 days (anything else), or an active surface not verified for 90 days (30 when it cites such a fact). `fresh_days` sets another limit, from 1 to 365. | `brain verify <FACT or SURF id>` if it still holds (on a fact this sets `verified` and leaves `updated` alone, so G6 stays quiet), `brain change` if it changed, or retire it |
| exit clock | A ready, active or blocked project whose `review_date` has passed | Hold the review: does the project still meet its `exit`? Then set the next `review_date`, or close or stop the project |
| scope lock | A step whose project's spec is approved, created after the spec's `approved_on`, with no accepted decision in its `scope_decision` | Link an accepted decision with `scope_decision`, or stop the step. Only a person writes `approved_on`; without it the check says once per project that it cannot run |

## Read and propose, then a person approves

People and agents share one ledger with different rights.

- **Agents read and propose.** Over MCP they have `ledger_get`, `ledger_query` and `ledger_propose`. A proposal is a new record with status `proposed`, or a proposal file at `ledger/proposals/<ID>-<n>.md` for a change to an existing record.
- **People approve.** Setting a spec to `approved`, a decision to `accepted` or a work item to `done` is a person's act, and never the act of whoever did the work.

## Reviewing proposals

Proposals wait in `ledger/proposals/` until a person reviews them. The inbox is built from a spec that is still a draft (SPEC-0015), so treat it as a preview.

```sh
brain proposals                 # list what is waiting, oldest first
brain proposal FACT-0001-1      # show exactly what one would change
brain approve FACT-0001-1       # a person only: runs the gates, then writes the record
brain reject FACT-0001-1 --reason "..."   # a person only: changes no record
```

- `brain proposals` and `brain proposal` only read. Each line shows who the proposal says it is from; that label is what the sender wrote, not proof of who they are.
- `brain approve` works out the result first and writes nothing if a gate or the schema refuses it. A proposal older than the record it changes is marked `STALE` and needs `--stale-ok`.
- Approve and reject print the diff and ask you to type the target id. They refuse to run when standard input is not a terminal. That question is a speed bump, not a lock: the command line cannot tell a person from an agent, so the rule that agents never run these two commands is also written into `AGENTS.md` and the plugin prompts.
- Every reviewed proposal moves to `ledger/proposals/archive/` with the outcome, who and when. The archive is the trail: it is never edited, and its ids and numbers are never reused.

The same list, diff, approve and reject are in the workspace under Proposals (`brain app`).

## The daily digest and the weekly review

`brain digest` prints one page made from the ledger: proposals waiting, check problems, late work, work stalled for 7 days or more, surfaces out of sync, date warnings, work in progress against each cap, what closed yesterday and today, and whether a weekly review was held. It only reads: it writes no file and always exits 0 (`brain check` stays the command that fails). `--person <handle>` keeps one person's records, and `--json` prints the same thing as JSON. The same page is the read-only MCP resource `ledger://digest` and the Digest item in `brain app`.

`brain review` prepares the weekly review page: it writes one new review record with status `prepared` and an eleven-item agenda already filled in, and appends at most one line a week to `metrics.jsonl`. It refuses a second review in the same Monday to Sunday week unless you pass `--force`, and it changes no other record. It only prepares the page: a person holds the review, then sets the record to `held`, fills in `attendees` and records each decision as a DEC record. An agent never sets a review to `held`. Both commands are built from a spec that is still a draft (SPEC-0017), so treat them as a preview. A sample schedule that runs `brain digest` and only reads is in `examples/schedule/`.

## Everyday commands

```sh
brain list --type work_item     # read
brain new spec --title "..."    # create a record
brain next WI-0012              # start a ready item (G2 and G3 apply)
brain close WI-0012             # finish it
brain stop WI-0013 --reason "..."  # stop on purpose; that counts as progress
brain check                     # schemas, links and every gate
```

Run `brain --help` for every command and option. For how records become memory over time, read [memory and history](memory-and-history.md).
