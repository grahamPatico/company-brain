# Spec: create and edit records, bodies included, in brain app

- Ledger: SPEC-0019, for work item WI-0028
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0019 is the authority on status)
- Updated: 2026-11-30
- Depends on: phase 1 (the record contract, `createRecord`, gates G1 to G3), SPEC-0004 (`changeFact`, `verifySurface`, gate G6), SPEC-0010 (the workspace, REQ-150, REQ-151, REQ-154), SPEC-0015 (the proposal inbox, draft), SPEC-0016 (`verifyFact`, `checkWarnings`, draft), SPEC-0018 (`brain guard`, draft)
- Supersedes: one phrase of SPEC-0010. Its Scope says "Out: ... editing record bodies in the browser (later spec)". This is that later spec, and it replaces that phrase only. Every requirement of SPEC-0010 stands, REQ-150 and REQ-151 included, and SPEC-0010's status is not changed. `docs/specs/workspace.md` gains one line pointing here when this spec is built, not before.
- Design source: the outside review of 2026-11-30, [docs/reviews/2026-11-30-neon.md](../reviews/2026-11-30-neon.md) (section 3, improvement 6), recorded as WI-0028 by SPEC-0014 (REQ-220)

The code was built against this draft on 2026-11-30 at the owner's request, before any approval. The spec stays a draft for the owner to review, and WI-0028 stays proposed. An independent check the same day found two more ways a form could close a step (forging a Verification in the body, and dropping `parent` and `step` from started work); decision 4 and REQ-326 to REQ-328 were added for them.

## In order to

Let a teammate who does not use git or a code editor (support, operations, marketing) write a spec, correct a fact, tidy a note and confirm a page inside `brain app`, with every save checked by the same library, schema and gates as the command line, and with no new way for anyone or anything to approve work.

## What the research says

Read from the code on 2026-11-30. Graded tested unless said otherwise.

- The library can create any record (`createRecord` in `packages/ledger/src/operations.ts`, used by `brain new`) but has no general edit. Today a record changes only through a status operation, `planItem`, `changeFact`, `verifySurface`, `verifyFact`, a step report, or an approved proposal. So "edit" needs one new library function; the app must not write files itself.
- `createRecord` sets `id`, `type`, `created` and `updated`, takes `status` from the caller when given (else the type's default), validates with `validateRecordData`, refuses when `gateChange` reports a problem, and writes with mode `create`, which never replaces a file. Creating a spec for a work item that has no `spec` also writes that link onto the work item.
- `gateChange` runs `checkLedger` before and after and keeps the `newIssues` whose id is the changed record, plus the G3 cap. A problem the change causes on another record (a surface out of sync after a fact edit) does not block.
- `changeFact` and `verifySurface` validate and write but do not call `gateChange`. `changeFact` returns `impactOf`, the surfaces that cite the fact. Any write that moves a fact's `updated` puts every citing surface out of sync (G6, `staleCites`); `verifyFact` leaves `updated` alone for that reason.
- A record file is front matter in `FIELD_ORDER` plus a body (`stringifyRecord` in `frontmatter.ts`): the body's trailing whitespace is trimmed and one newline added. `splitFrontMatter` turns CRLF into LF on read and closes the front matter at the first `---` line after line 1, so a `---` line inside a body is safe. `stripControl` and `oneLine` already exist in `operations.ts`.
- The server (`packages/app/src/server.ts`) binds 127.0.0.1 only; refuses any request whose `Host` is not `127.0.0.1:<port>` or `localhost:<port>` (421); allows GET and POST only (405); on POST refuses an `Origin` that is not one of those hosts, but lets a request with no `Origin` header through; requires the per-launch token in `x-brain-token` (compared with `!==`); requires `content-type: application/json`; caps the request at 64 KiB; reads ids only through `[A-Z]+-\d{4,}` and proposal names through `isProposalName`; and sends a content security policy with no inline script. It has no route for `changeFact` or `verifyRecord` yet.
- The page (`packages/app/public/app.js`) builds every node with `h()` and text nodes. Its `markdown()` and `inline()` render headings, lists, bold, code and links from plain text, make a link only for `http://` or `https://`, and never set HTML from record text.
- The app's Approve for proposals is a button with the digest of the diff on screen (REQ-244); the typed id confirmation of REQ-241 is the terminal's. No command or operation sets a spec to `approved` or a decision to `accepted`: a person does that by hand, and writes `approved_on` by hand (REQ-259).
- `updated` is a date, so two saves on one day look the same. `proposals.ts` already refuses on a SHA-256 digest of the text (REQ-234).
- The workspace cannot tell a person from an agent driving a browser. Graded own account (SPEC-0011 notes, SPEC-0015).

## Decisions this spec makes

1. **Five types.** Create and edit for spec, fact, surface, decision and work item. Goals, reviews and misses keep their commands.
2. **The library sets `id`, `type`, `created` and `updated`. The form never sets `status`.** A new record gets its type's default status (`draft`, `current`, `active`, `proposed`, `proposed`). An edit keeps the status it has. Existing buttons (start, finish, stop, triage, accept a proposed item) are unchanged.
3. **The app does not approve, accept or supersede.** No form, route or typed confirmation in this spec sets a spec to `approved`, a decision to `accepted`, either to `superseded`, or writes `approved_on`. Those stay what they are today, a person's edit outside the app. Reason: no library operation exists for them, an agent can drive a browser, and adding one is a new person-only power that deserves its own spec. See open question 1.
4. **What `brain guard` lists, these forms do not write.** Besides status: a changed `done_test` on a work item that is `active`, `blocked` or `done`, a `checker` set to `proof`, and a lowered `risk_class` are refused. No route reaches `config.yaml` or `proposals/archive/`. Two more refusals keep a step's proof rules on: the dated sections that commands append to a body (Step report, Verification, Changed, Verified, Stopped, Handed off, Triaged, Done, Accepted, Duplicate) cannot be added, changed or removed from a form, because `brain close` and the timeline read them (REQ-326); and `parent`, `step` and `kind` of an `active` or `blocked` work item, and the `kind` of a project with an `active` or `blocked` step, do not change (REQ-327). Whether an open project's `review_date` belongs on this list is open question 9.
5. **Closed records are read only here.** An approved or superseded spec, an accepted or superseded decision, a done or stopped work item and a retired fact or surface cannot be edited through the form.
6. **A plain textarea and a preview.** The preview is the page's existing `markdown()`. No Markdown editor library, no raw HTML, no new runtime dependency.
7. **One write path.** Create calls `createRecord`. Edit calls a new `updateRecord` that validates, runs `gateChange` and refuses a new problem, as the commands do. Date warnings (SPEC-0016) are shown after a save and never block it.
8. **Stale forms are refused by a content digest**, not by `updated`.
9. **A fact's claim changes only through `changeFact`**, the code behind `brain change`, with a reason, and the page shows the surfaces to update. "Mark verified" calls `verifyRecord`, the code behind `brain verify`.
10. **The local server gets stricter for the new routes only**: a present and matching `Origin`, a constant-time token check, known keys only.

## Fields

`EDIT_FIELDS` in the library is the one table the server, the page and the tests read.

| Type | Create and edit | Never from the form |
|---|---|---|
| spec | `title`, `owner`, `work_item` (create only), `in_order_to`, `done_test`, body | `status`, `approved_on` |
| fact | `title` (create; later only through `changeFact`), `owner`, `source`, `source_date`, `grade`, `subject`, `fresh_days`, body | `status`, `verified` |
| surface | `title`, `owner`, `location`, `cites`, `fresh_days`, body | `status`, `verified` (set to today on create, later only by Mark verified) |
| decision | `title`, `owner`, `decided_by`, `date`, `supersedes`, body | `status`, `gate_change` |
| work item | `title`, `owner`, `kind`, `next_action`, `due`, `risk_class`, `checker`, `goal`, `parent`, `exit`, `review_date`, `every`, `done_test`, `step`, body | `status`, `spec`, `scope_decision`, `budget`, `planned_for`, `estimate_minutes`, `when`, `snoozed_until` (the plan and triage buttons own the last four) |

For every type the form never sends `id`, `type`, `created` or `updated`.

## Scope

In: `updateRecord`, `cleanBody`, `recordDigest` and `EDIT_FIELDS` in the ledger library; an optional `base` digest on `changeFact`; the routes below; New and Edit forms, a body preview, a fact change view and a Mark verified button in the page; tests; one guide page.

Out: approving, accepting, superseding or retiring anything; goals, reviews and misses; deleting or renaming a record; `config.yaml`; editing proposals; a rich text or split-pane editor, syntax highlighting, images, uploads and tables in the preview; autosave and drafts kept in the browser; merging two people's edits; accounts or any proof of who is at the keyboard; remote or hosted use; any change to the MCP server.

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id; `brain check` passes on `./ledger` and `examples/demo/ledger` with neither changed; and one test starts the workspace on a temporary ledger and, through HTTP only, creates a spec, changes a fact's claim and sees the affected surface in the answer, marks that surface verified, and is refused, with no file changed, on a save that adds a gate problem, a save from a stale form and a save from another origin. From WI-0028, a teammate who is not technical does the same three things in `brain app` in under 5 minutes with no terminal command; that is a person's check, recorded as a review (REV record), and no test stands in for it.

## Requirements

### The library

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-305 | `cleanBody(text)` returns the body as it will be stored: CRLF, lone CR, U+2028 and U+2029 become LF, then `stripControl` removes every other control character (tab and LF stay). It refuses a result longer than `BODY_MAX_CHARS` (50,000 characters) with the count and the limit. A body holding a `---` line, HTML tags or a `<script>` tag is stored as typed and reads back the same. | packages/ledger (operations.ts) | line endings, controls stripped, limit, round trip |
| REQ-306 | `EDIT_FIELDS` lists, per type, the fields of the table above for create and for edit. One-line text fields pass through `oneLine`; a field sent as `null` removes an optional field. A key outside the list for that type and mode is a refusal that names the key, never a silent drop. | packages/ledger | table matches the schemas, unknown key refused, null removes |
| REQ-307 | `recordDigest(root, id)` returns the SHA-256, in hex, of the record file's text as it is on disk, or refuses when the id has no record. | packages/ledger | same text same digest, any edit changes it |
| REQ-308 | `updateRecord(root, id, { fields, body, base }, options)` loads the ledger and refuses, writing nothing, when: the record is missing or has schema errors; its type is not one of the five; `base` is absent or differs from `recordDigest` (a `StaleError`, which is a `GateError`, saying the record changed since the form was opened); a key is outside `EDIT_FIELDS`; the record is closed (decision 5); the change is one of decision 4; or it changes a fact's `title`. Otherwise it merges the fields, cleans the body (REQ-305), sets `updated` to today, validates with `validateRecordData`, and refuses with the `gateChange` issues when there are any. It writes with `writeRecord` in mode `replace`. A save with no difference writes nothing and says so. | packages/ledger (operations.ts) | each refusal leaves the file byte for byte, a good save, no-op |
| REQ-309 | `updateRecord` returns the `WriteResult` plus `caused`: the `newIssues` for other records after the write (for example a surface now out of sync). They never block. `operations.ts` still does not import `checkWarnings` (REQ-252). | packages/ledger | caused list, no import |
| REQ-310 | `changeFact` takes an optional `base` digest and refuses a stale one as REQ-308 does; without it the command behaves as now. It stores the new claim and the reason through `oneLine` (line breaks become spaces, control characters go) and refuses either when nothing is left, for `brain change` and the app alike, so neither can start a body section or carry terminal escapes. `changeFact`, `verifySurface`, `verifyFact` and `createRecord` are otherwise unchanged, and the app calls them as they are. | packages/ledger (propagation.ts) | stale refused, one line and no controls, `brain change` output unchanged |

| REQ-326 | `trailSections(body)` returns, in order, each dated section a command appends (a `## ` heading naming Step report, Verification, Changed, Verified, Stopped, Handed off, Triaged, Done, Accepted or Duplicate, then a date, read in any case with up to three spaces of indent), up to the next `## ` heading. `updateRecord` refuses a body whose trail sections differ from the stored ones, and `/api/create` refuses a body holding any, both with nothing written. Text before the trail, or under a heading of the person's own, saves as before. | packages/ledger (operations.ts), packages/app | forged Verification refused and Done still refused, changed or removed section refused, own heading saves |
| REQ-327 | `updateRecord` refuses a change to `parent`, `step` or `kind` of a work item that is `active` or `blocked`, and a change of `kind` away from `project` while any of its steps is `active` or `blocked`, with nothing written. | packages/ledger (operations.ts) | each field refused on started work, project with a started step, allowed before start |
| REQ-328 | A one-line field from a form is at most 500 characters (`LINE_MAX_CHARS`), or 2,000 for a long one (`LONG_LINE_MAX_CHARS`: next step, done test, in order to, exit); over it is refused 400 naming the field, the count and the limit. The change route's claim is at most 500 characters and its reason 2,000; the verify route's note at most 2,000. | packages/ledger (operations.ts), packages/app | each limit, nothing written |

### The routes

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-311 | `GET /api/record/<ID>` gains `digest` (REQ-307) and `editable` (false with the reason for a closed record). `GET /api/impact/<FACT id>` returns `impactOf`. Both only read. | packages/app | fields present, nothing written |
| REQ-312 | `POST /api/create` takes `{ type, fields, body }`. `type` must be one of the five, matched against a fixed list. The server checks the keys against `EDIT_FIELDS`, cleans the body and calls `createRecord` with no `status`, so the default applies; `owner` defaults to the person the workspace acts as; a new surface gets `verified` set to today. A spec for a `done` or `stopped` work item is refused 409. The answer has the id, the file and, for a spec, the work item that was linked. | packages/app | each of the five types, status key refused, default status written, no spec for closed work |
| REQ-313 | `POST /api/save/<ID>` takes `{ fields, body, base }` and calls `updateRecord`. A `StaleError` is answered 409 with `stale: true`; a gate or schema refusal 409 with each issue in the words of `formatIssue`; a bad key or body 400. | packages/app | good save, stale, gate refusal, bad key |
| REQ-314 | `POST /api/change/<FACT id>` takes `{ title, reason, fields, base }` and calls `changeFact`; `fields` may hold `source`, `source_date`, `grade` and `subject` only. The answer carries the impact. `POST /api/verify/<SURF or FACT id>` takes `{ note }` and calls `verifyRecord`. A fact saved through REQ-313 also answers with its impact, because that save moves `updated`. | packages/app | change returns surfaces, verify sets the date, wrong id type refused |
| REQ-315 | After any write of REQ-312 to REQ-314 the answer includes `warnings`: the `checkWarnings` lines for that record. A warning never turns a save into a refusal. | packages/app | warning returned on a saved record |

### Security of the local server

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-316 | Kept from REQ-150 for the new routes: loopback binding, the `Host` allowlist, the token header, JSON only, the content security policy. Added for the four new POST routes: the `Origin` header must be present and be one of the allowed hosts (a missing `Origin` is refused 403); the token is compared with `timingSafeEqual` on every POST. The older routes keep accepting a missing `Origin` (open question 5). | packages/app | missing origin, other origin, wrong token, wrong host |
| REQ-317 | No request names a file. The only record locator is an id matching `[A-Z]+-\d{4,}` in the path; the folder comes from `recordFile(type, id)` inside the library, and `writeLedgerFile` still refuses a path that leaves the ledger folder, symbolic links included. Unknown top-level keys (`file`, `path`, `status` and any other) are refused 400. GET never writes; PUT, PATCH and DELETE stay 405. | packages/app | traversal strings in id, type and keys refused, methods |
| REQ-318 | `/api/create` and `/api/save` accept a request of up to 256 KiB; every other route keeps 64 KiB. Over the cap is 413 with nothing written. | packages/app | cap per route |
| REQ-319 | Neither `/api/create` nor `/api/save` can write `approved`, `accepted`, `done`, `stopped`, `held`, `superseded` or `retired`, `approved_on`, or any change of decision 4. A test tries each on each type and finds 400 or 409 and no file changed. The MCP server's tool list is unchanged and its source does not import `updateRecord`. | packages/app, packages/mcp-server | every guarded value refused, tool list |

### The page

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-320 | A New button (sidebar and palette) offers the five types; a record page of those types shows Edit unless `editable` is false, in which case it says why. The form has one labelled control per field of `EDIT_FIELDS`: a select for each fixed list (`kind`, `risk_class`, `grade`, `subject`, `every`; `checker` and `owner` from people and roles, never `proof`), a date input for dates, and an id input with suggestions for links. Status is shown as text. | packages/app | controls per type, no status control, no proof option |
| REQ-321 | The body is a `textarea` with a character count against the limit and a Preview that renders the text with the existing `markdown()`. The preview and the saved page create no element from record text other than those `markdown()` already makes; `app.js` gains no `innerHTML`, `outerHTML`, `insertAdjacentHTML` or `document.write`. | packages/app | preview of a script tag is text, source scan |
| REQ-322 | A refusal keeps the form and everything typed. Schema problems are shown beside their field; a gate refusal names the gate in words; a stale save says "This record changed since you opened it. Your text is still here. Open the current version, copy across what you need, then reload." and offers the current version in a new tab. Warnings and `caused` problems are listed after a save as "saved, and note". Leaving a form with unsaved text asks first. All of it is announced in the live region and works from the keyboard at 360 pixels wide (REQ-154). | packages/app | messages, form kept, keyboard |
| REQ-323 | A fact page has "Change the claim": the new claim, a required reason and the source fields, with the surfaces that cite the fact listed before saving (REQ-311) and listed again, each linked, after. A surface page and a fact page have "Mark verified" with an optional note; a surface shows the claims of the facts it cites next to the button. | packages/app | impact shown before and after, verify button |

### Words and proof

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-324 | One test runs the done test through HTTP on a temporary ledger with today fixed: create a spec; change a fact and read the surface in the impact; mark the surface verified and see G6 clear; then the three refusals (a new gate problem, a stale `base`, another origin), each leaving every file byte for byte. `brain check` passes on the result. | packages/app (test) | the fixture flow |
| REQ-325 | Once built: the guide gains a page on writing and editing in the workspace, `docs/specs/workspace.md` gains the pointer line, and `AGENTS.md` says an agent never uses the workspace's forms and keeps proposing through `ledger_propose`. Until then no doc describes this as built, and the README status table and the landing page keep WI-0028 under Planned. No em dash or en dash in any file touched. | docs/guide, docs/specs, AGENTS.md, README, site | text present after build, roadmap label |

## Limits

The token and the origin check stop another website from writing to the ledger. They do not stop a program on the same machine, or an agent driving this browser, which can read the token from the page. That is why these forms can write nothing `brain guard` lists, and why the guard on the pull request and a person's review remain the check. A speed bump, not a lock.

The stale check compares a digest and then writes; a second writer inside that instant is not caught. Git is the undo.

## Notes for the build

- No new runtime dependency. `node:crypto` gives the digest and `timingSafeEqual`.
- Reuse: `validateOrThrow`, `gateChange` and `saveRecord` for `updateRecord`; `stripControl` and `oneLine` for cleaning; `markdown()` for the preview; `post()` and the live region for results.
- The server already answers a `GateError` with 409 and its issues; `StaleError` adds one flag.
- Keep the form one function driven by `EDIT_FIELDS`, served to the page in `/api/state`, so the page and the server cannot drift.
- Creating a spec links its work item (existing behavior), so the create answer names both files.

## Open questions for the owner

1. Should the app ever approve a spec or accept a decision? This draft says no. If yes, it needs a library operation that writes `approved_on`, a typed id confirmation in the page like REQ-241, and a line in the guard's story; a separate spec.
2. Closed records are read only here (decision 5). Should a typo fix in the body of an approved spec or an accepted decision be allowed, with status and every field left alone?
3. Retiring a fact or surface has no command today and is left out. Add a Retire button with a reason, or keep it a hand edit?
4. A notes-only edit of a fact moves `updated`, so its surfaces go out of sync and its freshness clock restarts, as an approved proposal does today. Right, or should a body-only fact edit leave `updated` alone?
5. Should every POST route, old ones included, refuse a missing `Origin`? It would break scripts that post with the token and no browser.
6. A new work item from the form is `proposed`, and the same person can accept it under Proposals. Should the form create `triage` instead, like capture?
7. Is 50,000 characters the right body limit? The largest body in `./ledger` today is about 3,000.
8. Should a save append a dated "Edited" line naming the person the workspace acts as, or is git history enough?
9. Should an open project's `review_date` be fixed in the form too, like `parent`, `step` and `kind` on started work (REQ-327)? Today a person may move it from the form, which clears the exit clock warning; AGENTS.md already tells agents never to move it.
10. `cleanBody` keeps bidirectional overrides (U+202E) and zero-width characters (U+200B), since the spec asks only for control characters. Should it strip or refuse them?
