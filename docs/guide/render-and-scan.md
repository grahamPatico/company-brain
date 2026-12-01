---
title: Keep docs true with render and scan
summary: Fill product sheets and support answers from facts with brain render, so a changed fact updates them with one command, and find files that still hold an old value with brain scan.
order: 13
last_reviewed: 2026-11-30
status: partly built
tooling: false
cites: []
sources:
  - title: "Render and scan spec (SPEC-0020, draft)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/render-scan.md
    checked: 2026-11-30
  - title: "Change propagation spec (SPEC-0004)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/change-propagation.md
    checked: 2026-11-30
---

A fact (FACT) holds one claim, such as a price. A tracked page (SURF) is a place that repeats it. Gate G6 tells you when a page is behind its facts, but someone still has to retype the new price. `brain render` fills pages in from facts, and `brain scan` finds the files nobody registered that still hold the old value. This is built against SPEC-0020, which is still a draft waiting for its owner's review, so details may change.

## Render a page from facts

1. Give the fact a short `value` beside its claim, such as `value: "$1,200"`.
2. Write a template in `ledger/templates/`, plain Markdown with placeholders: `{{FACT-0001}}` puts in the claim, `{{FACT-0001.value}}` the value. The other fields you can name are `source`, `source_date`, `updated` and `verified`. Write `\{{` for a literal `{{`.
3. Add `template` and `output` to the surface that tracks the page, and list every fact the template uses in its `cites`. `output` is a path relative to the folder that holds the ledger folder, such as `docs/product-sheet.md`.
4. Run `brain render`. It writes each output and sets `rendered` on its surface.

Each output starts with a marker line that says it is generated and holds a digest of the file. Render refuses to overwrite a file without that marker, a file made for another surface, or one that was edited by hand since: move the edit into the template, or delete the file. Outputs are written with LF line ends. A checkout that turns them into CRLF (git with `autocrlf` on Windows) is not taken for a hand edit, but `brain render --check` reports the file out of date until it is rendered again; a `.gitattributes` line such as `docs/rendered/** text eol=lf` for your output folder keeps them LF.

A `--set value=...` is kept exactly as typed: `8.50` stays `8.50`.

A template that names a missing or retired fact, a field the fact lacks, or a fact the surface does not cite is refused, and nothing is written. So is a surface that still cites a retired fact, even one the template does not use: remove or replace that cite first. A blank or stale value is never rendered. Text from a fact is escaped, so it cannot open an HTML tag, a link or a table cell.

## When a fact changes

| Command | What it does |
|---|---|
| `brain change FACT-0001 --title "..." --set 'value=$1,400' --reason "..."` | Changes the fact and keeps the old claim and value in its body; lists each rendered page with `run "brain render SURF-..."` |
| `brain change ... --render` | The same, then renders every page that cites the fact |
| `brain render` | Renders every page with a template; one line each: written, unchanged or refused |
| `brain render --check` | Writes nothing; exits 1 unless every output is current. Good for CI |

Rendering is not a person's check. It sets `rendered`, never `verified`, so the freshness warning still asks a person to look at each page within its 30 or 90 days, and `brain verify` stays the only way to record that.

## Find stale copies

`brain scan <folder>` reads the old claims and values of changed facts from their `Changed` sections and searches the text files in that folder: Markdown, text, HTML, CSV, JSON, YAML, Liquid and reStructuredText (`--ext` replaces the list). It prints `file:line`, the fact, the old text and whether it was an exact or a number match (`$1,200` also finds `1200 USD`), and whether the file is a rendered page or unlinked. It never prints the line itself.

Scan only reads. It skips `.git`, `node_modules`, the ledger folder, symbolic links, binary files and files over 1 MiB, and stops after 5,000 files or 1,000 matches. It exits 0 when clean, 1 when it found something, and 2 when it stopped early and found nothing (or for a bad path, a bad option or a `--fact` that does not exist). A person decides what each match means.

## Limits

Both commands work on files on your computer only: no upload, no web page, no git command. A surface's `location` is free text, so scan cannot tell which hand-written page is registered; only rendered outputs show as linked. G6 compares dates, and for a change on the same day as a render it also compares a short fingerprint of each fact that the render recorded in the surface's `Rendered` section, so a change after a render is caught on the same day. A `rendered` date later than today, or one with no `Rendered` section, fails G6 until the next render. `brain render --check` compares the files themselves; run it in CI as well. A sample template is in [examples/render](https://github.com/grahamPatico/company-brain/tree/main/examples/render).
