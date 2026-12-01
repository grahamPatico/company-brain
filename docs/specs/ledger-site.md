# Spec: the ledger site (a generated, read-only web view)

- Ledger: SPEC-0005, for work item WI-0008
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0005 is the authority on status)
- Updated: 2026-11-30
- Depends on: SPEC-0003 (role owners), SPEC-0004 (surfaces, timeline, metrics)
- Design source: [docs/design/outline.md](../design/outline.md), section 3 (L8 views: "boards, docs, the daily digest and the weekly review are all views of that one record") and the Phase 1 deliverable "a generated static board and calendar"

## In order to

Let anyone on the team, technical or not, open one page and see the current state of the company in 30 seconds: what is wrong now and who owns it, how each goal is tracking, which pages outside the ledger are out of date, and who changed what and when. And let them find any record by typing a few words. All of it generated from the ledger, so the view can never disagree with the record.

## Scope

In: a `brain site` command that writes a static website from the ledger and its git history; pages for today's state, each record, each record type, goals, surfaces, the timeline, metrics and a calendar; full-text search in the browser; optional KPI targets and dated readings on goals, with a `brain reading` command to add one.

Out:

- Editing in the browser, a server, logins or accounts. The site is read only. Changes go through `brain` or `ledger_propose`, as now.
- Publishing the site anywhere. Building it is a check; putting it on a public or shared host is an outside Action behind Human OK and needs its own decision.
- Connectors that write KPI readings. A connector, when one exists, adds a reading through the same path a person uses.
- New MCP tools (REQ-030 stands) and any new append-only file (REQ-066 stands: readings live in the goal record).
- Vector or semantic search. Full-text search first, per the outline.

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id; `brain check` passes on `./ledger`; CI builds the site for `./ledger` and keeps it as a build artifact; building twice from the same commit gives identical files; and a person who has not seen this ledger, given only the home page of the site built from a test ledger with one out-of-sync surface, one overdue work item and one goal behind target, names all three and their owners within 30 seconds (recorded as a review, REV record).

## Requirements

### Build

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-070 | `brain site [--out <dir>]` (default `site/`, which is gitignored) writes a static site: HTML pages, one stylesheet, one small script for search and filters, and a JSON search index. It reads the ledger and its git history and writes nothing inside the ledger. It refuses, writing nothing, if `<dir>` is inside the ledger folder. Pages load no fonts, scripts or images from other hosts. | site, cli | site build and refusal |
| REQ-071 | Output is deterministic: the same ledger at the same commit gives byte-identical files. Every page shows the commit it was built from and the build date taken from that commit, not the clock. | site | deterministic build |
| REQ-072 | Every page works with scripts turned off: all content and links are in the HTML. Search and filters are the only parts that need the script. | site | pages without script |

### Pages

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-073 | The home page, "Today", shows in this order: `brain check` problems grouped by gate; surfaces out of sync, oldest first, with owner and days; work items that are overdue or blocked; active work per person against cap; goals with their latest reading against target; open misses and the repeat rate. Each line names an owner and links to its record. An empty section says so in one line. | site | home page sections and order |
| REQ-074 | Each record has a page showing its title, id, type, a status badge, owner and checker (a role shown with its current holder), every front matter field, the body rendered from Markdown, links to the records it links to, and backlinks from records that link to it (for a fact, every surface that cites it). Gate problems on the record are shown at the top. | site | record page fields, links and backlinks |
| REQ-075 | Each record page has a History section: every commit that touched the record's file, newest first, with date, author name as recorded in git, commit subject and short hash; and the record's dated body sections (Changed, Verified, Stopped, Handed off, Reading). If git history is unavailable the section says so; it never guesses. | site | record history from git |
| REQ-076 | Browse pages: one list per record type with status, owner and updated date, sortable and filterable by status and owner; a page per owner listing their live records and active work against cap; a page per goal listing its work items as a tree by `parent`. | site | browse pages |
| REQ-077 | A Surfaces page lists every surface grouped by the fact it cites and by owner, marking each in sync or out of sync with days. It answers "where is this fact repeated" for every fact. | site | surfaces page |
| REQ-078 | A Timeline page lists the same events as `brain timeline` plus commits that touched the ledger, oldest first, with filters by record type and owner. | site | timeline page |
| REQ-079 | A Metrics page charts each series in `ledger/metrics.jsonl` over time (open work, overdue, out of sync, oldest days out of sync, open misses, repeat rate), with the plain-language definition next to each chart and the numbers available as a table. | site | metrics page |
| REQ-080 | A Calendar page lists due dates, target dates and review dates by week, past ones marked as missed or met from the record's status. | site | calendar page |

### Search

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-081 | Search runs in the browser from the index file, with no server. It matches ids, titles, front matter values and body text, case-insensitive. An exact id match comes first, then title matches, then the rest. Each result shows id, type, status, owner and a short excerpt. | site | search ranking |

### Goals and KPIs

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-082 | A goal may have `target` (a number), `unit` (text) and `direction` (`up` or `down`, which way is better). | ledger | goal KPI fields |
| REQ-083 | `brain reading <GOAL-id> <value> --source "<where it came from>" [--date <date>]` appends a dated "Reading" section with the value and source to an active goal's body and sets `updated`. It refuses a non-numeric value, a goal that is not active, or a missing source. `brain timeline` lists readings. | cli | reading pass and refusals |
| REQ-084 | Each goal page charts its readings over time against its target and target date, and states on track or behind: behind when the latest reading is on the wrong side of a straight line from the first reading to the target at the target date. A goal with no readings says so. | site | goal chart and on-track rule |

### Safety and quality

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-085 | Record bodies are untrusted. Markdown is rendered with raw HTML escaped, links to other hosts get `rel="noopener noreferrer nofollow"`, and no text from a record can add a script, style or event handler to a page. | site | hostile body is escaped |
| REQ-086 | Pages are usable from 360 pixels wide, have light and dark themes that follow the system setting, can be used with the keyboard alone, and meet WCAG 2.2 AA contrast. Status is never shown by color alone. | site | layout, theme, keyboard and contrast checks |
| REQ-087 | Each record page says how to propose a change: the `brain` command for its type, and, if `config.yaml` sets `repository_url`, a link to the file on the code host. The site has no form that writes anything. | site | propose-a-change note, no forms |
| REQ-088 | CI runs `brain site` on `./ledger` and keeps the output as a build artifact. A build failure fails CI. CI does not publish it. | repo | ci builds the site |

## Notes for the build

- A new package, `@company-brain/site`, holds the generator. The CLI calls it. Any new runtime dependency (for example a Markdown renderer) is named in the pull request and recorded in an ADR if it is more than a small, maintained library.
- The site reads git through the `git` command, not a library, and runs without network access.
- The 30-second test in the done test is the only test of this spec that needs a person. It is recorded as a review, so it can be repeated after every redesign.
