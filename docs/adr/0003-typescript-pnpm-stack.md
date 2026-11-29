# 0003. TypeScript, Node and pnpm workspaces

- Status: Accepted
- Date: 2026-11-29
- Decided by: grahamPatico
- Ledger record: DEC-0003

## Context

Phase 1 needs a library, a CLI and an MCP server that share one record contract. The official MCP SDK is maintained for TypeScript. Contributors should be able to build and test with one command and no extra toolchain.

## Options considered

1. Python. Good for scripting, and an MCP SDK exists, but sharing schemas with any later web views would need a second language.
2. Go or Rust. Single binaries, but a smaller pool of contributors for this kind of tool and more work for MCP.
3. TypeScript on Node, in a pnpm workspace with three packages.

## Decision

Use option 3: Node 22 or later (CI tests 22 and 24), TypeScript 5 in strict mode, ESM only, pnpm 10 workspaces with the version pinned in `packageManager`, `tsc -b` with project references and no bundler. Runtime dependencies are kept small: `yaml`, `zod`, `commander` and `@modelcontextprotocol/sdk`. Tests use vitest; lint uses eslint 9 flat config with typescript-eslint, with warnings treated as errors; formatting uses prettier.

## Consequences

One language across the library, CLI and server, and a schema defined once in zod. Users need Node installed to run the CLI. Revisit if a single-binary distribution becomes a design-partner request.
