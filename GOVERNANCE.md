# Governance

This project is small and run by one maintainer today. This document says how decisions are made now and how that changes as people join. It follows the same rules the software enforces: one owner, a checker who is not the owner, a fixed rhythm, and decisions written down.

## Roles

**Owner (maintainer).** [@grahamPatico](https://github.com/grahamPatico) is the project owner. The owner sets direction, owns the roadmap and the ledger's goals, merges pull requests and makes the final call when there is no consensus. The owner is a person, never a team.

**Checker.** Every standard-risk change needs a checker who is not its owner: a second person who reviews the work, or a written test that the owner did not write for this change. Nobody, person or agent, approves their own work. The project does not have a second maintainer yet. Until it does:

- low-risk items (internal and easy to reverse, such as docs fixes) may be closed by the owner with passing CI;
- standard-risk items name `tbd-checker` as their checker in the ledger and stay open until a second person reviews them (an automated check plus the owner is enough only for low-risk items);
- the weekly review lists every item closed without a second person, so this cannot drift quietly.

Finding a second maintainer is an explicit goal. If you want the role, start by reviewing pull requests.

**Contributors.** Anyone who opens an issue or pull request. Contributors own the changes they open.

**Agents.** Coding agents may read, draft and propose. They never approve, merge, close records or change gates. See [AGENTS.md](AGENTS.md).

## Weekly review

The project holds a weekly review on a fixed day, run from the ledger, with a fixed agenda:

1. What closed (including work stopped on purpose, which counts as progress).
2. What is over its time budget, and project exits due this week.
3. Work in progress against each owner's cap.
4. Items closed without a second person.
5. Misses logged, and proposed rule changes.
6. Decisions needed.

Each review is recorded as a `REV-` record in `ledger/reviews/` with the date, attendees and the ids of records it closed. The review has an owner and, once a second maintainer exists, a named successor so it survives a change of owner. A skipped review is itself logged as a miss. The review is held in public (as a record in this repository); design partners are welcome to attend.

## How decisions are made

Most changes are decided in the pull request that makes them: the owner of the change proposes, the checker reviews, and the maintainer merges.

A decision gets written down when it is hard to reverse, affects more than one package, changes a record format or gate, or changes how the project is run. There are two forms, and a decision that matters gets both:

- **ADR** (`docs/adr/NNNN-title.md`): the full context, options considered, the decision and its consequences. Copy [docs/adr/0000-template.md](docs/adr/0000-template.md), take the next number, and open a pull request with status "Proposed".
- **Decision record** (`ledger/decisions/DEC-NNNN.md`): the ledger entry that points to the ADR, with `decided_by`, `date` and `status`. This is what views, digests and links use.

The process:

1. Open an issue or a draft pull request with the proposed ADR and a matching `DEC-` record with status `proposed`.
2. Leave it open for comment for at least five working days, unless it is urgent or trivially reversible.
3. The maintainer decides. The ADR status becomes "Accepted" and the record's status becomes `accepted`, with `decided_by` set to the person who made the call. Rejected proposals are kept, marked as such, with the reason.
4. A reversed decision is never deleted. Write a new ADR and DEC record that supersede the old ones, and set the old ones to "Superseded" / `superseded`.

Changing a cadence, a WIP cap or a gate is always logged as a decision.

## Conflicts and appeals

Disagreements are settled in the open issue or pull request. If that does not work, the maintainer decides and records the reason. Conduct problems are handled under the [Code of Conduct](CODE_OF_CONDUCT.md), not here.

## Repository settings

Some rules depend on settings that live on GitHub, not in this repository. When the repository is set up, and whenever these files change, the maintainer:

- runs `scripts/sync-labels.sh` to create the labels in `.github/labels.yml` (the issue templates and Dependabot use them);
- makes the CI and DCO checks required status checks for `main`;
- turns on private vulnerability reporting (see [SECURITY.md](SECURITY.md)).

## Changing the open core rules

The [open core pledge](docs/open-core.md) lists what is free forever under Apache-2.0 and the eight rules that keep it so (SPEC-0013, proposed in DEC-0010 and ADR 0006). Rule 8 says how those rules may change:

- Changing any rule needs a superseding decision record (an ADR and a `DEC-` record) that goes through the decision process above.
- The change is announced in the repository at least 30 days before it takes effect.
- A change never applies to versions already released. Code released under Apache-2.0 stays available under Apache-2.0.

Only the maintainer can decide such a change, and never an agent. While the project has one maintainer, the 30 days of public notice is the check on that call; once a second maintainer exists, a change to these rules also needs their written agreement in the decision record.

## Changing this document

Changes to governance follow the decision process above, with an ADR.
