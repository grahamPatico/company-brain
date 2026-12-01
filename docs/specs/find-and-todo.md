# Spec: fast find and the day, week and month to-do list (brain find, brain todo)

- Ledger: SPEC-0025, for work item WI-0034
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0025 is the authority on status)
- Updated: 2026-12-01
- Depends on: phase 1 (the record contract, REQ-030 and REQ-033 exactly three MCP tools), SPEC-0010 (the workspace, `agendaFor`, the search palette of REQ-151, accessibility REQ-154; draft), SPEC-0016 (date warnings and freshness limits; draft), SPEC-0017 (the digest helpers `lateItems`, `stalledItems`, `reviewStatus`; draft), SPEC-0015 (`listProposals`, `listProposedInPlace`; draft), SPEC-0019 (the "New ..." palette entries of REQ-320; draft), SPEC-0024 (gate G7; draft)
- Design source: the founder's request of 2026-12-01 (fast find, and a daily, weekly and monthly to-do list), scoped by an outside review the same day by Gemini 4 Neon, kept at [docs/reviews/2026-12-01-neon-improvement.md](../reviews/2026-12-01-neon-improvement.md). This spec is the review's "PR 1" (REQ-470 to REQ-479). Its PR 2 (milestones, graphical views, a project status page) and PR 3 (local signals) are not part of this spec.

The code was built against this draft on 2026-12-01 at the owner's request, before any approval. The spec stays a draft for the owner to review, and WI-0034 stays proposed.

## In order to

Make the ledger quick to search and quick to act on. Today the workspace palette matches only ids and titles, `brain list --text` and `ledger_query` do an unranked substring match, and `brain today` covers one day. With this spec one search engine ranks every record by where a query matches (id, title, fields, body), forgives a typo, and serves the CLI, the MCP server and the workspace; and one pure function turns the ledger into a day, week or month checklist for a person, built only from checks that already exist.

## What the research says

Read from the code on 2026-12-01. Graded tested unless said otherwise.

- `queryRecords` (`packages/ledger/src/query.ts`) filters by type, status and owner and does a case-insensitive substring match over string field values and the body, sorted by id. `brain list --text` and MCP `ledger_query` (`text`) use it. There is no ranking and no snippet.
- The workspace palette (`drawSearch` in `packages/app/public/app.js`) matches `id` and `title` by substring in the browser and shows 12 results. It also offers "New ..." entries for the five editable types (REQ-320). Enter opens the first result; `/` and Cmd+K open it.
- `agendaFor` (`agenda.ts`, REQ-146) returns one person's planned, carried over, due, routines (due within 7 days) and triage items, and the planned minutes against `day_minutes`. It covers today only.
- `buildDigest` (`digest.ts`) is built from exported helpers: `lateItems`, `stalledItems` (7 days, `STALL_DAYS`), `closedBetween` and `reviewStatus` (a review overdue after 7 days). Its proposal count is `listProposals` plus `listProposedInPlace`. It reads no file.
- `checkLedger` returns G6 problems on surfaces and G7 problems on facts. `checkWarnings` returns `fresh` warnings for stale facts and surfaces and `clock` warnings for projects past `review_date`. `lastConfirmed`, `factFreshLimit` and `surfaceFreshLimit` (`freshness.ts`) give the date a freshness limit runs from and its length.
- The MCP server (`packages/mcp-server/src/server.ts`) loads the ledger on every call and keeps no state. The workspace server does the same per request.
- Goals have `target_date` and `review_date`. There is no milestone kind (that is the review's PR 2).

## Decisions this spec makes

1. **One engine, three surfaces.** `searchLedger` in `packages/ledger/src/search.ts` is the only search code. `brain find`, MCP `ledger_query` with `query`, and `GET /api/search` call it. No new runtime dependency.
2. **Search only reads.** No command or route in this spec writes a file, inside or outside the ledger. No search query is logged anywhere.
3. **The index is built per call.** The CLI, the MCP server and the workspace build the in-memory index from the loaded ledger on each search. The review's on-disk CLI cache (`.brain/search-index.json`) and a long-lived index that refreshes changed files are later work (see below): the measured build time on 5,000 records does not need them yet.
4. **The to-do list is composed, not invented.** `buildTodo` takes its items only from `agendaFor`, `lateItems`, `stalledItems`, `reviewStatus`, `checkLedger` (G6 and G7), `checkWarnings` (`fresh` and `clock`), `listProposals` and `listProposedInPlace`, plus dates already on records (`due`, `planned_for`, `review_date`, `target_date`, and the freshness limit of a fact or surface). It adds no rule of its own about what is late, stalled or stale.
5. **To-do writes nothing and decides nothing.** It is a list for a person. It never changes a status, a plan or a date, and an agent may print it.
6. **No new page.** The workspace gets a Day / Week / Month switch and a Copy Markdown button on Today, and a better palette. The sidebar does not change.

## Scope

In: `search.ts` (tokenizer, index, ranking, typo tolerance, snippets); `brain find`; optional `query` on MCP `ledger_query`; `GET /api/search` and the upgraded palette; `todo.ts` with `buildTodo`, `buildTodoAll` and text and Markdown formatters; `brain todo`; `GET /api/todo` and the Today switch; tests, a guide section, README and `AGENTS.md` lines.

Out: an on-disk index or cache; logging searches or opens (the review's PR 3); milestones, charts and a status page (the review's PR 2); a new MCP tool or resource; a new sidebar item; any write from `brain find` or `brain todo`; stemming beyond a few English suffixes; a search syntax (quotes, fields, boolean operators).

## Limits

- Ranking is a weighted term count (BM25 style per field group), not a language model. A query that shares no word, prefix or near spelling with a record does not find it.
- Typo tolerance is one edit for words of 4 to 7 characters and two for longer words, on the index's own words. It does not apply to record ids, numbers or words of 3 characters or fewer.
- A query is cut to 200 characters and its first 12 words.
- The month horizon is 30 days from today, not a calendar month.
- The proposal count is for the whole ledger: a proposal carries no owner (as in the digest, REQ-271).

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id; `brain check` on `./ledger` reports no new problem; and on the demo ledger (`examples/demo/ledger`) with today fixed at 2026-12-01, `brain find wintr shiping` (two typos) lists the winter lights shipping fact FACT-0001 first with a snippet, `brain todo --week --as maya` prints the week's list, `brain todo --day --format md` prints a checklist, and both leave every file under the ledger unchanged.

## Requirements

### Search

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-470 | `searchLedger(ledger, query, options?)` in `packages/ledger/src/search.ts` returns ranked hits over every loaded record. Text is NFKC normalized, lowercased and split on anything that is not a letter or digit, except that a record id such as `WI-0012` stays one token (its number is also indexed). Words of 5 or more characters lose one trailing `ing`, `ed`, `es` or `s`. Each hit has `id`, `type`, `title`, `status`, `owner`, `score`, `match` (`id`, `title`, `field`, `heading` or `body`: where it scored most), `field` (the front matter field name when `match` is `field`), `snippet` and `fuzzy`. Weights: the whole query equal to the id +100; a one-word query that is a prefix of the id, or the whole query found as a phrase in the title, +40; then per word, title 20, front matter values 12 (every string field except `id`, `type`, `title`, `status` and dates, including list items and `sources` refs and notes), body headings 8, body text 5, each scaled by a BM25 term weight (k1 1.2, b 0.75) within its field group; +15 when every query word matched. Records with a terminal status score 0.6 times, unless the caller filters by status. Filters: `type`, `status`, `owner` (the owner as written or the person holding the role). `limit` defaults to 20 and is at most 200. Ties sort by id. The snippet is at most 140 characters around the first match in the best field other than the id and title (or the start of the most useful field when only the title or id matched), passed through `oneLine`. An empty query returns no hits. No new runtime dependency. | packages/ledger (search.ts) | exact id first; title beats body; a `value`, `next_action` or `source` match has a snippet with the match and no control character; a retired record ranks below a live one, and not when filtered by status |
| REQ-471 | A query word with letters and no digits, of 4 to 7 characters, also matches index words at Damerau-Levenshtein distance 1; one of 8 or more, distance 2. Fuzzy matches score 0.5 times and set `fuzzy`. A query word that is a prefix of an index word matches it at 0.8 times. A query word not in the index that splits into two index words matches both, and two query words that join into an index word match it, each at 0.8 times. Record ids and numbers match exactly or by prefix only. | packages/ledger (search.ts) | `suplier` finds "Supplier"; `leadtime` finds "lead time"; an exact match outranks a fuzzy one; `WI-0012` does not find a record that only says `WI-0013` |
| REQ-472 | Search speed on a generated ledger of 5,000 records: building the index and running a warm query each stay inside a budget. The test asserts generous bounds so a loaded CI runner does not flake (index build under 5 seconds, warm queries under 100 ms on average) and prints the measured build time and the average and 95th percentile of warm queries; the target is under 15 ms at the 95th percentile. | packages/ledger (search.ts) | the bounds hold on 5,000 synthetic records, and the numbers are logged |
| REQ-473 | `brain find <query...> [--type <type>] [--status <status>] [--owner <handle>] [--limit <n>] [--json]` prints one line per hit (id, type, status, owner, where it matched and the title) with the snippet indented below, or `No records match.`; `--json` prints `{ query, total, hits }`. The words of the query are joined with spaces. An empty query, an unknown type or a `--limit` that is not 1 to 200 exits 2. It exits 0 otherwise, whatever it finds, and writes nothing. Record text is printed through `oneLine`. | packages/cli | text and JSON output, filters, exit 2 on an empty query and a bad limit, no file under the ledger changed |
| REQ-474 | MCP `ledger_query` takes an optional `query` (at most 200 characters). With it, the tool returns `{ total, trust, note, query, hits }` from `searchLedger` with the same `type`, `status` and `owner` filters and `limit` (default 20, at most 50); without it, it behaves exactly as before. The tool list stays exactly `ledger_get`, `ledger_query` and `ledger_propose`. | packages/mcp-server | three tools; `ledger_query({ query })` returns ranked hits with snippets; the old `text` filter still works |
| REQ-475 | `brain app` serves `GET /api/search?q=<query>&limit=<n>` (and optional `type`, `status`, `owner`), returning the `searchLedger` result as JSON, with `limit` at most 50; a missing or empty `q` returns no hits. The palette (`drawSearch`) shows the local id and title matches at once, then, 80 ms after the last key, the ranked results from `/api/search`, each with a text badge for where it matched (Id, Title, the field name, Heading or Body), a Fuzzy badge for a typo match, and the snippet. It keeps the "New ..." entries of REQ-320 first, Enter opening the first result, and `/` and Cmd+K. A late answer for an older query is dropped. Every record text is inserted as text, never as HTML. | packages/app | `/api/search` ranks and limits; a body with `<script>` comes back as JSON text; the palette code fetches `/api/search`, keeps the New entries and uses no `innerHTML` |

### The to-do list

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-476 | `buildTodo(ledger, proposals, today, { horizon, person })` in `packages/ledger/src/todo.ts` returns one person's list for `day` (today), `week` (today and the next 6 days) or `month` (today and the next 29 days): `from`, `to`, the day's capacity from `agendaFor`, five sections and an inbox. **Overdue and stalled**: the person's late work (`lateItems`), work carried over from an earlier `planned_for` and, for week and month, stalled work (`stalledItems`). **Planned**: work with `planned_for` from today to `to`. **Due**: live work not in triage, not a project, due from today to `to` (a routine once, with its cadence; for month, with the week of the window it falls in). **Goals and project reviews**: the person's projects past `review_date` (`clock` warnings) or with `review_date` in the window, and active goals with `review_date` or `target_date` in the window. **Facts and copies**: the person's surfaces failing G6 and facts failing G7, stale facts and surfaces (`fresh` warnings), and current facts and active surfaces whose freshness limit runs out in the window. **Inbox**: the person's unsnoozed triage items, the number of proposals waiting (all owners), and whether a weekly review is overdue (`reviewStatus`). A record appears once, in the first section that lists it; items are sorted by date, then id. `buildTodoAll` returns one list per current owner, in `config.yaml` order. Both are pure: no file read, no write, no model call. | packages/ledger (todo.ts) | on a fixture with today 2026-12-01, the day, week and month lists hold exactly the expected ids in each section, with planned minutes, a routine once, G6, G7, stale and expiring records, triage and proposals |
| REQ-477 | `brain todo [--day \| --week \| --month] [--as <handle> \| --all] [--format text\|md\|json]` prints the list. The default horizon is day and the default person is the one `brain today` uses (`--as`, else `BRAIN_AS`, else the first owner). `--format md` prints a Markdown checklist (`- [ ]` per item); `--format json` prints the object (with `--all`, `{ horizon, today, from, to, people }`). More than one horizon, `--as` with `--all`, an unknown handle or an unknown format exits 2. It exits 0 otherwise and writes nothing. Record text is printed through `oneLine`. | packages/cli | the three horizons, the Markdown checkboxes, the JSON keys, `--all`, exit 2 cases, no file under the ledger changed |
| REQ-478 | `brain app` serves `GET /api/todo?horizon=day\|week\|month&as=<handle>`: the `buildTodo` object plus its Markdown as `markdown`; a bad horizon or handle is a 400. Today gets a Day / Week / Month switch (a group of buttons with `aria-pressed`, usable from the keyboard) and a Copy Markdown button that copies the list for the chosen horizon, or shows it in a read-only text box when the clipboard is not available. Day shows the Today page as before; Week and Month show the list. No new sidebar item, and no write call. | packages/app | `/api/todo` for each horizon and the 400s; the view code has the switch, `aria-pressed`, the copy button, no `post(` and no `innerHTML`; the sidebar is unchanged |
| REQ-479 | The workspace guide, the README (command map, workspace text and the What is built table) and `AGENTS.md` describe `brain find` and `brain todo` as built on a draft spec; `AGENTS.md` says an agent may run both and that they write nothing. `pnpm run ci` passes. | docs, README.md, AGENTS.md | the docs check passes; a test reads the guide and `AGENTS.md` for both commands |

## Changes from the review

- The month horizon is 30 days (today and the next 29), to match "week is 7 days" (today and the next 6). The review's month example ran to day 31.
- REQ-472's assertion is "under 100 ms on average for a warm query, under 5 seconds to build the index", with the measured numbers printed, instead of "15 ms at the 95th percentile". A timing assertion that tight fails on a loaded CI runner for reasons that have nothing to do with the code. 15 ms stays the target.
- The optional on-disk CLI cache (`.brain/search-index.json`) is not built, and the MCP server and workspace do not keep an index between calls (decision 3). Both are later work.
- Milestones are not part of this spec, so the to-do list has no milestone section. Goals with `review_date` or `target_date` in the window stand in for them until the review's PR 2.
- `buildTodo` uses the digest's exported helpers (`lateItems`, `stalledItems`, `reviewStatus`) rather than calling `buildDigest` whole: they are the same rules, and `buildDigest` also computes metrics the list does not need.
- The review counts "facts expiring within 7 days" only for week. Here the window decides for every horizon, so day lists a fact whose limit runs out today.
- A prefix match (0.8 times) and the compound rule ("leadtime" and "lead time") are spelled out, since the review's done test needs them and its ranking list did not say how.
- `brain find` takes the query as words (`brain find lead time`), and `--json` prints `{ query, total, hits }`.

## Later work

- A long-lived index in the workspace and the MCP server that refreshes only changed files, and the on-disk CLI cache, once ledgers are large enough to need them.
- Logging zero-hit searches for the retro, only as the review's PR 3 describes (local, opt-out, never inside the ledger).
- Milestones in the to-do list, once a milestone kind exists (the review's PR 2).
- Search syntax: quoted phrases and `field:value`.

## Open questions for the owner

1. Is day the right default horizon for `brain todo` when no flag is given?
2. Should the to-do list include other people's G6 and G7 problems on records the person cites, or only records the person owns (this draft)?
3. Should `brain find` replace `brain list --text`, or should both stay?
