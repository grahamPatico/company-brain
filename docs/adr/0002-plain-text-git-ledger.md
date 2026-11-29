# 0002. A plain-text ledger in git as the source of truth

- Status: Accepted
- Date: 2026-11-29
- Decided by: grahamPatico
- Ledger record: DEC-0002

## Context

The problem the project addresses is copies that drift and nobody knowing which page is current (outline section 1). The ledger must be the single source of truth, readable by people and every agent, owned outright by the team, with full history. See outline section 3, L3.

## Options considered

1. A hosted database or SaaS tracker. Good query features, but the truth lives in a vendor's system, agents need vendor-specific access, and history is whatever the vendor keeps.
2. A local database file (for example SQLite) as the truth. Fast queries, but diffs and reviews are poor and merges are hard.
3. One Markdown file per record with a YAML header, in a git repository. A derived index (planned SQLite) can be rebuilt from the files at any time.

## Decision

Use option 3. Each durable record is `ledger/<folder>/<ID>.md` with YAML front matter and a Markdown body. Ids are a type prefix plus four digits. Git provides history and review. Any index is a cache, never the truth. High-volume records (runs, source events) will be append-only JSONL in a later slice.

## Consequences

Anyone can read and edit the ledger with a text editor, which also means anyone with write access can bypass the gates. Until commits are restricted to the ledger service (planned), gates are enforced by the tools and by `brain check` in CI, which is weaker than the design requires. Queries over many files are slow without the planned index; that is acceptable at Phase 1 sizes.
