---
title: The workspace and the daily loop
summary: Capture everything, sort it once a day, plan a day that fits, keep recurring work on routines, and carry the rest over honestly. In the browser or the terminal.
order: 3
last_reviewed: 2026-12-01
status: built
tooling: false
cites: []
sources:
  - title: "Linear docs: Triage"
    url: https://linear.app/docs/triage
    checked: 2026-11-30
  - title: "Gollwitzer and Sheeran (2006), Implementation intentions and goal achievement: a meta-analysis"
    url: https://www.socmot.uni-konstanz.de/publications/implementation-intentions-and-goal-achievement-meta-analysis-effects-and-processes
    checked: 2026-11-30
  - title: "Workspace spec (SPEC-0010)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/workspace.md
    checked: 2026-11-30
  - title: "Fast find and to-do spec (SPEC-0025)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/find-and-todo.md
    checked: 2026-12-01
---

The workspace is built around one loop: **capture, triage, plan, do, carry over.** Recurring work (the weekly blog post, the monthly newsletter, the support inbox sweep) rides on routines so it never depends on someone remembering.

Every step below works the same way in `brain app` and on the command line. The examples use `brain` as shorthand for `node packages/cli/dist/bin.js`.

## 1. Capture

Anything that might be work goes into triage in one line, without deciding anything yet.

```sh
brain capture "Customer asked about cargo bike mounts" --note "From the support inbox"
```

In the workspace, press `c` on any page. A captured item is a work item with status `triage` and an owner, so nothing is ever unowned (gate G1).

## 2. Triage, once a day

Each item gets one of four answers, a pattern taken from issue trackers such as Linear:

| Action | What it does | Command |
|---|---|---|
| Accept | Gives it an owner, a first concrete step and a due date, and optionally a day | `brain triage WI-0012 accept --next "Reply with the mount list" --due 2026-12-05` |
| Decline | Stops it, with the reason kept in the record | `brain triage WI-0013 decline --reason "Out of scope this quarter"` |
| Duplicate | Points it at the item it repeats | `brain triage WI-0014 duplicate --of WI-0009` |
| Snooze | Hides it until a date | `brain triage WI-0015 snooze --until 2026-12-15` |

## 3. Plan a day that fits

Planning asks for an estimate and an optional **when and where**:

```sh
brain plan WI-0012 --date 2026-12-01 --estimate 20 --when "after standup"
brain today --as maya
```

The "when" is deliberate. Stating when and where you will do something had a medium to large effect on follow-through (d = 0.65 across 94 studies) in the meta-analysis by Gollwitzer and Sheeran. **Today** shows a capacity bar of planned minutes against your day, so an overfull day is visible before it starts.

## 4. Routines for recurring work

A routine is a work item with `kind: routine`, an `every` cadence (for example `week` or `month`), one owner and a next due date. **Routines** lists each one as late or on track with its last done date.

```sh
brain routine-done WI-0001 --note "Posted the winter riding guide"
```

Marking it done appends a dated note to the record and moves it to its next date. The history of every occurrence stays in the file.

> **Tip:** Customer service fits here too. A daily "sweep the support inbox" routine with an owner turns a shared inbox nobody owns into a named job with a visible next date.

## 5. Carry over honestly

Work planned for yesterday and not done shows up under **Carried over from earlier days** on Today. Nothing silently disappears, and nothing is silently marked done. Stopping a work item on purpose (`brain stop`) counts as progress: it frees capacity and says why.

## 6. Find anything, and see the week or month ahead

Press `/` or Ctrl+K anywhere in the workspace and type. The palette ranks every record by where the words appear: an id first, then titles, then fields such as the next action, a value or a source, then the body. Each result says where it matched and shows a short snippet. Small typos are forgiven (`suplier` finds Supplier, `leadtime` finds lead time), and a forgiven match is marked Fuzzy. Ids are never guessed: `WI-0012` never finds WI-0013. Retired and done records still show, below the live ones.

```
brain find suplier price
brain find lead time --type fact --limit 5
brain find mounts --owner sam --json
```

Today has a **Day / Week / Month** switch. Day is the plan for today. Week and Month add what is due in that window, work that has not moved in a week, goal and project reviews coming up, and facts that will run out or that changed upstream. **Copy Markdown** copies the list as checkboxes, ready to paste into a note or a chat. The same list is on the command line:

```
brain todo --week --as maya
brain todo --month --as maya --format md
brain todo --day --all --format json
```

Both commands only read. They change no record, so anyone, and any agent, can run them at any time.

## The pages

| Page | What it is for |
|---|---|
| Today | Planned, carried over, due or late, routines due this week, capacity; a Day / Week / Month switch and Copy Markdown |
| Triage | Everything new, sorted once a day |
| My work | Everything you own that is still open |
| Board | Open work by state, every card with its owner |
| Routines | Recurring work, late or on track |
| Ask an AI | The context brief, ready to hand to any model |

To write or correct a plan, fact, tracked page, decision or work item in the browser, see [Write and edit in the workspace](write-and-edit.md).
