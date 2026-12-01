---
title: Write and edit in the workspace
summary: Create and edit plans, facts, tracked pages, decisions and work items in brain app, notes included, with every save checked like the command line. Approving stays a person's edit.
order: 12
last_reviewed: 2026-11-30
status: partly built
tooling: false
cites: []
sources:
  - title: "Create and edit spec (SPEC-0019, draft)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/app-edit.md
    checked: 2026-11-30
  - title: "Workspace spec (SPEC-0010)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/workspace.md
    checked: 2026-11-30
---

A teammate who does not use git or a code editor can write a plan, correct a fact, tidy a note and confirm a page inside `brain app`. Every save goes through the same library, schema and gates as the `brain` command. This is built against SPEC-0019, which is still a draft waiting for its owner's review, so details may change.

## What you can do

| Action | Where | What it calls |
|---|---|---|
| New plan, fact, tracked page, decision or work item | **New** in the sidebar, or type "new" in search | `createRecord`, the code behind `brain new` |
| Edit the fields and notes of one of those | **Edit** on its page | `updateRecord` |
| Change a fact's claim | **Change the claim** on a fact page | `changeFact`, the code behind `brain change` |
| Confirm a fact or a tracked page still holds | **Mark verified** | `verifyRecord`, the code behind `brain verify` |

Notes are plain Markdown in a text box. **Preview** shows them the way the record page will. Notes are limited to 50,000 characters.

## What the forms never do

- **Set a status.** A new plan starts as a draft, a new fact as current, a new tracked page as active, and a new decision or work item as proposed. An edit keeps the status the record has. Start, finish, stop and triage keep their own buttons.
- **Approve or agree.** No form approves a plan, agrees a decision, replaces one or retires anything. A person does that in the file, as today.
- **Weaken a check.** The forms refuse a changed done test on started work, a reviewer set to `proof` and a lowered risk class, the same changes `brain guard` lists.
- **Rewrite the record's trail.** The dated sections that commands add to the notes (Step report, Verification, Changed, Verified and the like) stay as they are: the form refuses a save that adds, changes or removes one. Put your own notes before them or under a heading of your own. On a step that has started, the project it belongs to, its step number and its kind stay fixed too.
- **Edit closed records.** An approved or replaced plan, an agreed or replaced decision, a finished or stopped work item and a retired fact or page are read only here.

## When a save is refused

The form keeps everything you typed. A problem with one field is shown next to it; a gate refusal names the gate in words. If someone else saved the record after you opened it, the form says so and offers the current version in a new tab, so you can copy across what you need.

Some saves go through with a note. Changing a fact puts the pages that repeat it out of sync, and the answer lists those pages so their owners can check them and press **Mark verified**. Date warnings show the same way and never stop a save.

## Limits

The workspace only listens on your own computer, and it refuses writes from other websites. It cannot tell a person from an agent driving the browser, which is why the forms write nothing the guard flags, and why the guard and a person's review stay the check. Agents keep proposing through `ledger_propose` and never use these forms.
