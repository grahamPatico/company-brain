# Test plan for the ledger site (SPEC-0005)

Status: plan only. Nothing here is built. SPEC-0005 is still a draft, so no feature code exists for it. Each test below is named by its REQ id (`REQ-070 ...`) when it is written, as the repository rule requires. Requirements are in [ledger-site.md](ledger-site.md).

Method for all site tests: build the site from a small fixture ledger (a copy of `examples/demo/ledger` plus a hostile record) into a temporary folder, then read the HTML files. No browser is needed except where marked.

| REQ | Test name | Setup | Pass when |
| --- | --- | --- | --- |
| REQ-070 | site build and refusal | fixture ledger | `brain site --out <tmp>` writes pages, one stylesheet, one script and a JSON index; every `src` and `href` is a local path or a link to a record; `--out ledger/x` exits non-zero and writes nothing; the ledger folder is byte-identical before and after |
| REQ-071 | deterministic build | build twice at one commit | all files are byte-identical; every page shows the commit and the date of that commit; changing the system clock changes nothing |
| REQ-072 | pages without script | build, strip all `<script>` tags | every section, record body and link is still in the HTML; only search and filter controls are inert |
| REQ-073 | home page sections and order | fixture with one problem in each section, and one with none | sections appear in the order of the spec; each line has an owner and a link to its record; an empty section shows one line saying so |
| REQ-074 | record page fields, links and backlinks | one fact cited by two surfaces | page shows title, id, type, status badge, owner, checker with its holder, all front matter fields, rendered body, outgoing links and backlinks; the fact lists both surfaces; gate problems appear first |
| REQ-075 | record history from git | fixture repo with three commits touching one record | history lists them newest first with date, author, subject and short hash; dated body sections are listed; with no git history the page says so and shows nothing invented |
| REQ-076 | browse pages | fixture with several types and owners | each type has a list with status, owner and updated date; filters by status and owner narrow it; each owner page shows live records and load against cap; a goal page shows its work items as a tree by `parent` |
| REQ-077 | surfaces page | facts with in-sync and out-of-sync surfaces | surfaces are grouped by fact and by owner, each marked in sync or out of sync with days; every fact answers where it is repeated |
| REQ-078 | timeline page | fixture with events and commits | events match `brain timeline` plus ledger commits, oldest first; filters by type and owner work |
| REQ-079 | metrics page | `metrics.jsonl` with several rows | one chart per series with its plain definition and a table of the same numbers; an empty file says so |
| REQ-080 | calendar page | due, target and review dates, some past | dates are listed by week; past ones are marked missed or met from the record status |
| REQ-081 | search ranking | index built from the fixture | an exact id comes first, then title matches, then the rest; match is case-insensitive; each result has id, type, status, owner and an excerpt (run the search function in node against the index file) |
| REQ-082 | goal KPI fields | goals with and without `target`, `unit`, `direction` | valid values load; a non-number target or a direction other than up or down is a gate problem |
| REQ-083 | reading pass and refusals | active goal and a retired goal | `brain reading` appends a dated Reading section and sets `updated`; refuses a non-numeric value, an inactive goal and a missing source; `brain timeline` lists the reading |
| REQ-084 | goal chart and on-track rule | goals just above and just below the straight line, one with no readings | page states on track or behind by the rule; the no-readings goal says so; the chart is plain SVG with a text table beside it |
| REQ-085 | hostile body is escaped | body with raw HTML, a script tag, an event handler, a style attribute and an outside link | the output has none of them as live markup; the outside link carries `rel="noopener noreferrer nofollow"` |
| REQ-086 | layout, theme, keyboard and contrast | built pages | CSS has light and dark themes from the system setting; no horizontal scroll at 360 px (browser check); every control is reachable by Tab; contrast pairs from the stylesheet meet 4.5 to 1; every status has a text label as well as a color |
| REQ-087 | propose-a-change note, no forms | pages with and without `repository_url` | each record page names the `brain` command for its type; the code host link appears only when `repository_url` is set; no `<form>` element exists anywhere |
| REQ-088 | ci builds the site | the CI workflow file | a job runs `brain site` on `./ledger`, uploads the output as an artifact, fails on a build error and has no publish step |

## Order to build tests

1. Fixture ledger and the build helper.
2. REQ-070, 071, 072, 085 (the safety and determinism tests come first).
3. REQ-073 and 074 (the home page and record pages carry the 30 second test).
4. The rest in REQ order.

## Review test (not automated)

The done test of SPEC-0005 includes a person new to a test ledger naming its out-of-sync surface, overdue item and lagging goal, and their owners, from the home page within 30 seconds. Record it as a review under `docs/reviews/` with the time taken.
