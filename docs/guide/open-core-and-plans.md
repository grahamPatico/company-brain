---
title: Open core
summary: The core is Apache-2.0 for good and your ledger stays plain files in your own git. A paid plan, if it comes, would sell running it for you, never the right to use what you have.
order: 7
last_reviewed: 2026-11-30
status: planned
tooling: false
cites:
  - FACT-0018
  - FACT-0019
sources:
  - title: "Open core spec (SPEC-0013)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/open-core.md
    checked: 2026-11-30
  - title: "Apache License 2.0"
    url: https://www.apache.org/licenses/LICENSE-2.0
    checked: 2026-11-30
  - title: "Plane pricing"
    url: https://plane.so/pricing.md
    checked: 2026-11-30
  - title: "Outline pricing"
    url: https://www.getoutline.com/pricing
    checked: 2026-11-30
---

company-brain is free and open source under Apache-2.0. Everything in this repository today is the core, and the core stays open.

> **Note:** No paid plan exists. The plans below are a draft in [the open core spec](../specs/open-core.md), and pricing will be set with design partners, not before.

## The promise, in eight rules

[The open core pledge](../open-core.md) states these rules in full; this is the short version. The pledge's decision record is proposed, not yet accepted.

1. **Nothing leaves the core.** A feature shipped here under Apache-2.0 is never removed, limited or moved behind a paid plan.
2. **This repository stays 100% Apache-2.0.** Paid code would live only in a separate repository.
3. **The ledger stays plain files** in a git repository you control, on every plan. Cancelling loses nothing.
4. **Export is always free,** including after a plan ends.
5. **The gates are never sold and never relaxed.** No plan lets an agent approve.
6. **The sync protocol is documented,** so anyone can build a self-hosted equivalent.
7. **No phone home.** The core makes no network request you did not ask for and collects no usage data.
8. **Changes to these rules are public:** a superseding decision record and 30 days of notice, never applied to versions already released.

## The plans, as drafted

| Plan | What it would add | State |
|---|---|---|
| Core | Everything in this repository: the ledger, gates G1 to G6, the CLI, the MCP server, the workspace, the agent kit and these guides, run on your own machines | Free and open source, Apache-2.0 |
| Team | Run for you: managed sync with the tools a team already uses, a hosted git remote with backups, hosted routines and agent runs, a team dashboard and audit log, support | Planned, pricing set with design partners |
| Enterprise | Team, plus SAML and SCIM, a dedicated region or self-hosted copy, a support contract | Planned, pricing set with design partners |

Open projects that charge usually charge for exactly these things (hosting, sync, sign-on, audit, support) and not for the core.

## Pricing

Pricing is not set. It will be set with design partners, and proposed only after at least five design partner conversations, as a decision record.

For comparison only: open-core team tools charge about 3 to 13 US dollars per seat per month for their hosted team plans. That range comes from two vendors' own pricing pages, checked on 2026-11-30 and recorded as FACT-0018 and FACT-0019 (both pages are in the sources below). The top of the range is a yearly-billing price; billed monthly, that vendor's plans are 8 and 15. No other figure is shown here, because no other figure was checked on a vendor's own page.

## The free path for every paid need

Each planned paid feature has a way to meet the same need in the core without paying.

| Need | Free in core | Team would add |
|---|---|---|
| Sync with your tools | Import and export commands and a documented sync protocol (planned, not built) | Continuous, managed two-way sync |
| Scheduled agent runs | The plugin in your own agent tool, on a schedule you run yourself | Hosted routines and runs |
| A home for the ledger | Any git remote you choose | A hosted remote with backups and restore |

## Raise a hand

The interest list is public: open a design partner issue on the code host. It asks for no contact details, costs nothing and promises nothing.

## Bring your own AI

company-brain makes no model calls and stores no model keys. Agents run in the tools you already pay for and read the same ledger over MCP or the context brief.

## Read more

- [The open core pledge](../open-core.md): what is free forever, the eight rules, and how the interest list works.
- [The open core spec](../specs/open-core.md): the full rules, the comparable prices that were checked, and how the rules may change.
- [Governance](../../GOVERNANCE.md): who decides.
