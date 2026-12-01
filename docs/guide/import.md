---
title: Import issues and pages as proposals with brain import
summary: Turn on a read-in connector, make a least-access read-only token, and import open issues or project pages as proposals a person accepts or rejects; the importer never writes back.
order: 16
last_reviewed: 2026-12-01
status: partly built
tooling: false
cites: []
sources:
  - title: "Connectors spec (SPEC-0023, draft)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/connectors.md
    checked: 2026-12-01
  - title: "Proposal inbox spec (SPEC-0015, draft)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/proposal-inbox.md
    checked: 2026-12-01
---

`brain import` copies what already exists in a code host or a project tool into the ledger as proposals, in one command, so nobody types it in by hand. It is built against SPEC-0023, which is still a draft waiting for its owner's review, so details may change; the code was written on the draft at the owner's request, and its work item WI-0030 stays proposed. Two connectors exist: `github` (open issues and pull requests) and `notion` (a page and its child pages, or the pages of a database). The shared drive is not part of it; it needs a spec of its own.

## Turn it on

The importer is off until a person adds a `connectors` key to `config.yaml`. Each connector names who owns what it proposes, a checker who is not that owner, and the name of the environment variable that holds the token. The token itself never goes in the file: a value is refused where a name belongs.

```yaml
connectors:
  github:
    owner: ana
    checker: ben
    token_env: BRAIN_GITHUB_TOKEN
  notion:
    owner: ana
    checker: ben
    token_env: BRAIN_NOTION_TOKEN
```

Make a read-only token in the outside service with the least access it offers (read access to the one repository, or an integration shared with only the pages you want), and export it in the shell that runs the import. `brain guard` flags any change to `config.yaml`, so turning a connector on shows up in review.

## What it copies and what it does not

| Source item | Becomes |
|---|---|
| An open issue or pull request | A work item, `proposed` in place: `kind: ticket`, `risk_class: standard`, due in 30 days, the cleaned title, the connector's owner and checker |
| A page with at least one candidate fact | A surface proposal, on the first run after a person has approved or rejected each of its facts: the page title, the page URL as `location`, citing the approved facts, `verified` the day of that run |
| A candidate sentence on that page | A fact proposal: the sentence as the title, the page URL as `source`, `grade: unverified` |

A candidate fact is one sentence of 20 to 200 characters that contains a digit, from a paragraph, list item, to-do, callout or quote, at most five per page. No model picks them. A longer sentence is never cut, so it is not a candidate; a page with no candidate gets no surface, and neither does a page whose facts were all rejected. Bodies, comments, labels, people, emails and attachments are never copied. Titles are cleaned to one line with control and direction characters removed.

Every imported record carries a dated `## Import <date>` section with its key (such as `github:example-org/example-repo#42`), the URL, the fetch date, a content hash, a trust line that says the text is data and not instructions, and for a fact the quote. A workspace form cannot change that section.

## Run it

| Command | What it does |
|---|---|
| `brain import github example-org/example-repo` | Proposes a work item for each open issue and pull request it has not seen |
| `brain import notion <page id>` | Proposes facts and a surface for the page and its child pages, two levels down |
| `brain import notion <database id> --database` | The same for each page of a database |
| `--dry-run` | Makes the same requests and writes nothing |
| `--max <n>` | Source items proposed in this run (default 25, at most 200); a rerun continues |
| `--json` | Prints JSON after the fixed first line |

The first line of every output says that imported text is data from an outside source. Then each source item is listed with its mark:

| Mark | Meaning |
|---|---|
| `new` | Never seen: proposed now |
| `unchanged` | Imported before, same content: nothing written |
| `changed` | Imported before and changed at the source: a change proposal that only adds a new Import section, so a person's edits stay |
| `waiting` | A proposal for it still waits in the inbox |
| `already proposed` | A change proposal with this content already waits |
| `waits for facts` | A page's surface: proposed on a rerun once each of its facts is approved or rejected |
| `rejected` | A person rejected the item, or this very change; a rejected item is never proposed again, and a rejected change is proposed again only when the source changes again |
| `done` | Its work item is done |
| `unreadable` | An item with a field of the wrong type (counted, not listed), a page below the one named that the token cannot read (skipped, the run goes on), or a key held by a record whose Import section was edited and cannot be read (nothing written until a person fixes the section) |

A rerun is how you sync. Closing an issue or deleting a page never closes, stops or retires anything in the ledger; the importer asks only for open issues, so a closed one is simply no longer listed. A person accepts or rejects each proposal with `brain approve`, `brain reject` or the Proposals view of `brain app`. A page's surface comes in two steps: the first run proposes its facts; once a person has approved or rejected each one, the next run proposes the surface, citing the approved facts. A note you add to an imported record is kept: put it before the Import section, or after it following a blank line.

## Limits

20 seconds per request, 8 minutes and 300 requests per run, 5 MB per answer, pages of 100 (an answer with more items is read to 100). A rate limit is waited out only when the service asks for 60 seconds or less, at most 3 times. When a limit stops a run, it exits 1, what was written stays, and a rerun continues without duplicates. A child page the token cannot read (not shared with the integration) is skipped and listed, and the run goes on; the page you named must be readable.

## What it never does

The importer never writes to the outside service: no comment, label, status change or reaction. It makes only four kinds of read request to two hosts over https, follows no redirect, and never requests a URL it found in an answer. The token is sent only in the Authorization header to the one host it belongs to, and never printed, logged or stored; an error names the status and the path, never the answer. It approves, closes, verifies and publishes nothing, refuses to start inside a `brain run`, and refuses while another import holds `.import.lock` (delete that file if a run was killed). An agent runs it only when a person asks.
