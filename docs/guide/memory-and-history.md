---
title: Memory and history
summary: How the ledger becomes team memory and historical documentation that people and agents can read back, from git history and the timeline to decisions, facts, surfaces and misses.
order: 5
last_reviewed: 2026-11-30
status: built
tooling: false
cites: []
sources:
  - title: "Change propagation spec (SPEC-0004)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/change-propagation.md
    checked: 2026-11-30
  - title: "Learning loop spec (SPEC-0003)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/learning-loop.md
    checked: 2026-11-30
  - title: "Company simulation research"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/research/company-sim.md
    checked: 2026-11-30
---

A team forgets in predictable ways: why a decision was made, which copy of a fact is current, what went wrong last time, and who was holding what when someone left. An agent forgets all of it at the end of every session. The ledger is built to be the memory both can read back.

## Four layers of memory

| Layer | Where it lives | What it answers |
|---|---|---|
| Every edit | git history of `ledger/` | Who changed what, when, and in which reviewed pull request |
| Dated events | `brain timeline` | What happened in order: created, changed, verified, stopped, handed off |
| Reasons | decision records (DEC) and ADRs | Why we chose this, what we gave up, what would change our mind |
| Truths and their copies | facts (FACT) and surfaces (SURF) | What is true now, what it used to be, and every page that repeats it |

Misses (MISS) add a fifth thread: what went wrong, what it repeated, and the check that now stops it.

## git is the archive

Because every record is a file, the full history comes for free and cannot be quietly rewritten without leaving a trace in review.

```sh
git log --follow -p ledger/facts/FACT-0005.md   # every version of one fact
git log --since=2026-11-01 -- ledger/decisions  # decisions made this month
```

## The timeline reads the history for you

`brain timeline` lists dated events from the records themselves, oldest first, with no git knowledge needed.

```sh
brain timeline --since 2026-11-01
brain timeline --id WI-0007 --json
```

## Decisions keep the why

A decision record holds the choice, the options weighed and its status (`proposed`, `accepted`, `superseded`). A superseded decision is never deleted: the new one links it, so the trail reads forward. Agents may propose a decision; a person accepts it.

## Facts change in one place, and every copy is flagged

A fact is one claim with a source and a grade. A surface is any place outside the ledger that repeats facts: a website page, a store listing, a support macro, a README paragraph, a guide. When a fact moves:

```sh
brain change FACT-0012 --title "Lead time is 8 weeks" --reason "supplier notice"
brain impact FACT-0012     # every surface that repeats it, in sync or not
brain verify SURF-0003 --note "Updated the shipping page"
```

`brain change` keeps the old claim in the fact's body, so the history of the truth itself is readable. Until each surface is updated and verified, gate G6 fails `brain check`. In eleven simulated companies, tracking which surfaces cite which fact halved the days a surface showed a wrong fact. That result is simulated, so treat it as a hypothesis for design partners to test.

> **Note:** The guides are designed to use the same mechanism (SPEC-0012). A guide that states a fact about AI tooling cites FACT records and is recorded as a surface, so when the tooling changes, the guide is flagged instead of quietly going stale. `scripts/check-docs.mjs` already refuses a guide whose cited facts have no matching surface.

## Misses close only with a check

A miss records a mistake. It can name the earlier miss it repeats (`repeat_of`), and `brain repeats` shows the repeat rate and the longest chains. Gate G4 lets a miss close only when it names a check (`gate:`, `ci:`, `test:` or `form:`) that now runs where the mistake happens. A rule written in a doc is a note, not a fix.

## Handoffs leave nothing orphaned

When someone leaves, add a `left` date to their entry in `config.yaml`. Gate G5 then fails every live record they own or check, and one command moves them all:

```sh
brain handoff maya --to sam
```

Records can also be owned by a role (`owner: role:content-lead`), so a departure becomes a one-line change.

## Numbers over time

```sh
brain metrics --record    # append a snapshot to ledger/metrics.jsonl
brain metrics --history   # one row per snapshot
```

Open, overdue and out of sync work, week over week, from the same files.

## Memory for agents

`brain context` (and the MCP resource `ledger://context`) turns all of this into one brief, capped at 12,000 characters, that any new session reads first: the rules, what needs attention, goals, the plan, work in motion and the last 7 days. The memory is not in the model; it is in your repository, and every model reads the same one. For how agents use it to finish large projects, see [the agent kit spec](../specs/agent-kit.md).
