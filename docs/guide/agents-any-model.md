---
title: Agents on any model
summary: Run the same plan, brief, verify and close loop with any agent tool that reads AGENTS.md, or with any chat model through an API such as OpenRouter. company-brain stores no key and calls no model.
order: 9
last_reviewed: 2026-11-30
status: partly built
tooling: true
cites:
  - FACT-0014
  - FACT-0017
sources:
  - title: "Agent kit spec (SPEC-0011, REQ-175)"
    url: https://github.com/grahamPatico/company-brain/blob/main/docs/specs/agent-kit.md
    checked: 2026-11-30
  - title: "AGENTS.md"
    url: https://agents.md/
    checked: 2026-11-30
  - title: "OpenRouter quickstart"
    url: https://openrouter.ai/docs/quickstart
    checked: 2026-11-30
  - title: "Model Context Protocol specification"
    url: https://modelcontextprotocol.io/specification/2026-07-28
    checked: 2026-11-30
---

## The loop does not need a particular model

Everything a worker needs is in the brief, and everything it learns goes back into the ledger. So the loop in [Finish big projects with agents](finish-big-projects.md) works with any tool or model that can read text and write text.

company-brain stores no API key and makes no model call. Your own tool makes the calls, on the subscription or key you already have.

## With an agent tool that reads AGENTS.md

Many coding agents read `AGENTS.md` at the root of a repository. This repository's `AGENTS.md` tells them to catch up with `brain context` first. For a project step:

1. Run `brain project <project-id>` and pick a step from "Next ready".
2. Start a fresh session and give it the output of `brain brief <step-id>` as the first message, unchanged.
3. When it finishes, it saves its report with `brain step-report <step-id> --file report.md`.
4. Start another fresh session, ideally on a different model, as the verifier. Tell it to run the done test from `brain brief <step-id>` and record `brain step-verify <step-id> --verdict pass` or `fail` with its evidence.
5. A person closes the step with `brain close <step-id>`.

Tools that speak MCP can use the server instead of the shell: `ledger_get`, `ledger_query`, `ledger_propose` and the resource `ledger://context`.

## With a chat model through an API

Any chat model works, including models reached through OpenRouter, which puts many providers behind one API.

1. Write the brief to a file: `brain brief WI-0012 --out brief.md`.
2. Paste the whole file as the first message to the model, in your own chat tool or API client.
3. Paste the reply into `report.md`. It must have the four headings: What changed, Evidence, Done test result and Left over.
4. Save it: `brain step-report WI-0012 --file report.md`.
5. Run the done test yourself, or brief a second model as the verifier, then record `brain step-verify`.

A chat model cannot run commands, so the person runs the done test or a tool that can. Never paste a key, a token or personal data into a brief or a report.

## Picking models

- Use a strong model for planning and orchestration and for the verifier, and a fast one for small steps.
- Prefer a different model, or at least a fresh session, for the verifier than for the worker: agents tend to praise their own work.
- Model names change often. Pin nothing in records; name the model in the Step report's evidence when it matters.

## Not built yet

A `brain run` command that calls a model API itself is out of scope by design (SPEC-0011). It would need key storage, which this project avoids. Hosted and scheduled agent runs are planned for a later, paid plan.
