# 0005. License under Apache 2.0

- Status: Accepted
- Date: 2026-11-29
- Decided by: grahamPatico
- Ledger record: DEC-0005

## Context

The project is meant to be open source from the start, so teams can own their context outright and design partners can adopt it without legal friction. Companies need a license their counsel already knows.

## Options considered

1. MIT. Short and permissive, but no explicit patent grant.
2. A copyleft license (GPL or AGPL). Keeps derivatives open, but many companies avoid it for internal tools, which works against adoption by design partners.
3. Apache License 2.0. Permissive, with an explicit patent grant and a clear contribution clause.

## Decision

Use option 3, Apache License 2.0, with the copyright line "Copyright 2026 The company-brain authors" in NOTICE. Contributions are accepted under the same license, with DCO sign-off on every commit instead of a contributor license agreement.

## Consequences

Anyone may use, modify and redistribute the code, including in closed products. Contributors keep their copyright. The DCO adds one flag to each commit (`git commit -s`).
