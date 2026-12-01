# Spec: backup and recovery

- Ledger: SPEC-0008, for work item WI-0015
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0008 is the authority on status)
- Updated: 2026-11-30
- Depends on: SPEC-0007 (the instance CI workflow runs the backups), SPEC-0004 (surfaces)
- Design source: [docs/design/outline.md](../design/outline.md), section 3 (L3: "full history comes from git ... on a branch where force-push is disabled"; the SQLite index "is a cache, never the truth")

## In order to

Keep the company's record safe and usable when the systems around it fail: the code host goes down for a day, an account or repository is deleted, a stolen token or a bad script rewrites history, or a connected system (the store, Notion, a drive) loses its data. A backup that has never been restored is a hope, so every backup is checked and the restore is practiced on a calendar.

## What history says

- GitLab, 31 January 2017: an engineer removed data from the primary database by mistake. GitLab restored from a backup about six hours old, and by its own account none of the five backup and replication methods it had deployed was working reliably ([GitLab](https://about.gitlab.com/2017/02/01/gitlab-dot-com-database-incident/), [postmortem](https://about.gitlab.com/blog/postmortem-of-database-outage-of-january-31/)). Graded their own account. Lesson: backups must be verified by restoring, not by existing.
- Atlassian, April 2022: a script run with the wrong ids deleted 883 sites for 775 customers. Backups existed, but restoring some customers took up to 14 days, because deleted data was mixed with live data and there was no way to restore one customer at a time at scale ([Atlassian](https://www.atlassian.com/engineering/post-incident-review-april-2022-outage)). Graded their own account. Lesson: the time to restore is the number that matters, and it must be measured.
- Code hosts have outages measured in hours; GitHub publishes a monthly availability report ([GitHub](https://github.blog/news-insights/company-news/github-availability-report-november-2025/)). Lesson: work must continue without the host.

## Threats and answers

| What fails | What protects the ledger |
|---|---|
| The code host is down | Every clone is a full copy with all history. `brain` works offline. A second git host (a mirror) takes pushes until the first is back. |
| A repository or account is deleted | The mirror on a second provider, and dated bundle files in storage the code host's credentials cannot reach. |
| History is rewritten (a force push, a stolen token, a bad script) | Force pushes are refused on the protected branch and on mirrors. Each new bundle is compared with the last one, and a rewrite fails the check before old bundles rotate out. Bundle storage keeps versions and refuses deletes for the retention period. |
| A disk or laptop dies | Nothing is lost that was pushed. The daily backup status says when anything was not. |
| A connected system loses data | The ledger does not hold other systems' content (by design, only a quote and a hash). It holds what they should say: every surface, its location and the facts it cites, printed as a rebuild checklist. Mirrors such as Notion are rebuilt from the ledger with one push. |

Targets: at most 24 hours of ledger changes lost in the worst case (recovery point), and a working ledger on a second host within 1 hour (recovery time), both measured by the restore drill.

## Scope

In: a `backup` block in config; `brain backup`, `brain backup verify`, `brain backup status`, `brain restore`; history-rewrite detection; retention; a daily backup job in the instance CI template; a monthly restore drill recorded as a review; a rebuild checklist for outside systems; two runbooks.

Out: backing up other systems' full contents (use their own export tools; scheduling those exports is a future connector); choosing a storage provider for a company; anything that stores a secret in the ledger or a backup.

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id; in a test, a ledger is backed up, its history is force-rewritten, and the next `brain backup verify` fails naming the lost commit while the previous bundle still restores; and one restore drill is run by hand on a machine that never had the repository, timed, and recorded as a review before the spec is approved.

## Requirements

### Backing up

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-112 | `config.yaml` may have `backup` with `mirrors` (git remote names to push to), `encrypt_to` (a public key; the private key is never in the repository or the backup storage), `max_age_hours` (default 26) and `keep` (daily, weekly and monthly counts, default 14, 8 and 12). `brain check` fails a backup config that holds a private key or anything that looks like a token. | ledger | backup config, secrets refused |
| REQ-113 | `brain backup --to <dir>` writes one dated git bundle of every branch and tag of the ledger's repository, encrypted to `encrypt_to` when set, and a manifest beside it: commit, date, engine version, ledger format, record count by type and the bundle's SHA-256. File names hold only the date and the short commit. | ledger, cli | bundle and manifest |
| REQ-114 | `brain backup --mirrors` pushes every branch and tag to each configured mirror without force, and reports each result. A mirror that refuses a push, or is behind, is reported as failed. | cli | mirror push and failure |

### Checking

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-115 | `brain backup verify <bundle>` checks the SHA-256, verifies the bundle with git, restores it into an empty temporary folder, runs `brain check` there, and compares the commit and record counts with the manifest. It prints pass or the first difference, and exits non-zero on any failure. | ledger, cli | verify pass and each failure |
| REQ-116 | `brain backup verify` also compares a bundle with the previous one in the same folder: if the previous bundle's commit is not an ancestor of the new one, history was rewritten, and it fails naming the commits that would be lost. | ledger | rewrite detected |
| REQ-117 | `brain backup status` lists each mirror and the backup folder with the time and commit of the last success and its age, and exits non-zero if any is older than `max_age_hours`. `brain metrics` includes the oldest backup age and the days since the last restore drill. | cli | status and metrics lines |

### Restoring

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-118 | `brain restore <bundle> --to <dir>` decrypts if needed (with a key the person supplies at run time), restores a working repository with all branches and tags into an empty folder, runs `brain check`, and prints how to point it at a new remote. It refuses a folder that is not empty. | cli | restore into empty folder, refusal |
| REQ-119 | `brain backup prune --to <dir> [--apply]` lists the bundles outside the `keep` counts and deletes them only with `--apply`. It never deletes the newest bundle, a bundle whose verify failed, or a file without its manifest. | cli | prune list, apply and protected files |
| REQ-120 | The restore drill is a review record of kind restore drill with the bundle used, the minutes from start to a passing `brain check`, and any problem found; a problem found becomes a miss. `brain check` warns (it does not fail) when the last drill is more than 35 days old. | ledger | drill review and warning |

### When outside systems fail

| Id | Requirement | Package | Test |
|---|---|---|---|
| REQ-121 | `brain surfaces [--location <prefix>]` prints every active surface whose location starts with the prefix (for example `store:`), with its owner and the current claim of each fact it cites: the checklist for rebuilding that system's pages after it loses data. It writes nothing. | cli | surfaces checklist |
| REQ-122 | Two runbooks live in `docs/runbooks/`: "The code host is down" (keep working on a clone, push to a mirror, switch back without losing commits) and "A system lost data" (stop writes, restore from the newest verified bundle or rebuild from the checklist, verify each surface, record a miss). Each names the commands above and is exercised in the restore drill. | docs | runbooks exist and name real commands |
| REQ-123 | The instance CI template (REQ-109) adds a daily scheduled job that runs `brain backup --mirrors`, writes and verifies a bundle, uploads it to storage named in the instance's CI secrets, and runs `brain backup status`. A failure fails the job, and the daily digest reports it as a miss, like a broken connector. | cli | instance backup job |

## Notes for the build

- Use `git bundle` and plain `git` commands; no new runtime dependency for the backup itself. Encryption may use a small, maintained library or the `age` tool, recorded in an ADR.
- Bundle storage should be on a different provider from the code host, with versioning and a delete lock for at least the retention period, so one stolen credential cannot remove both the repository and its backups. This is advice in the instance README, not something the engine can enforce.
- The 3-2-1 habit applies: at least three copies (the host, a mirror, bundles), on two kinds of storage, one of them away from the code host.
