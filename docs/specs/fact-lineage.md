# Spec: fact lineage, source chains and fact-to-fact dependencies (brain trace, gate G7)

- Ledger: SPEC-0024, for work item WI-0033
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0024 is the authority on status)
- Updated: 2026-12-01
- Depends on: phase 1 (the record contract, REQ-013 the message format, REQ-030 and REQ-033 no new MCP tool), SPEC-0004 (facts, surfaces, `changeFact`, `brain impact`, gate G6; draft), SPEC-0016 (`brain verify` on a fact leaves `updated` alone, REQ-256; draft), SPEC-0019 (the workspace forms and `oneLine`; draft), SPEC-0020 (fact `value`, the fact fingerprint of REQ-332 and REQ-343, REQ-357 fields kept on edit; draft)
- Design source: the founder's request of 2026-12-01 (every fact carries an id, a date and a source chain, and when a fact is updated the facts that depend on it are flagged, "parametrization of information"), refined by an outside review the same day by Gemini 4 Neon ("Fact Provenance Chains, Dependencies, and Parametrization"), kept at [docs/reviews/2026-12-01-neon-sourcing.md](../reviews/2026-12-01-neon-sourcing.md). The review numbered its requirements REQ-400 to REQ-410; REQ-400 to REQ-441 were already used, so they are REQ-450 to REQ-460 here.

The code was built against this draft on 2026-12-01 at the owner's request, before any approval. The spec stays a draft for the owner to review, and WI-0033 stays proposed.

## In order to

Close a blind spot in "one fact in one home" (SPEC-0004). Today a fact has one flat `source` string, and the only link the ledger knows is surface to fact (`cites`, gate G6). When a fact that other facts are worked out from changes (a supplier's unit cost under a landed cost under a retail price), `brain change` reports nothing, because no surface cites the first fact directly, and every fact and page built on it stays silently green. With this spec a fact can say where its claim came from, hop by hop, and which facts it relies on; a changed fact flags its direct dependents, and a person decides for each whether it changed too or still holds.

## What the research says

Read from the code on 2026-12-01. Graded tested unless said otherwise.

- `factSchema` (`packages/ledger/src/schemas.ts`) is a strict object with one `source` (text) and one `source_date`. `ledger/facts/FACT-0021.md` already packs four provenance hops into its one `source` sentence.
- The only record-to-record link from a fact is backwards: `surfaceSchema.cites`. `checkLinks` (`gates.ts`) reports a cite of a missing or non-fact record as a `link` problem, and `staleCites` and `checkInSync` turn a cited fact changed after the surface's `verified` (or `rendered`) into G6.
- `verifyFact` (`propagation.ts`, REQ-256) sets `verified` and leaves `updated` alone, so citing surfaces stay in sync. `changeFact` sets `updated` to today and appends `## Changed <date>` with `Was:`, `Now:` and `Reason:` lines.
- `factFingerprint` (`gates.ts`, REQ-332) is a SHA-256 prefix of a fact's `title`, `value`, `source`, `source_date`, `updated` and `verified`, written beside each fact in a surface's `## Rendered` section so G6 can see a change made later on the day of a render.
- `gateChange` (`operations.ts`) refuses a write only for new problems whose record id is the written record. `approveProposal` (`proposals.ts`) refuses on every problem on the target. A G6 problem belongs to the surface, so changing or approving a fact never deadlocks on the surfaces that cite it.
- `updateRecord` (`operations.ts`) starts from the stored front matter and applies only the keys in `EDIT_FIELDS`, so a field the forms do not offer is kept as stored (REQ-357). `Changed` and `Verified` are trail headings a form cannot add, change or remove (REQ-326).
- `metricsSnapshot` counts every `checkLedger` problem by gate.

## Decisions this spec makes

1. **Two optional fact fields, no migration.** `sources` (a short structured source chain) and `depends_on` (the facts this fact relies on). `source` and `source_date` stay required and unchanged, so every fact valid today stays valid and `{{FACT-0001.source}}` still renders. `source` remains the one-line summary.
2. **A source chain is description only.** Its `ref` is text (a file name, a document name, a URL). No command opens a file or fetches a URL named there.
3. **A dependent fact is flagged, never rewritten.** When an upstream fact changes, the dependent fails a new gate, G7 upstream in sync, until its owner runs `brain change` (it changed too) or `brain verify` (it still holds). Nothing writes a dependent's claim or value automatically.
4. **G7 is direct only, and `brain verify` is a firewall.** G7 compares a fact with the facts it lists, not with their upstream. Verifying leaves `updated` alone, so a dependent that absorbs an upstream change stops the flag there; only `brain change` on it moves the flag one step down. `brain impact`, `brain change` and `brain trace` still show the whole downstream graph, marked at risk.
5. **G7 lives in `brain check`, like G6.** It fires only because someone changed or retired an upstream record, so it is a problem now (exit 1), not a date warning.
6. **Same-day changes are caught with fingerprints.** `brain change` and `brain verify` on a fact with `depends_on` record an `Upstream:` line per upstream fact in their dated section. A fact with no such line on that day falls back to comparing dates, so hand-written records keep working.
7. **No formulas.** A `derive` field that computes a dependent's value from its upstream values is later work (see below).

## Scope

In: the two fact fields and their limits; `link` checks for `depends_on` (missing targets, cycles, chains over 10 links); gate G7; `Upstream:` lines from `brain change` and `brain verify`; transitive dependents and downstream surfaces in `impactOf`; a `lineage.ts` module with `traceFact`; `brain trace`; the new sections in `brain change`, `brain impact` and `brain check`; tests and a fixture; a guide section and a paragraph in `AGENTS.md`.

Out: `derive` and any formula or template for values; rewriting a dependent fact; a new MCP tool or resource; a new runtime dependency; form inputs, views or routes for `sources` and `depends_on` in `brain app`; a render guard for facts failing G7; evidence grade warnings across a chain; any network or file read of `sources[].ref`.

## Limits

- G7 compares dates and, on the same day, fingerprints. A fact that changes upstream and changes back the same day still counts as changed if its `updated` moved.
- The `Upstream:` fingerprint covers `title`, `value`, `source`, `source_date` and `updated`, not `verified` (see "Changes from the review"). A change to an upstream fact's `grade`, `subject` or `sources` made later on the same day as a dependent's check, with the same title, value and source, is not caught. Change the claim or the value when the meaning changes.
- `depends_on` says that a fact relies on another, not how. G7 cannot tell a change that matters from one that does not; the dependent's owner decides.
- A source chain is at most five entries, each at most three levels deep. A longer provenance goes in the fact's body.
- Graph walks stop at 500 records and say so (`truncated`). A ledger with more dependents than that shows an incomplete list in `brain impact` and `brain trace`; `brain check` is not limited.

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id; `brain check` on `./ledger` and `examples/demo/ledger` reports no new problem with neither changed; and one test, through the CLI on a temporary copy of the fixture below with today fixed at 2026-12-01, does this in order:

1. `brain check` exits 0.
2. `brain change FACT-0001 --title "Supplier unit cost is $370" --set 'value=$370' --reason "Q1 factory quote"` lists FACT-0002 as out of sync and FACT-0003 and SURF-0001 at risk; `brain check` exits 1 with G7 on FACT-0002 only; `brain impact FACT-0001` and `brain trace FACT-0002` show the whole chain.
3. On a copy taken after step 2 (the firewall branch), `brain verify FACT-0002` clears G7, and `brain check` exits 0 with FACT-0003 and SURF-0001 untouched.
4. On the other copy (the cascade branch), `brain change FACT-0002 ...` moves G7 to FACT-0003, and `brain change FACT-0003 ...` clears G7 and trips G6 on SURF-0001.
5. `brain trace` writes nothing (bytes and modified time unchanged).

| Fixture file | Content |
|---|---|
| `ledger/facts/FACT-0001.md` | current, "Supplier unit cost is $350", `value: "$350"`, owner alice, `updated: 2026-11-15` |
| `ledger/facts/FACT-0002.md` | current, "Trail camera landed cost is $400 per unit", `value: "$400"`, owner bob, `depends_on: [FACT-0001]`, a `sources` chain two levels deep, `updated: 2026-11-15` |
| `ledger/facts/FACT-0003.md` | current, "Retail price is $800 at 50% margin", `value: "$800"`, owner cy, `depends_on: [FACT-0002]`, `updated: 2026-11-15` |
| `ledger/surfaces/SURF-0001.md` | active, "store: pricing page", owner cy, cites FACT-0003, `verified: 2026-11-15` |

## Requirements

### Records

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-450 | A fact gains optional `sources`: a list of 1 to 5 hops. A hop is a strict object `{ ref, date?, note?, via? }`: `ref` is one line of 1 to 200 characters with no control characters and no outer spaces, `date` is a YYYY-MM-DD date, `note` is one line of 1 to 120 characters, and `via` is one hop one level deeper. A hop at the third level may not have `via`, so a chain is at most three levels deep (source, sub source, deeper), and the refusal says so. `source` and `source_date` stay required. `FIELD_ORDER` places `sources` after `source_date`. | packages/ledger (schemas.ts) | every fact valid today stays valid; one, two and three levels pass; a fourth level, six entries, a bad date, an unknown key and a control character are refused |
| REQ-451 | A fact gains optional `depends_on`: a list of 1 to 20 `FACT-` ids. The fact's own id and a repeated id are refused. `FIELD_ORDER` places `depends_on` after `value`. | packages/ledger (schemas.ts) | a valid list passes; an empty list, 21 ids, a repeated id, the fact's own id and `SURF-0001` are refused |
| REQ-452 | `brain check` reports a `link` problem on a fact whose `depends_on` names a record that does not exist or is not a fact; on every fact in a cycle of `depends_on` links, naming the cycle from that fact (`FACT-0001 -> FACT-0002 -> FACT-0001`); and on every fact on a chain of more than 10 `depends_on` links, naming the chain and the limit. A chain of exactly 10 links passes. Because each problem is on every fact involved, `gateChange` refuses a write that adds a cycle or an over-long chain. | packages/ledger (gates.ts) | missing target, non-fact target, two- and three-fact cycles, an 11-link chain fail with plain messages; a 10-link chain passes; a write adding a cycle is refused |

### Gate G7

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-453 | Gate G7 upstream in sync. Let `checked` be the later of a fact's `updated` and `verified`. A current fact with `depends_on` fails G7 for each direct upstream fact that is retired, or whose `updated` is later than `checked`, or whose `updated` equals `checked` while the fact's last `Changed` or `Verified` section dated `checked` has `Upstream:` lines and none of them carries that upstream fact's current fingerprint. With no section dated `checked`, or one with no `Upstream:` line, the dates alone decide. A retired fact never fails G7, and an upstream fact that does not exist is a `link` problem (REQ-452), not G7. The message follows REQ-013, names the upstream fact and its date, gives the days out of sync when today is known, and ends with `run "brain change <id>" if it changed, or "brain verify <id>" if it still holds`; for a retired upstream it advises removing or replacing it in `depends_on`, or retiring the fact. | packages/ledger (gates.ts) | retired upstream fails; newer upstream fails; same-day upstream change after a verify fails; a later `verified` passes; a hand-written same-day record passes on dates; a retired dependent is skipped |
| REQ-454 | G7 is treated like G6 wherever a write is gated: `gateChange` and `approveProposal` refuse only on problems of the written record, so changing, verifying or approving an upstream fact is never refused because of the dependents it puts out of sync. | packages/ledger (operations.ts, proposals.ts) | changing and approving an upstream fact succeed while a dependent goes out of sync |

### Writes

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-455 | `verifyFact` refuses, writing nothing, a fact whose `depends_on` names a retired fact, or a record that does not exist or is not a fact. For a fact with `depends_on` it appends one line per upstream fact, `Upstream: <id> (updated <date>, fingerprint <16 hex>)`, to its `## Verified <date>` section. It sets `verified` to today and leaves `updated` as it was, so G7 on its own dependents and G6 on its citing surfaces stay as they were. | packages/ledger (propagation.ts) | retired upstream refused; a verify sets `verified`, keeps `updated`, writes the lines, clears G7, and a citing surface still passes G6 |
| REQ-456 | `changeFact` appends the same `Upstream:` lines to its `## Changed <date>` section when the changed fact has `depends_on` (after the change). `depends_on` and `sources` passed in `fields` are checked by the schema, and the change is refused, writing nothing, when it would add a `link` or G7 problem to the fact (`gateChange`). It returns the extended `Impact` (REQ-457). | packages/ledger (propagation.ts) | changing an upstream fact returns the direct dependent and the transitive surface; changing a dependent writes the lines and clears its G7; a change adding a cycle is refused |

### Impact and trace

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-457 | `impactOf` keeps `fact`, `surfaces` and `notify` as they are and adds `dependents` (every current fact that depends on the fact, directly or through other facts, each with `direct`, the `via` path, its owner and whether it passes G7), `downstreamSurfaces` (every active surface citing one of those dependents and not the fact itself, with its `via` path and whether it passes G6) and `truncated`. The walk visits each fact once, terminates on a cycle written by hand, and stops after 500 facts with `truncated: true`. A `notify` entry gains `facts` (the out-of-sync direct dependents that person owns) only when there are some, so an entry with surfaces only is exactly as before. | packages/ledger (propagation.ts, lineage.ts) | a diamond lists each fact once; a cycle terminates; 501 dependents set `truncated`; notify merges fact and surface owners |
| REQ-458 | `traceFact(ledger, id, today)` in `lineage.ts` returns the fact's summary (id, file, title, value, grade, status, owner, updated, verified, source, source_date, sources), its G7 state, the upstream tree (each node's title, value, status, updated and whether that link is in sync; a node already shown, a missing record or a cycle is marked and not expanded) and the downstream tree (current dependent facts, each with the active surfaces that cite it, starting with the fact's own surfaces), with the same 500-record cap. `brain trace <FACT-id> [--json]` prints it, or prints the object as JSON. Every piece of record text it prints passes through `oneLine`. It writes nothing. It exits 0 for a fact and 1 for an id that does not exist, is not a fact, or names a record with schema errors. | packages/ledger (lineage.ts), packages/cli | text and JSON shape; a control character in a ref is not printed; no file changed (bytes and modified time); a missing id and `SURF-0001` exit 1 |
| REQ-459 | `brain change` and `brain impact` print, after the surfaces, a `Dependent facts` section (direct ones `OUT OF SYNC` or `in sync`, others `at risk via <path>`) and a `Downstream surfaces` section, and include dependent fact owners in `Tell`. `brain check` prints G7 problems as `[G7 upstream in sync]` and exits 1 on them. `brain metrics` counts them as `G7` in `issues`. Record text is printed through `oneLine`. | packages/cli, packages/ledger | each command's sections and exit codes; metrics count |

### The rest of the system

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-460 | The workspace forms do not offer `sources` or `depends_on`, and an edit through a form keeps both as stored. The MCP tool list stays exactly `ledger_get`, `ledger_query` and `ledger_propose`. `lineage.ts` imports only modules of this library: no network, no file read, no new runtime dependency. The done test above is one CLI test file with its fixture checked in under the CLI package's test fixtures. | packages/ledger, packages/app, packages/mcp-server, packages/cli | form round trip, tool list, import list, the done test |

## Changes from the review

- The review's `links` gate is named `link` here, because that is the gate name `brain check` already uses for broken links.
- The `Upstream:` fingerprint leaves out `verified`. With it in, verifying an upstream fact later on the same day a dependent was checked would flag the dependent, though nothing it relies on changed; that would break the firewall of decision 4. It is otherwise the SPEC-0020 fingerprint.
- A chain's depth is counted in links: a fact with no `depends_on` is at depth 0, and a chain of 11 facts has 10 links and passes. The problem is reported on every fact of the over-long chain, not only its top, so the write that makes the chain too long is the one refused.
- `verifyFact` also refuses when `depends_on` names a record that does not exist or is not a fact, since it cannot record a fingerprint for it.
- `impactOf` skips retired dependents and does not walk through them: a retired fact is not in force, and its own dependents already fail G7 for it.
- The review numbered the requirements REQ-400 to REQ-410; they are REQ-450 to REQ-460 here. Its done test is the done test above, with `examples/demo/ledger` and `./ledger` checked by `brain check` rather than required to be byte for byte unchanged by `pnpm run ci`.

## Later work

- **`derive`**, a formula or template that suggests a dependent's value from its upstream values (`= FACT-0001 + FACT-0002`), with a small hand-written parser, no `eval`, unit checks and a preview in `brain change` and `brain trace`. Wait until real ledgers have `depends_on` chains, so the grammar matches real use.
- A warning when a `tested` or `measured` fact depends on an `unverified` one.
- `brain render` refusing a surface whose cited fact fails G7.
- Source trees and dependency links on the fact view in `brain app`, and form inputs for both fields.
- An opt-in helper that drafts proposals for out-of-sync dependents.

## Open questions for the owner

1. Is G7 right as a problem (exit 1) rather than a date warning? A red `brain check` after every upstream change is the point, but it also raises the cost of each `depends_on` link.
2. Should an agent ever run `brain verify` on a dependent fact? This draft says no: the dependent's owner decides whether it still holds, as with any fact.
3. Are the limits right (5 source entries, 3 levels, 20 dependencies, chains of 10 links, 500 records per walk)?
