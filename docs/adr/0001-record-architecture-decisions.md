# 0001. Record architecture decisions

- Status: Accepted
- Date: 2026-11-29
- Decided by: grahamPatico
- Ledger record: DEC-0001

## Context

The design rests on "one fact, one home" and on decisions being written down so they survive a change of owner. Decisions made in chat or in someone's memory decay. The project needs its own decisions recorded in a form that both people and the ledger can link to.

## Options considered

1. No formal record: decide in pull requests and issues. Cheap, but the reasoning is scattered and hard to find later.
2. ADRs only, in `docs/adr`. Well known and readable, but invisible to the ledger's gates and views.
3. ADRs plus a short `DEC-` record in the ledger that points to each ADR.

## Decision

Use option 3. Every significant decision gets an ADR in `docs/adr` (numbered, from the template in 0000) and a matching decision record in `ledger/decisions`. The ADR holds the reasoning; the DEC record holds `decided_by`, `date` and `status` so the ledger can link to it. A reversed decision is never deleted: it is marked superseded and points to its replacement.

## Consequences

Two files per decision is a small cost, and the two can drift. `brain check` validates the DEC records; keeping the ADR and the record in the same pull request is the defense. See GOVERNANCE.md for the process.
