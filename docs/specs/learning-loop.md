# Spec: the learning loop (repeats, roles and handoffs)

- Ledger: SPEC-0003, for work item WI-0011
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0003 is the authority on status)
- Updated: 2026-11-30
- Evidence: [docs/research/company-sim.md](../research/company-sim.md) (FACT-0004, graded worked out)
- Design source: [docs/design/outline.md](../design/outline.md), sections 2 ("every miss becomes a rule"), 3 (L7 learning) and open question 4

## In order to

Make a lesson stick after the person who learned it moves on: a repeated miss cannot be closed with a rule that lives only in a note, and no live record is left owned by someone who has gone.

## Scope

In: two optional miss fields and gate G4, the `brain repeats` report, role owners in config, a `left` date for owners and gate G5, and the `brain handoff` command.

Out: a decision log that meetings must write to, migration left-behind lists, MCP tools for any of this (the MCP server keeps exactly its three tools, REQ-030), and any change to who may approve.

## Done test

`pnpm run ci` passes; every REQ below has at least one passing test named with its id; `brain check` passes on `./ledger`; a miss with no `check` is refused when set to closed; and `brain handoff` moves every live record from a departed owner and leaves `brain check` clean, with both visible in the test output.

## Requirements

### Repeats

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-050 | A miss may have `repeat_of`, the id of the earlier miss it repeats (link checked, as REQ-007), and `check`, the place where the fix now runs, written `<kind>: <where>` with kind one of `gate`, `ci`, `test` or `form`. | ledger | miss repeat fields |
| REQ-051 | G4 fix in place: a miss with status `closed` must have a `check`. A `rule_change` alone does not close a miss. | ledger | G4 pass and fail |
| REQ-052 | `brain repeats` prints the number of misses, how many repeat an earlier one, the repeat rate, and each chain of repeats (first miss, length, latest miss, whether the first miss has a check), longest first. It writes nothing and exits 0. | cli | repeats report |

### Roles and handoffs

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-053 | `config.yaml` may list `roles`, each with a `name` (lowercase letters, digits and hyphens) and a `holder` (a handle listed in `owners`). A record's `owner`, and a work item's `checker`, may be `role:<name>`. | ledger | role config and role owners |
| REQ-054 | A role owner resolves to its holder. G1 fails for a role that is not in config. G3 and the checker rule count a role owner as its holder, so a role cannot be used to get around the WIP cap or to check one's own work. | ledger | gates resolve roles |
| REQ-055 | An entry in `owners` may have `left`, a date. A live record is one whose status is not done, stopped, superseded, retired, held or closed. G5 no orphans: a live record whose owner or checker resolves to someone who has left fails, and so does a role whose holder has left. | ledger | G5 pass and fail |
| REQ-056 | `brain handoff <from> --to <to>` sets `owner` and `checker` from `<from>` to `<to>` on every live record, appends a dated handoff note to each body, and prints the ids changed. It refuses, writing nothing, if `<to>` is not listed, has left, or if any changed record would then fail a gate (for example G3 for `<to>`, or a checker who is also the owner). Role owners are not changed; a person changes a role's holder in `config.yaml`. | cli | handoff pass and refusal |

### Project practice

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-057 | Gate and check messages for G4 and G5 follow REQ-013: record id, file, gate name, plain language. | ledger | G4 and G5 message format |
