---
title: Tooling matrix
summary: Each third-party AI tool and specification this project depends on or documents, with the version or date pinned, the format used, where it is used, its FACT record and when it was checked.
order: 11
last_reviewed: 2026-11-30
status: built
tooling: true
cites:
  - FACT-0010
  - FACT-0011
  - FACT-0012
  - FACT-0013
  - FACT-0014
  - FACT-0015
  - FACT-0016
  - FACT-0017
sources:
  - title: "Claude Code plugins reference"
    url: https://code.claude.com/docs/en/plugins-reference
    checked: 2026-11-30
  - title: "Claude Code: create a plugin marketplace"
    url: https://code.claude.com/docs/en/plugin-marketplaces
    checked: 2026-11-30
  - title: "Claude Code subagents"
    url: https://code.claude.com/docs/en/sub-agents
    checked: 2026-11-30
  - title: "Agent Skills specification"
    url: https://agentskills.io/specification
    checked: 2026-11-30
  - title: "AGENTS.md"
    url: https://agents.md/
    checked: 2026-11-30
  - title: "MCP specification 2026-07-28, key changes"
    url: https://modelcontextprotocol.io/specification/2026-07-28/changelog
    checked: 2026-11-30
  - title: "OpenRouter quickstart"
    url: https://openrouter.ai/docs/quickstart
    checked: 2026-11-30
---

AI tooling changes monthly. This is the one page that must change when it does. Each row repeats a FACT record in `ledger/facts/`, and this page is a surface that cites them, so `brain change` on any of those facts flags this page (gate G6) until a person updates and verifies it.

## The matrix

| Tool or specification | Version or date pinned | Format or interface used | Where this repository uses it | Fact | Checked |
|---|---|---|---|---|---|
| Claude Code plugins | Docs read 2026-11-30 | `.claude-plugin/plugin.json`; `skills/`, `agents/`, `.mcp.json` at the plugin root | `plugins/company-brain/` | FACT-0010 | 2026-11-30 |
| Claude Code plugin marketplaces | Docs read 2026-11-30 | `.claude-plugin/marketplace.json` with `name`, `owner`, `plugins`; install as `plugin@marketplace` | `.claude-plugin/marketplace.json` | FACT-0011 | 2026-11-30 |
| Claude Code subagents | Docs read 2026-11-30 | Markdown with `name` and `description` front matter; nesting up to three layers by default | `plugins/company-brain/agents/` | FACT-0012 | 2026-11-30 |
| Agent Skills | Specification page read 2026-11-30 (no version number) | `SKILL.md` with `name` (at most 64 characters) and `description` (at most 1,024) | `plugins/company-brain/skills/` | FACT-0013 | 2026-11-30 |
| AGENTS.md | Page read 2026-11-30 (no version number) | Plain Markdown at the repository root, nearest file wins | `AGENTS.md` | FACT-0014 | 2026-11-30 |
| Model Context Protocol | MCP 2026-07-28 (current revision) | JSON-RPC; HTTP plus SSE transport, Roots, Sampling and Logging deprecated | Documented in the guides | FACT-0015 | 2026-11-30 |
| MCP TypeScript SDK | `@modelcontextprotocol/sdk` 1.32.2, protocol up to 2025-11-25 | stdio transport | `packages/mcp-server/` | FACT-0016 | 2026-11-30 |
| OpenRouter | Quickstart read 2026-11-30 | `https://openrouter.ai/api/v1` with a Bearer key, OpenAI SDK compatible | Named in [Agents on any model](agents-any-model.md) only; no call in code | FACT-0017 | 2026-11-30 |

## What the matrix shows today

- **The server is one protocol revision behind.** The pinned SDK speaks MCP versions up to 2025-11-25, and the current revision is 2026-07-28 (FACT-0015, FACT-0016). The server uses stdio, which is not deprecated. On 2026-11-30, 1.32.2 was also the newest SDK release on npm, so there is nothing to move to yet. The monthly routine WI-0022 checks for a newer release each month.
- **Subagents can nest, to a limit.** A subagent can start its own subagents up to three layers by default (FACT-0012). The plugin's prompts still run the loop from the main session, where starting a worker and a verifier always works. See [The Claude Code plugin](claude-code-plugin.md).
- **No row is a dependency on a paid service.** company-brain stores no key and calls no model. OpenRouter is documented as one option a person may use with their own key.

## Keeping it current

A routine work item, "Review AI tooling pages" (`WI-0022`, every month), owns this page. Its body is the checklist: open each source above, compare it with its FACT, run `brain change` where a fact moved, update the guides G6 flags, set `last_reviewed`, run `node scripts/check-docs.mjs --strict`, and complete the routine. An agent may do the reading and propose the changes; a person accepts them and completes the routine.

To add a row: write the FACT record first (source URL, `source_date`, grade), add the row here, add the id to this page's `cites` and to its SURF record, then run the check.
