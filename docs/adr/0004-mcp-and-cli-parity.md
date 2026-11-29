# 0004. MCP server and CLI over one library, read and propose only for agents

- Status: Accepted
- Date: 2026-11-29
- Decided by: grahamPatico
- Ledger record: DEC-0004

## Context

The design requires that nothing is reachable only through one vendor's plugin, and that every workflow works on two different agents (outline sections 2 and 3, L3). It also requires that agents may read and propose but may never approve, retire or change a gate.

## Options considered

1. A CLI only, which agents call through a shell. Works with any agent that has a shell, but gives no structured tool interface and makes it easy to hand an agent full write access.
2. An MCP server only. Structured, but people and CI need a command line anyway.
3. One library (`@company-brain/ledger`) that holds all logic and gates, with a thin CLI and a thin MCP server over it.

## Decision

Use option 3. Gates and validation live only in the library, so both surfaces enforce the same rules. The CLI (`brain`) is for people and CI. The MCP server, over stdio, exposes `ledger_get`, `ledger_query` and `ledger_propose`. `ledger_propose` only writes new records with status `proposed`, or proposal files under `ledger/proposals/` for existing records. There is no approve, close or gate-changing tool, and adding one requires a new ADR.

## Consequences

Agents cannot finish work through MCP; a person must apply or approve proposals. That is the intent. Both surfaces call the same library functions, so the gates cannot differ between them. The MCP server deliberately exposes fewer operations than the CLI, and no parity test is written yet. Until commits are restricted to the ledger service, an agent with shell and git access can still edit files directly; that bypass is tracked as planned work.
