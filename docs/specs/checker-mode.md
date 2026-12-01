# Spec: small-team checker mode and a CI guard against agent self-approval (brain guard)

- Ledger: SPEC-0018, for work item WI-0027
- Owner: grahamPatico
- Status: draft (the ledger record SPEC-0018 is the authority on status)
- Updated: 2026-11-30
- Depends on: phase 1 (REQ-005 risk classes, gate G1, the config file), SPEC-0011 (Step reports, Verifications, REQ-163 to REQ-165), SPEC-0015 (the proposal inbox and its archive, draft), SPEC-0017 (the digest and the weekly review agenda, draft; REQ-273, REQ-276, REQ-281, REQ-285)
- Decision needed first: DEC-0012 (proposed). Checker mode changes a gate, so it is not switched on anywhere until a person accepts that decision. Its code is built (see the note below) and stays off: only an accepted decision named in `config.yaml` turns it on. The guard weakens no gate and does not wait on it.
- Design source: the outside review of 2026-11-30, [docs/reviews/2026-11-30-neon.md](../reviews/2026-11-30-neon.md) (section 3, improvement 5), recorded as WI-0027 by SPEC-0014 (REQ-220); the design outline, [docs/design/outline.md](../design/outline.md) (L6 "Check: governance", section 5.5 gates 1 and 8)

Built on this draft at the owner's request (2026-11-30), before approval. Checker mode is not switched on anywhere: DEC-0012 is still proposed, and no `config.yaml` or `checker` value was changed. The build may change when the owner answers the open questions.

## In order to

Let a team of one or two finish standard-risk work without naming a checker who does not exist, by letting recorded proof stand in for the second person where a person has decided that is acceptable, and keep every such close in front of the weekly review. And turn three rules that today are only instructions to agents (never approve, never change caps, never change a started done test) into a check a machine runs on every pull request.

## What the research says

Read from the code on 2026-11-30. Graded tested unless said otherwise.

- The rule "a checker who is not the owner" lives in gate G1 (`checkOneOwner` in `packages/ledger/src/gates.ts`): for every work item whose `risk_class` is not `low`, the person behind `checker` must differ from the person behind `owner`. Low-risk items may name the owner as checker. Gates G4 and G5 do not hold this rule (G4 is fix in place, G5 is no orphans).
- A checker is a handle listed in `config.yaml` owners or `role:<name>` (`ownerRef` in `schemas.ts`, `resolveOwner` in `gates.ts`). There is no other kind of checker.
- `./ledger/config.yaml` lists a second owner, `tbd-checker`, with `wip_cap: 0`, only so standard-risk items pass G1. 24 work items name it: 22 `standard`, one `low` (WI-0016) and one `outward` (WI-0030). None is done. No work item in `./ledger` has a `done_test`. The demo ledger has two real people and no placeholder.
- Proof already has a record format: a `## Verification <date>` section with `Verdict:` and `Verified by:` lines, written by `verifyStep` (`project.ts`) and read by `stepSections` and `stepProof` (`steps.ts`). `closeRecord` refuses a step without a passing Verification later than its latest Step report (REQ-164). Both commands refuse a record that is not a step. `Verified by:` is free text.
- The weekly review agenda already has item 6, "Low-risk items closed without a second person", built by `lowRiskUnchecked` and `hasSecondCheck` (`digest.ts`, REQ-281), with a printed caveat. The digest has a Closed section (REQ-270).
- Decisions have statuses `proposed`, `accepted` and `superseded`, and no field that says what a decision is about (`decisionSchema`). DEC-0001 to DEC-0005 are accepted. So "names an accepted decision" alone would let any accepted decision be cited.
- `configSchema` (`store.ts`) is strict: an unknown key fails `brain check`. So no config key from this spec can be added to a ledger before the build.
- `STARTED_STEP_STATUSES` (`active`, `blocked`, `done`) and the proposal warning for a changed done test already exist (`operations.ts`, REQ-165). They cover proposals only; an edit to the file in a pull request is not looked at by anything.
- The CLI cannot tell a person from an agent at the keyboard (SPEC-0011 notes, SPEC-0015). Graded own account. Agent sessions in this repository commit with the owner's own git identity and add a `Co-Authored-By:` trailer.
- The outline's L6 says enforcement needs a protected branch, a separate agent identity and a human-only signing factor, and that "until (1) to (4) exist, a gate is advice". None of the four exists here. This spec builds a check that a protected branch can require; it does not build agent identities or signing.

## How it works

1. **Checker mode.** A team of one or two adds one key to `config.yaml` naming an accepted decision. From then on a work item may name `checker: proof`. For a standard-risk item, G1 accepts that in place of a second person, and closing the item needs a passing Verification on the record. A person still closes it. Every close on proof is listed in the weekly review and the digest.
2. **The guard.** `brain guard --base <ref> --head <ref>` compares the ledger at two git refs and lists every guarded change: a status set to an approving value, any change to `config.yaml`, a changed done test on started work, a checker switched to `proof`, a lowered risk class, an edit to the proposal archive. It fails unless the code host says a listed person opened the change and no commit touching those files is co-authored.
3. **The template.** A sample workflow under `examples/` runs the guard on pull requests with read-only permission. A team copies it and makes it a required check.

## Decisions this spec makes

- **The switch is one key, off by default.** `checker_mode: { decision: <DEC id> }`. Absent means off and today's behavior to the letter.
- **The code refuses the switch without the right decision.** The named decision must exist, have status `accepted` and carry the new field `gate_change: checker_mode`. Any other state is a `config` problem and the mode counts as off. An agent that edits config alone gets a failing `brain check`; an agent that also sets a decision to `accepted` is caught by the guard.
- **Small teams only.** The mode is refused when more than two owners in `config.yaml` have no `left` date. A third person means there is a second person to name.
- **The value is `proof`.** A reserved checker keyword, not `role:proof`: a role resolves to a person (`resolveOwner`), and proof is not a person. `proof` is never valid as an owner.
- **Standard and low only, never outward.** An `outward` item (sent, published, spent, deleted) with `checker: proof` is a G1 problem in every mode.
- **Proof stands in for the checker, never for the owner or the closer.** A person still runs `brain close`. Checker mode gives no agent a new power.
- **Proof is a passing Verification section, nothing new.** Two ways to write one: a verifier session that is not the author (`brain step-verify --by <label>`), or the done test's own command run by `brain step-verify --run`, which takes the verdict from the exit code. Run in CI or locally, the section says which.
- **Visible, not quiet.** Agenda item 6 of the weekly review (SPEC-0017) gains a second list, "Closed on proof", and the digest's Closed lines mark such items. No new heading and no second rule for low-risk items.
- **The guard treats every change as an agent's unless shown otherwise.** One signal a CI job can check without secrets: the pull request author's login, as the code host reports it, against `guard.people` read from the base ref, plus no `Co-Authored-By:` trailer on any commit that touches the file. Commit author names, emails and labels are not used: whoever writes the commit sets them.
- **The guard reads; it runs nothing from the head.** The template runs the base branch's own code and reads the head's files as git objects, so a pull request cannot rewrite the guard that judges it.
- **A speed bump, said plainly.** See "Limits".

## Scope

In: one config key for the mode and one for the guard's list of people; one optional field on decisions; the keyword `proof` in G1; proof checks on close and in `brain check`; `step-report` and `step-verify` on a `proof` item, and `step-verify --run`; one more list under agenda item 6 and one mark in the digest; a guard module in the ledger library; `brain guard`; one sample workflow and its README under `examples/guard/`; tests; a paragraph in the guide, `AGENTS.md` and `README.md` once built.

Out: any change to `./ledger/config.yaml`, to `examples/demo/ledger`, or to any `checker` value (the owner does that by hand after DEC-0012); any file under `.github/`; agent identities, signed approvals, a protected branch or any setting on the code host; a gate that an agent can switch; proof for outward work; proof in place of spec approval or of accepting a decision; `closed_by` and `closed_on` fields (SPEC-0017 open question 4); a guard on anything outside the ledger folder; posting a comment, label or status from the workflow beyond its own pass or fail; running any command taken from a record in CI; an MCP tool.

## Checker mode

### What the gates do

| Gate or check | Mode off (today) | Mode on |
|---|---|---|
| `config` | `checker_mode` absent | Problems when the decision is missing, not a decision, not `accepted`, lacks `gate_change: checker_mode`, when more than two owners have no `left` date, or when an owner's handle is `proof`. With any problem the mode counts as off |
| G1, checker known | `proof` is an unknown handle, as now | `proof` is known |
| G1, checker is not the owner | every item that is not `low` | `standard` with `checker: proof` passes; `outward` with `checker: proof` is a problem; a named person is checked as now |
| G5 no orphans | unchanged | `proof` never leaves; skipped |
| `proof` (new check) | nothing | An item with `checker: proof` that is `active`, `blocked` or `done` needs a `done_test`; one that is `done` needs proof on record |
| `brain close` | unchanged | Refuses an item with `checker: proof` and no proof, naming what is missing |

### What counts as proof

Proof holds for a work item when its latest Verification says `pass`, is not older than its latest Step report (for a step, the rule of REQ-164 as it is), and its `Verified by:` text is not empty, not `proof`, and not the owner's handle or the person behind the owner's role (compared trimmed and ignoring case). `checker: proof` means the reserved value only when no listed owner has the handle `proof`; otherwise it names that person, as before. Two kinds:

- **Verifier.** Written by `brain step-verify <id> --verdict pass --by <label>` from a session that did not do the work (SPEC-0011: fresh context, no file-writing tool).
- **Command.** Written by `brain step-verify <id> --run "<command>"`. The command must appear word for word inside backticks in the item's `done_test`. The CLI runs it, takes pass from exit code 0 and fail from anything else, and writes `Verified by: command (ci)` when the environment variable `CI` is `true`, else `command (local)`, with the command, the exit code, the commit when there is one and the last 20 lines of output as evidence. Nobody types the verdict: a typed `--by` that starts with `command (` is refused, so only a command run writes those labels.

A `proof` item that is not a step may take a Verification without a Step report. The done test of started work is what proof is measured against, which is why the guard protects it.

Honest limits: `Verified by:` is a label, not an identity, and a local command run is as trustworthy as the machine it ran on. The mode trades a second person for a record a person can read later, and the weekly review is where they read it.

### Where it shows

- Weekly review, agenda item 6: under the low-risk list and its caveat, a list "Closed on proof, no second person": every work item with `checker: proof`, status `done` and `updated` in the window, with id, title, owner, proof kind, the `Verified by:` text and the Verification date, or `None.`. When the mode is on, one line first: "Checker mode is on (<DEC id>): proof stands in for a second person on standard-risk work."
- Digest, Closed: such an item's line ends with `closed on proof (<Verified by text>)`. In JSON the entry gains `proof: { kind, by, date }`. Adding a key is allowed by REQ-273.

## The guard

### Guarded changes

The guard compares each file under the ledger folder that the head changed since the merge base of the two refs. Each such file is judged against the merge base and, for the `status`, `done-test` and `weaken` rules on a field the head itself changed, against the base ref as it is now too, so a change the base branch made after the head branched off (an item started meanwhile, say) cannot hide one the head made. Front matter is parsed with the ledger's own parser and each changed record outside `proposals/` is checked against the record schema; text is data.

| Rule | A finding when |
|---|---|
| `status` | A record's status at head is `done`, `approved`, `accepted`, `stopped` or `held` and it is new or had another status at base. The last two come from the hard rules in `AGENTS.md` |
| `config` | `config.yaml`, parsed, differs in any key: caps, `default_wip_cap`, owners, roles, `step_max_minutes`, `checker_mode`, `guard`. Comment and spacing changes are not findings |
| `done-test` | A work item had a `done_test` and status `active`, `blocked` or `done` at base, and at head the `done_test` differs, is gone, or the file is gone |
| `weaken` | An existing work item's `checker` becomes `proof`, or its `risk_class` goes down (`outward` to `standard` or `low`, `standard` to `low`). A work item added in the change is compared with a work item removed in it (the one with the same id, else every removed one), so renumbering or moving an item does not hide either |
| `archive` | Any file under `proposals/archive/` is added, changed or removed |
| `unreadable` | A file under the ledger folder at head cannot be parsed, or a record outside `proposals/` does not fit the record schema (a status spelled `Done`, a risk class removed), so the guard cannot tell |

### Who made the change

A finding is a person's only when both are true:

1. `--actor <login>` is given and matches, ignoring case, an entry of `guard.people` in `config.yaml` as it is at the base ref. The head's list is never used, so a change cannot add its own author.
2. No commit in `base..head` that touches the finding's file, or touches a ledger file that is gone at head (so a later plain rename cannot wash it out), has a `Co-authored-by:` line anywhere in its message, in any case, trailer or not.

Otherwise it is treated as an agent's and the guard fails. With no `--actor`, or no `guard.people` at base, every finding fails. That makes the plain command a self-check for an agent before it hands work back.

### Output and exit codes

Text: a first line `Guard <base>..<head> on <ledger>: <n> guarded change(s)`, then one line per finding, `[<rule>] <id> (<file>): <message>; <by a listed person (login)|not shown to be a person's>`, then `Passed.` or `Failed: <n> guarded change(s) not shown to be a person's. A person makes these changes in their own commit.`

`--json`: `{ base, head, ledger, actor?, findings: [{ rule, id?, file, message, from?, to?, coauthored, person }], failed }`.

Exit 0: no finding, or every finding is a person's. Exit 1: at least one finding is not. Exit 2: usage (no `--base`, a ref git does not know, not a git repository).

### Limits

The guard is a speed bump, not a lock.

- It binds only where the code host requires its check on a protected branch and people cannot push around it. Without that, it is a report.
- An agent that runs with a person's own login and writes commits with no trailer looks like that person. Only a separate agent identity fixes that (outline L6, point 2).
- The actor is the pull request's author. Someone else's commits pushed to that branch count as the author's unless they carry a trailer.
- It checks the ledger folder only. It does not protect the guard's own code, the workflow file or the gates' code; code owner review of those paths does.
- It does not notice a deleted record that had no started done test, or an edited Verification section. Open question 6. A deleted work item is only compared with work items added in the same change, for `weaken`.
- Comparing with the base as it is now fails closed: a branch that edits a field the base branch has since changed may be flagged until it is brought up to date with the base.
- Status values and config are compared between two refs, so a change made and undone inside the range is not seen.

## The workflow template

`examples/guard/guard.yml`, in the syntax the repository's own CI uses, and `examples/guard/README.md`. Inactive where it sits.

- Trigger: `pull_request_target`, so the workflow file and the code that runs come from the base branch.
- `permissions: contents: read` and nothing more. No secret is referenced.
- Steps: check out the base ref without keeping credentials, install, build, fetch the pull request's head commit as a git object, then run `node packages/cli/dist/bin.js guard --base <base sha> --head <head sha> --actor "$PR_AUTHOR" --ledger ledger`. The author's login reaches the command through an environment variable, never pasted into the script text. No step checks out, installs or runs anything from the head.
- No step commits, pushes, comments, labels, opens an issue, sends mail or calls a webhook. Its only result is its own pass or fail.

Installing it (README): add `guard: { people: [<logins>] }` to `config.yaml` and merge that first; copy `guard.yml` into `.github/workflows/`; on the code host, protect the main branch, require the check named `Ledger guard`, and require review from a code owner for `.github/workflows/`, the ledger folder's `config.yaml` and the guard's source. The README says in its first paragraph that without the required check and the protected branch the guard only reports.

## What this repository's own ledger does

Nothing changes until the owner accepts DEC-0012. The build of this spec touches no `checker` value and no `config.yaml` in `./ledger` or `examples/demo/ledger`.

After DEC-0012 is accepted and the build is merged, the owner, by hand and in commits of their own:

1. Adds `gate_change: checker_mode` to DEC-0012 (the field does not exist before the build), then `checker_mode: { decision: DEC-0012 }` and `guard: { people: [grahamPatico] }` to `ledger/config.yaml`.
2. Replaces `tbd-checker` with `proof` on the 22 standard-risk items and on WI-0016 (low).
3. Decides WI-0030 (`outward`): proof cannot cover it. It keeps `tbd-checker` until a second person is named or the owner reclassifies it with a reason. So WI-0027's "drops every `tbd-checker`" is met in full only when that is settled (open question 2).
4. Removes the `tbd-checker` owner and the README sentence about it once no record names it.

If the owner rejects DEC-0012, REQ-288 to REQ-294 and REQ-302 are dropped from this spec and the guard (REQ-295 to REQ-301) stands on its own.

## Done test

`pnpm run ci` passes; every REQ below has a passing test named with its id; `node packages/cli/dist/bin.js check` passes on `./ledger` and on `examples/demo/ledger` with neither changed; and two tests run with today fixed at 2026-11-30:

**The guard test** builds a temporary git repository (its own identity, signing off, no global config) with a base commit: owners `ana` and `ben`, `guard: { people: [ana] }`, project WI-0001 active with an approved spec, step WI-0002 active with a `done_test`, a Step report and a passing Verification by `verifier`. Then one branch per row:

| Branch | Change | Run | Expected |
|---|---|---|---|
| agent self-approve | WI-0002 `status: done` | no `--actor` | exit 1, one `status` finding |
| agent done test | WI-0002 `done_test` reworded | no `--actor` | exit 1, one `done-test` finding |
| agent config | ana's `wip_cap` raised; `checker_mode` added | no `--actor` | exit 1, `config` finding naming both keys |
| agent adds itself | `mallory` added to `guard.people`, WI-0002 done | `--actor mallory` | exit 1 (people are read from base) |
| co-authored | WI-0002 done, commit has a `Co-Authored-By:` trailer | `--actor ana` | exit 1, `coauthored: true` |
| harmless agent work | a new Step report on WI-0002, a new `proposed` work item | no `--actor` | exit 0, no finding |
| a person closes | WI-0002 done, plain commit | `--actor ana` | exit 0, one finding marked a person's |

`--json` matches the shape above on each, and an unknown ref exits 2.

**The checker mode test** builds a temporary ledger with one owner `ana`, an accepted DEC-0001 with `gate_change: checker_mode`, `checker_mode: { decision: DEC-0001 }`, and standard-risk task WI-0001 with `checker: proof` and a `done_test` naming `` `node -e "process.exit(0)"` ``. It shows: `brain check` passes; with the decision set to `proposed`, or naming an accepted decision without `gate_change`, or with three owners, `brain check` fails with a `config` problem and a G1 problem on WI-0001; an `outward` item with `checker: proof` fails G1; `brain close WI-0001` is refused with no Verification; `brain step-verify WI-0001 --run` with a command not in the done test is refused; with the right command it writes a passing Verification by `command (local)`; `brain close` then succeeds; and `brain review` lists WI-0001 under "Closed on proof, no second person" while `brain digest` marks it.

WI-0027's own outcome (`./ledger` drops the placeholder) is the owner's step after the decision and is checked by a person, not by CI.

## Requirements

### Checker mode (waits on DEC-0012)

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-288 | `config.yaml` gains two optional keys: `checker_mode`, a strict object with one required key `decision` (a DEC id), and `guard`, a strict object with one key `people` (a list of code host logins). The decision type gains one optional field, `gate_change`, whose only value is `checker_mode`, written after `supersedes` in the field order. Every config and decision valid today stays valid. | packages/ledger (store.ts, schemas.ts) | schema; old fixtures pass; unknown keys inside either object refused |
| REQ-289 | `checkerMode(ledger)` returns whether the mode is on, the decision id and any problems. It is on only when `checker_mode.decision` names a record that is a decision, has status `accepted` and has `gate_change: checker_mode`, at most two owners have no `left` date (`PROOF_MAX_PEOPLE = 2`), and no owner's handle is `proof`. Each failed condition is one `config` problem in `brain check` that names it, and the mode counts as off. No command, flag or environment variable turns the mode on. | packages/ledger (gates.ts) | each condition alone; proposed and superseded decisions refused; an accepted decision without the field refused |
| REQ-290 | `PROOF_CHECKER = 'proof'` is a reserved checker value. With the mode on, G1 treats `checker: proof` as known, accepts it on a `standard` item in place of the checker-is-not-the-owner rule and on a `low` item, and reports it on an `outward` item. With the mode off, `checker: proof` is reported by G1 as an unknown handle, with the words "checker mode is off". `owner: proof` is a G1 problem when the mode is on. G5 skips `proof`. A checker that names a person is checked exactly as today in both modes. | packages/ledger (gates.ts) | on and off; each risk class; a named checker unchanged |
| REQ-291 | `checkerProof(ledger, record)` returns the proof for a work item (`kind` of `verifier` or `command`, `by`, `date`) or the reason there is none, by the rule in "What counts as proof". It reuses `stepProof`; `hasSecondCheck` in `digest.ts` and this function share one helper for "the `Verified by:` text is someone other than the owner". | packages/ledger (steps.ts, digest.ts) | pass, fail, older than the report, owner as verifier, `proof` as verifier, empty label |
| REQ-292 | `reportStep` and `verifyStep` also accept a work item that is not a step when it has `checker: proof` and a `done_test`; for such an item a Verification needs no Step report. `brain step-verify <id> --run "<command>"` (not allowed together with `--verdict` or `--by`) refuses unless the command appears word for word inside backticks in the item's `done_test`, runs it in the current directory, and writes the Verification described under "Command" with output passed through `inertText` and control characters removed. It never changes status. | packages/ledger (project.ts), packages/cli | non-step accepted and refused; command not in the done test refused; exit 0 and exit 1; label by `CI` |
| REQ-293 | With the mode on, `brain check` reports under a new check named `proof`: a work item with `checker: proof` and status `active`, `blocked` or `done` that has no `done_test`, and one with status `done` for which `checkerProof` finds none. `closeRecord` refuses to close a `checker: proof` item without proof and names what is missing. The step rule of REQ-164 is unchanged. Nothing in this spec lets an agent close a record: `AGENTS.md` and the MCP tool list (REQ-030, REQ-033) stand. | packages/ledger (gates.ts, operations.ts) | check problems; close refused then allowed; tool list unchanged |
| REQ-294 | `reviewPage` adds, under agenda item 6 and after the low-risk list and its caveat, the list "Closed on proof, no second person" and, when the mode is on, the mode line, both as described in "Where it shows". The eleven headings and their order (REQ-276) and the low-risk rule (REQ-281) are unchanged. The digest's Closed line and JSON entry carry the proof mark. | packages/ledger (digest.ts), packages/cli | the fixture; headings still eleven; JSON key |

### The guard

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-295 | `guardChange(base, head)` takes two snapshots of a ledger folder (a map of file path to text, including `config.yaml`) and returns the findings of "Guarded changes", ordered by file then rule. It is a pure function: no file, git or network access. `GUARDED_STATUSES` and the started statuses are exported constants; the started set is the one `operations.ts` already uses. Each changed record outside `proposals/` is checked with `validateRecordData`, and a failure is an `unreadable` finding. `guardRange(mergeBase, baseTip, head)` adds the base-tip findings of "Guarded changes". | packages/ledger (new module guard.ts) | one test per rule, a renumbered item, a record that fails the schema, the base tip, plus a comment-only config edit and a body-only record edit giving no finding |
| REQ-296 | `guardVerdict(findings, { actor?, people, coauthoredFiles })` marks each finding `person: true` only when the actor matches an entry of `people` ignoring case and the finding's file is not in `coauthoredFiles`, and returns `failed: true` when any finding is not a person's. With no actor or an empty `people` every finding fails. | packages/ledger (guard.ts) | the truth table |
| REQ-297 | `brain guard --base <ref> [--head <ref>] [--actor <login>] [--json]` builds the two snapshots with `git ls-tree` and `git show` for the ledger folder given by `--ledger`, reads `guard.people` from the base snapshot only, and finds co-authored files from the messages of the commits in `base..head` that touch the ledger folder (any `Co-authored-by:` line, any case). It judges the files the head changed since the merge base against the merge base and against the base ref as it is now (`guardRange`). `--head` defaults to `HEAD`. Git is called with argument lists, never through a shell; a ref that starts with `-` or that `git rev-parse --verify` rejects is a usage error. It prints the text of "Output and exit codes". | packages/cli | the guard test |
| REQ-298 | `brain guard --json` prints the object in "Output and exit codes". Exit codes are 0, 1 and 2 as listed there. Adding a key later is allowed; renaming or removing one is a spec change. | packages/cli | keys, types and the three exit codes |
| REQ-299 | The guard only reads. It writes no file, checks out nothing, runs no command found in a record, a config file or a commit message, and makes no network call. Its source imports no write function of the ledger library. | packages/ledger, packages/cli | every file in the temporary repository and `git status` are the same before and after; source check |
| REQ-300 | The repository gains `examples/guard/guard.yml` and `examples/guard/README.md` as described in "The workflow template". A test reads them: trigger is `pull_request_target` only; `permissions` equals `{ contents: read }`; a step runs `guard` with `--base`, `--head` and `--actor`; the text contains none of `git push`, `git commit`, `secrets.`, `issues:`, `pull-requests:`, `curl`, `mail`; no expression is pasted inside a `run` line; the README has the words "sample to copy", "inactive where it sits", "required check" and "only reports". Nothing is added under `.github/`. | examples/guard | the file test; the `.github/workflows` listing unchanged |
| REQ-301 | The guard test of the done test runs as one vitest file that makes its own git repository in a temporary folder and needs no network, no global git config and no signing key. | packages/cli (test) | the done test |

### Proof and words

| ID | Requirement | Where | Test |
|---|---|---|---|
| REQ-302 | The checker mode test of the done test runs as one test with today fixed. | packages/cli (test) | the done test |
| REQ-303 | The build changes no `checker` value and no `config.yaml` under `./ledger` or `examples/demo/ledger`, sets no record to `approved`, `accepted` or `done`, and does not edit DEC-0012 (the owner adds `gate_change` by hand). `brain guard --base main` on the build branch reports no finding. | ledger, examples/demo/ledger | the guard run on the build branch; `brain check` on both ledgers |
| REQ-304 | Once built, the guide, `AGENTS.md` and `README.md` each gain one short paragraph: what checker mode is and that only an accepted decision turns it on, that a person still closes, what `brain guard` flags, and the limits in the words "a speed bump, not a lock". `AGENTS.md` tells agents to run `brain guard --base <main>` before handing work back and never to edit `checker_mode`, `guard` or a decision's status. Until then no doc describes either as built. | docs/guide, AGENTS.md, README.md | check-docs passes; a test for the wording |

## Notes for the build

- No new runtime dependency. Git is reached with `execFile` from `node:child_process`; nothing else in the packages uses it yet.
- The co-author check reads whole commit messages (`git log --format=%H%x1f%B`) rather than git's trailer parser, which misses a `Co-authored-by:` line followed by another paragraph, and lists each such commit's files with `git diff-tree`.
- `GATE_NAMES` gains one entry, `proof: 'checker proof'`, so `formatIssue` prints the new check.
- `checkerMode` must run before G1 looks at checkers, and G1 must not report the same item twice (unknown handle and not-the-owner).
- `brain new` and `brain step` need no change: `checker` is already a free field checked by G1 after the write.
- The template fetches the head with the pull request's head ref from the base repository. On a private repository that fetch needs the job's read token, so the README says which checkout setting to change and why.

## Open questions for the owner

1. DEC-0012: accept, reject or change the gate change? "Checker mode" is built but stays off until the answer; a rejection drops it as described in "What this repository's own ledger does".
2. WI-0030 is `outward` and proof cannot check it. Name a second person, reclassify it, or accept that `tbd-checker` stays on that one item?
3. Is the limit of two present owners right, and should the placeholder owner `tbd-checker` count toward it while it is still listed?
4. May a command run on a developer's machine count as proof (this spec, labelled `command (local)`), or only a run in CI? Only-CI needs a job that can write the Verification back, which the template avoids.
5. The template uses `pull_request_target` so a pull request cannot change the guard that judges it. Some teams ban that trigger outright. Is that the right default, or should the sample use `pull_request` and say it is weaker?
6. Should the guard also flag a deleted record and an edited or removed Verification section?
7. The guard flags `stopped` and `held` as well as `done`, `approved` and `accepted`, and any change to `config.yaml`, not only caps and the two new keys. Too wide?
8. Any `Co-Authored-By:` trailer marks a commit as not solely a person's, which also catches two people pairing. Acceptable, or should the config list which co-author names are agents?
9. Should `guard.people` default to the handles in `owners` when the key is absent? This spec says no: absent means nobody, so the guard fails closed.
10. Should "proof before done" and the new `proof` check become a numbered gate (SPEC-0011 asks the same about REQ-164)?
