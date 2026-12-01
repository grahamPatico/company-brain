# Spec: the Notion mirror

- Ledger: SPEC-0006, for work item WI-0013
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0006 is the authority on status)
- Updated: 2026-11-30
- Depends on: SPEC-0004 (surfaces, metrics), SPEC-0005 (the Today summary it mirrors)
- Design source: [docs/design/outline.md](../design/outline.md), section 3 (L1 connectors, L8 views) and section 5.3 (read-in first, write-back behind Human OK, fixtures and replay tests)

## In order to

Let a team that already lives in Notion see and search the ledger there, with the good editor, sharing and comments they are used to, without Notion becoming a second source of truth. The ledger stays the one home. Notion shows a mirror of it, and an edit made in Notion comes back as a proposal that the record's owner accepts or rejects, so nothing changes without the gates and nothing typed in Notion is lost.

## Scope

In: a `notion` block in `config.yaml`; `brain notion push`, which writes the ledger into Notion databases and pages; `brain notion pull`, which turns edits made in Notion into proposal files; a Today page in Notion; and a fake Notion server for tests.

Out:

- Notion as the source of truth, or any path where a Notion edit changes a record without a proposal and its approval.
- Running push on a schedule. A person runs push (Human OK). A scheduled push needs its own decision record first.
- Comments, mentions, Notion people sync beyond a fixed handle map, files and images inside bodies.
- Other tools (Google Docs, Confluence). The same push and pull shape should fit them, in their own specs.
- New MCP tools (REQ-030 stands).

## How it maps

| Ledger | Notion |
|---|---|
| One record type (goals, work, specs, decisions, facts, surfaces, misses, reviews) | One database under the configured parent page, named for the type |
| One record | One page in that database |
| `id`, `title`, `status`, `owner`, `checker`, dates | Properties: ID (text), title, Status (select), Owner and Checker (text, or a person if the handle is mapped), Created, Updated, Due (date) |
| Links (`goal`, `parent`, `spec`, `cites`, `work_item`) | Relation properties between the databases |
| Surface sync state | Out of sync (checkbox) and Days out of sync (number) |
| Body | Page content, written as Markdown |
| Every page | A first line saying it is a mirror of record ID at commit X, and that edits here become proposals |

## Done test

`pnpm run ci` passes with no network access; every REQ below has a passing test named with its id against the fake Notion server; pushing the same ledger twice makes no writes the second time; an edit made in a mirrored Notion page becomes exactly one proposal file and leaves the record unchanged; and one push and pull against a real test workspace is run by hand and recorded as a review (REV record) before the spec is approved.

## Requirements

### Setup

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-090 | `config.yaml` may have `notion` with `parent_page` (the page that holds the mirror), `token_env` (the name of the environment variable that holds the integration token, never the token itself), `api_version` (a pinned Notion API version), optional `people` (handle to Notion user id) and optional `exclude` (record types or ids never sent). `brain check` fails a config that holds anything that looks like a token. | ledger | notion config, token refused in config |

### Push

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-091 | `brain notion push [--dry-run]` creates any missing database, with the properties in the mapping above, under `parent_page`, and creates or updates one page per record that is not excluded. `--dry-run` prints what it would create, update and archive, and writes nothing. | notion, cli | push creates and updates; dry run writes nothing |
| REQ-092 | Push is idempotent and incremental. It finds each record's page by its ID property, stores a hash of the record and the commit in hidden properties, and skips a page whose hash matches. A second push with no ledger change makes no write calls. | notion | second push writes nothing |
| REQ-093 | A record that is retired, stopped, superseded or deleted from the ledger has its page archived, never deleted. Push only ever changes pages and databases that carry its mirror marker; any other page under `parent_page` is left alone. | notion | archive on retire; unmarked pages untouched |
| REQ-094 | Push writes a Today page under `parent_page` with the same sections as the site's home page (REQ-073), replacing its content each run. | notion | Today page content |
| REQ-095 | Push respects Notion's limits: it waits as told by a 429 response's Retry-After, splits text and block lists to the documented sizes, and resumes from where it stopped on the next run. It ends with a summary (created, updated, archived, skipped, failed) and exits non-zero if anything failed. | notion | rate limit and resume |

### Pull

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-096 | `brain notion pull` finds mirrored pages edited in Notion since their last push (their content no longer matches the stored hash) and, for each, writes a proposal file through the same path as `ledger_propose` (REQ-032), with the edited fields and body. It never changes a record. A new page added to a mirror database without an ID becomes a proposal for a new record. It prints one line per proposal. | notion, cli | pull writes proposals, never records |
| REQ-097 | No edit made in Notion is lost. Before push overwrites a page that was edited in Notion since its last push, it runs the pull for that page first, so the edit is kept as a proposal. A proposal whose record also changed in the ledger since the push is marked as a conflict in its body, naming both versions. | notion | edit captured before overwrite; conflict marked |
| REQ-098 | Text read from Notion is untrusted data (REQ-034). Pull copies it into proposals verbatim and never runs or follows it. | notion | instruction-like text copied verbatim |

### Quality

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-099 | Tests run against a fake Notion server built from recorded, real-shaped responses, with no network. The token is read from the environment only at run time, is never printed, logged or written to a file, and errors redact it. | notion | fake server; token never in output |

## Notes for the build

- A new package, `@company-brain/notion`, holds the client and mapping; the CLI calls it. Prefer Notion's Markdown page endpoints for bodies and its data source endpoints for databases, at the pinned `api_version`, and check both against the documentation at build time.
- A team that uses Notion as its tracker today (one tracker) must decide, in a decision record, whether the ledger or Notion is the truth before turning this on. This spec assumes the ledger.
- Webhooks from Notion could later tell pull when to run. That is a read-in connector with its own registry entry, out of scope here.
