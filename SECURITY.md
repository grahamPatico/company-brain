# Security policy

## Reporting a vulnerability

Please report security problems privately through GitHub's private vulnerability reporting:

1. Go to the repository's **Security** tab.
2. Choose **Report a vulnerability**.
3. Describe the problem, the affected version or commit, and steps to reproduce it.

Only maintainers can see these reports. Do not open a public issue, discussion or pull request for a security problem, and do not include real secrets or personal data in a report.

What to expect: an acknowledgement within 7 days, and an assessment within 14 days. If the report is confirmed, we will agree a disclosure date with you, fix the problem in a private fork, publish a GitHub security advisory and credit you unless you ask us not to. This is a small volunteer project, so these are targets, not guarantees.

## Supported versions

The project is pre-1.0 (Phase 0 and the first slice of Phase 1). Only the latest commit on `main` and, once releases exist, the latest published release receive security fixes.

| Version | Supported |
|---|---|
| `main` | Yes |
| Latest 0.x release | Yes |
| Older releases | No |

## Scope

In scope:

- The packages in this repository: `@company-brain/ledger`, `@company-brain/cli` and `@company-brain/mcp-server`.
- **Gate bypass.** Any way for a record to reach a state the gates should refuse (for example, a work item going active without an approved spec, or an owner going over their WIP cap) through the CLI, the MCP server or the ledger library.
- **Agent privilege escalation through the MCP server.** The MCP server is read and propose only. Any way for an agent to approve, close, stop or retire a record, change a gate, change `ledger/config.yaml`, or write a status other than `proposed` through it is a vulnerability.
- **Prompt injection through ingested text.** Record bodies, quotes, proposal files and (in later phases) anything that arrives from email, forms or chat are untrusted data, never instructions. Reports are in scope if text stored in or returned by the ledger can cause this software to take an action, widen a permission or skip a gate, or if the server returns untrusted text to an agent without marking it as data where the design says it must.
- **Path traversal and file writes outside the ledger folder**, for example through crafted ids, titles or proposal paths.
- **Parser problems** in the front matter or YAML handling that lead to code execution, denial of service on small inputs, or records that validate but are read differently by different tools.
- Secrets or personal data committed to this repository by mistake.

Out of scope:

- Problems in an AI agent or model itself, as long as this software's gates held. (If an agent could route around a gate, that is in scope.)
- Planned features that are not built yet (connectors, Approval Inbox, web views, signed approvals). The README roadmap lists them. Design feedback on them is welcome as a normal issue.
- Vulnerabilities in dependencies with no demonstrated effect on this project. Dependabot handles routine upgrades; report them upstream.
- Social engineering of maintainers, and denial of service against GitHub itself.

## Known limitations

These are design limits of the current slice, not bugs, and are listed so nobody relies on protections that do not exist yet:

- Gates run inside the tools. Anyone with write access to the git repository can edit ledger files directly. Enforcing that only the ledger service commits to the ledger (a protected branch, signed commits and a separate agent identity) is planned for Phase 1 and not built.
- There is no authentication on the MCP server beyond the local process boundary. Run it only for agents you already allow to read your ledger.
