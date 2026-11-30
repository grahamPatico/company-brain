# Spec: change propagation and measurement

- Ledger: SPEC-0004, for work item WI-0012
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0004 is the authority on status)
- Updated: 2026-11-30
- Evidence: [docs/research/change-propagation-sim.md](../research/change-propagation-sim.md) (FACT-0005, graded worked out)
- Depends on: SPEC-0003 (role owners, G5)
- Design source: [docs/design/outline.md](../design/outline.md), section 3 (Change Propagator, Doc Renderer) and the rule "one fact in one home"

## In order to

When a fact changes (a supplier's lead time goes from three weeks to eight), know every place outside the ledger that repeats it (the website's shipping page, the store listing, the returns policy, the support macro, the README), tell each owner, see which places are still wrong and for how long, and keep a dated timeline of what changed, so a change reaches customers in days instead of whenever someone remembers. And measure the ledger over time, because a team cannot manage what it does not measure.

## Scope

In: a `surface` record type, gate G6, the commands `brain change`, `brain impact`, `brain verify`, `brain timeline` and `brain metrics`, and one append-only metrics file.

Out: connectors that read or write the surfaces themselves (the website, the store, the code host). A person or an agent updates the surface and then runs `brain verify`. No new MCP tools (REQ-030 stands).

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id; `brain check` passes on `./ledger`; and a test changes a fact cited by three surfaces, sees `brain check` fail G6 for all three, verifies them one by one, and sees the timeline list the change and each verification in date order.

## Requirements

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-060 | A `surface` record (prefix SURF, folder `surfaces`, status active or retired) is a place outside the ledger that repeats facts. It requires `location` (for example `store: product page, shipping line`), `cites` (one or more FACT ids, each link checked) and `verified` (the date a person last confirmed it matches what it cites). | ledger | surface schema and links |
| REQ-061 | G6 in sync: an active surface fails when a fact it cites was updated after the surface's `verified` date, or is retired. The message names each fact and how many days the surface has been out of sync. | ledger | G6 pass and fail |
| REQ-062 | `brain change <FACT-id> --title "<new claim>" --reason "<why>"` rewrites a current fact's claim (and any `--set` fields), sets `updated` to today, appends a dated "Changed" section with the old claim, the new claim and the reason, and prints the surfaces now out of sync grouped by owner: the list of who to tell. A reason is required. | cli | change and its notify list |
| REQ-063 | `brain impact <FACT-id>` lists every surface citing the fact with its location, owner and whether it is in sync or how many days it is out of sync, grouped by owner. It writes nothing. | cli | impact report |
| REQ-064 | `brain verify <SURF-id> [--note "<text>"]` sets `verified` and `updated` to today on an active surface and appends a dated "Verified" section naming each cited fact. | cli | verify |
| REQ-065 | `brain timeline [--since <date>] [--id <id>]` prints dated events oldest first: record created, fact changed, surface verified, work stopped, work handed off. It reads only the ledger and writes nothing. | cli | timeline order and filters |
| REQ-066 | `brain metrics` prints a snapshot: records by type; open and overdue work items; active work per person against cap; surfaces out of sync and the oldest days out of sync; open misses and the repeat rate; check problems by gate. `--json` prints it as JSON; `--record` appends it as one line to `ledger/metrics.jsonl` (the ledger's only append-only file); `--history` prints one row per recorded snapshot. | cli | metrics snapshot, record and history |
| REQ-067 | G6 messages and every refusal from these commands follow REQ-013: record id, file, gate or rule, plain language. | ledger, cli | message format |
