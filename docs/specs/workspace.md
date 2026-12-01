# Spec: the workspace (a place to live in, for people and agents)

- Ledger: SPEC-0010, for work item WI-0018
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0010 is the authority on status)
- Updated: 2026-11-30
- Depends on: SPEC-0003 (roles), SPEC-0004 (surfaces, timeline, metrics). It does not replace SPEC-0005: the static site stays the shareable, read-only view; the workspace is the local, writable one.
- Design source: [docs/design/outline.md](../design/outline.md), section 3 (L8: "boards, docs, the daily digest and the weekly review are all views of that one record")

## In order to

Give each person a home they open every morning, the way they would open a notes app: today's agenda, an inbox to triage, the work they own (including recurring work such as the weekly blog, with its owner shown), and the company's plans, facts and decisions, all in one clear, keyboard-friendly page. And let any new AI session, with or without tools, learn where things stand from one command or one URL, so nobody has to re-explain the company to an agent.

## What the research says

- Writing down when and where you will do something (an "implementation intention") raises the chance you do it, with an average effect of d = 0.65 across 94 studies ([Gollwitzer and Sheeran 2006](https://www.socmot.uni-konstanz.de/publications/implementation-intentions-and-goal-achievement-meta-analysis-effects-and-processes)). Graded measured. So a planned item may carry a `when`.
- Shared work intake works best as a triage queue that someone empties with a few fixed actions: accept, decline, mark duplicate, snooze ([Linear triage docs](https://linear.app/docs/triage)). Graded own account. So captured items land in triage, not in someone's list.
- People plan more than fits in a day. A daily plan with an estimate per item and a visible total against capacity is the simplest guard. Graded worked out (from the planning fallacy and the WIP limits already in the outline).

## The daily loop

1. **Capture.** Anyone (person or agent) writes one line. It becomes a work item with status `triage`, owned by the person who will triage it.
2. **Triage.** The owner empties triage with one of four actions: accept (with owner, due and next step), decline (with a reason), duplicate (of another item), or snooze (until a date).
3. **Plan the day.** The agenda lists what is due, overdue, carried over from yesterday and recurring this week. The person picks items for today, gives each an estimate and, if they like, a `when`. The page shows the total against their daily capacity.
4. **Do.** Start, finish or stop items. Gates G1 to G6 still apply.
5. **Shut down.** Anything planned and not done is offered for tomorrow or back to the list; nothing silently disappears.

## Scope

In: new work item fields and statuses for triage, planning and recurring work; ledger operations for capture, triage, plan and routine completion; `brain capture`, `brain triage`, `brain plan`, `brain today` and `brain context`; a local web workspace (`brain app`); a context brief served to any AI; a demo ledger to try it.

Out: accounts, a hosted server, real-time collaboration, calendar sync, notifications, and editing record bodies in the browser (later spec). Publishing anything outside the machine. Agents gain no approve or close power: in the workspace, a person acts; agents still only read and propose.

Editing record bodies in the browser is now the subject of [SPEC-0019](app-edit.md) (draft), which replaces only that phrase above.

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id; `brain app --ledger examples/demo/ledger` serves a workspace where a person can capture an item, triage it, plan it for today, start it and finish it using the keyboard alone; and a new AI session given only the output of `brain context` names the top blocker, the active goal and the next step of the plan (recorded as a review).

## Requirements

### Records

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-140 | A work item may have status `triage` (live, not active) and kind `routine`. A routine needs `every` (`day`, `week` or `month`); its `due` is the next occurrence. Routines and tickets are exempt from G2, like tickets today. | ledger | triage status and routine kind |
| REQ-141 | A work item may have `planned_for` (a date), `estimate_minutes` (a positive whole number), `when` (text) and `snoozed_until` (a date). `config.yaml` may give an owner `day_minutes` (default 360), their daily capacity. | ledger | planning fields and capacity |

### Operations

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-142 | `captureItem` creates a `triage` ticket from one line of text with owner, due a week out, risk low, the owner as checker, and an optional note as body. It refuses an empty title or an owner not in config. | ledger | capture |
| REQ-143 | `triageItem` applies one of: accept (to `ready`, with optional owner, due, next step and plan date), decline (to `stopped`, reason required), duplicate (to `stopped`, naming an existing live item, which gains a "Duplicate" note), snooze (keeps `triage`, sets `snoozed_until` to a future date). Each appends a dated "Triaged" section. Only a `triage` item can be triaged. | ledger | each triage action and refusals |
| REQ-144 | `planItem` sets or clears `planned_for`, `estimate_minutes` and `when` on a live, non-triage work item. | ledger | plan and unplan |
| REQ-145 | `completeRoutine` on a routine appends a dated "Done" section, moves `due` forward by its `every` from the later of today and the old due date, and clears `planned_for`. It refuses a non-routine. | ledger | routine completion and next due |
| REQ-146 | `agendaFor(ledger, person, today)` returns: planned today, carried over (planned before today and still open), due or overdue and not planned, routines due within 7 days, triage items owned by the person and not snoozed, the planned minutes against `day_minutes`, and whether the day is over capacity. | ledger | agenda sections and capacity |

### Context for any AI

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-147 | `contextBrief(ledger, today)` returns Markdown, at most 12,000 characters, with: what this ledger is and the rules an agent must follow; check problems; blockers and overdue work; active goals with target dates; active and ready work by owner with next actions; each open project's next action (the plan); open misses; triage size; and the last 7 days of the timeline. Ids are kept so an agent can look records up. | ledger | context sections and size |
| REQ-148 | `brain context [--out <file>]` prints or writes the brief. The workspace serves it at `/context.md` and a short `/llms.txt` that says what the ledger is and where the brief is. `AGENTS.md` tells every agent to read the brief first. The MCP server exposes it as the resource `ledger://context`, with no new tool (REQ-030 stands). | cli, app, mcp-server | context command, routes and resource |

### Commands

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-149 | `brain capture "<title>" [--owner] [--note]`, `brain triage <id> accept or decline or duplicate or snooze [options]`, `brain plan <id> [--date] [--estimate] [--when] [--clear]`, `brain today [--as <handle>]` and `brain routine-done <id>` call the operations above and print what changed or the refusal. | cli | each command |

### The workspace app

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-150 | `brain app [--port] [--as <handle>]` starts a local server bound to 127.0.0.1 only, serving the workspace and a JSON API over the operations above. Every write needs a per-launch token embedded in the page and a same-origin request; anything else is refused. | app, cli | binding, token and origin checks |
| REQ-151 | The workspace has a sidebar (Today, Triage with a count, My work, Board, Routines, Goals, Plans, Knowledge, Activity, Ask an AI), a search palette, and a page per record showing its properties and body. Record bodies are rendered with all HTML escaped. | app | pages and escaped bodies |
| REQ-152 | Today shows the agenda sections of REQ-146, a capacity bar with the planned total, a one-line capture box, and buttons to plan, start, finish, stop and complete a routine. Routines show owner, cadence and next due, and say "late" when past due. | app | today and routines |
| REQ-153 | Triage shows each item with accept, decline, duplicate and snooze, each usable from the keyboard. | app | triage actions |
| REQ-154 | Accessibility: landmarks and a skip link; every control reachable and operable by keyboard with a visible focus; status never shown by color alone; light and dark themes that meet WCAG 2.2 AA contrast; announcements of results in a live region; usable from 360 pixels wide. | app | accessibility checks |
| REQ-155 | Ask an AI shows the context brief with a copy button and says how to use it with Claude, an MCP client, or any model reached through an API such as OpenRouter: paste the brief as the first message. | app | ask an AI page |

### Demo

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-156 | `examples/demo/ledger` holds a small fictional company with two people, a goal, a weekly blog routine, triage items and a planned day, and passes `brain check`. | repo | demo ledger passes check |

## Notes for the build

- A new package, `@company-brain/app`, holds the server and the static page (plain HTML, CSS and JavaScript, no framework and no build step). It uses only Node's `http` module and the ledger library. No new runtime dependency.
- The workspace writes as the person who runs it (`--as`, or the first owner in config). Git history records who committed. Agents keep using MCP, where they can only propose.
- The static site of SPEC-0005 and this workspace share nothing but the ledger library; that keeps the read-only, shareable view simple and safe to publish.
