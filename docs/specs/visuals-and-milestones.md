# Spec: milestones, graphical workspace views and the project status page (brain goal-plan, brain status-page)

- Ledger: SPEC-0026, for work item WI-0035
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0026 is the authority on status)
- Updated: 2026-12-01
- Depends on: phase 1 (the record contract, REQ-005 work item kinds, REQ-013 the message format), SPEC-0004 (surfaces, `cites`, gate G6; draft), SPEC-0010 (the workspace and its accessibility rules, REQ-154; draft), SPEC-0011 (projects, steps, `brain project`; draft), SPEC-0015 (the proposal inbox; draft), SPEC-0016 (freshness limits and the exit clock; draft), SPEC-0017 (`lastChange` of REQ-269 and the review status; draft), SPEC-0024 (`depends_on` and gate G7; draft)
- Design source: the founder's request of 2026-12-01 (clear graphical views, a viewable version of the projects to check that things are still up to date, and a goal and milestone generator), scoped by an outside review the same day by Gemini 4 Neon, kept at `docs/reviews/2026-12-01-neon-improvement.md`. The review split the request into three pull requests; this spec is its second, "Milestones, Graphical Workspace Views, and Project Status Export", with the review's own numbers REQ-480 to REQ-489.

The code was built against this draft on 2026-12-01 at the owner's request, before any approval. The spec stays a draft for the owner to review, and WI-0035 stays proposed.

## In order to

Let a person see at a glance whether goals, projects and facts are on track, without reading every record: when each goal's checkpoints fall, how far each project has got, which facts are stale or out of sync, and what a fact feeds. Give goals dated checkpoints a person can accept or reject, and give a team one file it can open or attach to prove the projects and the facts under them are current, without running `brain app`.

## What the research says

Read from the code on 2026-12-01. Graded tested unless said otherwise.

- `WORK_ITEM_KINDS` (`packages/ledger/src/schemas.ts`) is `project`, `task`, `ticket`, `inquiry` and `routine`. `workItemSchema` already has `goal`, `due`, `done_test`, `owner`, `checker` and `risk_class`; its `superRefine` requires `every` for a routine and `exit` and `review_date` for a project.
- `checkSpecFirst` (`gates.ts`) applies G2 only to work items whose kind is `task` or `project`; every other kind is exempt by that test, so a new kind is exempt with no gate change.
- `EDIT_FIELDS.work_item` (`operations.ts`) offers `kind` with `WORK_ITEM_KINDS` as its options, so the New and Edit forms of `brain app` gain a kind as soon as the list does. The MCP server and the CLI take any valid kind through the schema.
- `proposeRecord` (`operations.ts`) writes a new work item in place with status `proposed`, after `gateChange`. A new record of a type with no `proposed` status, such as a goal (`GOAL_STATUSES` is `active`, `done`, `stopped`), goes to `proposals/<ID>-1.md`; `approveProposal` writes it at its type's default status (`active` for a goal). `rejectProposed` sets a work item proposed in place to `stopped`.
- `retroProposal` (`retro.ts`) picks the first other present owner as checker, or the owner with risk class `low` when the ledger lists one person, and `runRetro` validates and gates every record before the first write.
- `projectProgress` (`project.ts`) gives each step's status, `waiting`, `sentBack` and `verified`, and the counts `brain project` prints.
- `checkLedger(ledger, today)` returns G6 problems on surfaces and G7 problems on facts. `lastConfirmed`, `factFreshLimit` and `surfaceFreshLimit` (`freshness.ts`) give the freshness limit; `checkExitClock` and `checkScopeLock` give the project warnings; `lastChange` and `reviewStatus` (`digest.ts`) give a project's last touch and the last held review. `dependentsIndex` (`lineage.ts`) lists the facts that depend on a fact.
- `brain app` (`packages/app/src/server.ts`) serves `/app.js` and `/app.css` from a fixed table, with a content security policy of `script-src 'self'` and `style-src 'self'`: no inline script and no `style` attribute. `app.js` builds the page with `document.createElement` and `textContent`, never HTML strings. `/api/state` sends every record's front matter but no bodies, so step reports and verifications are not in it.
- No page draws a chart; the only graphic is the Today capacity bar, drawn with CSS.

## Decisions this spec makes

1. **A milestone is a work item kind, not a new record type.** It needs `goal` (the goal it checks) and `done_test` (what shows the checkpoint is met). It is exempt from G2, like a ticket or a routine, because it checks a goal rather than building something; G1, G3 and G5 still apply.
2. **The generator is plain code and only proposes.** `brain goal-plan` computes dates; it never calls a model. It writes milestones with status `proposed` through `proposeRecord`, and a person accepts or rejects each one in the proposal inbox. Neither it nor an agent approves a goal, accepts a milestone or closes one.
3. **A new goal is proposed alone.** `brain goal-plan --new` writes only the goal proposal, with the suggested schedule in its body. Milestones are proposed after a person approves the goal, so no milestone ever names a goal that does not exist.
4. **Charts are drawn in the page, from numbers the ledger library works out.** One read-only route, `GET /api/visuals`, and one per fact, `GET /api/graph/<FACT-id>`, return what the charts show. A new `charts.js` draws plain SVG with no library; the counts are tested in TypeScript and the drawing is tested on a small stand-in for the DOM.
5. **Charts sit on the pages that already exist.** The timeline is on Goals, the progress bars on Plans, the step strip on a project's page, the freshness map on Knowledge and the dependency graph on a fact's page. No new sidebar entry.
6. **Every chart has the same table beside it.** A "View as table" disclosure under each chart holds the same facts as rows, so nothing is shown only as a picture.
7. **The status page is one file built by the library.** `renderStatusPage` returns a string; `brain status-page` only resolves the path, reads the git commit when there is one and writes the file. The page has no script, no form and no outside asset, and every piece of record text in it is escaped.

## Scope

In: the `milestone` kind and its schema rule; `planGoalMilestones`, `planNewGoal` and `brain goal-plan`; the chart data module `visuals.ts`; `GET /api/visuals` and `GET /api/graph/<FACT-id>`; `charts.js` and its four views; `renderStatusPage` and `brain status-page`; `status-page/` in `.gitignore`; tests; a guide section, README rows and short `AGENTS.md` lines.

Out: a new record type; a model call or an AI-written milestone; approving, accepting or closing anything; a sidebar page; a chart library or any new runtime dependency; animation; a write route in `brain app`; the full ledger site of SPEC-0005; numeric KPI fields on a goal; a lock file for `brain goal-plan`; publishing or uploading the status page; anything from the review's PR 1 (search, `brain find`, `brain todo`) or PR 3 (local signals).

## Limits

- Checkpoints are spaced in whole days from today to the target date; a monthly cadence counts 30 days a month. A goal whose target date is today or past gets no plan.
- Dedup compares due dates only. A milestone on the same goal due within 3 days of a checkpoint suppresses it, whatever that milestone's status, so a rejected or finished checkpoint is not proposed again. Two runs at the same moment can both write; there is no lock.
- The suggested schedule in a `--new` goal proposal is computed on the day it is written. After approval, `brain goal-plan <GOAL-id>` recomputes it from that day.
- The dependency graph shows at most 3 links up and 3 down and 30 nodes. Beyond that it says how many more there are and names `brain trace`.
- A fact has no link to a project in the record contract, so `brain status-page --project` narrows the goals and projects, not the fact table.
- The status page shows the state on its as-of date. It does not read git history, and the commit it names is the one checked out when it was written.

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id; `brain check` on `./ledger` and `examples/demo/ledger` reports no new problem with neither changed; and, on a temporary copy of `examples/demo/ledger` with today fixed at 2026-12-01:

1. `brain goal-plan GOAL-0001 --dry-run` prints the checkpoints and writes nothing.
2. `brain goal-plan GOAL-0001` writes proposed milestones, `brain check` still exits 0, and a second run proposes nothing new.
3. `brain goal-plan --new --title ... --metric ... --target-date ...` writes one goal proposal and no work item, and `brain approve` on it makes an active goal with `brain check` still at 0.
4. `brain status-page` writes `status-page/index.html` with no `<script>`, and `--out ledger/x.html` exits 1 and writes nothing.

## Requirements

### Milestones

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-480 | `WORK_ITEM_KINDS` adds `milestone`. A work item of kind `milestone` must have `goal` and `done_test`; the refusal names the field and says `is required when kind is milestone`. G2 does not apply to a milestone; G1, G3 and G5 do. The New and Edit forms offer the kind, and the `done_test` label names milestones. | packages/ledger (schemas.ts, operations.ts) | a milestone without `goal` or `done_test` fails; a valid active milestone with no spec passes G2; an active milestone over the WIP cap fails G3; the demo and this project's ledgers still pass |
| REQ-481 | `planGoalMilestones(ledger, goalId, today, options)` works out 1 to 6 evenly spaced checkpoints from today to the goal's `target_date`: `--count <1..6>`, or `--cadence week\|biweek\|month` (7, 14 or 30 days; default `week` up to 21 days, `biweek` up to 60, `month` after), capped at 6. The last checkpoint is the target date. A checkpoint within 3 days of the `due` of any milestone already on the goal is a duplicate and is skipped. Each new one is a `kind: milestone` work item with `goal`, `due`, a `done_test` naming the metric and the checkpoint, owner `--as` or the goal's owner, and checker and risk class chosen as `brain retro` chooses them. `brain goal-plan <GOAL-id> [--cadence\|--count] [--as] [--dry-run] [--json]` validates and gates every record before the first write, then writes each through `proposeRecord` with author `brain goal-plan`. It refuses (exit 1) a goal that is missing, not active or past its target date, and a usage error (exit 2) for both `--cadence` and `--count` or a count out of range. | packages/ledger (goal-plan.ts), packages/cli | dry run writes nothing; a run writes proposed milestones that pass `brain check`; a second run writes none; no existing file changes; cap and refusals |
| REQ-482 | `brain goal-plan --new --title <t> --metric <m> --target-date <date> [--review-date <date>] [--cadence\|--count] [--as] [--dry-run] [--json]` writes one goal proposal under `proposals/` through `proposeRecord`, with a `## Suggested milestones` section listing the checkpoint dates, and no work item. `--review-date` defaults to the first checkpoint. | packages/ledger (goal-plan.ts), packages/cli | one proposal file and no work item; `brain check` passes; `brain approve` makes an active goal |

### Workspace views

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-483 | `goalTimeline(ledger, today)` returns the active goals with their milestones, each milestone's state (`done`, `late`, `open`, `proposed` or `stopped`), and a date range from the earliest goal `created` (or 30 days before today, whichever is later) to the furthest target date. `charts.js` draws it on Goals: one row per goal with a bar to its `target_date`, a tick and label for `review_date`, a labelled `Today` line, and one diamond per milestone linking to `#r/<id>` with its state written beside it. With no active goal it shows a sentence instead. | packages/ledger (visuals.ts), packages/app | the data on a fixture; the drawing has the bars, the Today line, links to each milestone and the empty sentence |
| REQ-484 | `projectSummaries(ledger, today)` returns each open project (not `done` or `stopped`) with its steps and counts in five states (done, waiting for verification, open, blocked or sent back, stopped) and an exit clock (`On track`, `Due in N days` within 7 days, or `OVERDUE by N days`). `charts.js` draws one segmented bar per project on Plans, each segment labelled with its count and state, and on a project's own page a step strip: one column per step number, steps sharing a number stacked, each with its state and its verdict (`pass`, `fail` or `no report`) in words. | packages/ledger (visuals.ts), packages/app | the counts match `projectProgress` (what `brain project` prints); overdue text; the strip shows verdict words |
| REQ-485 | `freshnessMap(ledger, today)` sorts every current fact and active surface into `Out of sync` (a G6 or G7 problem), `Stale` (past its freshness limit), `Due within 7 days` and `Fresh`, with its age, days left and a badge (`G6`, `G7`, `Stale`, `Due`, `OK`). `factGraph(ledger, id, today)` lays out a fact's upstream facts (`depends_on`), the fact, its downstream facts and the active surfaces that cite any of them (`cites`), at most 3 links each way and 30 nodes, with an overflow count. `charts.js` draws a stacked health bar and a tile grid grouped by subject on Knowledge, and the graph on a fact's page with solid arrows for `depends_on`, dashed arrows for `cites`, a badge in each box and a `+N more; run brain trace <id>` label when nodes are left out. | packages/ledger (visuals.ts), packages/app | G6, G7 and stale records carry those words; a 40-fact chain shows the overflow label |
| REQ-486 | Every chart is an `<svg>` with `role="img"`, a `<title>` and a `<desc>` named by `aria-labelledby`; states are written as words and drawn with shape or line style as well as color; every record in a chart is an SVG link with a visible focus outline; a "View as table" disclosure holds the same rows in a `<table>`; the chart sits in a focusable, labelled region that scrolls sideways when the page is narrower than the chart, down to 360 pixels; nothing animates, and transitions are off under `prefers-reduced-motion`. Record text reaches the page only through `textContent` or an attribute, never `innerHTML`. `charts.js` loads from the server like `app.js` (no inline script, no outside URL). `/api/visuals` and `/api/graph/<id>` only read. | packages/app | a stand-in DOM checks each view; the source has no `innerHTML` and no `http` URL; the routes write nothing |

### The status page

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-487 | `renderStatusPage(ledger, today, options)` in `status-page.ts` returns one HTML page: a banner (the ledger label, the as-of date, the commit or `no git commit`, problem counts for G1 to G7 and for schema and link, the number of date warnings, the last held review or `none held`), a Goals and projects section (each active goal with its milestones; each open project with owner, status, review date and exit clock, an inline SVG progress bar with the same words beside it, last touched and any scope lock warning) and a Facts and surfaces table (owner, updated, verified or `never`, freshness, and `In sync`, `G6 OUT OF SYNC` or `G7 UPSTREAM CHANGED`). It is the same for the same input; it has no `<script>`, no `<form>`, no `<link>`, no `<img>` and no outside URL; every piece of record text is escaped. | packages/ledger (status-page.ts) | two runs are byte for byte the same; every field is there; a hostile title and body come out escaped with no script |
| REQ-488 | `brain status-page [--out <path>] [--project <WI-id>] [--as-of <date>]` writes the page, by default to `status-page/index.html` under the current folder, making folders as needed. It refuses (exit 1, writing nothing) a path inside the ledger folder, and `--project` that is not a project. It reads the commit with `git rev-parse HEAD` when the ledger is in a git repository, and writes `no git commit` otherwise. It writes nothing inside the ledger. | packages/cli | default path; `--project` narrows; `--out ledger/out.html` exits 1 with nothing written; the ledger is unchanged |
| REQ-489 | The guide, README, `AGENTS.md` and `.gitignore` (`status-page/`) describe milestones, `brain goal-plan` and `brain status-page`, and say that `brain goal-plan` only proposes and that agents never accept a milestone. | docs | `check-docs.mjs` passes; a test reads the lines |

## Changes from the review

- G2 needed no code: it already applies to tasks and projects only. The test proves a milestone passes it.
- Dedup counts every milestone on the goal, not only live ones, so rejecting a proposed milestone (which stops it) does not bring it back on the next run.
- The review's milestone `next_action` ("approves in inbox") is worded so that nobody reads it as an instruction to an agent: a person accepts or rejects it.
- Checker and risk class follow `brain retro` rather than a new rule: the first other present owner as checker, or the owner with risk class `low` when the ledger lists one person.
- `--review-date` on `--new` defaults to the first checkpoint, because a goal needs a review date and none was given in the review.
- The review put graphs on Knowledge and on fact pages; this spec puts the dependency graph on fact pages only, so Knowledge stays a single map.
- `brain status-page --project` narrows the goals and projects only, because facts are not linked to projects.
- The review's done tests for REQ-483 to REQ-486 run against a stand-in DOM in the test, since the repository has no browser test runner and no new dependency is allowed.

## Later work

- A drafted milestone wording skill for agents (`brain-plan-goal`), once the plain generator has been used for a while.
- Numeric targets per milestone, after SPEC-0005 decides on numeric KPI fields for goals.
- Charts in the static site of SPEC-0005, reusing the status page's SVG.

## Open questions for the owner

1. Should a milestone be allowed under a project (`parent`) as well as a goal, or only under a goal as here?
2. Is 3 days the right dedup window, and 6 the right cap per run?
3. Should `brain status-page` also list open misses and stale decisions, or stay with goals, projects, facts and surfaces?
