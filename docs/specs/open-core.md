# Spec: open core (what is free forever, what a paid plan adds, and the rules between them)

- Ledger: SPEC-0013, for work item WI-0021
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0013 is the authority on status)
- Updated: 2026-11-30
- Depends on: SPEC-0002 (the ledger and gates), SPEC-0010 (the workspace), SPEC-0011 (the agent kit), SPEC-0012 (the site that shows the plans). It is a statement of model and rules; it builds no paid feature.
- Design source: [GOVERNANCE.md](../../GOVERNANCE.md), [LICENSE](../../LICENSE), and the open core research brief of 2026-11-30 (sources listed under "What the research says")

## In order to

Let a team adopt company-brain knowing exactly what they get for free and that it will stay free, and let the project earn money later without breaking that promise. A control plane for company knowledge is only worth adopting if the company can never be locked out of its own record. So the core is Apache-2.0 for good, the ledger stays plain files in the customer's own git, and a paid plan sells running it for you (hosting, sync, sign-on, audit, support), never the right to use what you already have.

## What the research says

- Open projects that charge almost always charge for hosting, sync, single sign-on, audit logs and support, not for the core data model or editing. Two vendor pricing pages checked on 2026-11-30 show it: an open source work tracker that can be self-hosted sells cloud plans at 6 and 13 US dollars per seat per month billed yearly (8 and 15 billed monthly), with SAML sign-on in the higher one and a free plan for up to 12 users ([Plane pricing](https://plane.so/pricing.md)); a team wiki with a free community edition sells cloud seats at 3 to 4 dollars and on-premises seats at 4 to 5 with seat minimums ([Outline pricing](https://www.getoutline.com/pricing)). Graded own account (the vendors' own pages).
- Other figures in the research brief (per-seat prices of 10 to 28 dollars for team and organization tiers of similar tools, and AI priced as a separate add-on or by usage) came from search results and were not checked on the vendors' pages. Graded unverified. They are not to be published until checked.
- Changing a license after adoption, and seat caps or minimums on self-hosting, cost a project more trust than any price ([Plane forum notice on seat minimums](https://forum.plane.so/t/new-seat-minimums-on-self-hosted-commercial-and-air-gapped-starting-april-24/96)). Graded own account for the notice; the conclusion about trust is graded worked out.
- Projects keep an open core believable with a hard code boundary (paid code in its own place, with a mirror that has none of it), a stated license path, free export, and a documented protocol so others can build the paid part ([one vendor's account of open source business models](https://posthog.com/blog/open-source-business-models)). Graded own account.
- One open coding tool resells no model tokens: people bring the AI subscription they already have. Graded unverified (from a directory listing). It matches SPEC-0011, where the plugin runs inside the person's own agent tool.
- No one has yet said they would pay for a hosted company-brain. Graded worked out. The interest list below is how that gets tested before any price is set.

## The plans

**Core. Free and open source, Apache-2.0, forever.** Everything in this repository:

- the ledger format and its schemas (`packages/ledger`), including every record type
- gates G1 to G6 and any gate added later
- the `brain` CLI (`packages/cli`), including `check`, `context`, `brief`, `project` and `site`
- the MCP server, read and propose only (`packages/mcp-server`)
- the local workspace, `brain app` (`packages/app`)
- the agent kit: the plugin, skills, subagent prompts and routines (`plugins/company-brain`, SPEC-0011)
- the guides and the docs builder (SPEC-0012)
- when they are built: a connector SDK and one-shot import and export commands for a project tool, a code host and a shared drive, so data can always be brought in and taken out by hand

No seat caps, no feature flags, no license keys and no phone-home.

**Team. Hosted, paid, planned.** Run for you, from a separate repository:

- managed, continuous two-way sync with the project tool, code host and shared drive a team already uses (sign-in to those services, webhooks, retries)
- a hosted git remote for the ledger with scheduled, encrypted backups and restore to a point in time
- hosted routines and agent runs: the scheduled orchestrator jobs of SPEC-0011, using the customer's own model subscription or key by default
- a team dashboard and an audit log of agent proposals and human approvals
- sign-in with a common identity provider, and email support

**Enterprise. Paid, planned, later.** Team, plus SAML and SCIM, a dedicated region or a self-hosted copy of the Team services, a support contract and invoice billing.

**Pricing.** Not set. It will be set with design partners. The comparable range that may be shown is the checked one: open-core team tools charge about 3 to 13 US dollars per seat per month for their hosted team plans (the two pages above, checked 2026-11-30, recorded as FACT-0018 and FACT-0019). The top of that range is a yearly-billing price; billed monthly that vendor charges 8 and 15, and a page that shows the range says so. Working guess for Team, for discussion with design partners only and not for the site: 8 to 15 dollars per seat per month, with SAML in Enterprise. If the project ever supplies the model itself, that compute is metered apart from the seat price.

## The rules that keep the core trustworthy

1. **Nothing leaves the core.** A feature that has shipped under Apache-2.0 in this repository is never removed from it, limited, or moved behind a paid plan.
2. **This repository stays 100% Apache-2.0.** Paid code lives only in a separate repository. No `ee` folder, no second license here.
3. **The ledger stays plain files.** On every plan the record is Markdown with YAML in a git repository the customer controls and can clone at any time. Cancelling loses nothing.
4. **Export is always free.** A hosted customer can download the whole ledger and its history at any time, including after a plan ends, at no charge.
5. **The gates are never sold and never relaxed.** Agents read and propose on every plan. No plan lets an agent approve, and no plan turns a gate off.
6. **The sync protocol is documented.** What the paid sync does is written down in this repository, so anyone can build a self-hosted equivalent.
7. **No phone-home.** The core makes no network request the person did not ask for, and collects no usage data.
8. **Changes to these rules are public.** Changing any rule here needs a superseding decision record, 30 days of notice in the repository, and can never apply to versions already released.

## Scope

In: a published pledge that lists the core and the rules; a decision record for the model; a statement in `GOVERNANCE.md`; FACT records for the comparable ranges; a plans guide and the data the landing page shows; a test that the repository is all Apache-2.0 and names no license key or paid check; a test for no phone-home; the design partner interest list.

Out: building any Team or Enterprise feature, a hosted service, billing, a price, a contributor license agreement, a trademark policy, and the connector SDK itself (each needs its own spec). Collecting contact details on any system this project runs.

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id; `docs/open-core.md` and the decision record exist and agree with this spec; the plans guide and the `plans` section of the site show the same three plans and the same rules; and a person who is not the owner reads the pledge and confirms, in a review record, that for each of five features they pick from the repository they can tell from the pledge alone whether it is free forever.

## Requirements

### The pledge

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-191 | `docs/open-core.md` is the pledge. It lists the core by package and path exactly as under "The plans" above, says "Apache-2.0, forever", and states the eight rules in the same order and numbering. Every package under `packages/` and every plugin under `plugins/` is named in the list; a test fails when a package or plugin exists that the pledge does not name. | docs/open-core.md | pledge names every package and plugin, eight rules present |
| REQ-192 | A decision record in `ledger/decisions/` with status `proposed`, and an ADR in `docs/adr/`, record the choice of open core with the options considered (all open with paid support only, open core, source-available) and why. `GOVERNANCE.md` gains a short section that links the pledge and states rule 8 (how the rules may change). Neither is marked accepted by an agent. | ledger/decisions, docs/adr, GOVERNANCE.md | decision, ADR and governance section exist |
| REQ-193 | The repository is all Apache-2.0: every `package.json` under `packages/` and the plugin manifest give license `Apache-2.0`; there is no second license file and no folder named `ee` or `enterprise`; and no source file under `packages/` or `plugins/` reads a license key, checks a plan or seat count, or gates a feature on payment. A test enforces each. | repo (new test) | license fields, no paid checks |
| REQ-194 | No phone-home: no source file under `packages/` or `plugins/` makes an outbound network request or names a remote host, apart from an allow list kept in the test with a reason for each entry (none at the time of writing; the workspace binds to 127.0.0.1 only, REQ-150). The pledge says so in plain words. | repo (new test) | no outbound requests in core |

### Plans and pricing

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-195 | `docs/guide/open-core-and-plans.md` (REQ-181) describes Core, Team and Enterprise as under "The plans", marks Team and Enterprise "planned", repeats the eight rules by linking the pledge, and states that pricing is not set and will be set with design partners. It shows only the checked comparable range and cites its FACT records. It never shows the working guess. | docs/guide | plans guide content, no unset price shown |
| REQ-196 | Each comparable figure shown anywhere is a FACT record with `source` (the vendor's own pricing page), `source_date` and grade `own_account`. A figure not checked on the vendor's own page stays out of the guide and the site. The plans guide and the site's `plans` section are SURF records that cite those facts, so a changed price flags both under G6. The monthly routine of REQ-189 includes re-checking them. | ledger/facts, ledger/surfaces | comparables are facts, surfaces cite them |
| REQ-197 | A paid feature is described in this repository only as planned until it exists, and its description names what the core gives for the same need without paying (for sync: the import and export commands and the documented protocol; for hosted runs: the plugin and a local schedule; for hosted git: any git remote). The plans guide has that table. | docs/guide | paid and free path side by side |

### The interest list

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-198 | The interest list is the set of open issues on the project's code host made with the `design-partner` issue template and carrying the `design-partner` label. The template asks for team size, the tools in use (project tool, code host, shared drive, others), the big project they want finished, which Team features matter, and what they would expect to pay per seat; no field is a contact detail, and the template's first lines say the issue is public and private or customer details do not belong in it. The site form of REQ-180 fills this template. | .github/ISSUE_TEMPLATE, .github/labels.yml | template fields, label and public notice |
| REQ-199 | `docs/open-core.md` has a section, "How the interest list works": what happens after someone raises a hand (the owner replies on the issue within 7 days), that being on the list costs nothing and promises nothing, that pricing is proposed only after at least 5 design partner conversations and recorded as a decision record, and that each conversation is summarized in the ledger as a FACT graded `own_account` with no personal data. A routine or work item in the ledger owns the weekly look at the list. | docs/open-core.md, ledger/work | section present, owner for the list |

## Notes for the build

- This spec changes no license and adds no paid code. Its tests guard the boundary so a later change cannot blur it by accident.
- The style rule about naming companies applies to prose in the guides and the site. A FACT record's `source` must name the page it came from; that is evidence, not promotion. Keep vendor names to the sources.
- The working guess for the Team price is in this spec so the checker can see the reasoning. It is deliberately kept off the site and the guide (REQ-195) because it rests partly on unverified figures.
- The work item or routine of REQ-199 and the records of REQ-192 and REQ-196 take the next free ids when they are created; they are not reserved here.

## Open questions for the checker

- Should the Team services be closed or source-available? This draft leaves it open and requires only that they live in a separate repository (rule 2).
- Is "forever" a promise the owner can make alone, or does it need a foundation or a second maintainer to hold it? `GOVERNANCE.md` should say who can change rule 8.
