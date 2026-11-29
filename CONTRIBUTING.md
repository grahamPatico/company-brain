# Contributing to company-brain

Thank you for your interest. This project tries to follow its own rules, so contributing here is a small test of the design. The workflow below is short on purpose.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## The workflow

1. **Spec first.** Every change that is more than a typo fix starts from a spec. A spec can be three lines: the task, what it is "in order to" achieve, and the done test. Small specs live in the ledger as `SPEC-` records (see below) or in an issue using the feature/spec template. Requirements for the current phase are in [docs/specs/phase-1.md](docs/specs/phase-1.md) with ids such as `REQ-004`. Reference the REQ id or SPEC id in your pull request.
2. **One owner.** Each change has one named owner: the person who opens the pull request. Helpers are welcome, but one person is responsible for the change landing or being stopped.
3. **Small pull requests.** Aim for one concern per pull request and a diff a reviewer can read in one sitting (a few hundred lines at most, excluding generated files and lockfiles). Split large work into a chain of small pull requests.
4. **A checker who is not the owner.** Standard-risk changes need review from someone other than the author. Nobody approves their own work, people or agents.
5. **Stopping counts.** If a change turns out to be a bad idea, close it with a short reason. That is progress, not failure.

For larger or contested changes, see [GOVERNANCE.md](GOVERNANCE.md) on how decisions become ADRs and decision records.

## Commit messages: Conventional Commits

Use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/):

```
<type>(<optional scope>): <summary in the imperative>

<optional body>

Signed-off-by: Your Name <the address in your git config>
```

Common types: `feat`, `fix`, `docs`, `test`, `refactor`, `chore`, `ci`, `build`. Use the package name as the scope where it helps: `feat(cli): add brain stop --reason`, `fix(ledger): reject duplicate ids`, `docs(adr): add 0006`. Ledger record changes use `chore(ledger): ...` or the type of the work they record.

## Developer Certificate of Origin (DCO)

Every commit must be signed off to certify that you wrote the change or otherwise have the right to submit it under the project's license, as described in the [Developer Certificate of Origin 1.1](https://developercertificate.org/). Sign off with:

```sh
git commit -s -m "fix(ledger): reject duplicate ids"
```

This adds a `Signed-off-by:` line with the name and address from your git configuration. If you forget, amend the last commit with `git commit --amend -s --no-edit`, or sign off a whole branch with `git rebase --signoff main`. A DCO check (`.github/workflows/dco.yml`) fails any pull request that has a commit without a `Signed-off-by:` line.

## Setting up and running checks

Requirements: Node 22 or later and pnpm 10. Run `corepack enable` once so the pinned pnpm version in `package.json` is used.

```sh
pnpm install
pnpm build          # tsc -b across all packages
pnpm typecheck
pnpm lint           # eslint, warnings fail the run
pnpm format:check   # prettier
pnpm test           # vitest
pnpm check:ledger   # brain check against ./ledger
pnpm run ci         # all of the above, in order
```

Use `pnpm run ci`, not `pnpm ci`: `pnpm ci` is a pnpm built-in command, not this script. Run `pnpm format` to fix formatting. CI runs the same `pnpm run ci` script on Node 22 and 24; a pull request needs a green run before review.

Tests are expected for behavior changes. Gate logic needs a passing and a failing case for every gate you touch.

## Adding or changing a ledger record

`./ledger` is this project's own tracker. If you pick up work, it should show up there.

1. Create the record with the CLI, which allocates the next id for you:

   ```sh
   brain new work_item --title "Short title" --owner your-handle \
     --set kind=task --set next_action="First concrete step" --set due=2026-12-31 \
     --set risk_class=low --set checker=your-handle
   ```

   The type table in [docs/specs/phase-1.md](docs/specs/phase-1.md) lists the fields each type needs; pass each one with `--set key=value`. You can also write the file by hand: copy a nearby record of the same type, set `id` to the next free number for that prefix, and keep the file name equal to the id (`ledger/work/WI-0012.md`).
2. Fill in every required field. Dates are `YYYY-MM-DD`. Your GitHub handle must be listed under `owners` in `ledger/config.yaml`; add yourself in the same pull request if it is your first record, with a `wip_cap` (the default is 3).
3. Link it: `goal`, `parent` and `spec` must point at records that exist.
4. Run `pnpm check:ledger`. It names the record, file and gate for any problem.
5. Change status with the CLI (`brain next`, `brain close`, `brain stop --reason "..."`) so the gates run before the file is written. A task cannot go active without an approved spec, and you cannot go over your WIP cap.

Do not edit the status of a record you do not own, and do not approve your own spec. Ask the owner, or open a proposal.

## Reporting bugs and asking for features

Use the issue templates: bug report, feature or spec, and design partner. Security problems go through private reporting, never a public issue (see [SECURITY.md](SECURITY.md)).

## Writing style for docs

Plain, concrete language. Say what exists and what does not; never describe planned work as built. Grade claims the way the outline does (tested, measured, own account, worked out, unverified). Avoid em dashes and en dashes in prose; use commas, colons, periods or parentheses.

## License

Contributions are accepted under the [Apache License 2.0](LICENSE), the license of this project.
