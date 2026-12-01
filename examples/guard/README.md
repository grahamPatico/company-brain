# Ledger guard: a sample workflow

`guard.yml` is a sample to copy, inactive where it sits: nothing under `examples/` runs on its own. It runs `brain guard` (SPEC-0018, draft) on every pull request. Without a required check on a protected branch, the guard only reports: a failing run is a red mark that anyone can merge past. It is a speed bump, not a lock, unless the code host makes it a required check.

## What it checks

`brain guard --base <ref> --head <ref> --actor <login>` reads the ledger folder at both refs and lists every guarded change: a status set to `done`, `approved`, `accepted`, `stopped` or `held`; any change to `config.yaml`; a changed done test on started work; a checker switched to `proof` or a risk class lowered; any edit under `proposals/archive/`; and a file it cannot parse. It fails unless the pull request was opened by a login listed in `guard.people` (read from the base branch, never from the pull request) and no commit touching that file carries a `Co-Authored-By:` trailer. An agent can run the same command, with no `--actor`, as a self-check before it hands work back.

## Installing it

1. Add the people whose own changes the guard accepts to `config.yaml`, and merge that first:

   ```yaml
   guard:
     people: [your-login]
   ```

2. Copy `guard.yml` into `.github/workflows/`.
3. On the code host, protect the main branch, make the check named `Ledger guard` a required check, and require review from a code owner for `.github/workflows/`, the ledger's `config.yaml` and the guard's source (`packages/ledger/src/guard.ts`, `packages/cli/src/guard.ts`).

## How it is built

- It triggers on `pull_request_target`, so the workflow file and the guard's code come from the base branch. A pull request cannot change the guard that judges it. Some teams ban this trigger; with `pull_request` instead, a pull request could edit the guard, so that is weaker (SPEC-0018 open question 5).
- `permissions: contents: read` and nothing more. No secret is used. No step commits, pushes, comments, labels or calls a webhook; its only result is its own pass or fail.
- It checks out the base commit with `persist-credentials: false`, installs and builds the base, fetches the pull request head as git objects, and reads the head's files with `git ls-tree` and `git cat-file`. Nothing from the head is checked out, installed or run.
- The author's login reaches the command through an environment variable, never pasted into the script text.

On a private repository the fetch of the pull request head needs the job's read token. Set `persist-credentials: true` on the checkout step for that case: the token stays read-only (`contents: read`), and no step runs code from the head.

## Limits

- An agent that runs with a person's own login and writes commits with no trailer looks like that person. Only a separate agent identity fixes that.
- The actor is the pull request's author; someone else's commits pushed to that branch count as the author's unless they carry a trailer.
- It checks the ledger folder only. Code owner review protects the guard's own code and this workflow.
- It does not notice a deleted record that had no started done test, or an edited Verification section.
