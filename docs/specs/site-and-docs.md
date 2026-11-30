# Spec: the public site and the guides (a landing page and docs that stay current)

- Ledger: SPEC-0012, for work item WI-0020
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0012 is the authority on status)
- Updated: 2026-11-30
- Depends on: SPEC-0004 (surfaces and G6), SPEC-0010 (routines), SPEC-0011 (the agent kit the site describes), SPEC-0013 (the plans the pricing section shows). It does not replace SPEC-0005: `brain site` builds a view of one ledger; this spec is the project's own public front door.
- Design source: [docs/design/outline.md](../design/outline.md), and the owner's request of 2026-11-30 for a full landing page with an "Interested?" section and documents "very nice like Claude artifacts" that can be updated as new tooling comes out

## In order to

Let a founder or team lead who has never heard of company-brain understand in two minutes what it is, why big AI projects stall without it, and how to try it or raise a hand, on a page that looks cared for. And let the guides stay true: AI tooling changes monthly, so every guide carries the date it was last checked and the sources it rests on, a check warns when a guide goes stale, and a changed fact flags every guide that repeats it.

## What the research says

- In 11 simulated companies, tracking which surfaces cite which fact halved the days a surface showed a wrong fact (FACT-0005). Graded worked out. So each guide that states a tooling fact is a SURF record that cites FACT records, and G6 does the flagging.
- The tooling this project documents changed its file formats and names several times in the year to 2026-11-30: a new MCP specification dated 2026-07-28 deprecated a transport and three features ([MCP 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28)), and scheduled agent runs were renamed ([routines](https://code.claude.com/docs/en/routines)). Graded own account. So a page about tooling needs a review date, pinned versions and a monthly owner, not a one-time write.
- A page with no script from another site, and no web font fetched from one, cannot leak a visitor to a third party and cannot break when that party changes. Graded worked out. So the site is plain files with everything inline or local.
- That a visitor understands the product in two minutes from this page is a hope, not a finding. Graded worked out. The done test measures it once with a person who has not seen the project.

## Pages

The landing page, `site/index.html`, has these sections in this order, each with a stable `id`:

1. `hero`: one sentence on what it is, one on who it is for, a primary action (get started) and a secondary one (I am interested).
2. `problem`: big projects stall (agents lose the plan, say done too early), and knowledge is scattered across a project tool, a code host and a shared drive, so people and agents work from different truths.
3. `how`: the ledger in git, the gates, read and propose for agents, a person approves.
4. `workspace`: Today, Triage, Routines, Board, Ask an AI, with a picture from `docs/images` or an inline drawing.
5. `agents`: the loop of SPEC-0011 (plan, brief, work, verify, approve, resume) as a diagram, and "works with any model".
6. `plans`: open source and plans, from SPEC-0013.
7. `roadmap`: built, in progress, planned, each item labelled.
8. `interested`: the final section, with the design partner form.

## Scope

In: a static landing page at `site/index.html` with its stylesheet and images; Markdown guides in `docs/guide/`; a dependency-free script, `scripts/build-docs.mjs`, that renders them to `site/docs/*.html`; a freshness check; SURF and FACT records for the guides; a monthly routine work item; a CI job that builds the site and keeps it as an artifact; a deploy workflow that runs only when a person starts it.

Out: a server, accounts, analytics, cookies, any script or font loaded from another site, a blog, and a search service. Publishing the site: turning on hosting is an outside action a person takes, and needs its own decision record. Collecting names or contact details on any system this project runs (the interest list is public issues on the code host, SPEC-0013). Describing a planned feature as built.

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id; `node scripts/build-docs.mjs` builds every guide and building twice gives identical files; `node scripts/build-docs.mjs --check` exits 0 on the repository with no errors; the landing page and one guide page are checked by hand in light and dark at 360 and 1280 pixels wide with the keyboard alone; and a person who has not seen the project, given only `site/index.html` for two minutes, says what company-brain is, names one gate or rule, and finds how to register interest (recorded as a review, REV record).

## Requirements

### The landing page

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-176 | `site/index.html` is one static HTML file with a `lang`, a title, a description, exactly one `h1`, and the eight sections listed under "Pages" in that order, each with its `id` and a heading. It loads its stylesheet, images and any script only from the `site/` folder: no `script`, `link`, `img`, font or frame points at another host. | site | sections in order, no outside resources |
| REQ-177 | The page meets the accessibility bar of REQ-154: landmarks and a skip link, every control reachable by keyboard with a visible focus, text alternatives for images and diagrams, status never shown by color alone, light and dark themes (following the system setting, with a labelled switch) that meet WCAG 2.2 AA contrast, motion only when the system allows it, and a layout usable from 360 pixels wide with no sideways scroll. The page reads and works with scripts turned off. | site | accessibility checks |
| REQ-178 | The `problem`, `how`, `workspace` and `agents` sections say only what is true of the repository: each names the command or guide that shows the thing it describes, and the `agents` section shows the six steps of the SPEC-0011 loop and says agents read and propose while a person approves. The `roadmap` section lists items under Built, In progress and Planned, and every connector (project tool, code host, shared drive), hosted feature and paid plan is under Planned until its work item is done. | site | honest labels and loop steps present |
| REQ-179 | The `plans` section shows the three plans of SPEC-0013 (Core, Team, Enterprise) with what is in each, the words "free and open source, Apache-2.0" on Core, the words "planned" and "pricing set with design partners" on Team and Enterprise, the comparable range cited to its FACT record, and the trust rules of REQ-195. It shows no price that SPEC-0013 does not give. | site | plans section matches SPEC-0013 |
| REQ-180 | The `interested` section is the last section before the footer. It has a labelled form (team size, tools in use, the big project you want finished) that opens a new design partner issue on the project's code host with those answers filled in, using a plain HTML form with no script, plus a plain link that does the same. Next to the button it says the list is public and not to include private or customer details. | site | form fields, target and public notice |

### The guides

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-181 | `docs/guide/` holds at least these guides as Markdown: `index` (what it is and a five-minute start), `ledger-and-gates`, `workspace`, `finish-big-projects` (the SPEC-0011 loop), `claude-code-plugin`, `agents-any-model` (REQ-175), `connect-your-tools` (how a project tool, a code host and a shared drive map to records today by hand, and what import and sync are planned), `tooling-matrix` (REQ-187) and `open-core-and-plans` (SPEC-0013). | docs/guide | guide set present |
| REQ-182 | Every guide starts with front matter: `title`, `summary` (at most 200 characters), `order` (a whole number), `last_reviewed` (a date), `sources` (a list, each with `title`, `url` and `checked` date; may be empty only when `tooling` is false), `tooling` (true when the page states facts about third-party AI tooling), `cites` (FACT ids; at least one when `tooling` is true) and `status` (`built`, `partly built` or `planned`, shown on the page). | docs/guide, scripts | front matter fields required |
| REQ-183 | `node scripts/build-docs.mjs [--out site/docs]` renders each guide to `site/docs/<name>.html` using only Node's standard library. It handles headings, paragraphs, bold, italic, inline code, links, ordered and unordered lists, tables, fenced code, block quotes, and callouts (a block quote that starts with Note, Tip or Warning). All HTML in the source is escaped, links are limited to http, https and relative paths, and the same input gives the same bytes. An unknown construct fails the build with the file and line. | scripts/build-docs.mjs | each construct, escaping, stable output |
| REQ-184 | Each rendered guide has: a header with the site name and a link home; a sidebar listing every guide in `order` with the current one marked; an on-page table of contents from its `h2` headings; a line under the title with "Last reviewed" and the date, the `status` badge, and the FACT ids it cites; a "Sources" list at the end with each source's title, link and checked date; previous and next links; and a link to edit the Markdown file on the code host. | scripts/build-docs.mjs | page parts present |
| REQ-185 | Guides and the landing page share one stylesheet, `site/assets/site.css`, written by hand: a warm paper background, a serif face for headings and a sans face for text from system font stacks, generous line height, a reading column of at most 72 characters, cards with soft borders, code blocks with a copy affordance that needs no script to read, and callouts with an icon and a word (not color alone). The rendered guides meet the same bar as REQ-177. | site/assets, scripts | shared stylesheet, accessibility checks on a guide |

### Staying current

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-186 | `node scripts/build-docs.mjs --check [--today <date>]` reads every guide and prints one line per finding. Errors (exit 1): missing or malformed front matter, a `cites` id that is not a current FACT in `ledger/`, a `tooling` guide with no `cites` or no `sources`, a relative link to a file that does not exist, and an em dash or en dash in the text. Warnings (exit 0): `last_reviewed` more than 90 days before today, and a source `checked` more than 90 days before today. `--strict` turns warnings into errors. | scripts/build-docs.mjs | each error, each warning, strict |
| REQ-187 | `docs/guide/tooling-matrix.md` has one table of the third-party tooling the project depends on or documents: the tool or specification, the version or date pinned (for example "MCP 2026-07-28"), the file format or interface used, where this repository uses it, the FACT id, and the date checked. Each row's facts live in a FACT record with `source` (the URL) and `source_date`; the page repeats them and cites them. It is the one page that must change when new tooling ships. | docs/guide, ledger/facts | matrix rows cite facts |
| REQ-188 | Every guide with `cites` has an active SURF record whose `location` is the guide's path and whose `cites` are the same ids, so `brain change` on a FACT puts the guide out of sync under G6 until a person updates and verifies it. `--check` reports a guide whose `cites` differ from its SURF record, or that has no SURF record, as an error. | ledger/surfaces, scripts | guide and surface agree |
| REQ-189 | The ledger holds a routine work item, "Review AI tooling pages", with `every: month`, an owner, and a body that is the checklist: open each source in the tooling matrix, compare it with its FACT, run `brain change` where a fact moved, update the guides G6 flags, set `last_reviewed`, run `--check --strict`, and complete the routine. An agent may do the reading and propose the changes; a person accepts them and completes the routine. | ledger/work | routine exists and passes check |

### Build and release

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-190 | `pnpm run ci` runs `build-docs.mjs --check` and the build, and CI keeps `site/` as a build artifact. `site/docs/*.html` is generated, not committed. A separate workflow that publishes `site/` runs only when a person starts it by hand, and the README says the site is not published until a decision record says where. A root script, `pnpm site`, builds the guides for local viewing. | package.json, .github/workflows | ci runs the check, deploy is manual only |

## Notes for the build

- The landing page is hand-written HTML and CSS. A small inline script is allowed only for the theme switch, and the page must be complete without it.
- The interest form is a `GET` form to the code host's "new issue" page for the existing `design-partner` issue template, with the answers as query fields. It needs no backend and stores nothing on any system this project runs. The public notice in REQ-180 is required because those issues are public.
- The guides are the source of truth and live in `docs/guide/` so they read well on the code host too. The builder adds polish; it must never add facts.
- Images: reuse `docs/images` where a real screenshot exists. Do not draw a picture of a feature that is not built.
- The routine of REQ-189, the FACT records of REQ-187 and the SURF records of REQ-188 take the next free ids when they are created; they are not reserved here.
- The MCP specification dated 2026-07-28 deprecates the HTTP plus SSE transport. The builder of REQ-187 should record which transport this project's MCP server uses (stdio today) as a FACT.

## Open questions for the checker

- Where will the site be published, and under what name? That is a decision record and an outward action, so it is outside this spec.
- Is a public issue the right first channel for interest, or should a private channel wait for the hosted plan? SPEC-0013 takes the public route and says why.
