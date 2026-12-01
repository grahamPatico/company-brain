# The open core pledge

- Spec: [SPEC-0013](specs/open-core.md) (REQ-191, REQ-194, REQ-199)
- Decision: DEC-0010 and [ADR 0006](adr/0006-open-core.md), both proposed
- Updated: 2026-12-01

company-brain is open core. The core is everything in this repository, and it is **Apache-2.0, forever**. Your ledger stays plain files in a git repository you control. A paid plan, if one is ever built, would sell running it for you (hosting, sync, sign-on, audit, support), never the right to use what you already have.

No paid plan exists today. Team and Enterprise below are planned, not built, and no price is set.

## The core: free and open source, Apache-2.0, forever

Everything in this repository:

- the ledger format and its schemas (`packages/ledger`), including every record type
- gates G1 to G6 and any gate added later
- the `brain` CLI (`packages/cli`), including `check`, `context`, `brief`, `project` and `site`
- the MCP server, read and propose only (`packages/mcp-server`)
- the local workspace, `brain app` (`packages/app`)
- the agent kit: the plugin, skills, subagent prompts and routines (`plugins/company-brain`, SPEC-0011)
- the guides and the docs builder (SPEC-0012)
- when they are built: a connector SDK and one-shot import and export commands for a project tool, a code host and a shared drive, so data can always be brought in and taken out by hand

No seat caps, no feature flags, no license keys and no phone-home.

If a package or plugin is added to this repository, it is added to this list in the same pull request. A test (`packages/cli/test/open-core.test.ts`) fails when a package under `packages/` or a plugin under `plugins/` is missing from it.

## Paid plans (planned, not built)

**Team. Hosted, paid, planned.** Run for you, from a separate repository: managed two-way sync with the tools a team already uses, a hosted git remote for the ledger with backups, hosted routines and agent runs using the customer's own model subscription or key by default, a team dashboard and audit log, sign-in with a common identity provider, and email support.

**Enterprise. Paid, planned, later.** Team, plus SAML and SCIM, a dedicated region or a self-hosted copy of the Team services, a support contract and invoice billing.

**Pricing.** Not set. It will be set with design partners. The [plans guide](guide/open-core-and-plans.md) shows what the core gives for each need without paying.

## The rules

1. **Nothing leaves the core.** A feature that has shipped under Apache-2.0 in this repository is never removed from it, limited, or moved behind a paid plan.
2. **This repository stays 100% Apache-2.0.** Paid code lives only in a separate repository. No `ee` folder, no second license here.
3. **The ledger stays plain files.** On every plan the record is Markdown with YAML in a git repository the customer controls and can clone at any time. Cancelling loses nothing.
4. **Export is always free.** A hosted customer can download the whole ledger and its history at any time, including after a plan ends, at no charge.
5. **The gates are never sold and never relaxed.** Agents read and propose on every plan. No plan lets an agent approve, and no plan turns a gate off.
6. **The sync protocol is documented.** What the paid sync does is written down in this repository, so anyone can build a self-hosted equivalent.
7. **No phone-home.** The core makes no network request the person did not ask for, and collects no usage data.
8. **Changes to these rules are public.** Changing any rule here needs a superseding decision record, 30 days of notice in the repository, and can never apply to versions already released.

Who may change these rules, and how, is in [GOVERNANCE.md](../GOVERNANCE.md#changing-the-open-core-rules).

Rules 4 and 6 are promises about a hosted plan and a paid sync that do not exist yet. No sync protocol document has been written, because no paid sync has been built; it will be written in this repository before any paid sync ships.

## No phone-home, in plain words

The core does not call home. No code under `packages/` or `plugins/` sends a request on its own, reports to a server, or collects usage data. The local workspace (`brain app`) listens on 127.0.0.1 only (REQ-150), so it is reachable from your own machine and nowhere else. The only network traffic is what you start yourself, such as `git push` to a remote you chose, your own agent tool talking to its own model, or `brain import` (SPEC-0023, draft), which reads from the code host or project tool you configured, only when you run it with a read-only token you exported, and sends nothing about you or your ledger.

A test keeps this true. It holds an allow list of remote hosts the core may name, with a reason for each entry. Today it holds five: `api.github.com` and `api.notion.com`, the two hosts `brain import` reads from when a person runs it, and `github.com` and `www.notion.so`, whose page links it writes into a record and never requests, and `www.w3.org`, the SVG namespace name the workspace charts pass to the browser (SPEC-0026), which is an identifier and is never requested. Adding to it is a visible change in a pull request.

## How the interest list works

The interest list is how the project learns whether anyone would pay for a hosted plan, before any price is set.

- **Raising a hand.** Open an issue on the project's code host with the `design-partner` issue template. The issue is public, so leave out private details, customer details and contact details. The template asks for team size, the tools you use, the big project you want finished, which Team features matter, and what you would expect to pay per seat.
- **What happens next.** The owner replies on the issue within 7 days. The conversation stays in that thread.
- **What it costs and promises.** Being on the list costs nothing and promises nothing: no plan, no price, no date.
- **When pricing comes.** Pricing is proposed only after at least 5 design partner conversations, and the proposal is recorded as a decision record in `ledger/decisions/` that anyone can read.
- **What the ledger keeps.** Each conversation is summarized in the ledger as a FACT record graded `own_account`, with no personal data: what the team needs and would pay, not who they are.
- **Who looks at it.** The weekly look at the list belongs to WI-0010, the work item for recruiting design partners, and its owner. Until a routine is created for it, the weekly review in [GOVERNANCE.md](../GOVERNANCE.md#weekly-review) covers it.
