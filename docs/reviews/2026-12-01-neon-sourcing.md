# Senior Review: Fact Provenance Chains, Dependencies, and Parametrization

Outside review by Gemini 4 Neon, kept as written. Its requirements REQ-400 to REQ-410 became REQ-450 to REQ-460 in [docs/specs/fact-lineage.md](../specs/fact-lineage.md) (SPEC-0024), which also lists what was changed from it.

Date: 2026-12-01

## 1. The idea restated precisely

The founder's pitch bundles three distinct mechanisms. Separating them makes it clear what belongs in `company-brain` and what could quietly damage it.

### A. Source chain ("source, sub source, deeper")
Today `factSchema` (`packages/ledger/src/schemas.ts`) gives each fact one flat `source` string and one `source_date`. In practice, real facts already outgrow that single string. Look at `ledger/facts/FACT-0021.md`: its `source` field packs four provenance hops into one sentence:
1. Internal table (`docs/reviews/2026-11-30-name-check.md`, read 2026-11-30)
2. Retrieval method (web search, 2026-11-30)
3. Third-party mirrors (`trademarks.justia.com`, `uspto.report`, `trademarkia.com`) and UK Trade Mark Journal
4. Underlying authority (USPTO register, with older registration dates such as 2024-12-24)

A **source chain** is structured provenance metadata recording the hops from what the team directly read down to the primary authority, with a date at each hop. It is descriptive only: it never opens files or fetches URLs, and it lets a reviewer distinguish "when we checked a mirror" from "when the underlying authority published it."

### B. Fact-to-fact dependency ("when something is updated things like dependencies may be changed")
Today the ledger only models `FACT -> SURF` links via `surfaceSchema.cites` (`packages/ledger/src/schemas.ts`), checked by gate G6 (`staleCites` in `packages/ledger/src/gates.ts`) and reported by `impactOf` (`packages/ledger/src/propagation.ts`). There is no `FACT -> FACT` link.

A **dependency** (`FACT-B depends_on FACT-A`) is a directed edge declaring that B's claim or `value` relies on A. For example:
- `FACT-0001`: Supplier unit cost is `$350`
- `FACT-0002`: Freight per unit is `$50`
- `FACT-0010` (`depends_on: [FACT-0001, FACT-0002]`): Landed unit cost is `$400`
- `FACT-0011` (`depends_on: [FACT-0010]`): Retail price is `$800` at 50% margin
- `SURF-0001` (`cites: [FACT-0011]`): Website pricing page

Right now, changing `FACT-0001` via `brain change` shows zero impact because no surface directly cites `FACT-0001`. `FACT-0010`, `FACT-0011`, and `SURF-0001` all stay silently green.

### C. Parametrization ("sort of like parametrization of information")
Parametrization means a dependent fact's short `value` (added in `SPEC-0020`, `REQ-329`, `factSchema.value`) is expressed in terms of upstream facts' `value` fields, like a spreadsheet cell or a small template. There are two forms:
1. **Value templating**: composing text from upstream values using the existing placeholder syntax from `SPEC-0020` (`REQ-333`), such as `{{FACT-0001.value}} + {{FACT-0002.value}}`.
2. **Numeric derivation**: computing a suggested value from upstream numeric values using a tiny, pure arithmetic expression (for example `= FACT-0001 + FACT-0002` or `= round(FACT-0010 * 2, 2)`).

### Clearly valuable vs. risky

| Clearly valuable | Risky / avoid |
|---|---|
| **Fact-to-fact `depends_on` edges + staleness gate (G7)**: closes a real blind spot in "one fact in one home" (`SPEC-0004`). | **Automatic rewriting of dependent facts**: breaks human accountability. If landed cost rises `$20`, the company might absorb the margin instead of raising the retail price. Auto-rewriting also bypasses `changeFact`'s required `--reason` (`REQ-062`) and cannot safely rewrite prose `title` claims or `grade`. |
| **Transitive `brain impact` and `brain trace`**: shows the blast radius from a supplier change all the way to customer-facing surfaces before or after a change. | **Turning YAML front matter into a full spreadsheet**: `factSchema.value` is free one-line text (`"$1,200"`, `"8 weeks"`, `"5 business days"`). Parsing mixed units, currencies, date math, and locales (`1.200,00` vs `1,200.00`, already noted in `docs/specs/render-scan.md` Limits) is a bug magnet. |
| **Optional, shallow `sources` chain**: makes multi-hop evidence like `FACT-0021` auditable without cramming four hops into one sentence. | **Unbounded nested YAML trees**: deep `via` chains become unreadable in git diffs and nobody maintains them by hand. |

---

## 2. Concrete schema design

The design keeps every existing fact valid without migration and preserves `z.strictObject` in `packages/ledger/src/schemas.ts`.

### Backward compatibility with `source` and `source_date`
- `source` (`nonEmpty`) and `source_date` (`isoDate`) stay **required and unchanged** on `factSchema`.
- Existing records, `brain render` placeholders (`{{FACT-0001.source}}`, `{{FACT-0001.source_date}}` in `REQ-333`), the `SPEC-0020` fact fingerprint (`REQ-332`), and `brain app` forms (`SPEC-0019`) continue working untouched.
- `source` remains the concise summary of the direct source; `sources` is optional structured detail when a fact has sub-sources or multiple parallel sources (like `FACT-0021`).

### Exact new optional fields on `factSchema` (`packages/ledger/src/schemas.ts`)

1. **`sources` (optional structured provenance chains)**
   - Type: array of 1 to 5 source hops, with `via` nested to at most depth 3 (depth 1 = immediate source, depth 2 = sub-source, depth 3 = deeper primary source).
   - Unroll the three depth levels as strict Zod objects (`sourceHopLeaf`, `sourceHopMid`, `sourceHopRoot`) instead of `z.lazy`, so depth > 3 fails cleanly at schema validation with a plain message.
   - Each hop:
     - `ref`: one-line string (`isOneLine`), 1 to 200 chars (required). Plain text only (a file path, document name, or URL string; never fetched or opened).
     - `date`: `isoDate` (optional).
     - `note`: one-line string (`isOneLine`), 1 to 120 chars (optional, for example `"unconfirmed mirror"` or `"table 2"`).
     - `via`: next-level hop object (optional on levels 1 and 2; forbidden on level 3).
   - Limits: max 5 top-level entries, max depth 3 (at most 15 hop objects per fact).

2. **`depends_on` (optional fact dependency edges)**
   - Type: `z.array(idOf('FACT')).min(1).max(20).optional()`
   - Schema `superRefine` rules on `factSchema`:
     - Must not contain the fact's own `id` (no self-dependency).
     - Must not contain duplicate IDs.
   - Limits: max 20 direct dependencies per fact; max chain depth 10 enforced in `checkLedger` (`packages/ledger/src/gates.ts`).

3. **`derive` (optional parametrized value expression, advisory only)**
   - Type: one-line string (`isOneLine`), 1 to 200 chars, optional.
   - Schema `superRefine` rule: allowed **only** when `depends_on` is set (and every `FACT-` ID named in `derive` must appear in `depends_on`, so the dependency graph is always complete without parsing expressions during graph walks).
   - **Tiny allowed grammar** (two forms, evaluated strictly as a suggested value, never auto-written to `value`):
     - **Form 1 (arithmetic)**: starts with `= `, followed by an expression containing only:
       - Decimal literals: `^\d+(?:\.\d+)?$` (no scientific notation, no hex)
       - Fact references: `FACT-\d{4,}` (must be listed in `depends_on`)
       - Operators: `+`, `-`, `*`, `/`, unary `-`, and parentheses `(` `)`
       - Four pure functions: `min(a, b, ...)`, `max(a, b, ...)`, `round(x, digits)` (where `digits` is integer 0 to 4), `sum(a, b, ...)`
       - Limits: max 32 tokens, max nesting depth 6.
       - Unit safety: reads each referenced fact's `value` string. Strips an optional leading currency sign (`$`, `€`, `£`, `¥`) and digit-grouping commas (matching `REQ-350` in `packages/ledger/src/scan.ts`). For `+`, `-`, `min`, `max`, `sum`, all operands must share the exact same currency/unit prefix (or all be unitless). For `*` and `/`, at most one operand may carry a currency prefix (so `$400 * 2` yields `$800`, while `$400 * $2` or `3 weeks + 5 days` refuses cleanly with a plain error rather than returning a nonsense number).
     - **Form 2 (template)**: does not start with `=`. Uses the exact single-pass placeholder syntax from `SPEC-0020` (`REQ-333`), restricted to `{{FACT-<digits>.value}}` for facts in `depends_on`.
   - Note: In Section 6, I recommend landing `sources` + `depends_on` + G7 + `brain trace` in PR 1 and leaving `derive` for PR 2.

### `FIELD_ORDER` update (`packages/ledger/src/schemas.ts`)
Place `sources` immediately after `source_date`, and `depends_on` then `derive` immediately after `value` (before `verified` and `fresh_days`), keeping YAML diffs stable.

### Hand-editability example
A simple fact stays unchanged. A fact with provenance and dependencies stays short and readable in a text editor:

```yaml
---
id: FACT-0010
type: fact
title: "Trail camera landed cost is $400 per unit"
owner: grahamPatico
status: current
created: 2026-11-15
updated: 2026-11-15
source: "Q4 unit economics sheet"
source_date: 2026-11-15
sources:
  - ref: "docs/finance/q4-unit-economics.md"
    date: 2026-11-15
    via:
      ref: "Shenzhen Optics quote #441"
      date: 2026-11-10
grade: worked_out
subject: price
value: "$400"
depends_on:
  - FACT-0001
  - FACT-0002
derive: "= FACT-0001 + FACT-0002"
verified: 2026-11-15
---
```

Workspace forms (`packages/ledger/src/operations.ts`, `packages/app`) do not need new inputs yet; following `REQ-357`, edits through a form must preserve `sources`, `depends_on`, and `derive` unchanged.

---

## 3. Propagation rules

### Mark stale via new gate G7, never auto-rewrite
When `FACT-A` changes, dependent `FACT-B` is **never** rewritten automatically. Instead, `checkLedger` (`packages/ledger/src/gates.ts`) reports a new hard gate failure: **G7 (upstream in sync)**.

Why G7 belongs in `checkLedger` (like G6) rather than `checkWarnings` (`packages/ledger/src/freshness.ts`):
- `checkWarnings` is for passive calendar clocks that tick without any file edit (`SPEC-0016`).
- G7, like G6, fires only because someone explicitly edited or retired an upstream record. It is a concrete inconsistency in the ledger right now, so `brain check` should exit 1 until a person resolves it.
- **Implementation caution for `operations.ts` / `proposals.ts`**: `docs/specs/freshness.md` notes that `gateChange` (`packages/ledger/src/operations.ts`) refuses a write that adds a new `checkLedger` issue. Verify how `approveProposal` and `gateChange` currently treat G6 when a proposal updates a cited fact; G7 must follow the exact same exemption so approving an upstream fact change is not deadlocked by downstream G7 issues. (`changeFact` in `packages/ledger/src/propagation.ts` writes directly via `save` / `writeRecord`, then returns `impactOf`.)

### Exact G7 rule on a `current` fact `B`
Let `checked(B)` be the later of `B.updated` and `B.verified` (the exact "last confirmation" date used by `REQ-254` in `docs/specs/freshness.md`).

For each direct dependency `A` in `B.depends_on`:
1. **Missing or wrong record type**: reported under `links` (just like `surfaceSchema.cites`), not G7.
2. **Retired upstream fact (`A.status === 'retired'`)**: `B` fails **G7**. Message names `A` as retired and advises removing or replacing `A` in `depends_on`, or retiring `B`.
3. **Upstream updated after check (`A.updated > checked(B)`)**: `B` fails **G7**. Message names `A`, its `updated` date, days out of sync (`daysBetween` in `gates.ts`), and advises `brain change <B>` if `B` changed or `brain verify <B>` if `B` still holds.
4. **Same-day change (`A.updated === checked(B)`)**: reuse the fingerprint pattern from `SPEC-0020` (`REQ-332`, `REQ-343`). When `changeFact` or `verifyFact` writes a fact `B` that has `depends_on`, it appends `Upstream: FACT-0001 (updated 2026-12-01, fingerprint <16 hex>)` lines inside its `## Changed <date>` or `## Verified <date>` section (using the same SHA-256 prefix over `title`, `value`, `source`, `source_date`, `updated`, `verified`). If `A.updated === checked(B)` and `B`'s latest section on that date records a different (or missing) fingerprint for `A`, G7 flags `B`. If `B` was hand-edited with no `Upstream:` section on that date, fall back to date comparison so hand-edited fixtures keep working.
5. **Retired dependent fact (`B.status === 'retired'`)**: never fails G7.

### Dates: verification acts as a firewall
Suppose `FACT-0001` changes on 2026-12-01, and `FACT-0010` depends on it:
- **Case 1 (dependent still holds)**: `FACT-0010`'s owner runs `brain verify FACT-0010 --note "absorbed in margin"`. As specified in `REQ-256`, `verifyFact` (`packages/ledger/src/propagation.ts`) sets `verified: 2026-12-01` and **leaves `updated` unchanged**.
  - `checked(FACT-0010)` becomes `2026-12-01` (with `FACT-0001`'s new fingerprint recorded), so **G7 on `FACT-0010` passes**.
  - Because `FACT-0010.updated` did not move, downstream `FACT-0011` and `SURF-0001` do **not** go stale. Zero busywork.
- **Case 2 (dependent changes)**: `FACT-0010`'s owner runs `brain change FACT-0010 ...`. `changeFact` sets `updated: 2026-12-01`, clearing G7 against `FACT-0001` and immediately tripping **G7 on `FACT-0011`** and **G6 on any surface citing `FACT-0010`**.

### Transitive propagation to downstream facts and G6 surfaces
Given `FACT-0001 -> FACT-0010 -> FACT-0011 -> SURF-0001`:
- **G7 evaluates direct dependencies only**, and **G6 stays direct on `surface.cites`**.
- Why not fail G7 and G6 transitively across the whole graph immediately? Because if `FACT-0010` absorbs the change (Case 1 above), failing `FACT-0011` and `SURF-0001` on day 1 forces every downstream owner to run pointless `brain verify` calls to clear a change that never reached them.
- Meanwhile, CI is already red because `FACT-0010` fails G7, and `brain impact` / `brain change` / `brain trace` show the **full transitive downstream graph** (`FACT-0011` and `SURF-0001` marked `at risk via FACT-0010`).
- Optional Phase 2 hardening: `renderSurface` (`packages/ledger/src/render.ts`) can refuse to render a surface if a directly cited fact currently fails G7, preventing stale derived numbers from being pushed into docs.

### Cycles and depth limits
- **Cycle detection**: `checkLedger` runs a DFS cycle check over all `fact` records' `depends_on` edges and reports a `links` issue naming the cycle (for example `cycle in depends_on: FACT-0001 -> FACT-0002 -> FACT-0001`). Because it is in `checkLedger`, `gateChange` refuses writes that introduce a cycle.
- **Depth limit**: `checkLedger` reports a `links` issue when any fact sits at dependency depth > 10 (longest path from a root fact).
- **Safe traversal**: every graph walk (`impactOf`, `traceFact`, `staleDeps`) carries a `visited` set and a hard cap of 500 visited nodes, so even a hand-edited file containing a cycle can never hang or stack-overflow the CLI.

---

## 4. Commands and outputs

### Changes to existing commands

1. **`brain check`** (`checkLedger` in `packages/ledger/src/gates.ts`, CLI)
   - Reports `links` problems for missing/non-fact `depends_on` targets, cycles, and depth > 10.
   - Reports **G7** problems for current facts whose direct upstream dependency changed or was retired. Because `formatIssue` treats any gate starting with `G` as numbered (noted in `docs/specs/freshness.md`), `G7` formats consistently with G1 to G6.
   - `metricsSnapshot` (`packages/ledger/src/propagation.ts`) automatically picks up `issues.G7` via `checkLedger(ledger, today)`.

2. **`brain change <FACT-id>`** (`changeFact` in `packages/ledger/src/propagation.ts`, CLI)
   - Records `Upstream:` fingerprints in `## Changed <date>` when the changed fact itself has `depends_on`.
   - Prints both direct G7 dependent facts and direct G6 surfaces, plus transitive at-risk facts and surfaces, and groups direct action owners in the notify list.

3. **`brain impact <FACT-id>`** (`impactOf` in `packages/ledger/src/propagation.ts`, CLI)
   - Read-only. Extends `Impact` backward-compatibly: keeps `fact`, `surfaces`, and `notify`, and adds `dependents` (direct and transitive facts) and `downstreamSurfaces` (surfaces citing transitive dependents).

4. **`brain verify <FACT-id>`** (`verifyFact` in `packages/ledger/src/propagation.ts`, CLI)
   - Refuses to verify a fact if any direct `depends_on` fact is `retired`.
   - When `depends_on` is set, appends `Upstream:` lines with each dependency's `updated` date and fingerprint to `## Verified <date>`. Still leaves `updated` unchanged so G6 does not trip.

### New command: `brain trace <FACT-id> [--json]`
Read-only command backed by `traceFact` in a new module `packages/ledger/src/lineage.ts`. Prints:
1. Fact summary (id, title, value, grade, status, owner, updated, verified).
2. Source chain (`source` + `source_date`, followed by indented `sources` tree if set).
3. Upstream `depends_on` tree (with sync status of each edge).
4. Downstream dependent facts and surfaces (direct and transitive).

### Example terminal outputs

#### `brain change`
```text
$ brain change FACT-0001 --title "Supplier unit cost is $370" --set 'value=$370' --reason "Q1 factory quote"
Updated FACT-0001 (ledger/facts/FACT-0001.md)

Dependent facts out of sync (G7):
  FACT-0010  owner: alice  "Trail camera landed cost is $400 per unit" (value: $400)
             run "brain change FACT-0010 ..." or "brain verify FACT-0010"

Downstream at risk (if FACT-0010 changes):
  FACT-0011  owner: bob    via FACT-0010  "Retail price is $800 at 50% margin" (value: $800)
  SURF-0001  owner: bob    via FACT-0010 -> FACT-0011  store: pricing page (docs/pricing.md)

Surfaces directly out of sync (G6):
  none

Who to tell:
  alice: FACT-0010
```

#### `brain check`
```text
$ brain check
FACT-0010 (ledger/facts/FACT-0010.md) [G7]: upstream fact FACT-0001 changed on 2026-12-01 (0 days out of sync); run "brain change FACT-0010" if it changed, or "brain verify FACT-0010" if it still holds
1 problem found.
```

#### `brain trace`
```text
$ brain trace FACT-0010
FACT-0010  Trail camera landed cost is $400 per unit
  status: current  grade: worked_out  owner: alice  value: $400
  updated: 2026-11-15  verified: 2026-11-15  sync: OUT OF SYNC (G7: FACT-0001)

Sources:
  summary: Q4 unit economics sheet (2026-11-15)
  - docs/finance/q4-unit-economics.md (2026-11-15)
    via Shenzhen Optics quote #441 (2026-11-10)

Upstream (depends_on):
  - FACT-0001  Supplier unit cost is $370  [value: $370, updated: 2026-12-01]  STALE
  - FACT-0002  Freight per unit is $50  [value: $50, updated: 2026-11-10]  in sync

Downstream:
  - FACT-0011  Retail price is $800 at 50% margin  (owner: bob, status: current)
    - SURF-0001  store: pricing page  (owner: bob, rendered: 2026-11-15)
```

#### `brain impact`
```text
$ brain impact FACT-0001
Impact of FACT-0001 (updated 2026-12-01):

Dependent facts:
  FACT-0010  alice  OUT OF SYNC (0d)  direct  "Trail camera landed cost is $400 per unit"
  FACT-0011  bob    at risk           via FACT-0010  "Retail price is $800 at 50% margin"

Surfaces:
  SURF-0001  bob    at risk           via FACT-0010 -> FACT-0011  store: pricing page

Who to tell:
  alice: FACT-0010
```

---

## 5. Security and safety

1. **Formula evaluation (`derive`, Phase 2) must never run code**:
   - No `eval`, `new Function`, `node:vm`, dynamic imports, or third-party expression packages (preserving the zero-new-dependency rule of `REQ-358`).
   - Implement a small, hand-written lexer + recursive-descent parser in pure TypeScript (~150 lines) accepting only the whitelisted grammar from Section 2.
   - Bound execution strictly: input <= 200 chars, <= 32 tokens, AST depth <= 6, division by zero or non-finite result (`NaN`, `Infinity`, magnitude > `1e12`) returns a typed evaluation error.
   - `derive` is strictly read-only preview: it never mutates files or front matter automatically.

2. **Agents may only propose**:
   - **No new MCP tools** (`REQ-030`, `REQ-033`, `REQ-264`, `REQ-358`): `packages/mcp-server` keeps exactly `ledger_get`, `ledger_query`, and `ledger_propose` (plus read-only resources `ledger://context` and `ledger://digest`).
   - Agents may run read-only commands (`brain trace`, `brain impact`, `brain check`) and propose fact updates with `sources` or `depends_on` through `ledger_propose`.
   - Agents never run `brain verify` or `brain change` directly to clear G7 (matching `AGENTS.md` rules for freshness warnings and `brain verify`). A person reviews and applies or approves the change.

3. **Untrusted text is data**:
   - Every `sources[].ref`, `sources[].note`, `derive`, `title`, and `value` is validated with `isOneLine` (`packages/ledger/src/schemas.ts`) and passed through `oneLine` (`packages/ledger/src/operations.ts`) before printing to the terminal (`REQ-310`, `REQ-348`), preventing terminal escape injection or forged `## Changed` / `## Verified` sections in record bodies.
   - `sources[].ref` is opaque text only. No command ever fetches URLs or reads filesystem paths listed in `sources` (preventing SSRF and path traversal, matching `brain scan`'s rule for `surface.location` in `SPEC-0020`).

4. **Graph size and DoS bounds**:
   - Schema caps: `sources` <= 5 top-level entries, `via` depth <= 3; `depends_on` <= 20 IDs per fact.
   - Gate caps: dependency chain depth <= 10; cycles refused by `checkLedger`.
   - Runtime traversal caps: `visited` set on every walk plus a hard cap of 500 visited facts (`truncated: true` reported in CLI and JSON output, matching `scan.ts`'s `incomplete` pattern in `REQ-353`).

---

## 6. One-PR MVP and requirements

A strong engineer can build and test the provenance + dependency + G7 + trace slice in a single clean pull request, keeping `derive` out of PR 1 ("one concern per pull request", `AGENTS.md`).

Note on numbering: `packages/ledger/src/propagation.ts` already contains a comment referencing `SPEC-0022, REQ-413`. Before creating the spec file in `docs/specs/`, check the highest used REQ ID across all specs and shift this block if it overlaps. Per your request, this list starts at `REQ-400`.

### Requirements (PR 1 MVP)

| ID | Requirement | Where | Done test |
|---|---|---|---|
| REQ-400 | `factSchema` gains optional `sources`: array of 1 to 5 strict hop objects `{ ref, date?, note?, via? }` with `ref` (1 to 200 chars, `isOneLine`), `date` (`isoDate`), `note` (1 to 120 chars, `isOneLine`), and `via` nested to at most depth 3 (depth 4 refused). `source` and `source_date` stay required; `FIELD_ORDER` puts `sources` after `source_date`. | `packages/ledger` (`schemas.ts`) | Unit test: existing facts valid; valid 1-hop, 2-hop, and 3-hop `sources` pass; depth 4, >5 items, bad date, unknown key, and control chars refused. |
| REQ-401 | `factSchema` gains optional `depends_on`: array of 1 to 20 unique `FACT-` IDs, refusing self-reference (`id` in `depends_on`) and duplicates. `FIELD_ORDER` puts `depends_on` after `value`. | `packages/ledger` (`schemas.ts`) | Unit test: valid list passes; empty list, >20 items, duplicate ID, self-ID, and non-FACT ID (`SURF-0001`) refused. |
| REQ-402 | `checkLedger` validates `depends_on` under `links`: every referenced ID must exist and be a `fact`; no cycles in `depends_on` across all facts; longest dependency path depth must be <= 10. Messages follow `REQ-013` and name the cycle or depth. | `packages/ledger` (`gates.ts`, `lineage.ts`) | Unit test: missing target, non-fact target, 2-node and 3-node cycles, and depth-11 chain each fail `checkLedger` with `links` and plain messages; depth-10 DAG passes. |
| REQ-403 | New gate **G7** (`upstream in sync`) in `checkLedger`: a `current` fact with `depends_on` fails G7 when any direct upstream fact is `retired`, has `updated > max(fact.updated, fact.verified)`, or has `updated === max(...)` with a mismatched/missing fingerprint against the fact's latest `Changed`/`Verified` `Upstream:` line on that date. `retired` facts never fail G7. Messages follow `REQ-013` and name `brain change` and `brain verify`. | `packages/ledger` (`gates.ts`, `lineage.ts`) | Unit test: retired upstream fails G7; newer upstream fails G7; same-day upstream change after verify fails G7; `verified` later than upstream passes G7; retired dependent skipped. |
| REQ-404 | `verifyFact` refuses a fact when any direct `depends_on` fact is `retired`. When `depends_on` is set, it appends `Upstream: <id> (updated <date>, fingerprint <16 hex>)` lines to `## Verified <date>`, sets `verified` to today, and leaves `updated` unchanged so G6 on citing surfaces stays green. | `packages/ledger` (`propagation.ts`) | Unit test: retired upstream refused; valid verify sets `verified`, keeps `updated`, writes `Upstream:` lines, clears G7, and keeps citing surface passing G6. |
| REQ-405 | `changeFact` records `Upstream:` lines in `## Changed <date>` when the changed fact has `depends_on`, validates merged `depends_on`/`sources` if passed in `fields`, and returns the extended `Impact` containing direct and transitive dependent facts and downstream surfaces. | `packages/ledger` (`propagation.ts`) | Unit test: changing an upstream fact returns direct dependent in `dependents` and transitive surface in `downstreamSurfaces`; changing a dependent fact records `Upstream:` lines and clears its G7. |
| REQ-406 | `impactOf` computes direct and transitive dependent facts and surfaces using cycle-safe traversal with a 500-node visit cap (`truncated: true` if hit). Existing `Impact.surfaces` and `Impact.notify` fields keep their shape; `notify` includes owners of out-of-sync direct dependent facts alongside out-of-sync direct surfaces; `dependents` and `downstreamSurfaces` are added. | `packages/ledger` (`propagation.ts`, `lineage.ts`) | Unit test: diamond DAG visited once without duplicates; hand-edited cycle terminates cleanly; 501-node graph sets `truncated: true`; notify list merges fact and surface owners. |
| REQ-407 | New `traceFact(ledger, factId)` in `packages/ledger/src/lineage.ts` and CLI command `brain trace <FACT-id> [--json]`. Read-only (writes nothing). Prints fact summary, `source` + `sources` tree, upstream `depends_on` tree with sync state, and downstream facts/surfaces. All record text passed through `oneLine`. Exits 0 on a fact, 1 on missing/non-fact ID. | `packages/ledger` (`lineage.ts`), `packages/cli` | CLI test: text and `--json` output match expected tree; control chars stripped; no file modified (bytes and mtime); missing ID and `SURF-0001` exit 1. |
| REQ-408 | CLI output for `brain change`, `brain impact`, and `brain check` prints G7 issues, direct out-of-sync dependent facts, and transitive at-risk facts/surfaces. All messages follow `REQ-013`. `brain metrics` counts `G7` in `issues`. | `packages/cli`, `packages/ledger` | CLI test: each command prints expected sections and exit codes (`brain check` exits 1 on G7, 0 after resolution). |
| REQ-409 | Safety and integration: `operations.ts` / `packages/app` forms preserve `sources` and `depends_on` on edit (`REQ-357` pattern); `packages/mcp-server` tool list stays exactly `ledger_get`, `ledger_query`, `ledger_propose`; `lineage.ts` imports only `node:` modules and this library (no network, no filesystem reads of `sources[].ref`, no new runtime dependency). | `packages/ledger`, `packages/app`, `packages/mcp-server` | Automated tests checking form round-trip preservation, MCP tool list, and `lineage.ts` import list. |
| REQ-410 | End-to-end done test in `packages/cli/test` on a checked-in fixture (`FACT-0001 -> FACT-0002 -> FACT-0003 -> SURF-0001`, fixed date `2026-12-01`) exercising: (1) clean `brain check` (exit 0); (2) `brain change FACT-0001` fails G7 on `FACT-0002` only while `brain impact` and `brain trace` show the full chain; (3) firewall branch: `brain verify FACT-0002` clears G7 and leaves `FACT-0003` and `SURF-0001` green; (4) cascade branch: `brain change FACT-0002` moves G7 to `FACT-0003`, then `brain change FACT-0003` trips G6 on `SURF-0001`; (5) `pnpm run ci` passes with `./ledger` and `examples/demo/ledger` unchanged. | `packages/cli/test` | The end-to-end test passes in `pnpm run ci`. |

### Leave for later (PR 2 and beyond)
- **`derive` field and safe expression evaluator** (Section 2 grammar, unit checks, suggested value preview in `brain change` / `brain trace`). Wait until real ledgers have actual `depends_on` chains so the grammar matches real usage (especially whether date/duration math like `lead_time + 3 days` matters more than currency math).
- **Evidence grade propagation warning** in `checkWarnings` (`packages/ledger/src/freshness.ts`): e.g., warning when a `tested` or `measured` fact depends on an `unverified` fact.
- **`brain render` G7 guard**: refusing to render a surface when a directly cited fact currently fails G7.
- **`brain app` UI**: displaying source trees and dependency links on the fact view, and form inputs for `sources` and `depends_on`.
- **Proposal drafting for stale dependents**: an opt-in helper that drafts `ledger/proposals/` entries from `derive` previews for a person to approve.

---

## 7. Honest verdict

### Is this worth building now?
**Split verdict: YES to the MVP (`sources`, `depends_on`, G7, transitive `impact`, `brain trace`), NO to formula parametrization (`derive`) right now, and only AFTER approving and dogfooding the current draft backlog.**

Looking at the repository, ten specs (`SPEC-0004` through `SPEC-0023`) are still in `draft`, and `SPEC-0020` (`brain render` / `brain scan`) was just implemented on 2026-11-30 before approval. The `depends_on` + G7 + `sources` MVP is small, fits `schemas.ts` and `propagation.ts` naturally, and solves a real gap you can already see in `ledger/facts/FACT-0021.md` and in any multi-step pricing or lead-time claim. It is worth building as the next focused ledger improvement once the owner approves the existing draft specs.

By contrast, building a formula engine (`derive`) right now would be premature. Real facts in this repo (like `FACT-0021`) are mostly prose claims, and `value` was only added yesterday. Designing numeric + unit parsing before you have 15 to 20 real dependent facts in production guarantees you will guess wrong about units (currencies vs. business days vs. percentages) and carry unnecessary parser code.

### The single biggest risk
**Maintenance friction leading to verification fatigue.** Every extra link (`depends_on`) and gate (`G7`) raises the tax on updating a fact. If a team wires up speculative dependencies across dozens of prose facts, one small upstream edit turns `brain check` red across half the ledger. Under that pressure, people either stop adding `depends_on` links or blindly run `brain verify` to silence G7, which destroys the trust that `company-brain` exists to create. Keeping `depends_on` optional, keeping G7 direct (so `brain verify` acts as a clean firewall), and deferring `derive` formulas until real demand appears is the best way to keep the tool sharp instead of heavy.