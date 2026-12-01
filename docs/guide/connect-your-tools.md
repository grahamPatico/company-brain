---
title: Unify your tools
summary: How Notion, GitHub and Google Drive fit around the ledger today (by hand, with references and surfaces), and what connectors are planned. Honest about which is which.
order: 6
last_reviewed: 2026-11-30
status: partly built
tooling: false
cites: []
sources:
  - title: "Design outline, section 3: the layers and connectors"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/design/outline.md
    checked: 2026-11-30
  - title: "README: roadmap"
    url: https://github.com/grahamPatico/company-brain#roadmap
    checked: 2026-11-30
---

Most product teams keep projects in Notion, files and code on GitHub, and documents in Google Drive. Each tool is fine. The trouble is that none of them is the record of what was decided, who owns it and what is true, so people and agents end up reading different copies.

company-brain does not replace those tools. It sits beside them as the one place that records **ownership, decisions, facts and status**, and points at where the work itself lives.

> **Warning:** No connector is built yet. Everything under "Today" is done by hand with the commands that exist. Everything under "Planned" is not built, and this page will change when it is.

## Today: by hand, and it works

| Tool | What stays there | What goes in the ledger | How you link them |
|---|---|---|---|
| GitHub | Code, pull requests, issues | The ledger itself is a folder in a repository; work items, specs and decisions | Pull requests name their `WI-` and `REQ-` ids; CI runs `brain check` |
| Notion | Project pages, meeting notes, wikis | One work item or spec per project, with an owner, next action and due date | A link to the Notion page in the record body |
| Google Drive | Documents, sheets, decks | Facts the documents repeat, and the decisions they record | A surface record for each document that repeats a fact |

### GitHub: the natural home

The ledger is plain files, so it lives best in a git repository on GitHub (or any git host). That gives you review on every change, history for free and CI to run the gates:

```sh
node packages/cli/dist/bin.js check --ledger ledger   # in CI, fails the build on any gate
```

### Notion: keep the pages, own the status

Keep writing in Notion. For each project, create one ledger record that holds what Notion does not enforce: one owner, a spec before work starts, a due date and a WIP cap. Put the Notion link in the record body. The Board and Today in `brain app` then show every project, wherever its pages live.

### Google Drive: make documents surfaces

A pricing sheet, a policy document or a customer-facing FAQ in Drive usually repeats facts. Record each one as a surface that cites those facts:

```sh
brain new surface --title "Support FAQ (Drive)" \
  --set location="Google Drive: Support FAQ, section Shipping" \
  --set "cites=[FACT-0012]" --set verified=2026-12-01
```

When the fact changes, `brain change` lists the Drive document among the places to update, and gate G6 keeps it flagged until someone verifies it.

### Customer service

Customer questions are captured into triage (`brain capture`), answers that repeat facts become surfaces, and recurring inbox sweeps become routines with an owner. See [the daily loop](workspace.md).

## Planned: connectors that read in and propose

The design adds connectors in Phase 2. They are planned, not built.

| Planned | What it would do |
|---|---|
| Read-in connectors | Read projects, issues and documents from tools like Notion, GitHub and Google Drive, and propose ledger records or changes |
| Change detection | Notice when a linked document changes and flag the surfaces that cite it |
| Approval Inbox | One place where a person accepts or declines every proposal, from agents and connectors alike |

The rule will not change: connectors propose, like agents do, and a person approves. No connector will write an approved status, and the ledger stays plain files in your own repository.

## Why not just sync everything?

Two way sync copies data, and copies drift. The ledger keeps one record of the truth and a list of where it is repeated, so a change has one place to happen and a check that finds every copy. See [memory and history](memory-and-history.md) for how that works.
