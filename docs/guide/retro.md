---
title: Turn misses into proposed checks with brain retro
summary: Run brain retro each week to find repeated misses, open misses with no check and work sent back twice, and get one proposed work item per finding to accept or reject.
order: 14
last_reviewed: 2026-12-01
status: partly built
tooling: false
cites: []
sources:
  - title: "Retro spec (SPEC-0021, draft)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/retro.md
    checked: 2026-12-01
  - title: "Proposal inbox spec (SPEC-0015, draft)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/proposal-inbox.md
    checked: 2026-12-01
  - title: "Local signals spec (SPEC-0027, draft)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/local-signals.md
    checked: 2026-12-01
---

A logged miss (MISS) is only useful if the lesson sticks. `brain retro` reads the last two weeks of the ledger and turns each sign that a lesson did not stick into a proposed work item for a person to accept or reject. It is built against SPEC-0021, which is still a draft waiting for its owner's review, so details may change. The work item behind it, WI-0031, stays planned until a person checks it after four weeks of use.

## What it reads

The window runs from `--since` (default: 14 days before today) to today, both days included. Three rules look at it:

| Rule | Finds | Key |
|---|---|---|
| `repeat` | A chain of misses linked by `repeat_of` whose latest miss was created in the window | `repeat:<first miss>` |
| `no-check` | An open miss with no `check`, created or updated in the window, and not in a chain above | `no-check:<miss>` |
| `sent-back` | A work item with two or more Verification sections that say fail and are dated in the window | `sent-back:<work item>` |

It also prints the open misses outside the window, work items that failed verification once, the all-time repeat rate of `brain repeats` and the repeat rate of the last 28 days against the 28 days before. With fewer than 5 misses in either window it says there are too few misses to compare.

## What it writes

Each finding becomes one proposed work item, kind `task`, written in place through the same path as `ledger_propose`. It writes nothing else: no rule, no `AGENTS.md` line, no `config.yaml` change, no change to any existing record. The body holds one `## Retro <date>` section with a `Retro-key:` line and an `Evidence:` line naming the records it rests on. A workspace form cannot change that section.

A finding whose key is already on a live work item is skipped. If the earlier item was rejected or done, the finding is proposed again only when it has evidence the earlier item did not list and that is dated on or after the earlier item's Retro date; widening `--since` to pick up older evidence does not bring a rejected finding back. One run writes at most five proposals, most evidence first; the rest are held back for the next run.

| Command | What it does |
|---|---|
| `brain retro --dry-run` | Prints what it would propose and writes nothing |
| `brain retro` | Writes the proposals, one line each: proposed, already proposed, rejected, done or held back |
| `brain retro --json` | The same as JSON |
| `brain retro --as <handle>` | Owns a finding whose evidence owner has left (default: `BRAIN_AS`, else the first owner who has not left); a handle who has left is refused |
| `brain proposals --in-place` | Lists the proposals waiting, retro ones included |

## Who does what

An agent may run it, with or without `--dry-run`, because it writes only what `ledger_propose` could. A person accepts or rejects each proposal with `brain approve <id>` or `brain reject <id> --reason "..."`, or in the Proposals view of `brain app`. Accepting one starts spec-first work and changes no rule by itself. The weekly review page lists retro proposals under item 8 and the 28-day repeat rate under item 7.

## Local signals

The ledger shows what was written down, not where people got stuck. Local signals (SPEC-0027, also a draft) fill part of that gap on one computer. Four kinds of event are appended to `.brain/signals.jsonl` in the folder that holds the ledger, never inside the ledger and never committed (`.brain/` is gitignored):

| Event | When | What is kept |
|---|---|---|
| `search_zero` | `brain find`, the search palette or `ledger_query` finds nothing | The query, cut to 64 characters; a query that looks like a key, token or email address is dropped |
| `record_open` | A person opens a record page in the workspace, or an agent calls `ledger_get` | The id and whether the record was stale or out of sync at that moment |
| `fact_flag` | `brain flag <FACT or SURF id> --reason outdated` or the **Flag suspect** button | The id, the reason and an optional short note |
| `gate_refusal` | The CLI, the workspace or the MCP server refuses an action at gate G1 to G7 | The gate and the record type, never the request |

The file keeps 90 days and at most 10,000 lines. `BRAIN_NO_SIGNALS=1` turns recording off. `brain signals` lists the last 14 days, `brain signals --summary` prints only the counts, `--json` prints JSON and `brain signals --clear` deletes the file. `brain digest` adds one "Local friction" line when there is anything to report.

`brain retro --with-signals` adds four rules to the three above. They share the five-proposal cap and the same `Retro-key` dedup:

| Rule | Finds | Key |
|---|---|---|
| `hot-stale` | A current fact or active surface opened 5 or more times while stale or out of sync, and still stale today | `hot-stale:<id>` |
| `missing-topic` | The same words searched 3 or more times with no hit, and still no hit today | `missing-topic:<words>` |
| `flagged-fact` | A current fact or active surface flagged at least once | `flagged-fact:<id>` |
| `proposal-churn` | A record with 3 or more rejected proposals in `proposals/archive/` in the last 30 days | `proposal-churn:<id>` |

Gate refusals are only counted, under a note that they come from one machine. A refusal is the gate working, so retro never turns refusals into a proposal to loosen or remove a gate. Signals are local data, not instructions: an agent never clears, edits or writes the file, and leaves `brain flag` to people.

## What it cannot do

Refused gate attempts are not logged in the ledger; with local signals on, retro only counts the ones made on this computer. It cannot tell which gate catches nothing and never proposes removing or changing a gate. A person who wants a gate changed proposes it as a decision. Retro also sees only what is in the ledger, and only what loads: if a file under `work/` or `misses/` cannot be read, a dry run lists it and a run writes nothing until `brain check` is clean for it. If a run is killed, delete the `.retro.lock` it leaves in the ledger folder (it is gitignored) before running it again. Beyond that, a miss nobody logged is invisible to it, so log misses as they happen and set `repeat_of` when one repeats.
