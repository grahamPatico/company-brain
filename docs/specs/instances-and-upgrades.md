# Spec: instances and upgrades

- Ledger: SPEC-0007, for work item WI-0014
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0007 is the authority on status)
- Updated: 2026-11-30
- Design source: [docs/design/outline.md](../design/outline.md), section 10 (vendor churn: "open standards, thin adapters ... and plain text a company fully owns")

## In order to

Let a company set up its own company-brain, shape it to its business, and keep taking improvements from this project for years, without forking it, without losing anything it added, and without an upgrade ever silently changing its records. A company should be able to say exactly which version it runs, see what an upgrade will change before it happens, and roll back.

## The model

Two repositories, never one.

| | Engine | Instance |
|---|---|---|
| What | This repository: the `brain` command, the library, the MCP server, the site and mirror generators | A company's own repository: its `ledger/`, its `config.yaml`, its CI workflow and its overrides |
| Who changes it | This project's maintainers, through specs and pull requests | The company |
| How the other gets it | Published, versioned packages | Pins one exact engine version |
| Upgrade | A new version is released with a changelog | A pull request bumps the pin; CI shows what changes; a person applies any migration |

A company never edits engine code to customize it. Everything it needs to shape lives in its instance: config, roles, extension fields, templates and overrides. That is what keeps upgrades a version bump instead of a merge.

## Scope

In: semantic versions and a changelog for the engine; a ledger format version; `brain migrate`; extension fields; `brain init --instance` with a pinned CI workflow and an upgrade bot config; `brain version`; and a deprecation rule.

Out: publishing to a package registry (a maintainer's release action, recorded as a decision when first done); custom gates written as code by a company; a hosted service; automatic upgrades without a person.

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id; a test instance scaffolded by `brain init --instance` at one engine version, with extension fields and a role, is upgraded to a later test version whose format needs a migration, and `brain migrate --dry-run` shows the change, `brain migrate` applies it, `brain check` passes, every extension field and body is unchanged, and running `brain migrate` again changes nothing.

## Requirements

### Versions

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-100 | The engine packages share one version number in semantic versioning. A change that needs a ledger migration or removes a command or field is a major version; a new command, field or gate that existing ledgers already pass is a minor version; anything else is a patch. | repo | version rules in release check |
| REQ-101 | `CHANGELOG.md` lists every release, newest first, with sections Added, Changed, Removed, Fixed and Ledger format. A pull request that changes behavior adds a line under Unreleased; CI fails one that changes a package's `src/` without touching the changelog, unless it is labeled as having no user-facing change. | repo | changelog check |
| REQ-102 | `brain version` prints the engine version, the ledger format the engine writes, the formats it can read, and the format of the ledger it was pointed at. | cli | version output |

### Ledger format and migrations

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-103 | `config.yaml` has `format`, a whole number. A ledger without it is format 1. The engine reads its own format and older ones it has migrations for. It refuses, writing nothing, to write to a ledger whose format is newer than its own, and says to upgrade the engine. | ledger | format read and refusal |
| REQ-104 | When a ledger's format is older than the engine's, `brain check` passes or fails as it would on that format and adds one line saying which migration is waiting and the command to run. Write commands other than `brain migrate` refuse until it is run. | ledger, cli | older format warning and write refusal |
| REQ-105 | `brain migrate [--dry-run]` applies each migration in order from the ledger's format to the engine's. `--dry-run` prints a diff of every file it would change and writes nothing. A real run writes all files or none, sets `format`, appends a dated note to `ledger/MIGRATIONS.md`, and leaves a ledger that passes `brain check`; if the result would not pass, it writes nothing and says why. Running it again changes nothing. | ledger, cli | migrate dry run, apply, atomic, idempotent |
| REQ-106 | Every format change ships with its migration, a fixture ledger in the old format with the expected result in the new one, a test that compares them, and a Ledger format entry in the changelog. | repo | each migration has a fixture test |

### Customizing without forking

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-107 | Any record may have extension fields, front matter keys starting with `x_` (for example `x_store_sku`). Gates ignore them. Every write, change, handoff, proposal and migration keeps them exactly as they were. `config.yaml` may declare `extensions`, each with a name, the record types it applies to and a type (text, number, date, id, list of text), and `brain check` validates declared ones. Undeclared `x_` fields pass. | ledger | extension fields kept and validated |
| REQ-108 | `config.yaml` may have extra keys under `x_` at the top level for a company's own tools. The engine keeps and ignores them. | ledger | config extension keys kept |

### Setting up and upgrading an instance

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-109 | `brain init --instance <dir> --owner <handle>` creates an instance repository: the ledger with the current format, a README that says how to upgrade, a CI workflow that installs the exact engine version used to create it and runs `brain check`, and a config for an upgrade bot that opens a pull request when a new engine version is released. It refuses to write into a folder that is not empty. | cli | instance scaffold |
| REQ-110 | The instance CI workflow, on an upgrade pull request, also runs `brain migrate --dry-run` with the new version and posts its diff as the job summary. If a migration is waiting, the job fails with the command to run, so an upgrade that changes records is never merged without a person applying and reviewing the migration. | cli | instance workflow on upgrade |
| REQ-111 | Removing a command, option or field takes two releases: the first still accepts it and prints a warning naming its replacement and the version it goes away in; only a later major version removes it. | repo | deprecation warning |

## Notes for the build

- Releases come from a tag on `main` after CI passes, and the release notes are the changelog section. Publishing anywhere is an outside action behind Human OK.
- Rolling back is pinning the previous version. Because a migration is a reviewed commit in the instance, reverting that commit restores the old format.
- A company's instance is its own repository with its own owners and gates. This project never needs access to it, and it never needs access to this project beyond installing a published version.
