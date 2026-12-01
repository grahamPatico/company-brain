# Spec: Headway (the name, the new landing page, a star button and the improvement roadmap)

- Ledger: SPEC-0014, for work item WI-0020 (the landing page item; this spec redesigns that page)
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0014 is the authority on status)
- Updated: 2026-11-30
- Depends on: SPEC-0012 (the site and the guides; this spec replaces two of its requirements for the landing page and keeps the rest), SPEC-0013 (the plans the pricing section shows), SPEC-0011 (the loop the agents section shows), SPEC-0004 (the surface record for the plans section)
- Design source: the outside review of 2026-11-30, [docs/reviews/2026-11-30-neon.md](../reviews/2026-11-30-neon.md) (sections 3 and 6), and the owner's request of 2026-11-30: a name, a "modern yet retro" site that explains how it works, a button to star the repository, and a brain that keeps improving over time, keeps docs up to date, keeps projects in scope and helps finish tasks. Amended the same day with the owner's second request: an industrial and retro theme, and a picture at the top of the page drawn like a factory-building game (the blog press, the customer service office, the file cabinet) beside the hero text (REQ-224 to REQ-229)
- Decision: DEC-0011 (the name, proposed). Evidence for the name check: FACT-0020

## In order to

Give the product a name a person can say and remember, Headway (a head, so a brain, and making headway: it keeps improving, keeps docs true, keeps projects in scope and helps finish tasks). Let a visitor who is not technical understand how it works in 30 seconds from a page that looks like a modern developer tool with a retro instrument feel, and let them star the repository in one click. And write the ten improvements the outside review ranked into the ledger as proposed work, so the roadmap on the page and the roadmap in the ledger are the same list.

## What the research says

- On 2026-11-30 the unscoped npm package `headway` was already taken, and a search of the code host found about 669 repositories named headway (FACT-0020). Graded tested: we ran the check ourselves. So packages cannot ship as plain `headway`; they ship under a scope a person chooses, and the name is not unique on the code host.
- Headway is also the name of a known US mental health therapy company. Graded own account: the model's and the owner's general knowledge, with no trademark search done. So a person must check the trademark before any launch, and until then the page claims no mark.
- The outside review ranked ten improvements by impact over effort and proposed the visual language the owner liked (review sections 3 and 6). Graded own account: one model's opinion, stored as evidence, not as a decision. Two of its claims were wrong when checked against the repository (the SPEC-0011 commands are wired in `packages/cli/src/program.ts`), so every item taken from it is checked against the repository before it is written here.
- A page with no script, font or frame from another site cannot leak a visitor to a third party (SPEC-0012). Graded worked out. So the star button is a plain link, with no widget and no live count.
- The review's signal colors do not all meet text contrast on a light background: green `#22C55E` and amber `#F59E0B` on `#FAFAFA` are near 2 to 1, under the 4.5 to 1 that WCAG 2.2 AA asks of text. Graded worked out. So the light theme uses darker variants for text, and a signal color never carries meaning without a word beside it.
- That a non-technical person understands the five steps in 30 seconds is a hope, not a finding. Graded worked out. The done test measures it once.
- The industrial colors below were checked with the WCAG 2.2 contrast formula on 2026-11-30. On the two industrial surfaces, text `#ECE8DF` is 13.8 and 12.0 to 1, secondary text `#A9A59C` is 6.9 and 5.9 to 1, safety yellow `#FFC400` is 10.6 and 9.2 to 1, and orange `#FF8A1F` is 7.2 and 6.2 to 1. The signal red `#EF4444` is 4.49 and 3.89 to 1, under the 4.5 to 1 that text needs. Graded worked out. So the industrial theme uses a lighter red, `#FF6B6B` (6.1 and 5.3 to 1), wherever red is the color of text.
- That a factory floor picture helps a visitor understand the product faster than the terminal frame alone is a hope, not a finding. Graded worked out. The 30 second test in the done test is run with the picture on the page.

## The name

- The display name is **Headway**. It is what a reader sees: the site title, wordmark and `h1` context, the README title, and the header of each rendered guide.
- The repository stays at `https://github.com/grahamPatico/company-brain`. Every link to the code keeps that URL.
- In this build nothing a program depends on is renamed: the `brain` command, the `@company-brain/*` package names, the `plugins/company-brain` folder, the MCP tool names and the `ledger://` resource stay as they are.
- PLANNED, not in this build: the CLI renamed to `headway` with `brain` kept as an alias, and packages published under an npm scope a person chooses (unscoped `headway` is taken).
- Alternatives considered and the collision facts are in DEC-0011 and FACT-0020.

## Pages

The landing page, `site/index.html`, has a top bar (a `header`, not a section), then these sections in this order, each with a stable `id` and a heading, then a footer:

1. `hero`: the name, one sentence on what it is, one on who it is for, a primary action (get started, with the real command), a secondary one (I am interested) and the star link. A terminal frame shows real `brain check` output. The factory floor picture (see "The industrial theme and the factory floor") sits in the hero beside or under the text.
2. `problem`: three short cards. Docs drift (the same fact copied to many places goes stale), big projects stall (agents lose the plan and say done too early), habits decay (rules in a wiki fail the week someone gets busy).
3. `how-it-works`: the five steps below, each with its real command.
4. `gates`: six cards, G1 to G6, each with its name, one plain sentence and a real refusal line, as status readouts.
5. `agents`: the six-step loop of SPEC-0011 (plan, brief, work, verify, approve, resume) as a monochrome schematic, "agents read and propose, a person approves", and "works with any model".
6. `workspace`: `brain app` (Today, Triage, Routines, Board, Ask an AI) with a real picture from `docs/images` or an inline drawing of what is built.
7. `plans`: open source and plans, from SPEC-0013, wording unchanged.
8. `roadmap`: Built, In progress, Planned, each item labelled, including the ten improvements.
9. `interested`: the final section, with the design partner form and the second star link.

The exact ordered id list is: `hero`, `problem`, `how-it-works`, `gates`, `agents`, `workspace`, `plans`, `roadmap`, `interested`.

Compared with SPEC-0012: `how` becomes `how-it-works`, `gates` is new, `agents` moves ahead of `workspace`, and there are nine sections, not eight. `plans` keeps its id because SURF-0015 points at `site/index.html#plans`.

### How it works, in five steps

Plain words first, the command second. Commands are the `brain` names that exist today. The page may show a `headway` command only inside a block labelled PLANNED.

| Step | Plain words | Real command today |
|---|---|---|
| 1. Write it down once | Every goal, spec, fact and task is one small text file with one named owner, kept in git. | `brain init`, `brain new`, `brain capture` |
| 2. Check the rules before work starts | No project starts without an approved spec, nobody carries more work than their cap, and the check says no in plain words. | `brain check` |
| 3. Hand an agent one clear step | Any AI agent gets the same short brief: the spec, the facts and a fixed test for done. | `brain context`, `brain brief <step-id>` |
| 4. Someone else checks, a person approves | The agent reports, a fresh agent checks the test, and a person closes the step. Agents can read and propose, never approve. | `brain step-report`, `brain step-verify`, `brain close` |
| 5. Changes travel, lessons stick | When a fact changes, every page that repeats it is flagged until someone fixes and verifies it, and a repeated mistake must end in a check. | `brain change`, `brain verify`, `brain repeats` |

Step 5 must be honest about "keeps improving": the miss log, the repeat count and the fix-in-place gate exist; the weekly retro that turns misses into proposed checks is PLANNED (WI-0031) and is labelled so.

## Visual language

From section 6 of the review, adjusted where it failed a rule this project keeps.

- **Themes.** The stylesheet's base is dark. It turns light when the system asks for light (`prefers-color-scheme: light`) or when the visitor uses the labelled switch. The switch is the only script on the page and the page is complete without it. A fourth choice, industrial, is added by REQ-224 and is reached only through the switch.
- **Dark tokens.** Canvas `#0A0A0A`, raised surface `#111111`, hairline `#242424`, text `#EDEDED`, secondary text `#8A8A8A` or lighter so it meets 4.5 to 1 on both dark surfaces. Primary button: `#EDEDED` with `#0A0A0A` text.
- **Light tokens.** Canvas `#FAFAFA`, surface `#FFFFFF`, hairline `#E5E5E5`, text `#111111`, secondary text `#666666` or darker so it meets 4.5 to 1. Primary button: `#111111` with `#FAFAFA` text.
- **Signal colors.** Green `#22C55E` (pass, in sync, built), amber `#F59E0B` (stale, planned), red `#EF4444` (refused, out of sync). Each is always paired with a word. Where a signal color is the color of text in the light theme, a darker variant that meets 4.5 to 1 is used.
- **Type.** System stacks only. Sans: `Geist, Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`. Monospace: `"Geist Mono", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`. A named face is used only if the visitor already has it. No `@font-face` rule points at another host, and this build ships no font file. Display headings are weight 600 to 700 with tight tracking (about `-0.03em`), sentence case. Monospace is for eyebrows, record ids, commands, numbers and status pills.
- **Motifs.** 1px hairline borders that divide sections and cards into a visible grid, with small `+` registration marks at the corners; a low-contrast dot-matrix field (1px dots about 16px apart) behind the hero preview and the diagrams; monochrome schematic SVG diagrams with 1px lines, right-angle routing and numbered nodes (`01` to `06`); terminal frames with a 4px corner radius for command output; uppercase monospace status pills reading `BUILT`, `PARTLY BUILT` or `PLANNED`.
- All motifs are CSS or inline SVG in `site/`. Decorative marks are hidden from assistive technology; diagrams that carry meaning have a title and a description.

## The industrial theme and the factory floor

Added on 2026-11-30 at the owner's request. REQ-224 to REQ-229. Nothing here is built yet.

### The industrial theme

- **The switch.** The theme switch of REQ-205 gains a fourth choice. It cycles system, light, dark, industrial, and its label reads `Theme: industrial`. The choice is remembered the same way the other three are (the same key in the visitor's own browser storage, nothing sent anywhere). The switch sets `data-theme="industrial"` on the root element.
- **Scripts off.** With scripts off the switch stays hidden and the page follows the system setting (dark or light), as today. Industrial is never the default and no visitor lands in it without choosing it.
- **Industrial tokens.** Canvas `#1B1D1F` (dark steel), raised surface `#26292C` (concrete), hairline `#3A3E42`, text `#ECE8DF`, secondary text `#A9A59C`. Accents: safety yellow `#FFC400` and orange `#FF8A1F`. Primary button: `#FFC400` with `#1B1D1F` text (10.6 to 1).
- **Accents are not status.** Yellow and orange mark actions, labels and edges. They never mean pass, stale or refused on their own. The three signal colors keep their meaning and are always paired with a word (REQ-209). Where red is the color of text, industrial uses `#FF6B6B`.
- **Motifs.** These extend the motifs of REQ-208 in the industrial theme only:
  - hazard stripes (45 degree bands of yellow and the canvas color), used in at most three places on the page: the reject chute in the picture, the top edge of the hero, and one divider. Never behind text;
  - riveted panel edges: cards and frames get a 2px border with a small round rivet at each corner, in place of the `+` registration marks;
  - stencil-like labels: eyebrows, pills and building labels are uppercase monospace with wide tracking (about `0.12em`), from the same system monospace stack. No stencil font file is added (REQ-207 stands);
  - a subtle blueprint or floor tile grid (1px lines about 32px apart, low contrast) in place of the dot-matrix field.
- All of it is CSS or inline SVG in `site/`. Decorative stripes, rivets and grids are hidden from assistive technology.

### The factory floor picture

An original top-down drawing of a small factory floor, as inline SVG in the `hero` section. It shows a company as a set of buildings joined by conveyor belts, with the ledger at the center. It is drawn for this project: it copies no art, name, sprite, palette or screen layout from any existing game, and the page names no game.

The buildings, each with a label in real text:

| Building | What it stands for | What is true of the repository today |
|---|---|---|
| File Cabinet | the ledger: facts, specs and decisions as text files in git | built (`ledger/`, `brain new`, `brain list`) |
| Spec Drafting Room | a spec is written before work starts | built (spec records, gate G2) |
| Gate Checkpoint | the six gates, G1 to G6 | built, G4 to G6 under draft specs (`brain check`) |
| Agent Workshop | an agent works one step from one brief | built under a draft spec (`brain brief`, `brain step-report`) |
| Verifier Bench | a fresh agent checks the done test | built under a draft spec (`brain step-verify`) |
| Review Desk | a person approves and closes | built (`brain close`); the proposal inbox is PLANNED (WI-0023) |
| Blog Press | published pages and docs that repeat facts | surfaces and G6 are built (`brain change`, `brain verify`); rendering docs from facts is PLANNED (WI-0029) |
| Customer Service Office | answers to customers that are built from facts | a person keeps a support page in sync as a surface today; answering from facts by itself is PLANNED |

The belts and crates:

- Conveyor belts run between the buildings in the order of the loop: File Cabinet and Spec Drafting Room feed the Gate Checkpoint, which feeds the Agent Workshop, then the Verifier Bench, then the Review Desk; from the Review Desk a belt returns to the File Cabinet, and belts leave the File Cabinet for the Blog Press and the Customer Service Office.
- Small crates ride the belts, each with a text label that is one of `FACT`, `SPEC`, `WI` or `SURF`, the record prefixes the ledger really uses.
- At the Gate Checkpoint one crate is turned off the belt into a reject chute. The chute carries a text label naming the gate that refused it and the word REFUSED, for example `G2 SPEC FIRST: REFUSED`. The chute is the one place in the picture where a hazard stripe is drawn.
- The Review Desk shows a person. No agent figure sits at the Review Desk, and no belt lets a crate pass it without stopping: agents propose, a person approves.

Honesty: a building whose third column says PLANNED carries a `PLANNED` pill beside its label, in the picture, in every theme. The `desc` says which parts are planned.

The good text: the hero keeps its `h1`, "A company brain that keeps making headway.", and the subhead under it (the two paragraphs that say what Headway is and who it is for), with the wording they have today. The picture sits beside the text from about 960 pixels wide and under it below that. If any part of the picture runs behind the text, the text sits on a solid canvas-colored panel so its contrast is that of text on canvas. The terminal frame of REQ-211 stays in the hero.

## Scope

In: the display name on the landing page, the README title and the guide header; a rewritten `site/index.html` and a landing stylesheet in `site/assets/`; the star link; the five-step section; the gates section; the changed tests in `packages/cli/test/site.test.ts`; the records DEC-0011, FACT-0020 and WI-0023 to WI-0032; the industrial theme as a fourth choice on the switch; and the factory floor picture in the hero (REQ-224 to REQ-229).

Out: renaming the repository, the `brain` command, any package, the plugin folder or any MCP name (planned, each needs its own work item); publishing to npm under any name; a trademark search or filing (a person does this before launch); publishing the site (still needs its own decision, as in SPEC-0012); restyling the rendered guides (they keep `site/assets/site.css` and REQ-185 until a later spec); a live star count, any widget, script, iframe, font or image from another host; analytics and cookies; building any of the ten improvements (each is a proposed work item that needs its own approved spec); describing a planned feature as built; an industrial theme for the rendered guides or for `brain app`; any art, name or look copied from an existing game; a canvas, WebGL or script-driven animation, a game the visitor can play, sound, and any image file for the picture (it is inline SVG).

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id, and the SPEC-0012 tests it replaces are changed in the same pull request; `node packages/cli/dist/bin.js check` passes on `./ledger`; the landing page is checked by hand in dark and light at 360 and 1280 pixels wide with the keyboard alone and with scripts turned off; a contrast check of every text and pill color pair in both themes meets WCAG 2.2 AA; and a person who is not technical and has not seen the project, given only the `how-it-works` section for 30 seconds, says in their own words what Headway does and names two of the five steps (recorded as a review, REV record).

Added with REQ-224 to REQ-229: the hand check is repeated in the industrial theme at 360 and 1280 pixels wide, so three looks, not two; the contrast check covers every industrial text, pill, label and crate color pair; with the system set to reduce motion nothing in the picture moves and every building, belt, crate and the reject chute is still shown; with scripts off the page follows the system theme and the picture is present; at 360 pixels wide the page itself never scrolls sideways; a screen reader user hears from the picture's title and description what it shows; and the person in the 30 second test, shown the hero for 10 seconds more, points at the File Cabinet and says it is where the company's facts are kept.

## Requirements

### The name

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-200 | The display name is "Headway" wherever a reader sees the product: the landing page `title`, wordmark and `h1` or hero, the README title, and the site name in the header of each rendered guide. The first mention on the landing page and in the README says the repository is `company-brain`. | site, README, scripts | name present, old display name gone from title and h1 |
| REQ-201 | Every link to the code is `https://github.com/grahamPatico/company-brain` or a path under it. This build renames no command, package, folder, MCP tool or resource: `brain`, `@company-brain/*`, `plugins/company-brain` and `ledger://` are unchanged. | site, README, packages | repository links, package names unchanged |
| REQ-202 | Every command shown as usable today is a `brain` command that exists in `packages/cli/src/program.ts`. A `headway` command appears only in a block labelled PLANNED. The page and the README give no install line for an unscoped npm package named `headway`, and say packages will ship under a scope still to be chosen. The roadmap lists "CLI renamed to `headway`, with `brain` kept as an alias" under Planned. | site, README | commands exist, headway only where labelled planned |
| REQ-203 | The ledger holds DEC-0011 (the name, with the alternatives considered) and FACT-0020 (the npm and code host check of 2026-11-30). The page and the README carry no trademark or registered symbol and no claim that the name is cleared. DEC-0011 says a person must check the trademark before launch, because Headway is also a known US mental health therapy company. | ledger, site, README | records exist and pass check, no mark symbols |

### The landing page

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-204 | `site/index.html` is one static HTML file with a `lang`, a title, a description, exactly one `h1`, and these nine sections in this order, each a `section` with its `id` and a heading: `hero`, `problem`, `how-it-works`, `gates`, `agents`, `workspace`, `plans`, `roadmap`, `interested`. It loads its stylesheet, images and any script only from the `site/` folder: no `script`, `link`, `img`, font or frame points at another host. This replaces the section list of REQ-176 for the landing page; the rest of REQ-176 is restated here. | site | sections in order, one h1, no outside resources |
| REQ-205 | A top bar (`header`, sticky, with a 1px hairline under it) holds the Headway wordmark, links to `#how-it-works`, `#gates`, `#workspace`, `#plans` and the guides, the labelled theme switch, and the star link of REQ-213. At 360 pixels wide it wraps or collapses with no sideways scroll and no script. | site | top bar parts and link targets |
| REQ-206 | The landing page uses its own hand-written stylesheet in `site/assets/` with the tokens under "Visual language": a dark base, light when the system asks for light or the visitor switches, the listed canvas, surface, hairline and text colors, and the three signal colors. This replaces REQ-185 for the landing page only. The rendered guides keep `site/assets/site.css` and REQ-185 unchanged. | site/assets | tokens present, dark base, light media query |
| REQ-207 | Type uses only the two system font stacks under "Visual language". No stylesheet has an `@font-face` rule or `url()` that points at another host, and no font file is added in this build. | site/assets | font stacks, no remote font |
| REQ-208 | The page uses the motifs under "Visual language": the hairline grid with `+` registration marks, a dot-matrix field behind the hero preview and the diagrams, at least one monochrome schematic SVG with numbered nodes, and at least one terminal frame showing real command output. All are CSS or inline SVG. Decorative marks carry `aria-hidden`; a diagram that carries meaning has a `title` and a `desc`. | site | motifs present, decorative marks hidden |
| REQ-209 | Status is shown with uppercase pills reading exactly `BUILT`, `PARTLY BUILT` or `PLANNED`. A signal color never appears without a word that says the same thing. | site | pill words, no color-only status |
| REQ-210 | The page keeps the accessibility bar of REQ-177: landmarks and a skip link to `main`, every control reachable by keyboard with a visible focus, text alternatives, light and dark themes that both meet WCAG 2.2 AA contrast for text and for pill text (using the darker signal variants in the light theme), motion only when the system allows it, a layout usable from 360 pixels wide with no sideways scroll, and a page that reads and works with scripts turned off. | site | accessibility checks, contrast of each token pair |
| REQ-211 | The `hero` has the one `h1`, a subhead that says in one or two sentences what Headway is and who it is for, a get started action that shows a real command, an "I am interested" link to `#interested`, and the star link. Its terminal frame shows output that `brain check` really prints. It says only what is true of the repository. | site | hero parts, command exists |
| REQ-212 | The `how-it-works` section shows exactly the five steps of the table above, in that order, numbered, each with one or two plain sentences that use no term a non-technical reader must look up, and each paired with at least one of its listed `brain` commands in monospace. Step 5 labels the weekly retro as PLANNED. | site | five steps, commands, planned label |
| REQ-213 | The star button is a plain `a` element that links to `https://github.com/grahamPatico/company-brain`, with an inline SVG star icon (hidden from assistive technology) and the visible words "Star on GitHub". It appears in the top bar and again in or just before the `interested` section. It uses no third-party script, iframe, image or request, and shows no live count. A count baked in at build time is PLANNED and not in this build. | site | two star links, target, words, no script or frame |
| REQ-214 | The `gates` section shows six cards, G1 one owner, G2 spec first, G3 WIP cap, G4 fix in place, G5 no orphans and G6 in sync, each with one plain sentence, one refusal line of the form `brain check` prints, and a status pill that matches the README status table (G4 to G6 are built under draft specs, so they are not shown as plain BUILT unless the README says so). | site | six gates named, pills match README |
| REQ-215 | The `problem`, `agents` and `workspace` sections keep REQ-178: they say only what is true of the repository, each names the command or guide that shows the thing it describes, and `agents` shows the six steps of the SPEC-0011 loop, says agents read and propose while a person approves, and says it works with any model. | site | honest labels, loop steps present |
| REQ-216 | The `plans` section keeps REQ-179 word for word in substance: the three plans of SPEC-0013 (Core, Team, Enterprise), "free and open source, Apache-2.0" on Core, "planned" and "pricing set with design partners" on Team and Enterprise, the comparable range cited to FACT-0018 and FACT-0019, the trust rules of REQ-195, and no price SPEC-0013 does not give. SURF-0015 still points at `site/index.html#plans` and cites the same facts. | site, ledger/surfaces | plans section matches SPEC-0013, surface in sync |
| REQ-217 | The `roadmap` section lists items under Built, In progress and Planned. Under Planned it lists the ten improvements of WI-0023 to WI-0032 by title with their ids, the CLI rename, scoped packages, the baked star count, and every connector, hosted feature and paid plan. Nothing is moved out of Planned until its work item is done. | site | ten ids present under Planned |
| REQ-218 | The `interested` section is the last section before the footer and keeps REQ-180: a labelled form (team size, tools in use, the big project you want finished) that is a plain `GET` form to the code host's new issue page for the `design-partner` template, a plain link that does the same, and the notice that the list is public and not to include private or customer details. | site | last section, form method and target, public notice |
| REQ-219 | The footer links to the guides, the repository and the license (Apache-2.0), and shows the date the page was last reviewed in monospace. A commit stamp written at build time is PLANNED and not in this build. | site | footer links and date |

### Records and tests

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-220 | The ledger holds WI-0023 to WI-0032, one per improvement in section 3 of the review, in the review's order, each `proposed`, owned by a person, with the review's size and "how to tell it worked" in its body. None is `ready` or `active` until it links its own approved spec; this spec is not that spec. | ledger/work | ten records exist, proposed, pass check |
| REQ-221 | Where the review was wrong about the repository, the work item says what is true: WI-0024 does not ask to wire the SPEC-0011 commands (they are wired) and covers only the real six-step run. | ledger/work | WI-0024 body |
| REQ-222 | The tests in `packages/cli/test/site.test.ts` named for REQ-176 (the eight sections) and the landing page half of the REQ-185 test in `packages/cli/test/guides.test.ts` are changed in the same pull request to test REQ-204 and REQ-206. The tests for REQ-177 to REQ-180 keep passing against the new page or are renamed to the REQ here that restates them. No test is deleted without a replacement. | packages/cli/test | changed tests named with new ids |
| REQ-223 | `docs/specs/site-and-docs.md` gets one line under REQ-176 and one under REQ-185 saying SPEC-0014 supersedes them for the landing page, added when SPEC-0014 is approved by a person, not before. | docs/specs | note present after approval |

### The industrial theme and the factory floor

These extend REQ-205, REQ-206, REQ-208, REQ-210 and REQ-211. They replace none of them.

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-224 | The theme switch of REQ-205 has four choices in this order: system, light, dark, industrial. Its visible label names the current one (`Theme: industrial`). Choosing industrial sets `data-theme="industrial"` on the root element and is remembered exactly as the other choices are, in the visitor's own browser storage, with nothing sent to any host. With scripts off the switch stays hidden, the page follows the system setting and is complete; industrial is never applied without the switch. Extends REQ-205 and the themes of REQ-206. | site, site/assets | four choices in order, attribute set, remembered, scripts off falls back to system |
| REQ-225 | The landing stylesheet has an industrial token set under `[data-theme='industrial']` with the colors under "Industrial tokens": steel and concrete greys for canvas, surface and hairline, safety yellow and orange accents, and `#FF6B6B` where red is the color of text. Every text, pill, label and button pair meets WCAG 2.2 AA (4.5 to 1 for text, 3 to 1 for large text and for the edges of controls). Yellow and orange never carry status on their own; a signal color is always paired with a word (REQ-209 stands). Extends REQ-206 and REQ-210. | site/assets | tokens present, contrast of each industrial pair, no color-only status |
| REQ-226 | In the industrial theme the motifs of REQ-208 change: hazard stripes appear in at most three places and never behind text; cards and frames have riveted panel edges in place of the `+` marks; eyebrows, pills and building labels are uppercase monospace with wide tracking from the system monospace stack; a low-contrast blueprint or tile grid replaces the dot-matrix field. All are CSS or inline SVG, add no font file (REQ-207 stands), and carry `aria-hidden` where decorative. The other three themes keep REQ-208 as written. Extends REQ-208. | site, site/assets | industrial motifs present, stripe count, no font file, decoration hidden |
| REQ-227 | The `hero` holds one inline SVG picture of a top-down factory floor with these eight buildings, each labelled in real text (an SVG `text` element or HTML, never outlined paths): File Cabinet, Spec Drafting Room, Gate Checkpoint (showing G1 to G6), Agent Workshop, Verifier Bench, Review Desk, Blog Press and Customer Service Office. Conveyor belts join them in the order under "The belts and crates". Crates on the belts carry the text labels `FACT`, `SPEC`, `WI` and `SURF`, each at least once. One crate at the Gate Checkpoint is diverted to a reject chute whose text label names a gate and says REFUSED. The Review Desk shows a person and no agent. The drawing is original: no file, name, sprite or palette from any existing game is used, and the page names no game. Extends REQ-208 and REQ-211. | site | eight building labels, four crate labels, reject chute label, no outside art or game name |
| REQ-228 | The hero keeps its one `h1` with the text "A company brain that keeps making headway." and the subhead that says what Headway is and who it is for, wording unchanged, and keeps the actions, the star link and the terminal frame of REQ-211. The text is beside the picture from about 960 pixels wide and above it below that. No hero text sits on the picture without a solid panel behind it, so hero text contrast is at least 4.5 to 1 in all three looks (dark, light and industrial). Every building that stands for something planned carries a `PLANNED` pill, matching the table under "The factory floor picture" and the README status table; the picture shows nothing as built that is not. Extends REQ-211 and keeps REQ-215's rule. | site | h1 and subhead text unchanged, hero parts present, planned pills on the listed buildings |
| REQ-229 | The picture is accessible, calm and fits. It has `role="img"`, a `title` and a `desc` joined by `aria-labelledby`, and the `desc` says in words what the picture shows: the buildings, what moves between them, that a crate is refused at a gate, that a person approves, and which parts are planned. Motion (crates moving along belts, belt tread, a blinking gate lamp) is CSS only, is written inside `@media (prefers-reduced-motion: no-preference)`, and with motion off the picture is complete: every crate, including the diverted one, has a resting place where it is visible. Nothing flashes more than three times a second. No script draws or moves it. It uses the theme tokens, so it appears in all three looks (dark, light and industrial), and is drawn to look its best in industrial. At 360 pixels wide the page does not scroll sideways: the picture either changes to a simpler stacked layout with the same eight labels, or scrolls inside its own frame, in which case the frame is focusable with the keyboard and has a label. Label text renders at 11 CSS pixels or more at every width. Extends REQ-208 and REQ-210. | site, site/assets | role, title and desc, motion only under the media query, static state complete, no sideways page scroll at 360, label size |

## What this supersedes in SPEC-0012

- **REQ-176, the section list**: replaced for the landing page by REQ-204 (nine sections, new ids and order). The other parts of REQ-176 (one static file, `lang`, title, description, one `h1`, nothing from another host) are restated in REQ-204 and still hold.
- **REQ-185, the visual style**: replaced for the landing page by REQ-206 to REQ-209 (dark base, hairline grid, system sans and monospace, no warm paper and no serif headings). REQ-185 still governs the rendered guides.
- **Kept and restated**: REQ-177 (REQ-210), REQ-178 (REQ-215), REQ-179 (REQ-216), REQ-180 (REQ-218). REQ-181 to REQ-184 and REQ-186 to REQ-190 are untouched.
- The old tests change with it (REQ-222). Until SPEC-0014 is approved, SPEC-0012 as written is still the authority.

## What REQ-224 to REQ-229 extend

They add to requirements in this spec and replace none.

- **REQ-205, the top bar**: its theme switch gains a fourth choice (REQ-224).
- **REQ-206, the tokens**: a third token set, industrial, beside dark and light (REQ-225). Dark stays the base.
- **REQ-208, the motifs**: industrial versions of the grid, corner marks, labels and field (REQ-226), and one more schematic that carries meaning, the factory floor, which follows REQ-208's rule that such a diagram has a `title` and a `desc` (REQ-227, REQ-229).
- **REQ-210, accessibility**: the same bar in a third theme, and for the picture (REQ-225, REQ-229).
- **REQ-211, the hero**: every part it lists stays; the picture is added and the `h1` and subhead wording are fixed (REQ-227, REQ-228).
- **REQ-209 and REQ-215** are unchanged and apply to the picture: status needs a word, and nothing planned is shown as built.
- New tests are added to `packages/cli/test/site.test.ts`, each named with its REQ id. No existing test is removed.

## The improvement roadmap

From section 3 of the review, in its order. Each is a proposed work item under GOAL-0001. Sizes are the review's.

| Rank | Work item | Improvement | Size |
|---|---|---|---|
| 1 | WI-0023 | Proposal inbox, with `brain proposals`, `approve` and `reject` run by a person | S |
| 2 | WI-0024 | Run one real six-step project through the agent kit in three fresh sessions | S |
| 3 | WI-0025 | Weekly review and daily digest generators (`brain review`, `brain digest`) | S |
| 4 | WI-0026 | Freshness and exit-clock checks in `brain check` | S |
| 5 | WI-0027 | Small-team checker mode and gate enforcement in CI | S |
| 6 | WI-0028 | Create and edit records, bodies included, in `brain app` | M |
| 7 | WI-0029 | Render docs from facts and scan for stale claims (`brain render`, `brain scan`) | M |
| 8 | WI-0030 | Read-in connectors and one-shot importers for the code host, the project tool and the shared drive | M |
| 9 | WI-0031 | Weekly retro that turns misses into proposed checks (`brain retro`) | M |
| 10 | WI-0032 | A step runner for any model, with worktree isolation and hard budgets (`brain run`) | L |

## Notes for the build

- The landing page stays hand-written HTML and CSS. The only script allowed is the small inline theme switch, and the page must be complete without it.
- Write the dark theme as the base rules and the light theme inside `@media (prefers-color-scheme: light)`, plus a `data-theme` attribute the switch sets. With scripts off the switch does nothing and the system setting still applies.
- Check contrast for every pair before choosing a final secondary text color: `#8A8A8A` on `#111111` is close to the limit.
- The star icon is an inline SVG path drawn for this project. Do not copy the code host's logo or mark.
- Keep the `plans` id and the cited FACT ids so SURF-0015 stays in sync. If the wording of the plans section changes at all, run `brain verify SURF-0015` through a person.
- Terminal frames show text a command really printed, copied from a run on this repository or the demo ledger. Do not invent output.
- Do not draw a picture of a feature that is not built. The schematic of the loop may show planned parts only with a PLANNED pill.
- The guide header changes its site name to Headway (REQ-200) through `scripts/build-docs.mjs`; nothing else about the guides changes here.
- The name change touches README prose. Leave every command, package name and path in the README as it is.
- The factory floor is one hand-written inline SVG with a fixed `viewBox`. Use `currentColor` and the CSS custom properties for every fill and stroke so one drawing serves dark, light and industrial. Keep it small: simple rectangles, 1px or 2px strokes, no gradients or filters needed.
- Draw the crates in their resting places first and check the picture reads with no motion. Add the motion last, inside the reduced-motion media query, moving crates with `transform` or `offset-path` only.
- If two SVGs are used (wide and stacked), only the one shown is exposed to assistive technology; the other is `display: none`.
- The switch script already cycles choices and stores one string. Add `industrial` to its list; do not add a second script or a second storage key.
- Do not look at or trace any game's art while drawing. The brief is "a top-down factory floor with belts", nothing more specific.
- The work items WI-0023 to WI-0032 carry placeholder due dates by size. The owner sets real ones at triage.

## Open questions for the checker

- Trademark: Headway is a known US mental health therapy company, and no search was done. Who checks, and does the result change the name before launch? DEC-0011 stays proposed until then.
- Which npm scope do packages ship under, and when does the `headway` command with the `brain` alias land? Both are planned and need a work item.
- Should the rendered guides move to the same dark look, or stay on the warm paper style of REQ-185? This spec leaves them alone, so the landing page and the guides will look different for a while.
- Is "dark unless the system asks for light" the right default, or should the page be dark even when the system asks for light until the visitor switches?
- SPEC-0014 names WI-0020 as its work item because that item is the landing page. Should the Headway build have its own work item instead?
- Is the review's order the order the owner wants? WI-0024 (the real six-step run) may matter more than WI-0023, since nothing here has been used on a real project yet.
- The industrial theme and the picture were added to this spec, so they ride on WI-0020. Should they be their own work item, so the first Headway page can ship without them?
- The Blog Press and the Customer Service Office stand for things that are only partly built (surfaces are tracked and kept in sync by a person; rendering and answering from facts are planned). Is a `PLANNED` pill on two of the eight buildings in the first thing a visitor sees the right call, or should the picture show only what is built?
- Should industrial ever be the default look, since the owner expects the picture to look its best in it? This draft says no: with scripts off there is no way to leave it, and the system setting is the visitor's own choice.
- At 360 pixels wide, is a simpler stacked picture better than one that scrolls in its own frame? The draft allows either and the checker may pick one.
