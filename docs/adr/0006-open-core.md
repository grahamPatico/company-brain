# 0006. Open core: an Apache-2.0 core, with any paid plan in a separate repository

- Status: Proposed
- Date: 2026-11-30
- Decided by: grahamPatico
- Ledger record: DEC-0010

## Context

The owner wants company-brain to stay open source and to leave room for a paid plan later (SPEC-0013, WI-0021). A control plane for company knowledge is only worth adopting if a team can never be locked out of its own record, so whatever model is chosen has to make that promise believable.

Evidence, graded as in SPEC-0013:

- Open projects that charge mostly charge for hosting, sync, single sign-on, audit logs and support, not for the data model or editing. Two vendor pricing pages checked on 2026-11-30 show this. Graded own account.
- Changing a license after adoption, and seat caps or minimums on self-hosting, cost a project more trust than any price. Graded own account for the notice cited in the spec; the conclusion is graded worked out.
- Projects keep an open core believable with a hard code boundary, a stated license path, free export and a documented protocol. Graded own account.
- No one has yet said they would pay for a hosted company-brain. Graded worked out.

## Options considered

1. All open, with paid support only. Everything stays Apache-2.0 and the only income is support contracts. Simplest and most trusted. But support alone rarely pays for a maintainer, and it gives no way to fund the hosted services (sync, backups, hosted agent runs) that teams who do not want to run anything would ask for.
2. Open core. The core stays Apache-2.0 in this repository for good; a paid plan sells running it for you (hosting, sync, sign-on, audit, support) from a separate repository. Matches how comparable open tools charge, and leaves the record and the gates free. Costs a written pledge and tests that keep the boundary from blurring, and a separate repository to run if a paid plan is ever built.
3. Source-available. Move the code, or parts of it, to a license that limits commercial or hosted use. Protects income from others hosting it, but it is a license change after adoption, which is the move that costs the most trust, and many companies will not adopt a non-open license for an internal tool.

## Decision

Option 2, open core. The core is everything in this repository, Apache-2.0, forever. Any paid code lives only in a separate repository. The pledge in [docs/open-core.md](../open-core.md) lists the core and the eight rules that keep it trustworthy, and a test (`packages/cli/test/open-core.test.ts`) guards the license, the absence of paid checks and the absence of phone-home.

## Consequences

- Easier: a team can adopt the core knowing what stays free, and the pledge answers "is this free forever?" for any feature in the repository.
- Harder: every paid feature must be something the core does not take away, and its description must name the free path for the same need. A package or plugin added to the repository must be added to the pledge, or the test fails.
- Watch: whether anyone would pay. Pricing is proposed only after at least 5 design partner conversations, as a separate decision record.
- Changing a rule in the pledge needs a superseding decision record, 30 days of notice in the repository, and never applies to versions already released (rule 8, and [GOVERNANCE.md](../../GOVERNANCE.md#changing-the-open-core-rules)).
- Revisit: after the fifth design partner conversation, or if the project gains a second maintainer or a foundation to hold the pledge.
