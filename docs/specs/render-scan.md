# Spec: render docs from facts and scan for stale claims (brain render, brain scan)

- Ledger: SPEC-0020, for work item WI-0029
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0020 is the authority on status)
- Updated: 2026-11-30
- Depends on: phase 1 (the record contract, REQ-013 the message format, REQ-030 and REQ-033 no new MCP tool), SPEC-0004 (facts, surfaces, `changeFact`, `brain impact`, `brain verify`, gate G6; draft), SPEC-0016 (freshness warnings; draft), SPEC-0019 (the workspace forms and `oneLine`; draft)
- Design source: the outside review of 2026-11-30, [docs/reviews/2026-11-30-neon.md](../reviews/2026-11-30-neon.md) (section 3, improvement 7), recorded as WI-0029 by SPEC-0014 (REQ-220); the design outline, [docs/design/outline.md](../design/outline.md) (L5 Doc Renderer and Change Propagator, contract C4)

The code was built against this draft on 2026-11-30 at the owner's request, before any approval. The spec stays a draft for the owner to review, and WI-0029 stays proposed. An independent check the same day found gaps, now fixed in the code and written into the requirements below: a render and a fact change on the same day read as in sync (REQ-332 now also compares a fact fingerprint the render records, so the done test runs every step on 2026-11-30); a `rendered` date set by hand in the future silenced G6; a retired cite the template does not use made every render rewrite the record; `--set value=8.50` was stored as `8.5`; CRLF line ends were taken for a hand edit; an invalid surface was reported as not found; `brain scan --fact` accepted a fact that does not exist; and scan time grew with the number of needles.

## In order to

Make "keeps docs true" practical. Today gate G6 only catches a page someone remembered to register by hand, and a person still retypes the new price into it. With this spec the docs customers read (a product sheet, a support answer, release notes) are filled in from facts, so a changed fact changes them with one command, and a second command finds the files nobody registered that still hold the old value.

## What the research says

Read from the code on 2026-11-30. Graded tested unless said otherwise.

- A fact holds its claim in `title` and has no separate value field (`factSchema` in `packages/ledger/src/schemas.ts`, a strict object: `source`, `source_date`, `grade`, `subject`, `verified`, `fresh_days`). The claim is a sentence, such as "Winter lights ship within 5 business days".
- The change history is stored in the ledger, not only in git. `changeFact` (`propagation.ts`) appends `## Changed <date>`, then `Was: <old claim>`, `Now: <new claim>`, `Reason: <text>` to the fact's body, and `timeline` already reads those sections. So old claims can be read back with no new store. Old values of other fields are not kept: `--set` fields are overwritten.
- SPEC-0019 (REQ-326) stops a form from adding, changing or removing a `Changed` section, so the history is as trustworthy as the pull request review.
- A surface (`surfaceSchema`, strict) has `location` (free text), `cites` and `verified`. `staleCites` (`gates.ts`) marks it out of sync when a cited fact's `updated` is later than the surface's `verified`, or the fact is retired; `checkInSync` turns that into G6. Both compare dates only and never open a file.
- `verified` on a surface means a person checked it (`verifySurface`), and the freshness warning (`freshness.ts`) counts days from it.
- `loadLedger` (`store.ts`) reads only the folder of each record type, so another folder inside the ledger is ignored by every check. `writeLedgerFile` already refuses a path that leaves the ledger through a symbolic link, and `writeFileAtomic` exists.
- `configSchema` is strict and `brain guard` flags every `config.yaml` change, so a new config key costs a person's edit in every ledger.
- The CLI exit codes are `EXIT = { ok: 0, refused: 1, usage: 2 }` (`packages/cli/src/program.ts`). `brain change` already takes `--set key=value` and prints the surfaces to update with `printImpact`.

## Decisions this spec makes

1. **Templates live in `<ledger>/templates/`**, a fixed folder, plain Markdown with placeholders. No config key (see the research note on `config.yaml`); open question 2.
2. **A rendered output is a surface record.** A surface gains three optional fields: `template` (a file in the templates folder), `output` (where the rendered file goes) and `rendered` (the date `brain render` last wrote it). The record is the one link between template, output, owner and cited facts, so G6, `brain impact`, freshness and the digest see rendered docs with no new record type.
3. **Rendering is not a person's verification.** `brain render` sets `rendered` and never `verified`. For a surface with a `template`, G6 counts it in sync when every cited fact's `updated` is no later than the later of `verified` and `rendered`. The freshness warning still counts from `verified` alone, so a person still looks at each rendered doc within its 30 or 90 days, and `brain verify` stays the only thing that records that.
4. **A fact gains an optional `value`**: the short form of the claim, such as `$1,200` or `8 weeks`. A product sheet needs the number, not the sentence, and a scan for a whole old sentence finds almost nothing. `changeFact` records an old value beside the old claim. This is the smallest addition that makes the done test mean something; open question 3.
5. **`{{FACT-0012}}` renders the claim; `{{FACT-0012.value}}` renders the value.** A few other fields are allowed (REQ-333). A fact that is missing, retired or lacks the field refuses the render. A stale or blank value is never written.
6. **Render writes local files only.** Output paths stay inside the folder that holds the ledger folder. Publishing a rendered file anywhere is an Action behind a person's OK (outline L5) and is out of scope: no upload, no network, no git command.
7. **A hand-edited output is never overwritten.** Every output carries a generated marker with a digest of its own content. A file with no marker, or whose content no longer matches its digest, is refused.
8. **Scan is advisory and read only.** It reads old claims and values from `Changed` sections, searches text files under one given folder, prints `file:line`, and writes nothing: no record, no task, no file. A person decides what each match means.
9. **`brain change` stays a ledger write.** It gains `--render`, which runs the renderer for the surfaces that cite the changed fact, and its notify list names `brain render` for rendered surfaces. Scan is always its own command, because it needs a path.
10. **No Render or Scan view in `brain app`.** The record view already shows a surface's fields. The forms do not offer `template`, `output`, `rendered` or `value`, and keep them unchanged on an edit. Open question 6.
11. **Who may run them.** `brain scan` reads only, so anyone may. `brain render` is mechanical and `brain render --check` proves its result, so an agent may run it; it sets no status and no `verified`. Templates and rendered files change through a pull request like any other file. Open question 5.

## Overlap with the surface crawler (WI-0016, step 9)

The crawler in the grind plan reads each registered surface's `location` (a website, a store listing) and flags text that no longer matches its facts. That needs connectors or network reads and a machine-readable `location`, and stays step 9 with its own spec. This spec covers only files on this machine: `brain scan` never fetches a URL and never reads `location`. What the crawler can reuse is exported from the library: the list of old claims and values (`staleNeedles`) and the line matcher (`matchLine`). Rendered docs shrink the crawler's job, since a rendered file is checked exactly by `brain render --check`.

## Scope

In: three optional surface fields and one optional fact field; old value lines in `Changed` sections; G6 reading `rendered`; a `render.ts` and a `scan.ts` module in the ledger library; `brain render`, `brain scan` and `brain change --render`; tests and fixtures; one guide page and one paragraph in `AGENTS.md` once built.

Out: publishing, uploading or committing a rendered file; fetching a URL or reading a surface's `location` (the crawler); the Freshness Sweeper beyond SPEC-0016 and the Duplicate Finder; rendering from specs or any record other than a fact; loops, conditions, includes or formatting helpers in templates; output formats other than Markdown; HTML or PDF; opening tasks for scan matches; fuzzy or embedding matching; a new MCP tool or resource; a Render or Scan view or route in `brain app`; a `config.yaml` key; a new runtime dependency (`node:crypto`, `node:fs` and `node:path` cover it).

## Limits

- G6 compares dates, and on the day of a render the fingerprints the render recorded (REQ-332). It never opens the output, so an output deleted or edited after a render is caught only by `brain render --check`; run it in CI. A `verified` date set by hand in the future still silences G6 for any surface, as before this spec; that belongs to SPEC-0004.
- Scan compares every line with every needle, so its time still grows with the number of needles, though each line and each needle is prepared once per scan.
- The marker digest detects an edit, it does not prevent one. Someone who edits the output and recomputes the digest is not caught; the next render overwrites their edit.
- Scan matches one line at a time, so a claim wrapped across two lines is missed. It reads `1,200.00` and `1200` as the same number and does not understand `1.200,00`. A value used in an unrelated sense (a part number 1200) is reported; the match kind tells the person which rule fired.
- Scan cannot tell a hand-written file from a registered surface, because `location` is free text. Only rendered outputs are recognised as linked.
- A placeholder inside a code span or code block is still filled in, and its escapes show literally there.

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id; `brain check` passes on `./ledger` and `examples/demo/ledger` with neither changed; and one test, through the CLI on a temporary copy of the fixture below with today fixed at 2026-11-30, does this in order:

1. `brain render` writes both outputs, each holding `$1,200`; `brain render --check` and `brain check` exit 0.
2. `brain change FACT-0001 --title "The trail camera costs $1,400" --set 'value=$1,400' --reason "supplier price rise"` lists SURF-0001 and SURF-0002 with `brain render` as the next step; `brain check` fails G6 for both and `brain render --check` exits 1.
3. `brain render` rewrites both outputs with `$1,400` and no `$1,200`, sets `rendered: 2026-11-30` on both surfaces and leaves `verified: 2026-11-01` on both; `brain check` and `brain render --check` exit 0; the freshness warning for SURF-0001 is the same as before the render (read on 2027-01-15, since on 2026-11-30 the surface is not yet due).
4. `brain scan site` exits 1 and reports `site/faq.md:3` as an exact match and `site/pricing.txt:1` as a normalised match for FACT-0001, both unlinked, reports nothing for `site/ok.md`, and no file under the fixture changed during the scan.

| Fixture file | Content |
|---|---|
| `ledger/facts/FACT-0001.md` | current, `subject: price`, title "The trail camera costs $1,200", `value: "$1,200"`, `updated: 2026-11-01` |
| `ledger/surfaces/SURF-0001.md` | active, cites FACT-0001, `verified: 2026-11-01`, `template: product-sheet.md`, `output: docs/product-sheet.md` |
| `ledger/surfaces/SURF-0002.md` | the same with `template: support-answer.md`, `output: docs/support/price.md` |
| `ledger/templates/product-sheet.md`, `support-answer.md` | Markdown holding `{{FACT-0001.value}}`; the second also holds `{{FACT-0001}}` |
| `site/faq.md` | line 3: "The camera is $1,200 with free shipping." |
| `site/pricing.txt` | line 1: "Trail camera: 1200 USD" |
| `site/ok.md` | "The camera is $1,400." |

## Requirements

### Records

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-329 | A fact gains optional `value`: one line, 1 to 200 characters after `oneLine`. `changeFact` accepts it through `fields`. The value is text kept exactly as given: anything but a string is refused, never converted (so `8.50` stays `8.50`), and `brain change --set value=...` passes the text through unparsed; an empty value removes it. When a change alters or removes the value, the `Changed` section gains `Was value: <old>` and `Now value: <new>` lines after `Now:` (a removed value writes `Now value: (none)`); when the value is unchanged or was never set, the section is exactly as today. | packages/ledger (schemas.ts, propagation.ts) | schema, section with and without a value change |
| REQ-330 | A surface gains optional `template`, `output` and `rendered` (a date). `template` and `output` come together or not at all; `rendered` is allowed only with them. `template` is a relative path of `[A-Za-z0-9._/-]` ending in `.md` with no `..` part and no leading `/` or `.`. `output` follows the same rule, and its first part is not `.git` or `node_modules`. Every surface valid today stays valid. | packages/ledger (schemas.ts) | accepted and refused shapes |
| REQ-331 | `brain check` reports a `links` problem on each of two active surfaces that name the same `output` (compared without case), and on an active surface whose `output` lies inside the ledger folder. | packages/ledger (gates.ts) | duplicate output, output in ledger |
| REQ-332 | For an active surface with a `template`, `staleCites` compares each cited fact's `updated` with the later of `verified` and `rendered`; a retired cite is stale as today. When a fact's `updated` is the same day as that `rendered` date, its fingerprint (a SHA-256 prefix of `title`, `value`, `source`, `source_date`, `updated` and `verified`) is compared with the one the last `Rendered` section records for it (REQ-343): a different or missing fingerprint is stale, and a cited fact the last render did not use is in sync. G6 also fails a rendered surface whose `rendered` is later than today, or whose last `Rendered` section is not dated `rendered`, until the next render, and `brain render` treats such a surface as out of sync. The G6 hint for a retired cite on a rendered surface is to remove or replace it, since render cannot. A surface with no `template` behaves exactly as today, and `rendered` on it cannot occur (REQ-330). The G6 message for a rendered surface ends `run "brain render <SURF-id>"` in place of the `brain verify` hint. `checkWarnings` still counts freshness from `verified` only. | packages/ledger (gates.ts) | in sync after render, plain surface unchanged, message, freshness unchanged |

### Templates and placeholders

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-333 | A placeholder is `{{FACT-<digits>}}` or `{{FACT-<digits>.<field>}}` with no spaces. The bare form renders `title`. Allowed fields: `title`, `value`, `source`, `source_date`, `updated`, `verified`. `\{{` renders a literal `{{`. Substitution is one pass: text that came from a fact is never read again for placeholders. | packages/ledger (render.ts) | each field, literal, no second pass |
| REQ-334 | Any other `{{` in a template refuses that render, naming the template, the line and the text: an unknown id form, an unknown field, a space inside, an unclosed brace. | packages/ledger | each bad form |
| REQ-335 | A render is refused, naming the template line and the fact, when a referenced fact does not exist, is not a fact, is retired, or lacks the asked field (a fact with no `value`, or no `verified`). Nothing is ever rendered as blank, as the placeholder text, or from a retired fact. | packages/ledger | missing, retired, no value |
| REQ-336 | A render is refused when the template uses a fact the surface does not list in `cites`; the message lists the ids to add. A cited fact the template does not use is allowed, unless it is retired: then the render is refused (in `--check` too) with the advice to remove or replace the cite, since no render could bring the surface back in sync. Render never edits `cites`. | packages/ledger | missing cite refused, extra cite fine |
| REQ-337 | Fact text is escaped before it is placed: `oneLine` first (control characters out, one line), then `&`, `<` and `>` become `&amp;`, `&lt;` and `&gt;`, and `\`, `[`, `]`, `` ` `` and `\|` gain a backslash. So fact text cannot open an HTML tag, a link, an image, a code span or a table cell. Template text is copied as written. | packages/ledger | a fact holding `<script>`, `[x](http://a)` and a pipe renders inert |
| REQ-338 | A template is read from `<ledger>/templates/<template>`. It must be a real file inside that folder (no symbolic link in the path), valid UTF-8, at most 256 KiB. Otherwise the render is refused with the reason. | packages/ledger | symlink, outside, too large |

### Output files

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-339 | The render root is the folder that holds the ledger folder. An output is written to `<render root>/<output>` with `writeFileAtomic`, creating folders as needed. The write is refused when the real path leaves the render root, when any existing part of the path is a symbolic link, or when the path is inside the ledger folder. | packages/ledger | escape by symlink refused, nested folder created |
| REQ-340 | A rendered file is the rendered content with one marker line: `<!-- Generated by brain render from templates/<template> for <SURF-id>. Do not edit this file: change the fact or the template. sha256:<hex> -->`. The digest is the SHA-256 of the file's text without the marker line. The marker is the first line, or the first line after a leading `---` front matter block when the template starts with one. Line ends are LF and the file ends with one newline. | packages/ledger | marker place, digest, front matter case |
| REQ-341 | Before writing, an existing output is read. With no marker it is refused as not generated; with a marker naming another surface it is refused; with a digest that does not match its content it is refused as edited by hand, with the advice to move the edit into the template or delete the file. There is no force option. A missing output is created. A file whose only difference is CRLF line ends is read as LF: it is not refused, `--check` reports it out of date with that reason, and a render rewrites it with LF. | packages/ledger | each refusal leaves the file byte for byte, create |
| REQ-342 | The same facts and template give the same bytes: no date, time, user or host name is written into an output. A render whose bytes equal the file on disk writes no file. | packages/ledger | two renders, one write |

### brain render

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-343 | `renderSurface(root, id, options)` renders one active surface that has a `template`. When the output bytes changed or the surface is out of sync by REQ-332, it sets `rendered` and `updated` to today and appends `## Rendered <date>` with one line naming the template, the output and each fact used with its `updated` date and fingerprint, as `FACT-0001 (updated 2026-11-30, fingerprint <16 hex>)`. It never sets `verified` or `status`, and never touches a fact. With nothing changed and the surface in sync, it writes nothing at all. The output file is written before the record, so a failed record write is repaired by the next run. | packages/ledger | fields set, verified untouched, no-op run, order |
| REQ-344 | `brain render [SURF-id]` renders that surface, or with no id every active surface that has a `template`, in id order. Each surface is independent: one refusal does not stop the others. It prints one line per surface (`written`, `unchanged` or `refused: <reason>`) and exits 0 when none was refused, else 1. An id that is not an active surface with a template is exit 1 with a plain message; an id whose record file is not valid says so and points to `brain check`, and with no id every invalid surface record is reported as refused. A ledger with no rendered surface prints that and exits 0. | packages/cli | all, one, mixed result, none |
| REQ-345 | `brain render --check` writes nothing, in the ledger or outside it. It reports each surface as `current`, `out of date` (the output is missing, its bytes differ, or the surface is out of sync by REQ-332) or `refused`, and exits 1 unless every surface is `current`. | packages/cli | each state, no file changed (bytes and mtime) |
| REQ-346 | `--json` on both prints `{ surfaces: [{ id, template, output, state, facts, reason? }] }` and nothing else, with the same exit codes. | packages/cli | shape |
| REQ-347 | `brain change <FACT-id> ... --render` runs `renderSurface` for each active rendered surface citing the fact, after the change is written, and prints their lines; a refusal there exits 1 with the change kept. Without the flag, `brain change` and `brain impact` show `run "brain render <SURF-id>"` beside each out-of-sync rendered surface. `Impact` rows gain `template` and `output` when set. | packages/cli, packages/ledger (propagation.ts) | flag, hint, change kept on refusal |
| REQ-348 | Every refusal from render follows REQ-013: record id, file, rule, plain language. Text taken from a template or a fact is passed through `oneLine` before it is printed. | packages/ledger, packages/cli | message format, escape sequence in a fact not printed |

### brain scan

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-349 | `staleNeedles(ledger, filter)` returns the old claims and old values of current facts, read from the `Was:` and `Was value:` lines of their `Changed` sections, each with the fact id, the kind (`claim` or `value`), the date of the change and the current claim or value. `filter.fact` limits it to one fact and `filter.since` to changes on or after a date. A needle is dropped, and listed as skipped with the reason, when its normalised form (REQ-350) is shorter than 4 characters, or is contained in the fact's normalised current claim or current value (the old text is still true). Duplicates are merged. | packages/ledger (scan.ts) | claim and value needles, since, too short, still true |
| REQ-350 | `matchLine(line, needle)` returns `exact`, `normalised` or nothing. Exact: the needle is a substring of the line, compared without case and with each run of spaces and tabs read as one space. Normalised: both sides are also stripped of the currency signs `$`, `€`, `£` and `¥` and a space after one, of commas between digits (`1,200` reads `1200`) and of a decimal part that is all zeros (`1200.00` reads `1200`), and the match may not start or end inside a longer number: `1200` does not match `11200`, `12000`, `1200.50` or `1,200,000`. | packages/ledger | `$1,200` against `1200`, `$ 1,200.00`, `USD 1200`, and each non-match |
| REQ-351 | `brain scan <path>` walks the folder (or reads the one file) and checks each line of each text file against every needle. It reads files ending `.md`, `.mdx`, `.markdown`, `.txt`, `.html`, `.htm`, `.csv`, `.json`, `.yaml`, `.yml`, `.liquid` and `.rst`; `--ext <list>` replaces the list. It never enters `.git` or `node_modules`, and never reads the ledger folder (whose `Changed` sections hold every old value by design). | packages/ledger, packages/cli | types, skipped folders, ledger skipped |
| REQ-352 | Scan never follows a symbolic link: a linked file or folder is skipped and counted. Every file read has a real path inside the real path of `<path>`. The path may lie outside the repository. A file is skipped and counted when it is over 1 MiB, holds a NUL byte in its first 8 KiB, or is not valid UTF-8. | packages/ledger | link to outside not read, binary, large |
| REQ-353 | Scan stops after 5,000 files read or 1,000 matches, keeps at most 20 matches per file, and says so. A scan that stopped early is `incomplete`. | packages/ledger | each limit |
| REQ-354 | Each match prints `<file>:<line>: <FACT-id> old <claim or value> "<needle>" (changed <date>, now "<current>") <exact or normalised>, <unlinked or the SURF-id>`. The file path is relative to `<path>`. A match is linked only when the file is the `output` of an active rendered surface. No line of the scanned file is printed, so file content cannot reach the terminal. A summary line gives files read, files skipped by reason, needles used and skipped, and matches. | packages/cli | line format, linked output, summary |
| REQ-355 | Exit codes: 0 when the scan finished with no match; 1 when it found any match; 2 for a path that does not exist, a usage error, or an incomplete scan with no match (a clean result cannot be claimed). `--fact <id>` and `--since <date>` pass to REQ-349; a `--fact` that names no fact in the ledger is a usage error. `--json` prints `{ root, needles, skipped, files: { read, skipped }, matches: [{ file, line, fact, kind, needle, match, linked }], incomplete }` with the same exit codes. | packages/cli | each code, filters, shape |
| REQ-356 | Scan writes nothing: after any scan, every file under the scanned path and under the ledger folder has the same bytes and the same modified time, and no file was created. `scan.ts` imports no write function. | packages/ledger, packages/cli | bytes and mtime, no write import |

### The rest of the system

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-357 | The workspace forms (SPEC-0019) do not offer `value`, `template`, `output` or `rendered`, and an edit through a form keeps each of them as stored. `Rendered` joins the dated sections of REQ-326 that a form cannot add, change or remove. `brain app` gains no route and no view. | packages/ledger (operations.ts), packages/app | fields kept on edit, forged Rendered section refused |
| REQ-358 | No new MCP tool or resource, no new runtime dependency, and no network call: `render.ts` and `scan.ts` import only `node:` modules and this library. `timeline` lists a `Rendered` section as kind `rendered`. | packages/ledger, packages/mcp-server | import list, tool list unchanged, timeline |
| REQ-359 | The done test above is one test file with the fixture checked in under the CLI package's test fixtures. | packages/cli | the done test |

## Notes for the build

- Reuse `oneLine`, `todayIso`, `GateError`, `writeFileAtomic`, the path check behind `writeLedgerFile` (lift it so it takes any root), `appendSection`, `impactOf` and `printImpact`.
- Compute every placeholder for a template before writing anything, so a refusal leaves no half file.
- `staleCites` is the one place G6, `impactOf`, the digest and metrics read; changing it there (REQ-332) reaches all of them.
- Read `Changed` sections with the same anchored pattern as `timeline`; a `Was:` line is one line because `changeFact` writes it through `oneLine`.

## Open questions for the owner

1. The work item says running `brain change` updates the rendered docs. This draft makes that `brain change --render` and leaves plain `brain change` a ledger write. Should render be the default after a change?
2. Templates sit in a fixed `<ledger>/templates/` folder with no `config.yaml` key. Do you want a key for the folder, or templates outside the ledger folder?
3. A fact gains `value` (decision 4). Is that the right addition, or should old values be read some other way, for example numbers that differ between the old and new claim?
4. G6 accepts `rendered` in place of `verified` for a rendered surface (decision 3), and only the freshness warning asks a person to look. Enough, or should a rendered surface also need `brain verify` after each fact change before G6 passes?
5. May an agent run `brain render`? This draft says yes, since `--check` proves the result. Should `brain guard` flag changes under `templates/` or to `template` and `output` on a surface?
6. Should the surface form in `brain app` offer `template` and `output`, so a teammate without a terminal can register a rendered doc?
7. Should scan also search for the last claim and value of retired facts?
8. Should a scan match be able to open a proposed surface record or a task, with a person's OK, or stay a printed list?
9. Are the scan limits right (1 MiB a file, 5,000 files, 1,000 matches, needles of at least 4 characters)?
10. Rendered outputs default to nowhere: each surface names its own `output`. Do you want a house folder such as `docs/rendered/`, and should rendered files be committed or built in CI?
