---
title: The workspace and the daily loop
summary: Capture everything, triage once a day, plan a day that fits, keep recurring work on routines, carry the rest over honestly, and see goals, projects and facts as charts.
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
| Goals | Each active goal as a bar from today to its target date, with a review tick and its milestones as diamonds |
| Plans | One progress bar per open project, with its exit clock (On track, Due in N days, OVERDUE by N days) |
| Knowledge | A freshness map: every current fact and tracked page as a tile, grouped Out of sync, Stale, Due within 7 days and Fresh |

A project's page adds a strip of its steps, and a fact's page adds a small graph of the facts it depends on and the facts and pages it feeds (up to 3 links away and 30 boxes; `brain trace` shows the rest). Every chart writes its states in words as well as color, links each box to its record, and has a **View as table** disclosure with the same facts.

## 6. Milestones toward a goal

A milestone is a work item with `kind: milestone`, a `goal` and a `done_test`: a dated checkpoint you can check. `brain goal-plan` drafts them for you and only proposes; a person accepts or rejects each one.

```sh
brain goal-plan GOAL-0001 --dry-run        # print the checkpoints, write nothing
brain goal-plan GOAL-0001                  # write them as proposed milestones
brain goal-plan GOAL-0001 --count 4 --as maya
brain goal-plan --new --title "Reach 40 dealers" --metric "Active retail dealers" --target-date 2027-03-31
```

It spreads up to 6 checkpoints evenly from today to the target date (weekly for a goal 3 weeks out or less, every two weeks up to 60 days, monthly after that), and skips any date that already has a milestone on the goal within 3 days, so running it twice proposes nothing new. `--new` writes one goal proposal with suggested milestones in its body, and no work items.

## 7. A status page to share

```sh
brain status-page                          # writes status-page/index.html
brain status-page --project WI-0007 --as-of 2026-12-05 --out out/launch.html
```

`brain status-page` writes one self-contained HTML file with no scripts: a banner with the date, the git commit (when there is one), problems, date warnings, the last held review and the gates; goals with their milestones and projects with their progress and exit clocks; and a table of facts and tracked pages with their freshness and sync state. It refuses any path inside the ledger folder. `status-page/` is in `.gitignore`.

To write or correct a plan, fact, tracked page, decision or work item in the browser, see [Write and edit in the workspace](write-and-edit.md).
