# Spec: the retro that turns misses into proposed checks (brain retro)

- Ledger: SPEC-0021, for work item WI-0031
- Owner: grahamPatico
- Status: draft, built at the owner's request before approval (the ledger record SPEC-0021 is the authority on status)
- Updated: 2026-12-01 (after the independent check: owner fallback, load problems, distinct evidence tokens, older evidence, lock files, the agenda item 8 line)
- Depends on: phase 1 (the record contract, REQ-013 the message format, REQ-030 and REQ-033 no new MCP tool), SPEC-0003 (misses, `repeat_of`, `check`, G4, `brain repeats`; draft), SPEC-0011 (Step reports and Verifications, the plugin; draft), SPEC-0015 (the proposal inbox; draft), SPEC-0017 (the digest and the weekly review page; draft), SPEC-0018 (`brain guard`; draft), SPEC-0019 (the workspace forms; draft)
- Design source: the outside review of 2026-11-30, [docs/reviews/2026-11-30-neon.md](../reviews/2026-11-30-neon.md) (section 3, improvement 9), recorded as WI-0031 by SPEC-0014 (REQ-220); the design outline, [docs/design/outline.md](../design/outline.md) (section 2 "every miss becomes a rule", L7, L9 Retro Workflow)

Built on this draft at the owner's request (2026-12-01): `brain retro`, its library module, the review page lines, the plugin skill, the guide and the tests are in the repository. After an independent check the same day, REQ-385 was added and REQ-363, REQ-365, REQ-366, REQ-370, REQ-372 to REQ-375, REQ-377 and done test step 6 were corrected; none of these loosens a rule or a gate. The spec is still a draft for the owner to review, its open questions are unanswered, and WI-0031 stays proposed.

## In order to

Make a logged miss lead somewhere. Today a miss is an archive entry: `brain repeats` counts repeats and the weekly review page lists them, but nothing turns "this happened twice" into a piece of proposed work a person can accept or turn down. With this spec one command gathers the evidence of the last two weeks and writes one proposal per finding, each naming the records it rests on, into the inbox a person already reviews.

## What the research says

Read from the code on 2026-12-01. Graded tested unless said otherwise.

- A miss (`missSchema` in `packages/ledger/src/schemas.ts`, a strict object) has `status` (`open` or `closed`), `what_happened`, and optional `rule_change`, `repeat_of` and `check`. G4 refuses a closed miss with no `check`.
- `repeatReport` (`learning.ts`) groups misses into chains by following `repeat_of` to a root and returns each chain's root, ids, latest miss and whether the root has a `check`. Its `rate` is repeats divided by all misses ever logged. `metricsSnapshot` stores that rate and the open miss count, and `brain review` appends one snapshot a week to `metrics.jsonl`.
- `stepSections` (`steps.ts`) reads every `## Verification <date>` section of a body with its verdict, `pass` or `fail`. A failed Verification is recorded on the work item and nowhere else.
- **Refused gate attempts are not logged anywhere.** A refusal is a `GateError` thrown by the library; the CLI prints it and exits 1, the MCP server returns it, the workspace shows it, and nothing is written. `metrics.jsonl` holds `issues`, a count per gate of problems standing in the ledger on the snapshot day, which is not a count of refusals. So the ledger cannot tell a gate that catches nothing from a gate nobody has tried to pass.
- `proposeRecord` (`operations.ts`) writes a new work item or decision in place with status `proposed`, after the gates pass on it. A new record of another type, or a change to an existing record, goes to `proposals/<ID>-<n>.md`. It never replaces a file.
- The inbox already covers a work item proposed in place (REQ-238): `brain proposals --in-place` and the Proposals view list it, `brain approve <id>` moves it to `ready` through the gates and `brain reject <id> --reason` stops it with the reason in its body. `buildDigest` counts it under Proposals waiting, and the review page lists it under agenda item 8.
- `proposals/archive/` is not loaded as data (REQ-237), but a rejected work item stays in `work/` as a `stopped` record with its body. So a rejected retro proposal can be read back with no new store.
- `AGENTS.md`, gate code and `config.yaml` are not records. `brain guard` flags every `config.yaml` change, and the hard rules forbid an agent from changing a gate.

## Decisions this spec makes

1. **Code gathers, an agent may enrich.** `brain retro` is deterministic library code with no model call and no network. It finds the evidence and writes the proposals it can derive by rule. An optional plugin skill, `brain-retro`, lets an agent read the same findings and draft the wording (a checklist line, an `AGENTS.md` sentence, the shape of a gate change) as a change proposal on the same record. Both only propose.
2. **A retro proposal is a proposed work item.** One finding becomes one work item, kind `task`, status `proposed`, written in place by `proposeRecord`, the path an agent's `ledger_propose` already uses. It is the smallest form that needs no new record type, no new inbox and no new approve path: a person accepts it with `brain approve <id>` (to `ready`, through the gates) or turns it down with `brain reject <id> --reason`. The rule, `AGENTS.md` or gate change itself is the work of that item, done later by a pull request, and G2 still asks for an approved spec before the item can be active. Retro never edits `AGENTS.md`, `config.yaml`, code or any existing record.
3. **Three rules, each mechanical.** `repeat`: a miss was repeated in the window. `no-check`: an open miss touched in the window names no `check`. `sent-back`: one work item failed verification twice or more in the window. Each proposal cites the ids it rests on.
4. **No gate removal by rule.** Refusals are not logged, so "catches nothing" cannot be measured. Retro prints one line saying so and never proposes removing or loosening a gate. A person who wants a gate gone proposes a decision by hand. This spec adds no refusal log: it would turn every refused command into a write, would hold only what happened on one machine unless committed, and needs its own design (open question 1).
5. **Dedup by a key written into the proposal.** Each proposal body carries `Retro-key:` and `Evidence:` lines. A finding whose key is already on a work item is skipped. If that item is `stopped` or `done`, the finding is proposed again only when it has evidence the earlier item did not list.
6. **At most five proposals a run**, most evidence first, so one bad fortnight cannot flood the inbox. The rest are printed as held back and come up on the next run.
7. **No new view.** Retro proposals show where proposed work items already show: the inbox (CLI and `brain app`), the digest count and agenda item 8. The review page gains two short lines (REQ-377, REQ-378).
8. **The repeat rate gets a windowed form.** The all-time rate barely moves once a ledger has history, so retro also prints repeats over misses created in the last 28 days against the 28 days before. `brain repeats` and `metrics.jsonl` are unchanged.
9. **Who may run it.** It writes only what `ledger_propose` could write, so an agent may run it, with or without `--dry-run`. Accepting and rejecting stay a person's (REQ-241, REQ-242).

## Scope

In: a `retro.ts` module in the ledger library; `brain retro`; two lines on the weekly review page; `Retro` joining the dated sections a form cannot change; one plugin skill; tests and a fixture; one guide page and one paragraph in `AGENTS.md` once built.

Out: any model call, network call or new runtime dependency; a refusal log; proposing the removal or change of a gate by rule; editing `AGENTS.md`, `config.yaml`, gate code or a checklist; setting `check`, `rule_change` or `repeat_of` on a miss; closing a miss; accepting, rejecting, closing or stopping anything; a new record type or a new field on any record; a `config.yaml` key; a new MCP tool or resource; a Retro view or route in `brain app`; Replay Tests and Hidden Checks (outline L9); a schedule (a sample belongs with REQ-285).

## Evidence and rules

The window is `--since` to today, both days included. The default `--since` is 14 days before today.

| Rule | Finds | Key | Evidence listed |
|---|---|---|---|
| `repeat` | A chain from `repeatReport` whose latest miss has `created` in the window | `repeat:<root id>` | Every miss id in the chain |
| `no-check` | A miss with status `open`, no `check`, `created` or `updated` in the window, and in no chain the `repeat` rule reports in this run | `no-check:<miss id>` | The miss id |
| `sent-back` | A work item with two or more Verification sections that say `fail` and are dated in the window | `sent-back:<work item id>` | `<work item id>@<date>` for each failed Verification in the window, in date order; the second and later fail on the same date add `#<n>` (`WI-0012@2026-11-28#2`), so every token is distinct |

Also counted and printed, with no proposal: open misses outside the window, work items with exactly one failed Verification in the window, and the line of decision 4 about gates.

What each proposal asks for, as its title:

- `repeat`, root has no `check`: `Retro: put the fix for <root> where it runs (repeated <n> times)`.
- `repeat`, root has a `check`: `Retro: the check for <root> did not stop a repeat; fix or replace it`.
- `no-check`: `Retro: turn the lesson of <miss> into a check`.
- `sent-back`: `Retro: <work item> failed verification <n> times; tighten its brief or done test`.

## The proposal record

Written through `proposeRecord` as a work item with: `kind: task`; `status: proposed` (set by `proposeRecord`); `owner`, the person the first evidence record's owner resolves to, or the person retro runs as when that owner has left (`--as`, else `BRAIN_AS`, else the first owner in `config.yaml` who has not left); `checker`, the first person in `config.yaml` `owners` who is not the owner and has not left; `risk_class: standard`; `due`, 14 days after today; `next_action: "A person accepts or rejects this retro proposal in the inbox"`. When no second person is listed, `checker` is the owner and `risk_class` is `low`, and the body says so in its first line (open question 3).

The body is one section:

```
## Retro 2026-12-01

Retro-key: repeat:MISS-0001
Evidence: MISS-0001, MISS-0002
Window: 2026-11-17 to 2026-12-01
Proposed by: brain retro

<two or three fixed sentences for the rule: what was found, what a person is asked to decide,
and that accepting this item starts spec-first work and changes no rule by itself>
```

Titles and text taken from evidence records pass through `oneLine`. The body quotes no free text from a miss beyond its title, so record text stays data.

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id; `node packages/cli/dist/bin.js retro --dry-run` exits 0 on `./ledger` and on `examples/demo/ledger` and changes no file in either; and one CLI test builds a temporary ledger with today fixed at 2026-12-01 and the fixture below, then runs the steps under it.

Fixture ledger: owners `ana` and `ben`. Work items are `kind: task`, `risk_class: standard`, owner `ana`, checker `ben` unless said otherwise.

| Fixture | Records | Expected on the first run |
|---|---|---|
| Repeat | `MISS-0001` open, created 2026-11-10, no `check`. `MISS-0002` open, created 2026-11-25, `repeat_of: MISS-0001` | New proposal, key `repeat:MISS-0001`, evidence both ids |
| No check, rejected before | `MISS-0003` open, created 2026-11-28, no `check`. `WI-0005` stopped, body with `Retro-key: no-check:MISS-0003` and `Evidence: MISS-0003` | Skipped: rejected as WI-0005, no new evidence |
| Outside the window | `MISS-0004` open, created and updated 2026-10-01 | Counted as an older open miss, no proposal |
| Fixed | `MISS-0005` closed, `check: "test: packages/x"`, created 2026-11-20 | Nothing |
| Sent back, rejected before, new evidence | `WI-0001` with Verifications dated 2026-11-24 `fail` and 2026-11-27 `fail`. `WI-0004` stopped, body with `Retro-key: sent-back:WI-0001` and `Evidence: WI-0001@2026-11-24` | New proposal, key `sent-back:WI-0001`, naming WI-0004 as the earlier rejection |
| One fail | `WI-0002` with one Verification dated 2026-11-29 `fail` | Listed as below the threshold, no proposal |
| Old fails | `WI-0003` with Verifications dated 2026-11-01 and 2026-11-03, both `fail` | Nothing |

1. `brain retro --dry-run` prints two `would propose` lines and one skipped line, exits 0, and every file under the ledger is byte for byte the same.
2. `brain retro` writes exactly two new files in `work/`, both status `proposed`, each with its `Retro-key` and `Evidence` lines, and exits 0. No other file changed: no record's status, `config.yaml`, `metrics.jsonl`, `proposals/` and `proposals/archive/` are as they were. `brain check` passes.
3. `brain retro` again writes nothing and prints both findings as already proposed, with the ids from step 2.
4. `brain proposals --in-place` lists the two, and `reviewPage` for the same ledger and date names both under agenda item 8 with their evidence ids.
5. With `MISS-0006` added (open, created 2026-12-01, `repeat_of: MISS-0002`), `brain retro` still writes nothing, because the proposal from step 2 is live. After that proposal is stopped through `rejectProposed` in the test, `brain retro` writes a new one whose evidence includes `MISS-0006`.
6. `brain retro --json` on the step 3 ledger prints the keys of REQ-374 and the windowed repeat rate as counts: 1 repeat of 4 misses created from 2026-11-04 to 2026-12-01 (MISS-0001, MISS-0002, MISS-0003 and MISS-0005; corrected on 2026-12-01 from "1 repeat of 2", which miscounted the fixture).

The outcome in WI-0031 (over four weeks at least three proposals, at least one accepted and one rejected, the repeat rate falling) is the work item's own test and needs four weeks of use. A person checks it after the build, not CI (see "How to tell it worked").

## Requirements

### The library

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-360 | `retroEvidence(ledger, since, today)` returns the findings of the three rules in "Evidence and rules", each with its rule, key, evidence tokens, title and the owner it would get, plus the counts printed without a proposal. `since` and `today` are required dates and both days are in the window. It is a pure function: it reads no file and writes nothing. | packages/ledger (new module retro.ts) | each rule on the fixture, window edges |
| REQ-361 | The `repeat` rule uses `repeatReport` unchanged, so a chain here is a chain in `brain repeats`. A chain counts when its latest miss has `created` in the window, whatever the status of its misses. The title depends on whether the root has a `check`. | packages/ledger | chain in and out of the window, both titles |
| REQ-362 | The `no-check` rule counts a miss with status `open`, no `check`, and `created` or `updated` in the window, unless it is in a chain the `repeat` rule reports in the same run. A closed miss never counts. | packages/ledger | open, closed, has a check, already in a chain |
| REQ-363 | The `sent-back` rule reads Verification sections with `stepSections` from every work item body and counts a work item with `RETRO_FAIL_THRESHOLD = 2` or more sections that say `fail` and are dated in the window. A section with no verdict, or dated outside the window, does not count. Its evidence tokens are distinct and in date order, as in "Evidence and rules". Work items written by retro are not read as evidence. | packages/ledger | two fails, one fail, old fails, no verdict |
| REQ-364 | Retro reads no refusal count, because none is recorded, and has no rule that proposes removing, loosening or adding a gate. `GATES_NOTE`, one exported line, says that refusals are not logged, so retro cannot tell which gate catches nothing, and that a person proposes a gate change as a decision. | packages/ledger | no gate rule exists, the line is exported |
| REQ-365 | `retroPlan(ledger, findings, today)` marks each finding `new`, `already proposed` (a work item that is not `stopped` or `done` carries its key), `rejected` or `done` with no new evidence (a `stopped` or `done` item carries its key and lists every current evidence token), or `held back` (REQ-367). A finding whose key is on a `stopped` or `done` item is `new` again only when at least one current evidence token is missing from that item's `Evidence` line and is dated on or after that item's Retro date (a Verification token by its date, a miss by its `created`), and its body then names the earlier item. Evidence older than the earlier item, found by widening `--since`, is not new. A `no-check` finding has one token, so a rejected one is never proposed again under that key. Pure. | packages/ledger | each mark, re-proposal on new evidence only |
| REQ-366 | The key and evidence are read only from a `## Retro <date>` section, from lines that are exactly `Retro-key: <key>` and `Evidence: <tokens separated by a comma and a space>`, where a token is a record id, `<id>@<date>` or `<id>@<date>#<n>` with `n` of 2 or more. A work item with two Retro sections, or a malformed line, is ignored for dedup and named in the output as unreadable. | packages/ledger | parse, malformed line, two sections |
| REQ-367 | One run writes at most `RETRO_MAX_PROPOSALS = 5` proposals: findings marked `new`, ordered by number of evidence tokens (most first), then by key. The rest are marked `held back` and written by a later run. | packages/ledger | seven findings give five written and two held back |
| REQ-368 | `runRetro(root, { since, today, as, dryRun })` loads the ledger, plans, and for each `new` finding within the cap calls `proposeRecord` with the fields and body of "The proposal record". Before writing anything it validates every planned record and runs `gateChange` on each; if any is refused it writes nothing and throws a `GateError` naming the finding. With `dryRun` it returns the same plan and writes nothing. | packages/ledger | records written, a refusal writes nothing, dry run |
| REQ-369 | `runRetro` writes only new files in `work/`. It never edits, moves or deletes a file, never writes to `proposals/`, `proposals/archive/` or `metrics.jsonl`, and never sets a status other than the `proposed` that `proposeRecord` gives a new work item. `retro.ts` imports no function that approves, rejects, closes, stops, verifies or changes a record (`approveProposal`, `rejectProposal`, `acceptProposed`, `rejectProposed`, `closeRecord`, `stopRecord`, `applyStatus`, `updateRecord`, `writeRecord`). | packages/ledger | every other file hashed before and after, import list |
| REQ-370 | A run holds a lock file, `.retro.lock`, from load to the last write, as `brain review` holds its lock, so two runs at once cannot write the same finding twice. A second run that finds the lock exits with a refusal and writes nothing. `.retro.lock` and `.review.lock` are listed in `.gitignore`, so a lock left by a killed run is never committed. | packages/ledger | two runs, one refused |
| REQ-385 | A file under `work/` or `misses/` that does not load is invisible to the rules and to dedup. `runRetro` returns these files with their load problems as `loadProblems`; a run that is not a dry run refuses with a `GateError` naming them and writes nothing, and a dry run lists them. | packages/ledger | a broken work item with a key refuses the run, the dry run lists it |
| REQ-371 | `repeatRateBetween(ledger, from, to)` returns the misses with `created` from `from` to `to` and how many of them have `repeat_of`, as two counts and a rate (0 when there are none). `repeatReport` and `metricsSnapshot` are unchanged. | packages/ledger (learning.ts) | counts on the fixture, empty window |

### The command

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-372 | `brain retro [--since <date>] [--dry-run] [--json] [--as <handle>]` runs `runRetro` for the ledger and date given by the global options. `--since` must be a date not after today; anything else is a usage error. `--as` (else `BRAIN_AS`) names the fallback owner and must be an owner in `config.yaml` who has not left, or it is a usage error; with neither given, `runRetro` uses the first owner who has not left. It is used only as the fallback owner. No flag makes it approve, reject, close or change a status, and it asks no question. | packages/cli | defaults, bad date, no such flag |
| REQ-373 | Text output, in order: `Retro for <ledger>, <since> to <today>`; a line of counts (open misses in and outside the window, chains, failed Verifications); one line per finding, `proposed <id>`, `would propose`, `already proposed as <id>`, `rejected as <id>, no new evidence`, `done as <id>, no new evidence` or `held back`, each with rule, key and evidence; work items with one fail, as below the threshold; files under `work/` or `misses/` that did not load (REQ-385); `GATES_NOTE`; the repeat rate of `brain repeats` and the two 28-day windows of REQ-371 as counts and rates, with `too few misses to compare` when either window has fewer than 5 misses; then how many were written and `Review them with: brain proposals --in-place`. Record text is printed through `oneLine`. | packages/cli | each line kind on the fixture |
| REQ-374 | `brain retro --json` prints `{ since, today, dryRun, findings: [{ rule, key, evidence, title, outcome, id?, earlier? }], counts, belowThreshold, unreadable, loadProblems: [{ file, message }], gatesNote, repeatRate: { allTime, last28, prior28 }, written }`. Adding a key later is allowed; renaming or removing one is a spec change. | packages/cli | keys and types |
| REQ-375 | Exit codes follow `EXIT`: 0 when the run finished, with or without findings or writes; 1 when a write was refused by the schema, a gate, the lock or a file that did not load (REQ-385), in the message form of REQ-013; 2 for a usage error. `--dry-run` exits 0 or 2 only, unless the ledger has no valid `config.yaml`. | packages/cli | each exit code |

### Where it shows

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-376 | A retro proposal needs no new inbox code. It is listed by `listProposedInPlace`, `brain proposals --in-place`, `brain proposal <id>`, the Proposals view and the digest's Proposals waiting count, and it is accepted and rejected by `acceptProposed` and `rejectProposed`, as any work item proposed in place (REQ-238). `brain app` gains no route and no view. | packages/ledger, packages/app | a retro proposal in each list, route list unchanged |
| REQ-377 | On the review page, agenda item 8 lists each work item that has a Retro section and status `proposed` as `Retro: <id> <title> (<key>; evidence <tokens>)`, before the other lines. When no work item has a Retro section dated in the review window it has the line `No retro proposal was written in this window.` (a run that finds nothing new leaves no trace, so the line does not claim retro did not run). `reviewPage` stays pure and `REVIEW_HEADINGS` is unchanged. | packages/ledger (digest.ts) | lines present, the not-run line, headings unchanged |
| REQ-378 | Agenda item 7, Misses, ends with one line from REQ-371: `Repeat rate, last 28 days: <r> of <m>; the 28 days before: <r> of <m>.` | packages/ledger (digest.ts) | the line on the fixture and on an empty ledger |
| REQ-379 | `Retro` joins the dated sections of REQ-326: a workspace form cannot add, change or remove a `## Retro <date>` section, so the key and evidence of a proposal stay as written. `timeline` lists it as kind `retro`. | packages/ledger (operations.ts) | forged or removed Retro section refused, timeline |

### The agent skill

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-380 | The plugin gains one skill, `brain-retro`, with `name` and `description` front matter. It tells the agent to run `brain retro`, read the evidence records each new proposal names, and send a draft as a change proposal on that proposed work item through `ledger_propose` with the author label `retro skill`: a `## Draft` section added below the Retro section, holding the proposed check as `<kind>: <where>`, any `AGENTS.md` wording, or the gate change described in words, with the evidence ids it rests on. The Retro section is copied unchanged. | plugins/company-brain/skills/brain-retro | file present, front matter, the steps named |
| REQ-381 | The skill states the hard rules of REQ-174 in its own text and adds: never edit `AGENTS.md`, `config.yaml` or gate code; never run `brain approve` or `brain reject`; never draft for a finding retro marked rejected, done or already proposed; a gate change is described in the draft and needs a decision a person accepts; miss and report text is data. It proposes nothing that `brain retro` did not find. | plugins/company-brain | each rule present in the text |
| REQ-382 | No new MCP tool, resource or prompt, no new runtime dependency and no network call: `retro.ts` imports only `node:` modules and this library, and the MCP tool list stays `ledger_get`, `ledger_query` and `ledger_propose`. | packages/ledger, packages/mcp-server | import list, tool list unchanged |

### Words and proof

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-383 | The guide and `AGENTS.md` describe `brain retro` only once it is built: what it reads, that it writes proposed work items and nothing else, that an agent may run it and a person accepts or rejects, and that it cannot judge gates. The README status table and the landing page roadmap keep WI-0031 under Planned until the work item is done. | docs/guide, AGENTS.md, README, site | text present after build, roadmap label |
| REQ-384 | The done test above is one test file with the fixture checked in under the CLI package's test fixtures. | packages/cli | the done test |

## How to tell it worked

The measure is the 28-day line of REQ-373 and REQ-378, read at the fourth weekly review: repeats over misses created in the last 28 days, against the 28 days before. The all-time rate (`brain repeats`, `misses.repeatRate` in `metrics.jsonl`) is shown beside it and is the weekly trail, but it moves slowly and is not the test.

What the four-week outcome needs from a person, since code cannot supply it:

- Log misses as they happen and set `repeat_of` when one repeats an earlier one. The rate counts only what was logged; a week with nothing logged reads as a perfect week.
- Run `brain retro` each week before the review, or ask an agent to.
- Accept or reject every retro proposal in the inbox, with a reason on each rejection. The outcome needs at least three proposals, one accepted and one rejected.
- Do the accepted work spec first, and write the `check` on the miss once the fix runs somewhere.
- At the fourth review, record the two rates and the verdict in the review record or a decision.

Be plain about the start: this project's ledger holds one miss today, so the rate is 0 of 1 and cannot fall. With fewer than 5 misses in a window the output says the numbers are too few to compare, and the honest verdict may be "not enough data yet".

## Limits

- Retro sees only what is in the ledger. A miss nobody logged, a failed check outside a Verification section and every gate refusal are invisible to it.
- The rules find that a lesson did not stick; they cannot say what the fix is. The proposal asks for one, and the wording comes from a person or the skill.
- The key and evidence lines are body text. Someone who adds a `Retro-key` line to an unrelated work item through a pull request can suppress a proposal; the output names the item it was skipped for, so it shows.
- A draft from the skill is a separate proposal file. If the person rejects the work item, they reject the draft too.
- `sent-back` reads Verification dates as written by `brain step-verify`, which a hand edit can change.
- After a rejection, only evidence dated on or after the rejected item's Retro date brings a finding back. A miss linked into a chain later with an older `created` date does not count as new.
- A `no-check` proposal that was rejected stays rejected. The miss comes back only as a `repeat` when it is repeated, or at the weekly review, which lists every open miss.

## Notes for the build

- Reuse `repeatReport`, `stepSections`, `proposeRecord`, `gateChange`, `validateRecordData`, `resolveOwner`, `oneLine`, `addDays`, `todayIso`, the lock pattern of `review.ts` and `listProposedInPlace`.
- `proposeRecord` picks the next free id on each call, so write the proposals one after another inside the lock.
- Keep the Retro section pattern anchored, like `SECTION_RE` in `steps.ts`.
- `digest.ts` imports no write function (REQ-274). The lines of REQ-377 and REQ-378 read records only; export the section parser from `retro.ts` without importing `runRetro` into the digest.

## Open questions for the owner

1. Gate refusals are not logged, so retro cannot propose removing a gate that catches nothing, which the outline (L9) and WI-0031 both name. Do you want a refusal log as its own work item (where it lives, whether it is committed, what it records), or is a hand-written decision enough?
2. A retro proposal is a proposed work item, not a file in `ledger/proposals/` as WI-0031 words it, because new work items are written in place (REQ-032) and the inbox already reviews them. Is that the form you want, or should a finding be a proposed decision, which the inbox cannot accept today (REQ-238)?
3. When a ledger lists one person, the proposal is written `risk_class: low` with the owner as checker so G1 passes. Should retro refuse instead and ask for a second person?
4. `no-check` counts only open misses created or updated in the window. Should every open miss with no `check` count, whatever its age? Dedup would keep that to one proposal per miss.
5. Two failed Verifications make a `sent-back` finding. Is 2 the right threshold, and should a single fail on outward work count?
6. Should `brain review` run retro itself before it prepares the page, or stay a separate command as drafted?
7. May an agent run `brain retro` without `--dry-run`? This draft says yes, since it writes only what `ledger_propose` could. Should `brain guard` flag a changed or removed Retro section?
8. Is five proposals a run the right cap, and is 14 days the right due date for a proposal?
9. Should a rejected `no-check` proposal come back after some time, for example when the miss is still open 28 days later?
