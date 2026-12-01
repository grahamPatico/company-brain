# Name check for Headway, 2026-11-30

Research for DEC-0011 (SPEC-0014, REQ-203). An agent ran it. It records what public sources showed on 2026-11-30. It is not legal advice and not a trademark clearance: a person must confirm the statuses on the official register, and a trademark lawyer must judge the risk.

Ledger records: [FACT-0021](../../ledger/facts/FACT-0021.md) (trademarks, graded unverified) and [FACT-0022](../../ledger/facts/FACT-0022.md) (npm and GitHub names, graded tested).

## 1. US trademarks for HEADWAY

How it was searched: web searches for HEADWAY marks in software classes, then reads of public mirrors of USPTO data. The USPTO's own status pages (TSDR) returned HTTP 403 to automated reads, and several mirror pages did too, so the rows below come from mirror pages and search summaries. Mirrors lag the register and sometimes disagree; where they disagree, both readings are shown.

### Marks that look live and touch software or business services

| Mark | Owner | Class | Goods or services (short) | Status as shown by mirrors | Serial / Reg. | Source |
|---|---|---|---|---|---|---|
| HEADWAY | Therapymatch, Inc. (the Headway therapy marketplace) | 42 (one summary says 36 and 42) | Online non-downloadable software for health insurance information and reimbursement claims | Registered; Section 8 and 15 accepted (dated 2025-11-26 on one mirror) | SN 88155195 / RN 5836282 | https://trademarks.justia.com/881/55/headway-88155195.html, https://www.trademarkia.com/headway-88155195, https://uspto.report/TM/88155195 |
| HEADWAY | Dycom Industries, Inc. | 42 | Online non-downloadable software for safety management | One source: registered 2024-12-24 as RN 7627870. Another: pending | SN 97111170 | https://uspto.report/TM/97111170, https://trademarks.justia.com/971/11/headway-97111170.html |
| HEADWAY | Owner not shown on the mirror | 42 | Online non-downloadable software for data management in safety management systems | New application, filed 2023-06-28; later status not seen | SN 98063420 | https://trademark.justia.com/980/63/headway-98063420.html |
| HEADWAY | Gthw App Limited (the Headway book summary app; trades as Headway Inc) | 9 | Downloadable mobile software for nonfiction book summaries | One source: registered as RN 6836659 (2022). Another: published for opposition, January 2022 | SN 90656812 | https://uspto.report/TM/90656812, https://trademarks.justia.com/906/56/headway-90656812.html |
| HEADWAY: BOOK'S KEY IDEAS | Gthw App Limited | 9 (as reported) | Book summary app | Reported pending | SN 90247784 | https://uspto.report/TM/90247784 |
| HEADWAY | Headway Marketing, LLC | 35 | Advertising and marketing consulting | Registered; Section 8 and 15 accepted (2019) | SN 85513415 / RN 4321839 | https://trademark.trademarkia.com/headway-85513415.html |
| HEADWAY SERVICES | Not shown | 44 | Clinical mental health counseling | New application | SN 98341977 | https://trademarks.justia.com/983/41/headway-98341977.html |

### Dead or not relevant

| Mark | Owner | Why it does not count | Serial | Source |
|---|---|---|---|---|
| HEADWAY | Headway App, LLC | Software, classes 9 and 42; abandoned 2015-07-27 | SN 86386332 | https://uspto.report/TM/86386332 |
| HEADWAY | Various | Cancelled under Section 8 or abandoned | SN 78768673, 76193243, 85203288, 78449799 | https://trademarks.justia.com/761/93/headway-76193243.html |
| HEADWAY | Vitamin Power Inc. / others | Shampoo and supplements, not software | SN 75541828, 76692242 | https://uspto.report/TM/75541828, https://trademarks.justia.com/766/92/headway-76692242.html |

### Outside the US (for context)

| Mark | Owner | Classes | Status | Number | Source |
|---|---|---|---|---|---|
| HEADWAY | Headway Inc | 9, 41, 42, including software as a service | Published in the UK Trade Mark Journal 2025-08-15; registration not confirmed | UK00004209221 | https://www.ipo.gov.uk/t-tmj/tm-journals/2025-033/UK00004209221.html |
| HEADWAY | Headway Holdings Group, Inc. | Not read | Published 2025-06-13 | UK00004209188 | https://www.ipo.gov.uk/t-tmj/tm-journals/2025-024/UK00004209188.html |

### Companies that use the name

| Name in use | What they do | Source |
|---|---|---|
| Headway (Therapymatch, Inc.) | US mental health therapy marketplace that connects patients with in-network therapists; reports a national network of over 60,000 providers | https://research.contrary.com/report/headway, https://builtin.com/company/headway |
| Headway (Gthw App Limited / Headway Inc) | Book summary and microlearning app on iOS, Android and the web | https://apps.apple.com/us/app/headway-books-to-learn/id1457185832, https://makeheadway.com/llms.txt |
| Headway (Headway App, Inc.) | Changelog tool for web apps: a public changelog page and an in-product widget | https://headwayapp.co |
| Dycom Industries | Holds a HEADWAY filing for safety management software | https://uspto.report/TM/97111170 |

### Finding, stated plainly

At least four other owners hold live or pending US HEADWAY marks that name software (classes 9 and 42), and one holds class 35. None of the rows found names a knowledge base, documentation or project tracking tool, but class 42 "online non-downloadable software" is broad, and a changelog tool for web apps already trades as Headway in a nearby category. That is a real collision risk for a software product named Headway, larger than the npm and GitHub collisions in FACT-0020. Whether it blocks the name is a question for a person and a trademark lawyer, after confirming each status on USPTO TSDR (https://tsdr.uspto.gov) and running a full search, including similar marks and common-law use.

## 2. npm scopes and GitHub names

Each npm check ran against the public registry with no login: `GET https://registry.npmjs.org/-/org/<name>/package`, `GET https://registry.npmjs.org/-/user/<name>/package` and `npm view @<name>/cli`. Each GitHub check ran `gh api users/<name>`. Some npm calls were rate limited (HTTP 429, body "error code: 1015"); each was retried until it gave a real answer.

| Name | /-/org/ endpoint | /-/user/ endpoint | `npm view @<name>/cli` | npm reading | `gh api users/<name>` | GitHub reading |
|---|---|---|---|---|---|---|
| headway | 200, `{"@headway/react-big-calendar":"write"}` | 200 | E404 | Taken | Organization, created 2019-09-26, 16 public repos | Taken |
| headwayhq | 404, `Scope not found` | 404, `Scope not found` | E404 | Looks free | User, created 2026-01-23, 3 public repos | Taken |
| headway-dev | 404, `Scope not found` | 404, `Scope not found` | E404 | Looks free | Organization `Headway-Dev`, created 2020-11-20, 3 public repos | Taken |
| headwaylabs | 404, `Scope not found` | 404, `Scope not found` | E404 | Looks free | User `HeadwayLabs`, created 2012-06-28, 28 public repos | Taken |
| useheadway | 404, `Scope not found` | 404, `Scope not found` | E404 | Looks free | 404 Not Found | Free |
| headway-ai | 404, `Scope not found` | 404, `Scope not found` | E404 | Looks free | Organization `Headway-AI`, created 2026-03-24, 0 public repos | Taken |

Also seen: `@headway/react-big-calendar` was last modified 2026-03-25; scopes `@headwayapp` (the changelog tool's widget) and `@makeheadway` (the book app) already publish packages; the GitHub name `HeadwayApp` is an organization.

"Looks free" means the registry reports no org, user or packages under that scope to an unauthenticated read. Only creating the org while logged in proves a scope can be claimed.

## 3. Recommendation for the npm scope

Use `@useheadway` if the name is kept: it is the only name checked that looked free on both npm and GitHub, so packages (`@useheadway/cli`, `@useheadway/ledger`, `@useheadway/mcp-server`) and a matching GitHub organization could share one name. The CLI binary can still be called `headway` inside `@useheadway/cli`. Second choice: `@headwayhq` on npm, accepting that the GitHub name is held by someone else. Avoid `@headway` (taken) and `@headway-ai` (the GitHub org was created in 2026 and may belong to a product in a nearby space).

Two cautions: a person should claim the npm org and GitHub org soon if this is chosen, because names go fast; and claiming either makes sense only after the trademark question in section 1 is judged, since a forced rename later would strand the scope.
