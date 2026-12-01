# Spec: the daily digest and the weekly review page (brain digest, brain review)

- Ledger: SPEC-0017, for work item WI-0025
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0017 is the authority on status)
- Updated: 2026-11-30
- Depends on: phase 1 (REQ-005 risk classes, REQ-030 the three MCP tools, REQ-033 no approve tool, the review record), SPEC-0004 (`brain metrics`, `metrics.jsonl`, gate G6), SPEC-0010 (the workspace and the context brief), SPEC-0011 (Step reports and Verifications), SPEC-0015 (the proposal inbox, draft), SPEC-0016 (`checkWarnings`, draft)
- Design source: the outside review of 2026-11-30, [docs/reviews/2026-11-30-neon.md](../reviews/2026-11-30-neon.md) (section 3, improvement 3), recorded as WI-0025 by SPEC-0014 (REQ-220); the design outline, [docs/design/outline.md](../design/outline.md) (section 2 row 6, section 7 "Operating rhythm", the Stall Detector in section 3)

At the owner's request the code was built on this spec on 2026-11-30 while it is still a draft. Building it does not approve it: the owner still reviews the spec and answers the open questions below.

## In order to

Give the team a daily page and a weekly page made from the ledger, so late work, stalled work, waiting proposals, overdue project reviews and low-risk items nobody else looked at come up on a fixed rhythm without anyone remembering to look. Agents and schedules prepare; people decide.

## What the research says

Read from the code on 2026-11-30. Graded tested unless said otherwise.

- A work item's only "last changed" date is `updated`, set by every write through the library (`applyStatus`, `saveRecord` in `operations.ts`). There is no per-field history. A project's own `updated` does not move when one of its steps moves.
- Closing writes `status: done` and `updated` and nothing else (`closeRecord`). It does not record who closed the item or on what day as a separate field, and it appends no section. Only a routine gets a `## Done <date>` section (`agenda.ts`), and only a project step can carry a `## Verification <date>` section with a `Verified by:` line (`project.ts`, `steps.ts`).
- A review record has `status` (only `held`), `date`, `attendees` and `closed` (`reviewSchema`). It has no successor field and no status for "prepared but not yet held". `ledger/reviews/` is empty in this repository and in the demo.
- `brain metrics --record` appends one JSON line to `metrics.jsonl` at the ledger root through `recordMetrics` (`propagation.ts`). It appends every time it is called and never looks at what is already there. `metricsHistory` reads the lines back. No `metrics.jsonl` exists yet in either ledger.
- `checkWarnings(ledger, today)` (`freshness.ts`) already returns stale facts and surfaces, projects past `review_date` and unapproved scope additions. `checkLedger` already returns surfaces out of sync as gate G6 issues. `metricsSnapshot` already works out WIP per person against the cap. `listProposals` and `listProposedInPlace` (`proposals.ts`) already list what waits for review. `repeatReport` (`learning.ts`) already finds repeated misses.
- The context brief (`contextBrief`) treats an item as late when it is live, not in triage and `due` is before today.
- The MCP server has exactly three tools (REQ-030) and adds read-only resources instead of tools (REQ-170 added two, REQ-148 one).
- `brain app` has no Digest or Review view. Today is one person's day and has a "Needs a look" section for date warnings (REQ-265).
- WI-0007 (status ready, child of WI-0002) is the Phase 1 "daily digest workflow": one run on a hosted scheduler with a budget, a hard stop and a Run record per run. There is no Run record type in the schema.

## How it works

1. A new library module builds one plain object, the digest, from a loaded ledger and a date. It calls the checks that already exist and adds two lists of its own: stalled and closed. It writes nothing.
2. `brain digest` prints that object as text or JSON. `ledger://digest` (MCP) and a Digest view in `brain app` show the same thing.
3. `brain review` builds the weekly view from the same module, writes one new review record with status `prepared` and a fixed agenda already filled in, and appends one line to `metrics.jsonl` unless this week already has one.
4. People hold the review. The person who ran it sets the record to `held`, fills in `attendees`, and records each decision as a DEC record with the commands that exist today. `brain review` changes no other record.

## Decisions this spec makes

- **Reuse, do not repeat.** The digest's late, out-of-sync, WIP, warning and proposal lists come from `checkLedger`, `checkWarnings`, `metricsSnapshot`, `listProposals` and `listProposedInPlace`. This spec adds no second rule for any of them.
- **Stalled means `updated` is 7 or more days before today.** `updated` is the only date the records hold. It applies to work items with status `active` or `blocked`. A project counts as moved when it or any of its steps moved. Routines are left out (they have their own due date) and so are `ready`, `proposed` and `triage` items (they wait in a queue; a late one shows under Late, a proposed one in the inbox).
- **A prepared review is not a held review.** The review type gains one status, `prepared`. `brain review` only ever writes `prepared`. A review that was generated and never held stays `prepared`, and the next digest says no review was held.
- **Owner and successor.** The review record's `owner` is the review owner. One optional field, `successor`, names the person who runs the review when the owner cannot. Both are people listed in `config.yaml`.
- **One review per calendar week.** A week runs Monday to Sunday. `brain review` refuses when a review record already has a `date` in the week of today. `--force` writes a second record with a new id; it never replaces or edits the first.
- **One metrics line per calendar week from `brain review`.** It skips the append when `metrics.jsonl` already has a snapshot dated in the week of today, and says so. `brain metrics --record` is unchanged and still appends every time.
- **The low-risk list is a best effort with its limits printed.** See "The low-risk list" below.
- **The digest never fails a build.** `brain digest` exits 0 whatever it finds. `brain check` stays the command that fails.
- **The sample schedule only reads.** It runs `brain digest` and keeps the output as a run artifact. Running `brain review` on a schedule would need a commit, so the sample does not do it.
- **WI-0007.** This spec delivers the content of the daily digest, the command and a sample schedule. It does not deliver what else WI-0007 names: the Run record per run, the budget and the hard stop. WI-0007 is not changed by this spec or its build. See "Overlap with WI-0007".

## Scope

In: one library module for the digest and the review page; one status and one optional field on the review type; `brain digest` and `brain review`; one MCP resource; one endpoint and one view in `brain app`; one sample schedule file under `examples/`; tests; one paragraph in the guide and in `AGENTS.md` once built.

Out: sending the digest anywhere (email, chat, issue, comment); committing or pushing from a schedule; any file under `.github/workflows`; a Run record type, budgets and the hard stop; `closed_by` or `closed_on` fields; setting a review to `held`; creating, accepting or proposing a decision; closing, stopping or changing any work item, goal, fact or surface; inquiry response times and customer conversation counts (the ledger does not hold them); connector health, spend and noise counts (later phases); a new MCP tool; a button in `brain app` that writes a review; config keys for the 7 day stall limit or the day of the week.

## The digest: sections in order

Each section prints its heading with a count and, when empty, one line saying so. Lists are ordered by record id unless said otherwise. Record text is data and is printed with control characters removed.

| # | Section | What it lists | Source |
|---|---|---|---|
| 1 | Proposals waiting | The count of proposal files plus work items proposed in place, the age in days of the oldest, then one line per entry (name, target, author, age) | `listProposals`, `listProposedInPlace` |
| 2 | Check problems | Every `checkLedger` issue except gate G6, as `formatIssue` prints it | `checkLedger` |
| 3 | Late | Live work items not in triage with `due` before today: id, title, owner, due date, days late; oldest due first | the rule in `contextBrief` |
| 4 | Stalled | Work items stalled 7 days or more (rule above): id, title, owner, status, `updated`, days since; longest first | new |
| 5 | Surfaces out of sync | Every gate G6 issue from `checkLedger` | `checkLedger` |
| 6 | Date warnings | Every warning from `checkWarnings`, in the order it returns them (freshness, exit clock, scope lock) | `checkWarnings` |
| 7 | Work in progress against the cap | One line per person with active work: active count, cap, and `over cap` when the count is above it | `metricsSnapshot().wip` |
| 8 | Closed | Work items and goals with status `done` or `stopped` and `updated` yesterday or today | new |
| 9 | Weekly review | One line: the date of the latest review with status `held`, or that none was held in the last 7 days, or that none was ever held; plus any review still `prepared` | review records |

## The review page: the fixed agenda

`brain review` writes `ledger/reviews/REV-<n>.md`. The window is the 7 days ending today (today and the 6 days before), or from `--since <date>` to today.

Front matter: `id` (next free), `type: review`, `title: "Weekly review, week of <Monday>"`, `owner`, `status: prepared`, `created` and `updated` (today), `date` (today), `attendees: []`, `closed` (the ids listed in agenda item 1), and `successor` when given.

Body: one line naming the window, the owner and the successor (or "Successor: not named. Name one."), then these headings, always all eleven, in this order, each filled from the ledger or saying "None.":

1. **Closed this week.** Work items and goals `done` or `stopped` with `updated` in the window.
2. **Late and stalled.** Digest sections 3 and 4.
3. **Project reviews and exits.** Exit clock warnings from `checkWarnings`, plus live projects whose `review_date` falls in the next 7 days, each with its `exit` text.
4. **Work in progress against caps.** Digest section 7.
5. **Stale facts and pages.** Freshness and scope lock warnings from `checkWarnings`, plus digest section 5.
6. **Low-risk items closed without a second person.** The list defined below, with its caveat line.
7. **Misses.** Miss records created in the window, open misses, and the repeat chains from `repeatReport`.
8. **Proposals and proposed rule changes.** Digest section 1, plus open misses that carry a `rule_change`.
9. **Not tracked yet.** Two fixed lines: inquiry response times and customer conversations against quota are on the outline's agenda and the ledger does not hold them yet.
10. **Decisions needed.** Left empty, with one fixed line: record each decision as a DEC record; this page records none.
11. **Numbers.** The metrics snapshot for today and the change against the latest earlier line in `metrics.jsonl`, when there is one.

## The low-risk list

The outline wants "low-class items closed without a second person" at every weekly review. The data allows part of it.

What the records hold: `risk_class`, `status`, `updated`, `owner`, `checker`, and for project steps a `## Verification` section with a verdict and a `Verified by:` line.

What the list is: work items with `risk_class: low`, status `done`, `updated` in the window, and no passing Verification in the body whose `Verified by:` text differs from the owner's handle. Each line shows id, title, owner and `checker`.

What is missing, printed as one caveat line under the heading:

- No record of who closed an item. `closeRecord` writes no name, and the tools have no sign-in, so a name would be a label and not proof.
- No close date. `updated` stands in for it, so a done item edited later shows again, and one closed before the window and untouched since never shows.
- `Verified by:` is free text written by whoever ran `brain step-verify`.

So the list means "low-risk items closed this week with no second check on record", and people at the review pick some to look at. Fields for who closed and when are an open question below, not part of this spec.

## Overlap with WI-0007

| Part of the daily digest | Where it lands |
|---|---|
| What the digest says and in what order | This spec (REQ-268 to REQ-274) |
| A command that prints it | This spec (REQ-272) |
| A sample schedule on the code host | This spec (REQ-285), as a sample only |
| A Run record for each run | WI-0007, not here |
| `max_cost_usd`, `max_wall_clock_minutes` and a hard stop | WI-0007, not here. `brain digest` calls no model and spends nothing |
| Connector health, spend, noise, orphan workspaces | Later phases; no data yet |

This spec does not link to, close, stop or edit WI-0007. When this spec is built, what is left of WI-0007 is the Run record and the budget. The owner decides whether to narrow WI-0007 to that, stop it, or keep it as written (open question 1).

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id; `node packages/cli/dist/bin.js digest` exits 0 on `./ledger` and on `examples/demo/ledger` and changes no file in either; and one test builds a temporary ledger with today fixed at 2026-11-30 (a Monday) and the fixtures below, then finds exactly the expected lines in `brain digest`, in `brain digest --json` and in the body of the review that `brain review` writes.

Fixture ledger: owners `ana` (cap 1) and `ben` (cap 3). Every work item is `kind: task` and `risk_class: standard` with the other person as checker unless said otherwise.

| Fixture | Records | Expected |
|---|---|---|
| Proposals | `proposals/WI-0001-1.md` with `updated: 2026-11-26`; `WI-0010` status `proposed`, created 2026-11-29 | Proposals waiting: 2, oldest 4 days |
| Late | `WI-0001` owner ana, active, `due: 2026-11-25`, `updated: 2026-11-28` | Late: WI-0001, 5 days. Not stalled |
| Stalled | `WI-0002` owner ana, active, `updated: 2026-11-23`. `WI-0003` owner ben, blocked, `updated: 2026-11-20`. `WI-0004` owner ben, ready, `updated: 2026-11-01`. `WI-0005` owner ben, active, `updated: 2026-11-24` | Stalled: WI-0003 (10 days), WI-0002 (7 days). WI-0004 and WI-0005 not listed |
| Stalled project | `WI-0006` owner ben, kind project, active, `updated: 2026-11-10`, `review_date: 2026-12-20`, with step `WI-0007` (`parent: WI-0006`, ready, `updated: 2026-11-27`) | WI-0006 not stalled |
| Over cap | ana has WI-0001 and WI-0002 active | Work in progress: ana 2 of 1, over cap; ben 2 of 3. Check problems: one G3 issue |
| Overdue review | `WI-0008` owner ben, kind project, blocked, `review_date: 2026-11-20`, `updated: 2026-11-29` | Date warnings: exit clock on WI-0008 |
| Closed | `WI-0009` owner ben, done, `updated: 2026-11-30`, `risk_class: low`. `WI-0011` owner ben, done, `updated: 2026-11-26`, `risk_class: low`, body with a passing Verification by `ana`. `WI-0012` owner ana, stopped, `updated: 2026-11-18` | Digest Closed: WI-0009. Review "Closed this week" and `closed`: WI-0009, WI-0011. Low-risk list: WI-0009 only |
| Reviews | none | Weekly review: none ever held |

Then, in the same test:

1. `brain digest --person ana` lists WI-0001 and WI-0002, ana's WIP row and the full proposals count, and no line for a record ben owns.
2. `brain review --as ana --successor ben` writes `reviews/REV-0001.md` with status `prepared`, all eleven headings in order, `closed: [WI-0009, WI-0011]`, and one line in `metrics.jsonl`. No other file in the ledger has changed (compare every file before and after).
3. `brain review --as ana` again exits 1, names REV-0001 and writes nothing.
4. `brain review --as ana --force` writes `REV-0002.md`, leaves `REV-0001.md` byte for byte the same, and `metrics.jsonl` still has one line.
5. With today moved to 2026-12-07, `brain review --as ana` writes a third review and a second metrics line, and `brain digest` reports a review still `prepared`.

The outcome in WI-0025 (four weekly reviews in a row, each under 30 minutes, real DEC records, one stalled item stopped or shrunk) is the work item's own test and needs four weeks of use. It is checked by a person after the build, not by CI.

## Requirements

### The digest

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-268 | `buildDigest(ledger, proposals, today, options?)` returns the nine sections of "The digest: sections in order" as one plain object. `today` is required. It is a pure function: it reads no file and writes nothing. Sections 1, 2, 5, 6 and 7 hold exactly what `listProposals` and `listProposedInPlace`, `checkLedger`, `checkWarnings` and `metricsSnapshot` return for the same ledger and date; the module contains no day limit or cap rule of its own for them. | packages/ledger (new module digest.ts) | each section equals its source on the fixture ledger |
| REQ-269 | Stalled: a work item is stalled when its status is `active` or `blocked`, its kind is not `routine`, and the days from its last change to today are 7 or more. The last change of a project is the latest `updated` of the project and of every work item whose `parent` is the project; for anything else it is its own `updated`. The limit is one exported constant, `STALL_DAYS = 7`. | packages/ledger (digest.ts) | 6 days no, 7 days yes; ready, proposed, triage, done, stopped and routine never; project with a recent step no |
| REQ-270 | Late: live work items not in triage with `due` before today, oldest due first. Closed: work items and goals with status `done` or `stopped` and `updated` equal to today or the day before. Weekly review line: the latest review with status `held` and its date; `overdue` is true when that date is more than 7 days before today or there is none; reviews with status `prepared` are listed by id. | packages/ledger (digest.ts) | boundaries on the fixture ledger |
| REQ-271 | `options.person` keeps only what belongs to one person: a record line when the record's owner resolves to that person (`resolveOwner`), an issue or warning when the record it names does, and that person's WIP row. Issues with no record id are kept. The proposals section is not filtered and is marked `allOwners: true`, because a proposal carries no owner of its own. | packages/ledger (digest.ts) | filter on the fixture ledger; a role owner resolves to its holder |
| REQ-272 | `brain digest [--person <handle>] [--json]` prints the digest for the ledger and date given by the global options. Text: a first line `Digest for <ledger> on <date>` (plus `for <handle>` when filtered), then the nine sections in order, each as `<Heading> (<count>)` and its lines, or one line saying it is empty. The first section is always Proposals waiting. `--person` with a handle not in `config.yaml` is a usage error (exit 2). It exits 0 whatever it finds, and 1 only when the ledger cannot be loaded. | packages/cli | text order, empty ledger, unknown handle, exit codes |
| REQ-273 | `brain digest --json` prints `{ date, person?, proposals: { count, oldestDays, allOwners, entries }, problems, late, stalled, outOfSync, warnings, wip, closed, review: { lastHeld?, overdue, prepared } }`. `problems`, `outOfSync` and `warnings` are `Issue` objects as `brain check --json` prints them. Adding a key later is allowed; renaming or removing one is a spec change. | packages/cli | keys and types |
| REQ-274 | `brain digest` writes nothing: no record, no `metrics.jsonl` line, no proposal, no archive entry. A test hashes every file under the ledger before and after a run, with and without `--json` and `--person`, and they match. The digest module imports no write function (`writeRecord`, `writeLedgerFile`, `recordMetrics`, `closeRecord`, `stopRecord`, `applyStatus`, `approveProposal`, `rejectProposal`). | packages/ledger, packages/cli | file hashes; source check |

### The review page

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-275 | The review type gains the status `prepared` (not terminal) beside `held`, and one optional field `successor`, a person's handle that must be listed in `config.yaml` and must differ from the owner. `brain new review` still defaults to `held`. Every review record valid today stays valid. `successor` is written after `attendees` in the field order. | packages/ledger (schemas.ts, gates.ts) | schema; a successor equal to the owner or not in config is a problem; old fixtures pass |
| REQ-276 | `reviewPage(ledger, proposals, history, today, { owner, successor?, since? })` returns the front matter and body described in "The review page: the fixed agenda". The body always has the eleven headings in that order, each with content or `None.`. It is a pure function. | packages/ledger (digest.ts) | headings and order on an empty ledger and on the fixture ledger |
| REQ-277 | `brain review [--as <handle>] [--successor <handle>] [--since <date>] [--force] [--json]` writes one new review record from `reviewPage` with status `prepared` and prints its id and path. The owner is `--as`, else `BRAIN_AS`, else the first owner in `config.yaml`, as `brain today` picks a person. The record goes through the same validation and gates as `brain new` (G1 applies). `--since` must be a date on or before today. | packages/cli, packages/ledger | record written and valid; `brain check` passes after |
| REQ-278 | One review per week. A week is Monday to Sunday. When any review record, of either status, has a `date` in the week of today, `brain review` exits 1, names that record and writes nothing, including no metrics line. With `--force` it writes a new record with the next free id. It never edits, replaces or deletes an existing review. | packages/cli, packages/ledger | refusal; `--force`; the first file is unchanged byte for byte |
| REQ-279 | After the record is written, `brain review` appends today's `metricsSnapshot` to `metrics.jsonl` through `recordMetrics`, unless `metricsHistory` already holds a snapshot whose `date` is in the week of today; then it appends nothing and prints which date it found. If writing the record fails, nothing is appended. `brain metrics --record` behaves as it does today. | packages/cli, packages/ledger | one line after two runs in a week; two lines across two weeks; a line from `brain metrics --record` earlier in the week is counted |
| REQ-280 | `brain review` changes no existing record. It creates no decision, sets no status on any work item, goal, spec, decision, fact, miss or surface, and never writes `held`, `accepted`, `approved`, `done` or `stopped` anywhere. A test compares every other file in the ledger before and after. Its source does not import `closeRecord`, `stopRecord`, `activateWorkItem`, `approveProposal`, `rejectProposal`, `acceptProposed`, `verifyRecord` or `changeFact`. | packages/cli, packages/ledger | file comparison; source check |
| REQ-281 | The low-risk list is exactly: work items with `risk_class: low`, status `done`, `updated` in the window, and no Verification section with verdict pass whose `Verified by:` text differs from the item's owner handle. Under the heading the page prints one fixed caveat line saying the ledger does not record who closed an item or when, so the list is items with no second check on record. | packages/ledger (digest.ts) | the fixture; the caveat text |
| REQ-282 | Agenda item 10 is always empty apart from its fixed line, and item 9 is always its two fixed lines. `brain review --json` prints `{ id, file, week, metrics: 'appended' or 'skipped', metricsDate? }`. | packages/ledger, packages/cli | text; JSON keys |

### Where it shows

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-283 | The MCP server exposes one new read-only resource, `ledger://digest`, returning the same text as `brain digest` with no person filter. The tool list stays exactly `ledger_get`, `ledger_query` and `ledger_propose` (REQ-030 stands). There is no tool, resource or prompt that writes a review or a metrics line; over MCP an agent can only read the digest. | packages/mcp-server | resource text equals the CLI text; tool list |
| REQ-284 | `brain app` serves `GET /api/digest` (optional `as=<handle>` for the person filter) with the JSON of REQ-273, and the sidebar gains one item, Digest, after Today. The view shows the nine sections in order with a switch between everyone and the signed-in person, links each id to its record view, and has no button that writes. Reviews, `prepared` or `held`, show in the record view and Activity as records do today; the label `prepared` reads "Prepared". Today is unchanged. Record text is escaped as the page does elsewhere. | packages/app | endpoint; view order; no write call in the view |
| REQ-285 | The repository gains `examples/schedule/digest.yml`, a sample scheduled workflow in the syntax the repository's own CI uses, and `examples/schedule/README.md` saying it is a sample to copy and that it is inactive where it sits. The sample has `permissions: contents: read` and nothing more, a `schedule` trigger and a manual trigger, and steps that check out, install, build, run `brain digest` into a file, print it and upload it as a run artifact. It contains no step that commits, pushes, opens or comments on an issue or pull request, sends mail or calls a webhook, and it references no secret. Nothing is added under `.github/workflows`. | examples/schedule | a test reads the file: permissions, no `git push`, `git commit`, `secrets.`, `issues:`, `pull-requests:`, `curl` or `mail`; no new file under `.github/workflows` |

### Words and proof

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-286 | The guide and `AGENTS.md` each gain one short paragraph once this is built: what the two commands do, that `brain digest` only reads, that `brain review` prepares a page and a person holds the review, and that an agent never sets a review to `held`. Until then no doc describes either command as built. | docs/guide, AGENTS.md | check-docs passes; site test for the wording |
| REQ-287 | The done test fixture ledger and its five steps run as one test, with today fixed. No test depends on the real date. | packages/cli (test) | the done test |

## Notes for the build

- No new runtime dependency. `daysBetween` (`gates.ts`) and `addDays` (`agenda.ts`) do the date arithmetic; the Monday of a week is `addDays(date, -((weekday + 6) % 7))`.
- `listProposals` is async and reads the proposals folder, so the CLI, the app and the MCP server each load the proposals and pass them in; the digest module stays pure.
- `metricsSnapshot` only has a WIP row for people with active work. That is enough for the digest.
- `prepared` must not be added to `TERMINAL_STATUSES`: a prepared review is live, so gate G5 (no orphans) covers its owner.
- Print record text with control characters removed (`stripControl`), as `brain proposal` does.
- The sample workflow can call `node packages/cli/dist/bin.js digest` after `pnpm build`, the way CI does, so it needs no published package.

## Open questions for the owner

1. WI-0007: once this is built, narrow it to "a Run record and a budget for the scheduled digest", stop it, or keep it as written? This spec leaves it untouched.
2. Stalled covers `active` and `blocked` only. Should `ready` items count after 7 days as well? On 2026-11-30 this ledger has many ready items that would all be listed.
3. Is 7 days "7 or more" (this spec) or "more than 7"? With a weekly review, 7 or more lists an item last touched at the previous review.
4. Should closing record who closed and when (`closed_by`, `closed_on`, or a `## Done` section)? Without it the low-risk list is the best effort described above. It would be a separate work item.
5. Who may run `brain review`: only a person, or also an agent with a shell when a person asks? It writes one `prepared` record and one metrics line and nothing else, but `AGENTS.md` says agents only read and propose.
6. Should a scheduled job run `brain review`? It would need write access to commit the record, which the sample avoids on purpose.
7. Is Monday to Sunday the right week, and should the review day be a setting?
8. Should the digest's Closed section cover yesterday and today (this spec) or everything since the last digest run? The second needs a stored last-run date, which is the Run record of WI-0007.
9. With `--person`, the proposals count is not filtered. Should a proposal be matched to the owner of the record it targets?
10. Is a Digest item in the sidebar wanted, or should the digest sit on Today under "Needs a look"?
