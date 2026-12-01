# Spec: freshness and exit-clock checks (warnings in brain check, on Today and in the brief)

- Ledger: SPEC-0016, for work item WI-0026
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0016 is the authority on status)
- Updated: 2026-11-30
- Depends on: phase 1 (REQ-010 to REQ-013 the gates and the message format, REQ-033 no approve tool), SPEC-0004 (facts, surfaces, `brain verify` and gate G6), SPEC-0010 (the workspace and Today), SPEC-0011 (projects and steps), SPEC-0015 (the approve gate, draft)
- Design source: the outside review of 2026-11-30, [docs/reviews/2026-11-30-neon.md](../reviews/2026-11-30-neon.md) (section 3, improvement 4), recorded as WI-0026 by SPEC-0014 (REQ-220); the design outline, [docs/design/outline.md](../design/outline.md) (L5 Freshness Sweeper; section 5.5 gates 3 "scope lock" and 5 "budget and exit")

## In order to

Turn three dates nobody reads into checks a person sees every day: a fact or page nobody has confirmed for too long, a project past the review date it agreed to, and a step added to a project after its plan was approved. Today `brain check` knows none of these, so a price can sit unconfirmed for a year and a project can grow step by step with every gate green.

## What the research says

- `checkLedger` (`packages/ledger/src/gates.ts`) returns a flat `Issue[]` and every caller treats any issue as a failure: `brain check` exits 1, and `gateChange` (`operations.ts`) refuses a write that adds one. Graded tested: read from the code on 2026-11-30. So a date-based finding added to `checkLedger` would start refusing writes and failing CI on the day a date passes, with no change to any file.
- An `Issue` has `gate`, `id`, `file` and `message` and no severity (`store.ts`). `scripts/check-docs.mjs` already has the pattern wanted here: warnings that become errors with `--strict`. Graded tested.
- A fact has `source_date` and `updated` and nothing else dated; it has no field for what kind of thing it states and no freshness date (`factSchema`). `updated` moves on every write. `source_date` is the date of the source, which can be years old for a study. Neither says "a person confirmed this still holds". Graded tested.
- A surface already has `verified`, set by `brain verify` (`verifySurface` in `propagation.ts`). Gate G6 fails a surface when a cited fact's `updated` is later than the surface's `verified`. Graded tested. So confirming a fact must not move the fact's `updated`, or every page citing it would fail G6.
- A project must have `exit` and `review_date` (`workItemSchema`), and nothing compares `review_date` with today. Graded tested.
- A spec has `status` and no approval date; a spec is approved by a person editing the file. A decision links to nothing but the decision it supersedes, and a work item has no field naming a decision. Graded tested. So "added after approval without a decision" cannot be worked out from the records as they are.
- The MCP server has three tools (`ledger_get`, `ledger_query`, `ledger_propose`) and no check tool. Agents see check problems through the resource `ledger://context`, which is `contextBrief` (`context.ts`). Graded tested.
- The Today view of `brain app` does not show check problems; Activity and the record view do (`packages/app/public/app.js`). Graded tested.
- The outline numbers its gates differently from the code (the outline's gate 3 is scope lock; the code's G3 is the WIP cap). Graded tested. So the new checks get names, not G numbers.

## How it works

1. A second function, `checkWarnings(ledger, today)`, runs three date checks and returns issues marked `level: 'warning'`. `checkLedger` is untouched and still returns only problems.
2. `brain check` prints problems, then warnings. It exits 1 on a problem as it does today, and 0 when there are only warnings, unless `--strict` is given.
3. The same warnings appear under "Needs attention" in `brain context` (and so in `ledger://context`) and in a "Needs a look" section on Today in `brain app`.
4. A person clears a warning by doing the thing it asks: confirm the fact or page (`brain verify`), hold the project review and set the next date or stop the project, or link the added step to an accepted decision or stop it.

## Decisions this spec makes

- **Severity.** Warnings are a separate list, not a flag threaded through the gates. Nothing that writes (`gateChange`, `approveProposal`, `closeRecord`, the learning loop) ever calls `checkWarnings`, so a warning cannot refuse a write or an approve. This is the smallest change that cannot break an existing ledger on day one.
- **Freshness is counted from the last confirmation.** A fact gets an optional `verified` date. The last confirmation is the later of `verified` and `updated`. Not `source_date`: a study from 2009 is not stale because it is old.
- **What a doc is.** A doc is an active surface record. The check reads records only and never opens the page. The guides in `docs/guide` keep their own `last_reviewed` rule in `scripts/check-docs.mjs`, which this spec does not change or repeat. Other record types are not swept: work items, goals and misses have their own dates.
- **Clearing the exit clock is an edit, not a decision record.** The warning goes when `review_date` is today or later, or the project is done or stopped. Requiring a decision to move the date would need the check to know the old date, which plain files do not hold; git history and the pull request review already show who moved it. The message tells the person what a review is for.
- **The approval date is one optional field.** A spec gets `approved_on`, written by the person who approves it. With no `approved_on` the scope check does not guess from `updated`: it says once per project that it cannot check.
- **A step names its decision.** A work item gets an optional `scope_decision` holding a DEC id. The link sits on the step because the check runs per step and one decision can cover many steps. Only an accepted decision counts, so an agent's proposed decision does not clear the warning.
- **Scope shrinks freely.** A stopped child is never flagged, and stopping an added step clears its warning. Nothing here stops a step from being created; the check reports growth, a person decides.

## Scope

In: `level` on `Issue` and three new issue names; `checkWarnings` and its three checks in a new module of the ledger library; six optional fields (below); `brain verify` accepting a fact id; `--strict` and warnings in `brain check` text and JSON; warnings in `contextBrief`; a `warnings` list in the workspace state and a section on Today; tests; one paragraph in the guide and `AGENTS.md` once built.

Out: refusing any write, approve, close or status move because of a warning; opening tasks for stale records (the outline's "confirm, update or retire task" is a later step); reading or scanning document files; changing `scripts/check-docs.mjs` or `build-docs.mjs`; the Doc Renderer and Duplicate Finder; freshness for goals, work items, decisions, specs, reviews or misses; a goal's `review_date`; budgets and the hard stop of outline gate 5; comparing a step's content with the spec's text; a new MCP tool; config keys for the day counts; notifications.

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id; a test builds a temporary ledger with today fixed at 2026-11-30 holding the three fixtures below and finds exactly these three warnings from `checkWarnings`, in `brain check`, in `brain check --json`, in `contextBrief` and in the workspace state, with `brain check` exiting 0 and `brain check --strict` exiting 1; and `node packages/cli/dist/bin.js check` exits 0 on `./ledger` and on `examples/demo/ledger` (warnings allowed).

| Fixture | Records | Expected warning |
|---|---|---|
| Overdue project review | `WI-0001`: kind project, status active, `review_date: 2026-11-20`, approved spec `SPEC-0001` | exit clock on WI-0001, 10 days overdue |
| Unapproved scope addition | `SPEC-0001`: status approved, `approved_on: 2026-11-10`. `WI-0002`: `parent: WI-0001`, created 2026-11-08 (not flagged). `WI-0003`: `parent: WI-0001`, created 2026-11-15, `scope_decision: DEC-0001`, and DEC-0001 is accepted (not flagged). `WI-0004`: `parent: WI-0001`, created 2026-11-15, no `scope_decision` | scope lock on WI-0004 |
| Expired product fact | `FACT-0001`: status current, `subject: price`, `updated: 2026-10-01`, no `verified`. `FACT-0002`: no `subject`, `updated: 2026-10-01` (60 days, not flagged) | freshness on FACT-0001, 60 days, limit 30 |

## Requirements

### Severity

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-250 | `Issue` gains an optional `level` whose only value is `'warning'`; an issue with no `level` is a problem, so every issue written today reads the same. `IssueGate` gains `fresh`, `clock` and `scope`, shown by `formatIssue` as `freshness`, `exit clock` and `scope lock`. They have no G number. | packages/ledger (store.ts, gates.ts) | type, formatIssue names |
| REQ-251 | `checkWarnings(ledger, today)` returns the warnings of REQ-254, REQ-255, REQ-257 and REQ-260, each with `level: 'warning'`, ordered freshness, exit clock, scope lock, then by record id. `today` is required. It writes nothing. `checkLedger` returns exactly what it returns now and never a warning. | packages/ledger (new module freshness.ts) | order, level set, checkLedger unchanged on the fixture ledger |
| REQ-252 | No write path reads warnings. With the three fixtures in place: `gateChange` returns nothing for an unrelated edit of each flagged record, `approveProposal` approves a clean change proposal for each flagged record, and `brain next`, `brain close` and `brain stop` behave as they do without the fixtures. The source of `operations.ts`, `proposals.ts`, `agenda.ts`, `learning.ts` and `project.ts` does not import `checkWarnings`. `metricsSnapshot` keeps counting problems only. | packages/ledger | approve not refused, gateChange quiet, no import |

### Freshness

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-253 | Optional fields, so every existing record stays valid. Fact: `subject` (one of `price`, `lead_time`, `product_spec`, `other`), `verified` (a date) and `fresh_days` (a whole number from 1 to 365). Surface: `fresh_days` (the same). `FIELD_ORDER` places them after `grade` and after `verified`. | packages/ledger (schemas.ts) | old records valid, bad values refused |
| REQ-254 | A fact with status `current` is past its freshness date when the days from its last confirmation (the later of `verified` and `updated`) to today are more than its limit. The limit is `fresh_days` when set, else 30 for subject `price`, `lead_time` or `product_spec`, else 90. A retired fact is never flagged. The warning names the subject, the last confirmation date, the days and the limit, and says how to clear it: `brain verify <id>` if it still holds, `brain change <id>` if it changed, or retire it. | packages/ledger | 30 and 90 defaults, override, boundary day, retired skipped |
| REQ-255 | A surface with status `active` is past its freshness date when the days from `verified` to today are more than its limit: `fresh_days` when set, else 30 when any fact it cites is current and has a 30 day subject, else 90. The check reads the record, never the page at `location`. A surface that already fails G6 still gets its own freshness warning when due. | packages/ledger | 90 default, 30 by cited subject, override |
| REQ-256 | `brain verify <id>` accepts a fact id. For a current fact it sets `verified` to today, appends a dated "Verified" section with the optional note, and leaves `updated` as it was, so no surface citing it goes out of sync (G6). It refuses a retired fact. For a surface it behaves as it does now. The MCP server gains no such tool. | packages/ledger (propagation.ts), packages/cli | verified set, updated unchanged, G6 still passes, retired refused |

### Exit clock

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-257 | A work item of kind `project` with status `ready`, `active` or `blocked` whose `review_date` is before today gets an exit clock warning: the review date, the whole days overdue, the project's `exit` text, and the way to clear it (hold the review, then set the next `review_date`, or close or stop the project). A project whose `review_date` is today is not flagged. Triage, proposed, done and stopped projects are not flagged. | packages/ledger | overdue days, today not flagged, status rules |
| REQ-258 | Nothing new is needed to clear it: the warning goes when `review_date` is today or later or the project is done or stopped. No decision record is required to move the date. | packages/ledger | cleared by a new date, by stop |

### Scope lock

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-259 | Optional fields. Spec: `approved_on` (a date), refused by the schema while status is `draft`. Work item: `scope_decision` (a DEC id), checked by the link check like `spec` and `goal`. `FIELD_ORDER` places them after `work_item` and after `spec`. Agents never set `approved_on`; a person writes it when approving the spec. | packages/ledger (schemas.ts, gates.ts) | old records valid, draft with approved_on refused, broken link reported |
| REQ-260 | For each project with status `ready`, `active` or `blocked` whose `spec` is approved and has `approved_on`: every work item whose `parent` is the project, whose status is not `stopped` and whose `created` is later than `approved_on` gets a scope lock warning, unless its `scope_decision` names a decision with status `accepted`. A child created on the approval day is not flagged. The warning names the project, the spec, the approval date and the child's `created` date; when `scope_decision` names a decision that is not accepted it says so; it says how to clear it (link an accepted decision, or stop the step). | packages/ledger | flagged, same day not flagged, accepted decision clears, proposed decision does not, stopped not flagged |
| REQ-261 | When such a project's spec is approved, has no `approved_on` and the project has at least one child that is not stopped, the project gets one scope lock warning: the check cannot run until a person writes `approved_on` on the spec. Children are not flagged one by one, and the spec's `updated` is never used as a stand-in. A project with no children gets nothing. | packages/ledger | one warning per project, none without children |

### Where it shows

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-262 | `brain check [--strict]` prints each problem as now, then each warning as `warning: ` followed by the `formatIssue` line, on standard error. With no problems it prints the OK line with the warning count added when there are any. It exits 1 when there is any problem; with only warnings it exits 0, or 1 when `--strict` is given. The command description says so. | packages/cli | text, exit 0, exit 1 with --strict, problems still exit 1 |
| REQ-263 | `brain check --json` prints `{ ok, records, issues, warnings }`. `issues` holds problems only, as now. `warnings` holds the warnings, each with `level: "warning"`. `ok` is true when `issues` is empty, or with `--strict` when both lists are empty. | packages/cli | json shape, ok with and without --strict |
| REQ-264 | `contextBrief` lists warnings under "Needs attention" after the check problems, at most 10 with a count of the rest, each line starting `warning:`. The "Nothing" line appears only when there are no warnings either. `ledger://context` and `/context.md` carry it because they are that text. The MCP tool list stays exactly `ledger_get`, `ledger_query` and `ledger_propose`. | packages/ledger (context.ts), packages/mcp-server | brief lines, tool list unchanged |
| REQ-265 | The workspace state gains `warnings`, a list of `{ id, gate, text }` built from `checkWarnings`; `issues` is unchanged. Today shows a section "Needs a look" with the warnings for records whose owner resolves to the person, each linking to its record, and one line counting warnings on other people's records; with none the section is absent. The record view shows a record's warnings under its problems. The word "Warning" is text, never color alone, and all record text is escaped (REQ-151). No button is added. | packages/app | state field, Today section, escaped, absent when empty |

### Words and proof

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-266 | `pnpm check:ledger` stays without `--strict`. `brain check` exits 0 on `./ledger` and on `examples/demo/ledger` with today's date. The guide and `AGENTS.md` describe the three checks and how to clear each only once built; the README status table and the landing page keep WI-0026 under Planned until the work item is done. No em dash or en dash in any file touched. | package.json, docs/guide, AGENTS.md, README, site | both ledgers exit 0, text present after build |
| REQ-267 | One test runs the done test end to end: the three fixtures, the three warnings in each of the five places, the two exit codes, and the two repository ledgers. | packages/cli/test | the three-fixture run |

## Notes for the build

- No new runtime dependency. `daysBetween` in `gates.ts` already does the day arithmetic.
- `formatIssue` treats any gate name starting with `G` as numbered. Keep the three new names lowercase.
- `checkWarnings` needs `today`; do not default it inside the library, so a test can never pass or fail by the calendar. The CLI and the app already pass `--today` or their own date.
- On 2026-11-30 the expected warnings in the repository are few: `./ledger` has one active project with an approved spec (WI-0001, review date 2026-12-04) and every fact is one or two days old; the demo has one active project (WI-0009, review date 2026-12-05). Both will start to warn as dates pass. That is the point, and it is why CI is not strict.
- Record text in a warning (`exit`, titles) is data. Print it with control characters removed, as `brain proposal` does.
- `brain verify` on a fact must write through the same `save` path as the surface branch but without touching `updated`. Add a test that G6 passes afterwards.

## Open questions for the owner

- Steps are often planned after a spec is approved (the demo's steps were created the day after). Under REQ-260 that plan needs one accepted decision naming it, or `approved_on` set after the plan is written. Is that the right cost, or should the lock date be a separate `scope_locked` date on the project, set when the step list is agreed?
- Should moving a `review_date` need an accepted decision after all (REQ-258 says no)? It would need a second link field and a rule for what counts as "moved".
- REQ-257 flags `ready`, `active` and `blocked` projects. Should it be `active` and `blocked` only, or should a goal's `review_date` be flagged too?
- `fresh_days` may lengthen the limit up to 365 days; the outline says an owner may only shorten it. Research facts that never change would otherwise warn every 90 days. Keep 365, or shorten only and add a subject that never expires?
- A guide in `docs/guide` with cites has both a surface record (`verified`, this spec) and `last_reviewed` (check-docs). Two clocks on one page. Leave it, or skip surfaces whose guide is already checked?
- Should the 30 and 90 day defaults be settable in `config.yaml`?
- Should `--strict` become the CI default once the ledger has run clean for a while?
- The outline's sweeper opens a task for each stale doc. This spec only warns. Is a later work item wanted for that?
