# Sample schedule: the daily digest

`digest.yml` is a sample to copy. It is inactive where it sits: the code host only runs workflow files under `.github/workflows`, and this repository adds nothing there.

What it does: on a weekday schedule, or when started by hand, it checks out the repository, installs, builds, runs `brain digest` on `./ledger`, prints the output and keeps it as a run artifact.

What it does not do: it has `contents: read` permission and nothing more. It commits nothing, opens or comments on nothing, sends nothing anywhere and uses no stored credentials. It does not run `brain review`, because that writes a record and would need write access; a person runs `brain review` and holds the review.

To use it, copy `digest.yml` into `.github/workflows/` in your own repository and change the schedule and the ledger path if yours differ. The spec is [SPEC-0017](../../docs/specs/review-digest.md), still a draft.
