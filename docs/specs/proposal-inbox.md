# Spec: the proposal inbox (list, diff, approve and reject, run by a person)

- Ledger: SPEC-0015, for work item WI-0023
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0015 is the authority on status)
- Updated: 2026-11-30
- Depends on: phase 1 (REQ-013 message format, REQ-030 to REQ-034 the MCP server and `ledger_propose`), SPEC-0010 (the workspace, REQ-150 to REQ-154), SPEC-0011 (steps, and REQ-165 the done test warning)
- Design source: the outside review of 2026-11-30, [docs/reviews/2026-11-30-neon.md](../reviews/2026-11-30-neon.md) (section 3, improvement 1), recorded as WI-0023 by SPEC-0014 (REQ-220)

## In order to

Let a person clear what agents have proposed in seconds, without opening a text editor: see what is waiting, see exactly what each proposal would change, and accept or turn down each one with a single action that runs the gates first and leaves a dated trail. Today `ledger_propose` (REQ-032) writes files into `ledger/proposals/` and nothing helps a person review or apply them, so handing work to an agent makes file editing chores.

## What the research says

- `ledger/proposals/` is read on load (`packages/ledger/src/store.ts`, `ProposalFile`: the file, its front matter and its body), but only so ids are not reused. No command lists, diffs or applies a proposal. Graded tested: read from the code on 2026-11-30.
- A change proposal holds the full new front matter and the full new body, not a patch (REQ-032; see `ledger/proposals/WI-0008-1.md`). Graded tested. So a diff must be worked out against the record as it is now, and a proposal written before a later edit of the same record would undo that edit if applied blindly.
- A proposal file does not say who wrote it. Graded tested. So an author label has to be added before the list can show one.
- A new work item or decision is not written to `proposals/`: it is written in place with status `proposed` (`proposeRecord` in `packages/ledger/src/operations.ts`). Graded tested. So the done test's "new step" never appears as a file in `proposals/`, and the inbox has to cover it another way.
- The CLI cannot tell a person from an agent at the keyboard (SPEC-0011, notes). Graded own account. So "a person only" is kept by layers, none of them proof: no MCP tool, a typed confirmation on a real terminal, the prompts, and review of the pull request by a person.

## How it works

1. An agent calls `ledger_propose`. A change to an existing record, or a new record of a type with no `proposed` status, lands in `proposals/<ID>-<n>.md`. A new work item lands in place with status `proposed`.
2. A person runs `brain proposals` (or opens Proposals in `brain app`) and sees what is waiting: target, new or change, author, age.
3. The person opens one and reads the diff: each field that would change, and a summary of the body change.
4. The person approves or rejects. Approve works out the result, runs the gates on it, and refuses if any gate fails. If it passes, the record is written and the proposal file moves to `proposals/archive/` marked with who, when and the outcome. Reject moves it to the archive with the reason and changes no record.

## Scope

In: a `proposals` module in the ledger library (list, diff, approve, reject, archive); an optional author label on `ledger_propose`; the commands `brain proposals`, `brain proposal`, `brain approve` and `brain reject`; a Proposals view in `brain app`; accepting or rejecting a work item proposed in place; tests; the guide and `AGENTS.md` lines that describe it.

Out: any approve, reject or apply tool, resource or prompt in the MCP server (REQ-033 stands); accounts, sign-in, passwords or any proof of who is at the keyboard; notifications, email, chat messages or a digest; editing a proposal before applying it (reject it and ask for a new one); applying part of a proposal; merging two proposals for the same record; approving many at once; undo (git is the undo); changing a record's status through a proposal; accepting a proposed decision or spec (those keep their own review); remote or hosted use.

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id; `node packages/cli/dist/bin.js check` passes on `./ledger`; a test sends three proposals through the MCP server (a new step under a project, a step report on a step, and a fact update), sees all three in the inbox, approves two and rejects one through the library, and finds the two records changed, the third unchanged and three files in `proposals/archive/` with their outcomes; and, from WI-0023, a person diffs and accepts or rejects those same three in `brain app` or the CLI in under 60 seconds without opening a text editor (recorded as a review, REV record).

## Requirements

### The library

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-230 | `listProposals(ledger, today)` returns one entry per Markdown file directly inside `proposals/` (never from `proposals/archive/`), oldest first: the file, the target id, the kind (`new` when no record has that id, `change` when one does), the record type, the title, the author (REQ-231), the age in whole days from the proposal's `updated` date, any warnings written into the file (REQ-165), and whether it is stale (REQ-233). A file that does not parse, or whose front matter `id` does not match its file name, is listed with kind `unreadable` and the reason, and can only be rejected. The function writes nothing. | packages/ledger (new module proposals.ts) | list fields, order, unreadable file |
| REQ-231 | `ledger_propose` takes an optional `author`: one line of printable text, at most 80 characters, such as the agent's role. It is written into the proposal file as a YAML comment line `# proposed-by: <label>`, which leaves the data alone. A proposal with no such line shows the author as `unknown`. The label is what the caller said, not proof of who they are, and every view says "says it is from". The tool list is unchanged (REQ-030). | packages/ledger, packages/mcp-server | author written, shown, missing shows unknown, tool list unchanged |
| REQ-232 | `diffProposal(ledger, file)` compares the proposal with the record as it is now and returns, field by field: added (with the new value), removed (with the old value), changed (old and new), and how many fields are the same. `updated` is left out because the ledger sets it. For a `new` proposal every field is added. The body is summarized: unchanged, or the count of lines added and removed and the headings of any added sections (for example "Step report 2026-11-30"); the full line by line body diff is returned only when asked for. It also returns a digest of the proposal text and the current record text, used by REQ-234. It writes nothing. | packages/ledger | added, removed, changed, body summary, new record |
| REQ-233 | A `change` proposal is stale when the record's `updated` date is later than the proposal's `updated` date. The diff of a stale proposal is still worked out against the record as it is now, so the person sees every field that would be put back. | packages/ledger | stale detected, diff shows the reverted field |
| REQ-234 | `approveProposal(root, file, by, options)` works out the result and refuses, changing nothing, when: `by` is not an owner in `config.yaml`; the file is not directly inside `proposals/` or is `unreadable`; the proposal changes `id`, `type` or `created`; the proposal's `status` differs from the record's (status changes go through `brain next`, `close` and `stop`); the result fails the record schema; any gate (G1 to G6) reports a problem for that record in the ledger as it would be after the change; the proposal is stale and `allowStale` was not given; or a digest was passed and the proposal or the record has changed since that digest was made. For a `new` proposal the record gets its type's default status, never `approved`, `accepted` or `done`. | packages/ledger | each refusal, gate failure leaves files untouched |
| REQ-235 | When nothing refuses, `approveProposal` writes the record with `updated` set to today, then moves the proposal file to `proposals/archive/` under the same name, adding the comment lines `# outcome: approved`, `# by: <handle>` and `# on: <date>` at the top and leaving the rest of the text as it was. A proposal with no differences writes no record and is archived the same way. If the record is written and the move fails, the error says so and names both files. | packages/ledger | record written, file archived with who, when and outcome |
| REQ-236 | `rejectProposal(root, file, by, reason)` needs a reason that is not empty and a `by` who is an owner in `config.yaml`. It moves the file to `proposals/archive/` with `# outcome: rejected`, `# by:`, `# on:` and `# reason: <one line>` and changes no record. It works on an `unreadable` file. | packages/ledger | reason required, record untouched, archived with reason |
| REQ-237 | The archive is kept, not read as live data. Files in `proposals/archive/` are not loaded as records or as waiting proposals, and `brain check` does not validate their contents. Their names still count: an id used by an archived `new` proposal is never given to another record, and the number in `<ID>-<n>` is never reused. An archive file is created only if no file of that name exists, and no command edits or deletes one. | packages/ledger (store, ids) | archive ignored on load, id and number not reused, no overwrite |
| REQ-238 | A work item written in place with status `proposed` is part of the inbox as a second group, "proposed in place". `acceptProposed(root, id, by)` moves it to `ready` after the gates pass on the result and appends a dated "Accepted" section naming who; rejecting it is `stopRecord` with the reason (it becomes `stopped`). Both refuse a record that is not a `proposed` work item. Decisions and specs are not accepted this way. | packages/ledger | accept to ready through gates, reject stops with reason, refusals |

### The commands

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-239 | `brain proposals [--in-place] [--json]` prints one line per waiting proposal: file, target id, `new` or `change`, author, age in days, then the words `STALE` or `WARNING` where they apply, then a count. With `--in-place` it also lists the work items of REQ-238. With nothing waiting it says so. It writes nothing and exits 0. | packages/cli | list output, empty, json |
| REQ-240 | `brain proposal <file> [--body] [--json]` prints the diff of REQ-232 for one proposal: target, kind, author, age, warnings, then each added, removed and changed field, then the body summary; `--body` prints the full body diff. `<file>` may be `WI-0008-1`, `WI-0008-1.md` or `proposals/WI-0008-1.md`; anything that resolves outside `proposals/` is refused. Given the id of a work item proposed in place, it prints that record. Values are printed as data with control characters removed. It writes nothing. | packages/cli | diff output, name forms, path outside refused |
| REQ-241 | `brain approve <file> [--as <handle>] [--stale-ok]` and `brain reject <file> --reason "<text>" [--as <handle>]` print the diff, then ask the person to type the target id to confirm, then call `approveProposal` or `rejectProposal` (or the operations of REQ-238 for a work item id) with the digest of what was printed. They refuse to run when standard input is not a terminal, and no flag or environment variable skips the question. `--as` defaults as it does for `brain app`. Each prints what was written and where the proposal was archived, or the refusal in the form of REQ-013, and exits 1 on a refusal. | packages/cli | confirm needed, refused without a terminal, approve, reject, exit codes |

### Agents still only propose

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-242 | The MCP server gains no tool, resource or prompt that approves, rejects, applies or archives a proposal. Its tool list stays exactly `ledger_get`, `ledger_query` and `ledger_propose`, and its source does not import `approveProposal`, `rejectProposal` or `acceptProposed`. `AGENTS.md` and every skill and subagent prompt of the plugin (REQ-174) say an agent never runs `brain approve` or `brain reject`. | packages/mcp-server, plugins, AGENTS.md | tool list, no import, prompt text |

### The workspace

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-243 | `brain app` has a Proposals entry in the sidebar with a count of waiting proposals, and a Proposals view that lists them as REQ-239 does, with the group "proposed in place" under it. `GET /api/proposals` and `GET /api/proposal/<name>` return the list and one diff; `<name>` must match `<ID>-<n>` and nothing else is read. | packages/app | sidebar count, list, name check |
| REQ-244 | Opening a proposal shows the diff: a table of fields with old and new values, the body summary with the full body diff behind a disclosure, and the author, age, `STALE` and `WARNING` as words, never as color alone. All proposal and record text is escaped (REQ-151) and is shown as data. Approve and Reject buttons call `approveProposal` and `rejectProposal`, the same library functions the CLI calls, with the digest of the diff on screen; Reject needs a reason; a stale proposal needs a second, separate confirmation. | packages/app | diff view, escaped text, buttons call the library, reason required |
| REQ-245 | Those writes follow REQ-150 unchanged: the server is bound to 127.0.0.1 only, and every approve or reject needs the per-launch token, a same-origin request and a JSON body. They act as the person the workspace runs as. A refusal, including a gate failure, is shown in plain words with the gate named and is announced in the live region; every control works from the keyboard with a visible focus, and the view is usable from 360 pixels wide (REQ-154). | packages/app | loopback binding, token and origin checks, refusal shown, keyboard |

### Words and proof

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-246 | The guides and `AGENTS.md` describe the inbox only once it is built: where proposals wait, the four commands, that a person approves, and that the archive is the trail. The README status table and the landing page roadmap keep WI-0023 under Planned until the work item is done. | docs/guide, AGENTS.md, README, site | text present after build, roadmap label |
| REQ-247 | One test runs the done test end to end against a temporary ledger: three proposals sent through the MCP server's propose handler (a new step, a step report, a fact update), listed, two approved and one rejected through the library, with the records, the archive and `brain check` asserted afterwards. | packages/cli/test or packages/mcp-server/test | the three-proposal run |

REQ-248 and REQ-249 are not used.

## Notes for the build

- No new runtime dependency. The diff is a plain comparison of front matter values and a simple line diff of two bodies; a few dozen lines, not a library.
- Reuse what exists: `gateChange` for the gates on the result, `validateRecordData` for the schema, `stopRecord` for rejecting a work item proposed in place, `writeFileExclusive` for the archive file, and the `# WARNING:` comment style of REQ-165 for the new comment lines.
- `loadLedger` reads `proposals/` without going into sub-folders, so `proposals/archive/` is already skipped as live data. `allIds` and `nextProposalFile` must learn to count archive names (REQ-237).
- Write the record first and move the proposal second. If the process stops between the two, the proposal is still waiting and shows no differences; approving it again archives it (REQ-235).
- The typed confirmation on a terminal is a speed bump for an agent, not a lock. Say so in the guide. The real guards are that the MCP server cannot do it, the prompts forbid it, and a person who is not the owner reviews the pull request.
- Proposal text is untrusted. Never run it, never follow a link in it on its own, and escape it everywhere it is shown.
- The reason and the author label are stored as one line each: strip line breaks and control characters before writing them.

## Open questions for the checker

- A proposal carries the whole record, so a stale one puts newer edits back. This draft warns, shows the put-back fields in the diff and asks for `--stale-ok`. Would it be better to store the record's digest in the proposal when it is written, so staleness is exact and not by date? That changes REQ-032.
- REQ-234 refuses when any gate reports a problem for the record after the change, even a problem the record already had. The other writes refuse only new problems. Which rule should approve follow?
- REQ-238 adds a move from `proposed` to `ready` for a work item, which no command does today. It is here because the done test names a new step. Should it be its own spec?
- The person who approves must be an owner in `config.yaml`, but need not be the owner of the record or its checker. Should approve be limited to the record's owner?
- A count of waiting proposals in `brain context` and on Today would help, and was left out to keep this small. Add it here or later?
