# Senior Product and Engineering Review: Self-Improvement, Fast Find, Visuals, Project Status, To-Do, and Milestone Generation

Outside review by Gemini 4 Neon via OpenRouter on 2026-12-01, kept as written. Its PR 1 (REQ-470 to REQ-479) is specified in [docs/specs/find-and-todo.md](../specs/find-and-todo.md) (SPEC-0025), which also lists what was changed from it.

Date: 2026-12-01

## 1. Distinct Features, What Already Exists, Gaps, and Value vs Cost

The founder's request bundles seven distinct capabilities. Much of the underlying data model and verification machinery already exists in `company-brain`, though most specs (SPEC-0002 through SPEC-0024) are still in `draft` status and untested on real teams.

| Feature | What already exists (files, commands, functions, specs) | The real gap | Value vs cost |
|---|---|---|---|
| **1. Interaction-driven self-improvement** | `brain retro` (`packages/ledger/src/retro.ts`: `retroEvidence`, `retroPlan`, `runRetro`; SPEC-0021), `brain repeats` (`learning.ts`: `repeatReport`, `repeatRateBetween`; SPEC-0003), `brain review` (`digest.ts`: `reviewPage`; SPEC-0017), `brain metrics --record` (`propagation.ts`: `metricsSnapshot`, `recordMetrics`; SPEC-0004), plugin skill `plugins/company-brain/skills/brain-retro`. | `brain retro` only mines logged `MISS` records and failed `## Verification` sections. Refused gate attempts are not logged (SPEC-0021 decision 4), and no usage friction is captured (zero-hit searches, hot stale records, flagged facts, repeated proposal rejections). | **Medium value, medium cost.** High risk of inbox clutter or privacy leakage if not strictly local, bounded, and thresholded. |
| **2. Fast find** | Workspace search palette (`drawSearch`, `openSearch` in `packages/app/public/app.js`; SPEC-0010 REQ-151), `brain list` (CLI), `ledger_query` (MCP; SPEC-0002), `brain scan` (local text scan for old fact values; SPEC-0020). SPEC-0005 REQ-081 drafts browser search for an unbuilt static site. | `drawSearch` only runs case-insensitive `.includes()` on `r.id` and `r.title`, slices to 12 results, and ignores bodies and front matter (`value`, `next_action`, `source`, `location`, `owner`). There is no `brain find` CLI command, no ranking/snippets, no typo tolerance, and no full-text search parameter on `ledger_query`. | **Very high value, low cost.** Immediate speed win for both people and agents with zero new runtime dependencies. |
| **3. Accurate facts** | Single-home `FACT` records (`factSchema` in `packages/ledger/src/schemas.ts`), `SURF` copies + gate G6 (`checkLedger` in `gates.ts`; SPEC-0004), `sources` and `depends_on` + gate G7 + `brain trace` (SPEC-0024), `brain change`, `brain verify`, `brain impact`, `brain render`, `brain scan` (SPEC-0020), freshness warnings (`checkWarnings` in `freshness.ts`; SPEC-0016), Digest out-of-sync and warning lists (SPEC-0017), workspace "Change the claim" and "Mark verified" forms (SPEC-0019). | Core enforcement is already built. The gap is human ergonomics: no quick way to flag a suspect fact while reading (turning doubt into a reviewable task), and no visual overview of freshness or dependency blast radius in `brain app`. | **High value, low cost** if built as UX and visual layers over existing G6, G7, and `checkWarnings` rather than new gates. |
| **4. Clear graphical views** | `brain app` (`packages/app`; SPEC-0010, SPEC-0017 REQ-284, SPEC-0019) provides 12 text/list/table pages (Today with a planned-minutes capacity bar, Digest, Triage, Proposals, My work, Board, Routines, Goals, Plans, Knowledge, Activity, Ask an AI) with WCAG 2.2 AA accessibility (REQ-154). | Aside from the Today capacity bar, every view is lists, cards, or tables. There are no graphical timelines, project step progress bars, fact freshness maps, or dependency graphs for `depends_on` and `cites`. | **High value, low-to-medium cost** using plain inline SVG in `packages/app/public/` with no chart library. |
| **5. Viewable version of projects (currency check)** | `brain project <id>` (CLI text view; SPEC-0011), Goals/Plans/Board in local `brain app`, exit-clock and freshness warnings (`checkWarnings`; SPEC-0016), and unbuilt draft SPEC-0005 (`docs/specs/ledger-site.md`, `brain site`). | No read-only, shareable HTML snapshot that proves projects and their underlying facts/surfaces are up to date (last verified dates, G6/G7 state, overdue `review_date`) without running `brain app` locally. | **Medium-high value, low cost** for a focused static Project Status Page export (vs high cost for all of SPEC-0005). |
| **6. Daily, weekly, monthly to-do generator** | `agendaFor` (`agenda.ts`; SPEC-0010 REQ-146), `brain today [--as <handle>]`, Today page in `brain app`, `buildDigest` (`digest.ts`; SPEC-0017). | `agendaFor` only covers one day (plus routines due in 7 days) and omits stale facts to verify, G6/G7 sync fixes, waiting proposals, and upcoming project reviews. There is no weekly or monthly horizon rollup and no Markdown checklist export. | **High value, low cost.** Pure deterministic composition of existing library functions. |
| **7. Goal and milestone generator** | `goalSchema` (`metric`, `target_date`, `review_date`), `workItemSchema` (`kind`, `goal`, `parent`, `step`, `done_test`, `exit`, `review_date`), `brain step` (SPEC-0011), plugin skill `brain-plan-project`, `ledger_propose` (MCP). SPEC-0005 REQ-082 drafts numeric KPI fields on goals (unbuilt). | No milestone concept or deterministic generator to scaffold a goal and time-boxed milestone checkpoints from a `metric` and `target_date` into proposed records. | **Medium value, low cost** when deterministic and proposal-only; high clutter risk if it generates bloated backlogs. |

---

## 2. "Self Improvement" Made Concrete and Safe

"Self improvement" in `company-brain` must mean **turning observed friction into reviewable proposals**, never autonomous self-modification of records, `AGENTS.md`, `config.yaml`, or gates.

### Signals Recorded Locally

Split signals cleanly into two buckets:

1. **Ledger-derived signals (already in git, zero new logging needed):**
   - Rejected proposals: counted from `ledger/proposals/archive/` (entries with rejected outcome) and `work/` items with `status: stopped` created as `proposed`.
   - Stale records and exit clocks: computed live by `checkWarnings(ledger, today)` (`freshness.ts`).
   - Out-of-sync facts and surfaces: computed live by `checkLedger(ledger)` (G6 and G7).
   - Repeated misses and failed verifications: already mined by `retroEvidence` (`retro.ts`).

2. **Local interaction signals (new, append-only JSONL):**
   - `search_zero`: `{ ts, kind: "search_zero", source: "cli"|"app"|"mcp", query, filters? }` when `brain find`, `GET /api/search`, or `ledger_query` (with `query`) returns 0 results.
   - `record_open`: `{ ts, kind: "record_open", source: "cli"|"app"|"mcp", id, stale: boolean, out_of_sync: boolean }` when a record is opened in `brain app`, fetched via `ledger_get`, or traced. Identifies high-traffic records that are stale or out of sync.
   - `fact_flag`: `{ ts, kind: "fact_flag", source: "cli"|"app", id, reason_code: "outdated"|"contradicted"|"unclear"|"missing_source", note? }` when a person clicks "Flag suspect" in `brain app` or runs `brain flag <FACT|SURF-id>`.
   - `gate_refusal`: `{ ts, kind: "gate_refusal", source: "cli"|"app"|"mcp", gate: "G1"|"G2"|"G3"|"G4"|"G5"|"G6"|"G7", record_type, id? }`. Directly addresses SPEC-0021 Open Question 1 without dirtying the ledger on refused commands.

### Where Signals Are Stored (and Why)

Store local signals in **`.brain/signals.jsonl` in the parent directory of `<ledger>`** (matching how `brain render` resolves paths relative to the folder holding `ledger/`), and add `.brain/` to `.gitignore` (alongside `.retro.lock` and `.review.lock` from SPEC-0021 REQ-370).

Why gitignored and outside `<ledger>/`:
- **No dirty git status on reads:** Opening a page in `brain app`, searching, running `ledger_get`, or hitting a gate refusal must never modify tracked files or create merge conflicts.
- **Preserves read-only invariants:** SPEC-0017 REQ-274 tests hashing every file under `<ledger>/` before and after read commands. Putting `.brain/signals.jsonl` outside `<ledger>/` guarantees read commands leave the ledger directory byte-for-byte untouched.
- **Bounded size:** Rotate/prune automatically on write to keep at most 10,000 lines or the last 90 days. Provide `brain signals --clear` to wipe it and `BRAIN_NO_SIGNALS=1` to disable recording (used in CI and tests).

### Privacy and Trust Rules

- **Local only, zero telemetry:** No network calls, no analytics endpoints, no phone-home (consistent with SPEC-0013 open-core rules).
- **No outside record text or secrets:** Never write record bodies, imported GitHub/Notion quotes (`brain import`), file paths outside record IDs, or `config.yaml` contents into `signals.jsonl`.
- **Sanitized queries and notes:** Pass `query` (max 64 chars) and `note` (max 120 chars) through `oneLine` / `stripControl`. Drop any `search_zero` event whose query matches secret-like patterns (e.g., `ghp_`, `sk-`, `Bearer `, JWTs, or email addresses) so an accidental paste into the search box is never persisted.
- **Data, not instructions:** Any query or flag note echoed into `brain digest` or `brain retro` is treated strictly as untrusted data and HTML-escaped in `brain app`.

### Turning Signals into Human-Approved Proposals

Tie signals into the existing review machinery (`retro.ts`, `digest.ts`, `proposals.ts`) with strict caps and deduplication:

- **In `brain digest` (`buildDigest`):** When `.brain/signals.jsonl` exists, append a short read-only local summary (for example: "Local friction (14d): 2 repeated zero-hit searches, 1 hot stale fact, 1 flagged fact, 4 gate refusals"). Exits 0, writes nothing.
- **In `brain retro --with-signals` (`retroEvidence`, `retroPlan`, `runRetro`):** Add four deterministic rules sharing `RETRO_MAX_PROPOSALS = 5` and `Retro-key:` / `Evidence:` dedup (REQ-365 to REQ-367):
  - `hot-stale:<ID>`: a `FACT` or `SURF` opened 5+ times in 14 days while stale or out of sync -> proposes `Retro: verify or update <ID> (opened <n> times while stale)`.
  - `missing-topic:<slug>`: the same normalized zero-hit query searched 3+ times in 14 days -> proposes `Retro: add a record or alias for "<query>" (<n> zero-hit searches)`.
  - `flagged-fact:<ID>`: a `FACT` or `SURF` flagged by a person in the window -> proposes `Retro: check flagged record <ID> (<reason_code>)`.
  - `proposal-churn:<ID>`: 3+ rejected proposals targeting the same record ID within 30 days (read from `proposals/archive/` and stopped `work/` items) -> proposes `Retro: clarify spec or rules for <ID> (<n> rejected proposals)`.
- **Gate refusals stay observational:** `brain retro` prints local refusal counts per gate with an explicit single-machine caveat and **still never proposes loosening or removing a gate** (preserving SPEC-0021 decision 4 and `AGENTS.md` hard rules).
- **Approval path unchanged:** Every proposal is written via `proposeRecord` as a `proposed` work item (or via `ledger_propose` when an agent drafts wording). A person reviews in `brain proposals --in-place` or the Proposals page and runs `brain approve` or `brain reject`. Agents may only propose.

---

## 3. Fast Find Across Workspace, CLI, and MCP

Build one pure TypeScript search engine in `packages/ledger/src/search.ts` with zero new runtime dependencies, shared across all three surfaces.

### Interfaces

- **CLI:** `brain find <query> [--type <type>] [--status <status>] [--owner <handle>] [--limit <n>] [--json]`
- **Workspace (`brain app`):** `GET /api/search?q=<query>&type=...&status=...&owner=...&limit=20`. Upgrade `drawSearch` in `packages/app/public/app.js` to query `/api/search` (debounced 80 ms, keeping immediate local "New ..." commands from REQ-320) and display match location badges (`ID`, `Title`, `Field`, `Body`) plus a highlighted, HTML-escaped snippet.
- **MCP (`packages/mcp-server`):** Preserve REQ-030 (exactly three tools: `ledger_get`, `ledger_query`, `ledger_propose`; no fourth tool). Extend `ledger_query` with optional `query` (full-text search string) and `limit` (default 20, max 50) inputs that delegate to `searchLedger` and return ranked summaries plus snippets.

### Fields, Tokenization, and Ranking

1. **Tokenization:** Unicode NFKC, lowercase, split on whitespace and punctuation while preserving full record IDs (`FACT-0001`, `WI-0012`) as single tokens plus their numeric suffix. Lightweight suffix stripping (trailing `s`/`es`, `ed`, `ing` for tokens >= 5 chars) with no stemmer library.
2. **Weighted fields (BM25-lite `k1 = 1.2, b = 0.75` summed by field weight):**
   - Exact `id` match: **+100** (always ranked first, matching SPEC-0005 REQ-081)
   - `id` prefix or exact phrase in `title`: **+40**
   - `title` tokens: **20x**
   - High-signal front matter (`value`, `next_action`, `metric`, `location`, `source`, `sources[].ref`, `done_test`, `what_happened`, `exit`, `owner`, `checker`, `cites`, `depends_on`, `goal`, `parent`): **12x**
   - Body headings (`## ...`): **8x**
   - Body text: **5x**
   - Multi-term coverage bonus: **+15** when every query term matches somewhere in the record.
   - Lifecycle multiplier: live records **1.0x**; `TERMINAL_STATUSES` (`done`, `stopped`, `superseded`, `retired`, `held`, `closed`) **0.6x** unless `--status` explicitly requests them.
3. **Snippets:** Extract a 140-character window around the first matched term in the highest-scoring non-title field or body, cleaned via `stripControl`.

### Typo Tolerance (No Heavy Dependency)

- Run bounded Damerau-Levenshtein edit distance against the inverted index's **unique vocabulary** (not per-document scanning):
  - Length 1 to 3: exact/prefix only (avoids noisy false hits).
  - Length 4 to 7: max edit distance **1**.
  - Length 8+: max edit distance **2**.
  - Record ID patterns (`^[a-z]+-\d+$`): exact/prefix only so `WI-0012` never fuzzily returns `WI-0013`.
- Discount fuzzy token hits by **0.5x** so exact and prefix hits always outrank typo matches.

### Speed Budget on a 5,000-Record Ledger

Assuming 5,000 records averaging 2 KB (~10 MB text, ~30,000 unique vocabulary tokens):

- **In-memory index build:** Inverted index (`Map<string, Posting[]>`) plus vocabulary length buckets builds in **< 60 ms** once records are parsed (cold disk read + YAML parse on Node 22: ~200 to 350 ms).
- **Long-lived processes (`brain app`, MCP server):** Keep the index in memory and refresh only files whose `mtimeMs` or `size` changed (or immediately on workspace write endpoints). Target query latency: **< 15 ms p95**.
- **CLI (`brain find`):** Optionally cache serialized postings in gitignored `.brain/search-index.json` keyed by relative file path, `mtimeMs`, `size`, and index format version (rebuilt cleanly if missing or corrupt; never committed).
  - Cold CLI query budget (5,000 records): **< 500 ms**
  - Warm CLI query budget (5,000 records, excluding Node startup): **< 50 ms**

---

## 4. Clear Graphical Views in `brain app`

Add a small, standalone `packages/app/public/charts.js` module generating **plain inline SVG** (no chart library, no bundler, no external assets). Fold these into existing pages rather than bloating the sidebar.

### Four Graphical Views

1. **Goal and Milestone Timeline (on the Goals page):**
   - Horizontal SVG timeline from the earliest active goal's `created` (or 30 days ago) to the furthest `target_date`, with a labeled vertical `Today` line.
   - One row per active goal showing a track bar to `target_date`, a vertical tick for `review_date`, and clickable diamond markers for linked milestones (`kind: milestone`) styled by state (Done, Active/Ready, Late, Proposed).
2. **Project Progress Bars and Step Strip (on the Plans page and individual Project record pages):**
   - On Plans: one segmented horizontal SVG bar per `kind: project` work item showing counts and proportions of steps (`done`, waiting on verification, `active`/`ready`, `blocked`/failed verification) plus an exit-clock badge (`review_date` countdown or days overdue).
   - On a Project record page: a numbered step strip grouped by `step` number (showing parallel steps stacked vertically) with explicit text badges for Step report and Verification verdicts (`pass`/`fail`).
3. **Fact Freshness and Sync Map (on the Knowledge page):**
   - Top stacked SVG health bar summarizing all active `FACT` and `SURF` records across four buckets: `Out of sync (G6/G7)`, `Stale`, `Due within 7d`, and `Fresh`.
   - Below it, a compact clickable tile grid grouped by `subject` (`price`, `lead_time`, `product_spec`, `other`) or owner. Each tile shows ID and age in days, links to `#r/<ID>`, and lets a person jump directly to "Mark verified" or "Change the claim" (SPEC-0019).
4. **Fact Lineage and Impact Dependency Graph (on Knowledge and individual Fact record pages):**
   - Powered directly by SPEC-0024 `depends_on` and SPEC-0004 `cites`.
   - Deterministic left-to-right layered SVG DAG: `Upstream facts` -> `Selected fact` -> `Downstream facts` -> `Cited surfaces` (capped at depth 3 and 30 nodes with a "+N more; run `brain trace`" overflow pill).
   - Solid arrows for `depends_on`, dashed arrows for `cites`, with sync badges (`OK`, `G7`, `G6`, `Stale`) inside each node box.

### Accessibility (REQ-154 Compliance)

- Every `<svg>` includes `role="img"`, `<title>`, and `<desc>` wired via `aria-labelledby`.
- **Never color alone:** Every state pairs theme-aware WCAG 2.2 AA CSS variables (light and dark) with explicit words/abbreviations (`OK`, `G6`, `G7`, `Late`, `Stale`), distinct shapes (circle, diamond, triangle), and line styles (solid vs dashed).
- **Keyboard and screen-reader parity:** Interactive SVG bars, tiles, and nodes are wrapped in `<a href="#r/...">` links with visible `:focus-visible` outlines. Every chart includes a keyboard-accessible "View as table" toggle (or visible summary table) with semantic `<table>` markup.
- **Responsive and reduced motion:** SVGs scale cleanly via `viewBox` down to 360 px wide, wrapped in a keyboard-focusable (`tabindex="0"`) horizontal scroll region when wide. Zero animations when `prefers-reduced-motion: reduce` is set.

---

## 5. Viewable Version of Projects: SPEC-0005 vs Project Status Page Export

**Recommendation: Build a focused, read-only "Project Status Page" export (`brain status-page`), and defer full SPEC-0005.**

### Why Not Full SPEC-0005 Right Now

1. **Oversized scope:** SPEC-0005 (`docs/specs/ledger-site.md`) adds a new package (`@company-brain/site`), 9 page templates, `git log` history parsing per record, a Calendar view, a Metrics chart suite, a browser search index, AND new goal KPI schema fields (`target`, `unit`, `direction`) plus `brain reading`.
2. **Path collision:** SPEC-0005 REQ-070 defaults its output to `site/`, which is now occupied by SPEC-0012 (`site/index.html` and `site/docs/`).
3. **Overlap with `brain app`:** Teammates already have `brain app` for day-to-day browsing. What the founder specifically asked for is *"the option to have a viewable version of the projects to make sure things are still up to date"*.

### What `brain status-page` Produces

- **Command:** `brain status-page [--out <path>] [--project <WI-id>] [--as-of <YYYY-MM-DD>]`
  - Defaults to `status-page/index.html` (gitignored; refuses if `<path>` is inside `<ledger>`).
  - Emits one self-contained, deterministic static HTML file (embedded CSS and inline SVG, zero external hosts, works with JavaScript disabled, all record text HTML-escaped as in SPEC-0005 REQ-085, no forms or write buttons).
- **Proof that things are up to date:**
  1. **Currency & Integrity Banner:** Ledger name, `as-of` date, git short commit hash (when run inside a git repo, or "no git commit" when not), `brain check` gate summary (G1 to G7 pass/fail counts), total `checkWarnings` count, and last `held` weekly review date.
  2. **Goals & Projects Grid:** For each active goal and `kind: project` work item: owner (with resolved holder if `role:`), status, `target_date`, `review_date` with exit-clock status (`On track`, `Due in N days`, `OVERDUE by N days`), inline SVG step progress bar (`done`, `waiting verification`, `active/ready`, `blocked`), last-touched date (latest `updated` across the project and all child steps, reusing REQ-269 logic), and any unapproved scope-lock warnings (SPEC-0016).
  3. **Fact & Surface Verification Proof Table:** Every active `FACT` and `SURF` (or those linked to `--project`) with `owner`, `updated`, `verified` (explicitly showing `never` when unset), freshness status (`Fresh, 18d left` vs `STALE by 12d`), and gate status (`In sync`, `G6 OUT OF SYNC`, `G7 UPSTREAM CHANGED`).

This single-file export can be opened locally, attached in a stakeholder update, or archived as a CI artifact, and its HTML section renderer can later plug straight into SPEC-0005 if the full site is ever built.

---

## 6. To-Do List Generator (`brain todo`)

Build a deterministic pure function `buildTodo(ledger, proposals, today, options)` in `packages/ledger/src/todo.ts`. No model calls, no writes, zero duplicated business rules: it composes `agendaFor`, `checkLedger`, `checkWarnings`, `listProposals`, `listProposedInPlace`, and `buildDigest`.

### Command and Workspace View

- **CLI:** `brain todo --day | --week | --month [--as <handle> | --all] [--format text|md|json]`
  - Default person resolution matches `brain today` (`--as`, else `BRAIN_AS`, else first active owner in `config.yaml`). `--all` shows everyone grouped by owner.
- **Workspace (`brain app`):** Add `GET /api/todo?horizon=day|week|month&as=<handle>` and a **Day / Week / Month** segmented switch at the top of the existing **Today** page (plus a "Copy Markdown" button), avoiding a new sidebar link.

### Horizon Rules

- **`--day` (today):** Overdue work, carried-over planned items, planned for today (with `estimate_minutes`, `when`, and total vs `day_minutes`), due today, overdue/today routines, un-snoozed triage items, owned G6/G7 out-of-sync fixes, owned stale facts/surfaces already past `fresh_days`, and waiting proposals count.
- **`--week` (rolling 7 days, `today` to `today + 6`):** Everything in `--day`, plus work items and milestones due in the next 7 days, routines due in 7 days, stalled items (`STALL_DAYS = 7`), projects with `review_date` in 7 days, facts/surfaces expiring within 7 days, and a weekly review reminder if no `held` review exists in the last 7 days.
- **`--month` (rolling 30 days, `today` to `today + 30`):** Grouped into Now/Overdue, This Week, and Weeks 2 to 4: goals and milestones with `target_date`/`review_date` in 30 days, projects with `review_date` in 30 days, work items due in 30 days, recurring routines shown once with cadence and next due (no daily spam), and facts/surfaces expiring within 30 days.

### Concrete Output Examples (Today = 2026-12-01)

**`brain todo --day --as maya --format md`**
```markdown
# To Do for maya (Day: 2026-12-01)
Capacity: 110 / 360 min planned

## Do today (planned and overdue)
- [ ] WI-0014 [OVERDUE 2d] Confirm winter shipping cutoff (due 2026-11-29, 30m)
- [ ] WI-0012 [PLANNED] Reply with cargo bike mount list (20m, after standup)
- [ ] WI-0001 [ROUTINE weekly] Publish winter riding guide (due 2026-12-01, 60m)

## Fix facts and copies (G6 / G7 / stale)
- [ ] SURF-0002 [G6 OUT OF SYNC 4d] website: shipping policy (cites FACT-0001) -> brain verify SURF-0002
- [ ] FACT-0004 [STALE 11d] Wholesale minimum order quantity (verified never) -> brain verify FACT-0004

## Inbox and triage
- [ ] Triage 2 item(s): WI-0019, WI-0020
- [ ] Review 3 waiting proposal(s): brain proposals --in-place
```

**`brain todo --week --as maya`**
```text
To Do for maya (Week: 2026-12-01 to 2026-12-07)

Overdue and stalled (2)
  [OVERDUE 2d] WI-0014  Confirm winter shipping cutoff (due 2026-11-29)
  [STALLED 9d] WI-0009  Audit warehouse stock counts (active, updated 2026-11-22)

Due this week (3)
  2026-12-01  WI-0001  [routine/week] Publish winter riding guide
  2026-12-04  WI-0021  [milestone] Q4 dealer onboarding checkpoint 2 of 3
  2026-12-05  WI-0016  [project review] Trail light v2 launch (review_date 2026-12-05)

Facts and surfaces needing verification (3)
  [G6 4d]       SURF-0002  website: shipping policy
  [STALE 11d]   FACT-0004  Wholesale minimum order quantity
  [EXPIRES 4d]  FACT-0007  Battery cell supplier unit price (expires 2026-12-05)

Inbox and rhythm
  Triage: 2 item(s) | Proposals waiting: 3 | Weekly review: none held in last 7 days
```

**`brain todo --month --as maya`**
```text
To Do for maya (Month: 2026-12-01 to 2026-12-31)

Goals and project reviews (3)
  2026-12-05  WI-0016    [project review] Trail light v2 launch
  2026-12-15  GOAL-0002  [review_date] Reach 40 active retail dealers
  2026-12-31  GOAL-0001  [target_date] Ship Q4 commuter light line

Milestones and work due (Weeks 1 to 4)
  Week 1 (12-01 to 12-07): WI-0014 (overdue), WI-0021 (milestone), WI-0001 (routine/week)
  Week 2 (12-08 to 12-14): WI-0024 (task, due 2026-12-10)
  Week 3 (12-15 to 12-21): WI-0022 (milestone, due 2026-12-18)
  Week 4 (12-22 to 12-31): WI-0023 (milestone, due 2026-12-29), WI-0005 (routine/month, due 2026-12-28)

Freshness horizon (6 records expiring by 2026-12-31)
  Already stale or out of sync: SURF-0002, FACT-0004
  Expiring in 30 days: FACT-0007 (12-05), FACT-0009 (12-14), SURF-0004 (12-22), FACT-0011 (12-28)
```

---

## 7. Goal and Milestone Generator

### Record Design: Milestone as a `work_item` Kind, Not a New Record Type

**Decision:** Add `'milestone'` to `WORK_ITEM_KINDS` in `packages/ledger/src/schemas.ts` rather than creating a 9th record type (`MS-`).

Why:
- A 9th record type forces schema, folder, ID prefix (`anyId`), CLI, MCP, workspace form, digest, and proposal inbox changes across the entire codebase.
- `workItemSchema` already carries `goal`, `parent`, `due`, `owner`, `checker`, `status`, `done_test`, `next_action`, and `risk_class`.
- Making `kind: milestone` a work item lets milestones flow automatically through `agendaFor`, `brain todo`, `brain digest`, Board, Goals, and the new SVG timeline.
- **Schema and gate rules for `kind: milestone`:**
  - `superRefine` in `workItemSchema` requires `goal` (must link to a `GOAL-` ID) and `done_test` (the measurable checkpoint criterion).
  - Exempt from G2 (spec first), just like `ticket` and `routine` (REQ-140), because a milestone is a checkpoint against a goal or project rather than a standalone build spec.
  - G1 (one owner), G3 (WIP cap when `active`), and G5 (no orphans) still apply.

### How the Generator Works (Deterministic First, Proposal-Only)

Command: `brain goal-plan` (`packages/ledger/src/goal-plan.ts`).

1. **Mode A, generate milestones for an existing goal:**
   `brain goal-plan <GOAL-id> [--cadence week|biweek|month | --count <1..6>] [--as <handle>] [--dry-run] [--json]`
   - Reads the goal's `metric`, `target_date`, `review_date`, and `owner`.
   - Computes evenly spaced checkpoint dates from `today` to `target_date` (default cadence: `week` if span <= 21 days, `biweek` if 22 to 60 days, `month` if > 60 days; hard cap of 6 proposed milestones per run).
   - Writes one `kind: milestone` work item per checkpoint via `proposeRecord` with `status: proposed`, `goal: <GOAL-id>`, `due: <checkpoint-date>`, `done_test: "Verify progress on <metric> at checkpoint <i/N> (<date>)"`, and `next_action: "Person reviews milestone target and approves in inbox"`.
   - Skips any checkpoint date within 3 days of an existing live milestone on that goal (deterministic dedup).
2. **Mode B, scaffold a brand-new goal (respecting referential integrity):**
   `brain goal-plan --new --title "<title>" --metric "<metric>" --target-date <YYYY-MM-DD> [--review-date <YYYY-MM-DD>] [--cadence ...] [--as <handle>] [--dry-run]`
   - Because `GOAL_STATUSES` is `['active', 'done', 'stopped']` (no `proposed` status), `proposeRecord` writes a new goal proposal file under `ledger/proposals/` rather than writing an active goal directly.
   - To avoid creating dangling `goal:` references that would fail `brain check`, Mode B writes **only the goal proposal** (with the deterministic milestone schedule embedded in its body under `## Suggested milestones`). Once a person runs `brain approve <proposal>`, running `brain goal-plan <GOAL-id>` materializes those checkpoints as proposed milestone work items.
3. **Optional agent enrichment:**
   - An agent (using `ledger://context` and `ledger_get`) can draft sharper milestone titles, numeric interim targets, and concrete `done_test` checks via `ledger_propose` (creating change proposals on the proposed milestones or proposing new milestone work items).
4. **Hard safety boundary:** Neither `brain goal-plan` nor any agent can approve a goal proposal, accept a proposed milestone to `ready`, or mark a milestone `done`. A person always approves in `brain proposals` or the Proposals page.

---

## 8. Three Shippable Pull Requests in Build Order

Each PR includes its spec, code, and tests, passes `pnpm run ci`, and is independently useful if merged alone. Requirements start at `REQ-470`.

### PR 1: Fast Find and Day/Week/Month To-Do Generator (`SPEC-0025`)

- **Spec:** `docs/specs/find-and-todo.md` (SPEC-0025)
- **Packages:** `packages/ledger` (`search.ts`, `todo.ts`), `packages/cli` (`find`, `todo`), `packages/mcp-server` (`ledger_query` extension), `packages/app` (`/api/search`, `/api/todo`, upgraded search palette and Today horizon switch).
- **Why first:** Purely read-only, zero schema changes, highest daily value for humans and agents, and creates the search path that PR 3 later observes.

| ID | Requirement | Done test |
|---|---|---|
| REQ-470 | `searchLedger(ledger, query, options?)` in `packages/ledger/src/search.ts` indexes ids, titles, front matter values, and Markdown bodies with field weights (exact id > title > structured fields > body headings > body), live-record preference, and snippet extraction. Zero new runtime dependencies. | Unit test on a fixture ledger verifies exact-id first, title beats body, `value`/`next_action`/`source` matches return accurate 140-char control-stripped snippets, and terminal records rank below live ones unless filtered. |
| REQ-471 | `searchLedger` supports bounded Damerau-Levenshtein typo tolerance on unique index terms (distance 1 for length 4 to 7, distance 2 for length 8+, 0.5x score discount, disabled for record ID patterns). | Unit test verifies `"suplier"` matches `"Supplier"`, `"leadtime"` matches `"lead time"`, exact matches outrank fuzzy matches, and `"WI-0012"` does not match `"WI-0013"`. |
| REQ-472 | Search performance budget: indexing and querying a generated 5,000-record ledger runs within 500 ms cold and 15 ms p95 warm in memory. Optional CLI cache in gitignored `.brain/search-index.json` (outside `<ledger>/`) rebuilds automatically when stale or corrupt. | Benchmark test in `packages/ledger` asserts warm p95 < 15 ms on 5,000 synthetic records and verifies cache invalidation on file `mtimeMs` change without touching `<ledger>/`. |
| REQ-473 | `brain find <query> [--type] [--status] [--owner] [--limit] [--json]` prints ranked hits with id, type, status, owner, and snippet; writes nothing to `<ledger>/`. | CLI test checks text and `--json` output, filter flags, empty-query usage error (exit 2), and unchanged file hashes under `<ledger>/`. |
| REQ-474 | MCP `ledger_query` accepts optional `query` and `limit` parameters backed by `searchLedger`. Tool count stays exactly 3 (`ledger_get`, `ledger_query`, `ledger_propose`, preserving REQ-030). | MCP server test verifies `tools/list` still returns exactly 3 tools and `ledger_query({ query: "..." })` returns ranked matches with snippets. |
| REQ-475 | `brain app` serves `GET /api/search` and upgrades `drawSearch` (`packages/app/public/app.js`) to show ranked full-text results with field badges and HTML-escaped snippets while keeping REQ-320 "New ..." commands and keyboard navigation. | App test verifies `GET /api/search` ranking, hostile HTML in a matching body is escaped, and keyboard open/select still works. |
| REQ-476 | `buildTodo(ledger, proposals, today, { horizon, person?, all? })` in `packages/ledger/src/todo.ts` deterministically generates `day`, `week` (7 days), and `month` (30 days) lists from `agendaFor`, `checkLedger`, `checkWarnings`, `listProposals`, `listProposedInPlace`, and `buildDigest`. Pure function, no model calls, no writes. | Unit test on a fixed-date fixture (2026-12-01) verifies exact section contents for `day`, `week`, and `month`, including overdue work, planned minutes, routines, G6/G7 fixes, stale facts, and proposals. |
| REQ-477 | `brain todo --day\|--week\|--month [--as <handle>\|--all] [--format text\|md\|json]` prints the checklist, defaults person like `brain today`, exits 0 on valid runs, and writes nothing. | CLI test verifies all three horizons, `--format md` checkboxes, `--format json` keys, unknown handle exit 2, and ledger file hashes unchanged. |
| REQ-478 | `brain app` serves `GET /api/todo` and adds a keyboard-accessible Day / Week / Month horizon switcher plus a "Copy Markdown" button on the Today page without adding a new sidebar item. | App test checks `/api/todo` responses for all horizons, verifies Today renders the switcher cleanly at 360 px width, and confirms no write calls occur. |
| REQ-479 | Docs and `AGENTS.md` updated only for `brain find` and `brain todo`; `pnpm run ci` passes. | `node scripts/check-docs.mjs` passes and CI test suite passes with all REQ-470 to REQ-478 tests green. |

### PR 2: Milestones, Graphical Workspace Views, and Project Status Export (`SPEC-0026`)

- **Spec:** `docs/specs/visuals-and-milestones.md` (SPEC-0026)
- **Packages:** `packages/ledger` (`schemas.ts`, `gates.ts`, `goal-plan.ts`, `status-page.ts`), `packages/cli` (`goal-plan`, `status-page`), `packages/app` (`public/charts.js`, updated Goals/Plans/Knowledge/Record views).
- **Why second:** Delivers human visual clarity, milestone tracking, and the shareable project currency snapshot as one cohesive human-facing release.

| ID | Requirement | Done test |
|---|---|---|
| REQ-480 | `WORK_ITEM_KINDS` in `packages/ledger/src/schemas.ts` adds `milestone`. `workItemSchema` requires `goal` and `done_test` when `kind` is `milestone`. Gate G2 exempts `milestone` (like `ticket` and `routine`); G1, G3, and G5 still apply. | Schema and gate tests verify a milestone without `goal` or `done_test` fails validation, a valid milestone passes G2 without a spec, and existing fixtures remain valid. |
| REQ-481 | `planGoalMilestones(ledger, goalId, options)` and `brain goal-plan <GOAL-id> [--cadence\|--count] [--as] [--dry-run] [--json]` deterministically propose 1 to 6 evenly spaced `kind: milestone` work items (`status: proposed`) via `proposeRecord`, deduplicating dates within 3 days of existing live milestones and never approving anything. | CLI test verifies dry-run writes nothing, live run creates `proposed` milestones passing `brain check`, second run deduplicates cleanly, and no existing file changes. |
| REQ-482 | `brain goal-plan --new --title --metric --target-date` writes one goal proposal under `ledger/proposals/` containing a `## Suggested milestones` schedule, creating no dangling milestone work items before approval. | CLI test verifies proposal file creation, zero dangling `goal:` references, `brain check` passes, and `brain approve` promotes the goal cleanly. |
| REQ-483 | `packages/app/public/charts.js` renders a plain inline SVG **Goal and Milestone Timeline** on the Goals page showing goal bars to `target_date`, `review_date` ticks, a `Today` line, and clickable milestone diamonds. Zero chart dependencies. | App test verifies SVG elements, milestone links (`#r/WI-...`), and empty-state text when no active goals exist. |
| REQ-484 | `charts.js` renders segmented inline SVG **Project Progress Bars** on the Plans page and a **Step Sequence Strip** on Project record pages, showing step states, Verification verdicts, and exit-clock countdowns. | App test on a multi-step project verifies counts in the SVG bar match `brain project` output and exit-clock overdue text appears. |
| REQ-485 | `charts.js` renders a **Fact Freshness and Sync Map** on the Knowledge page (stacked health bar + clickable tile grid grouped by `subject`) and a layered **Dependency Graph** (`depends_on` solid arrows, `cites` dashed arrows, capped at depth 3 / 30 nodes) on Fact record pages. | App test verifies G6, G7, and stale facts appear with explicit text badges (`G6`, `G7`, `Stale`), and depth/node cap renders an overflow label on a 40-node graph. |
| REQ-486 | Accessibility (REQ-154) for all four SVG views: `role="img"`, `<title>`, `<desc>`, non-color status indicators, keyboard-focusable links, a semantic HTML table equivalent, 360 px responsiveness, and `prefers-reduced-motion` support. | Automated DOM/accessibility test checks `role="img"`, `<title>`/`<desc>`, text status labels on every node/bar, table toggle presence, and zero external resource URLs. |
| REQ-487 | `renderStatusPage(ledger, today, options)` in `packages/ledger/src/status-page.ts` builds one self-contained, deterministic static HTML page showing currency banner (commit hash, `as-of` date, G1 to G7 summary, last held review), Goals & Projects cards with inline SVG progress bars and exit clocks, and a Facts & Surfaces verification table (`verified` date, freshness, G6/G7 state). | Unit test checks byte-identical output across two runs, verifies all required currency fields, and confirms hostile Markdown/HTML in record bodies is escaped with zero `<script>` tags or forms. |
| REQ-488 | `brain status-page [--out <path>] [--project <WI-id>] [--as-of <date>]` writes the static HTML file (default `status-page/index.html`), refuses any path inside `<ledger>/`, and leaves `<ledger>/` untouched. | CLI test verifies default output, `--project` filtering, refusal when `--out ledger/out.html` (exit 1, nothing written), and ledger hashes unchanged. |
| REQ-489 | Docs, `.gitignore` (`status-page/`), and `AGENTS.md` updated for milestones, `goal-plan`, and `status-page`; `pnpm run ci` passes. | `check-docs.mjs` and full `pnpm run ci` pass. |

### PR 3: Local Interaction Signals and Self-Improvement Loop (`SPEC-0027`)

- **Spec:** `docs/specs/local-signals.md` (SPEC-0027)
- **Packages:** `packages/ledger` (`signals.ts`, `retro.ts`, `digest.ts`), `packages/cli` (`signals`, `flag`, `retro --with-signals`), `packages/app` (signal hooks + "Flag fact" action), `packages/mcp-server` (read-only signal hooks).
- **Why third:** Depends on PR 1's `searchLedger` (for `search_zero`) and complements PR 2's fact freshness map (for `fact_flag`), while keeping the core ledger untouched if a team opts not to use local signals.

| ID | Requirement | Done test |
|---|---|---|
| REQ-490 | `packages/ledger/src/signals.ts` manages `<parent-of-ledger>/.brain/signals.jsonl` (gitignored): records `search_zero`, `record_open`, `fact_flag`, and `gate_refusal` events; enforces 90-day / 10,000-line rotation; drops queries matching secret/email patterns; disables completely when `BRAIN_NO_SIGNALS=1`. | Unit test verifies sanitization, secret redaction (e.g. `ghp_...`, emails dropped), rotation cap at 10,000 lines, no-op when `BRAIN_NO_SIGNALS=1`, and zero writes inside `<ledger>/`. |
| REQ-491 | `brain find`, `GET /api/search`, and MCP `ledger_query` record `search_zero` on 0-hit queries; `brain app` record view and MCP `ledger_get` record `record_open` with current `stale` and `out_of_sync` booleans; gate refusals in CLI/app/MCP record `gate_refusal` without modifying ledger files. | Integration tests across CLI, app, and MCP verify each event is appended to `.brain/signals.jsonl` while `<ledger>/` file hashes stay identical. |
| REQ-492 | `brain flag <FACT|SURF-id> --reason <outdated\|contradicted\|unclear\|missing_source> [--note <text>]` and a "Flag suspect" button on Fact/Surface pages in `brain app` record a `fact_flag` signal (local only, never edits the record or its status). | CLI and app tests verify valid flags are recorded, non-FACT/SURF IDs are refused, CSRF/origin token checks apply in `brain app`, and the ledger record file is unchanged. |
| REQ-493 | `brain signals [--summary\|--clear] [--json]` prints local 14-day counts (zero-hit searches, hot stale records, flagged facts, gate refusals) or deletes `.brain/signals.jsonl`. | CLI test verifies `--summary`, `--json`, and `--clear` removal with exit 0 even when no signal file exists. |
| REQ-494 | `retroEvidence` (`retro.ts`) gains four optional signal rules (`hot-stale`, `missing-topic`, `flagged-fact`, `proposal-churn`), enabled via `brain retro --with-signals`. Proposals are written via `proposeRecord` as `proposed` work items under the existing `RETRO_MAX_PROPOSALS = 5` cap and `Retro-key:` dedup. | Unit and CLI tests verify thresholds (5+ opens while stale, 3+ zero-hit queries, 1+ human flag, 3+ rejected proposals), dedup on re-run, and cap enforcement. |
| REQ-495 | Gate refusal counts from `signals.jsonl` are printed in `brain retro --with-signals` with an explicit single-machine caveat; `retro.ts` still contains no rule that proposes loosening or removing a gate (preserving SPEC-0021 REQ-364). | Test with 50 `gate_refusal` events verifies refusal counts print in text/`--json` output and zero gate-change proposals are generated. |
| REQ-496 | `buildDigest` (`digest.ts`) accepts an optional pre-loaded `signalSummary` (staying pure per REQ-268/REQ-274) and prints a compact local friction summary when present, writing nothing. | Unit and CLI tests verify `brain digest` displays the summary when `.brain/signals.jsonl` has findings, omits it cleanly when absent, and leaves `<ledger>/` hashes identical. |
| REQ-497 | `brain retro --with-signals` and `brain app` never auto-approve, never edit `AGENTS.md`, `config.yaml`, or existing records, and sanitize all query/note strings through `oneLine` and HTML escaping. | Source-import test (matching REQ-369), hostile query injection test in `brain app` and `brain retro`, and full ledger before/after diff check. |
| REQ-498 | Docs, `.gitignore` (`.brain/`), and `AGENTS.md` updated to document local signals, privacy rules, and `--with-signals`; `pnpm run ci` passes. | `check-docs.mjs` and full `pnpm run ci` pass. |

### Left for Later (Explicitly Out of Scope)

- **Full SPEC-0005 multi-page static site** (`brain site`, git commit history per record, Calendar page, Metrics chart page, numeric KPI readings via `brain reading`).
- **SQLite index** rebuilt from the ledger (roadmap item; revisit if ledgers exceed ~10,000 records).
- **Team-wide / hosted signal aggregation** (requires a shared server under the planned Team tier of SPEC-0013; Core stays strictly local).
- **AI-authored goal/milestone drafting skill** (`brain-plan-goal` plugin skill; add only after deterministic `brain goal-plan` proves useful in practice).
- **External notifications, calendar sync, and scheduled pushes** (kept out of Core by design).

---

## 9. Verdict and Biggest Risks

### Verdict

**Approve the three-PR scoped plan, ship PR 1 and PR 2 first, and gate PR 3 on real weekly usage.**

`company-brain` already has an unusually disciplined core (gates G1 to G7, `brain digest`, `brain review`, `brain retro`, `brain trace`, `brain render`, `brain scan`, and `brain app`). The biggest strategic truth sitting in `README.md` is that **20+ built specs are still drafts and untested on real teams**. PR 1 (Fast Find + Day/Week/Month To-Do) and PR 2 (plain SVG visuals + Milestones + Project Status Page) directly remove adoption friction for human teammates and design partners. PR 3 (Local Signals feeding `brain retro`) is clean and safe as designed, but it only pays off once a team is actually logging misses, running `brain retro`, and clearing `brain proposals` every week.

### Biggest Risks

1. **Draft-spec debt and scope sprawl (High):**
   Adding SPEC-0025 through SPEC-0027 on top of 20+ unapproved draft specs (SPEC-0017 alone has 10 open questions; SPEC-0021 has 9) risks locking in unvalidated assumptions. Mitigation: keep each PR strictly bounded to its REQ table, freeze further feature specs after PR 2/3, and run four consecutive weekly reviews on a real team ledger before starting SPEC-0005 or SQLite indexing.
2. **Inbox and UI clutter (High):**
   Between `brain import`, `brain retro`, `brain retro --with-signals`, and `brain goal-plan`, four generators can now write to the same proposal inbox. If thresholds are too low, a small team faces alert fatigue and stops opening Proposals. Similarly, adding four graphical views and horizon to-dos could break the calm workspace feel if dumped into new sidebar pages. Mitigation: keep `RETRO_MAX_PROPOSALS = 5`, cap `brain goal-plan` at 6 milestones per run, tuck all new visuals and the Day/Week/Month switcher into existing `brain app` pages, and never auto-run generators in the background.
3. **Trust, privacy, and false confidence (Medium-High):**
   - *Agent boundary erosion:* "Self-improvement" often tempts builders into letting agents auto-fix stale facts or relax noisy gates. Mitigation: enforce `proposeRecord` only, keep `brain guard` active, keep MCP at 3 tools with no approve tool (REQ-030, REQ-033), and keep `gate_refusal` signals observational only.
   - *Local privacy and dirty repos:* Logging raw search queries can accidentally persist pasted tokens or pollute git diffs. Mitigation: store `.brain/signals.jsonl` outside `<ledger>/` and gitignored, redact secret/email patterns before write, support `BRAIN_NO_SIGNALS=1`, and provide `brain signals --clear`.
   - *Visual false confidence:* Pretty progress bars and status pages can hide unverified assumptions. Mitigation: every SVG view and `brain status-page` export must foreground `verified: never`, G6/G7 failures, overdue `review_date` exit clocks, and the exact `as-of` date and commit hash.