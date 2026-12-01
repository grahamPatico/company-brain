# What 11 simulated companies taught the design

- Ledger: FACT-0004, used by SPEC-0003
- Updated: 2026-11-30
- Grade: worked out. These are simulated companies, not real ones. Treat every number here as a hypothesis to test with design partners, not as a measurement.

## What was run

Eleven fictional companies, each run for five years (20 quarters, or until it closed), on the tools small companies actually use: a bank account, QuickBooks, payroll, Google Drive, Excel, email, chat, CAD and industry tools. Seven grow (a hardware startup, an accounting firm, a restaurant group, a civil engineering firm, a software company, a cleaning company, a pest control company). Four struggle, and two of those close.

A plain program decided who was hired, who left and where the money went. A language model (DeepSeek V4.1 Flash, through OpenRouter, about 2.43 US dollars in total) decided, each quarter, what documents were made, where they were kept, how data moved between tools, what meetings decided and whether anyone wrote it down, what was handed over when someone left, and what went wrong. A second, blind pass marked which problems repeated an earlier problem with the same root cause.

Totals: 216 quarters, 1,223 people, 602 departures, 1,880 documents, 1,051 data flows, 603 meetings, 648 problems.

![Where 1,880 simulated documents went](../images/sim-sankey.png)

## What showed up in almost every company

| Finding | Result |
|---|---|
| Data moved by hand (copy, email attachment, voice or paper) | 76% of 1,051 flows; 37 were real integrations |
| Meeting decisions never written down | 572 of 1,235 decisions (46%) |
| People who left with no handoff | 66% of 602 departures |
| System migrations that left something behind | 65 of 65 |
| Documents kept off-system (personal drive, paper, inbox) | 23% |
| Documents orphaned (owner gone, nobody took them) | 18% |
| Problems that repeated an earlier one | 81% (528 of 648) |

The most common repeat: the cash forecast lives in one person's spreadsheet, while the bank, QuickBooks and payroll each hold part of the truth. It was a top-two repeat in 5 of the 11 companies. In the hardware startup, the parts list (a spreadsheet owned by operations) and the drawing (CAD, owned by engineering) disagreed in 13 of 20 quarters. The team proposed a release check in 11 different quarters. Each time it was written in that quarter's notes and never became a step anyone had to pass.

## The harness test

All 11 companies were run again with a learning harness described to the model: exit handoffs, one decision log, a left-behind list for each migration, and a list of adopted rules for repeat problems, carried from quarter to quarter.

| Measure | Without | With |
|---|---|---|
| Meetings with no notes | 48% | 35% |
| Action items tracked | 5% | 20% |
| Departures with no handoff | 66% | 57% |
| Documents off-system | 23% | 17% |
| Documents orphaned | 18% | 15% |
| Problems that repeated an earlier one | 81.5% | 80.9% |

Habits improved. Repeats did not move. A rule written in a notes document is advice, not a gate (outline section 2), and the simulation shows the cost: the same mistake keeps coming back.

## What this changes in the design

Three changes, each specified in [learning-loop.md](../specs/learning-loop.md):

1. **Count repeats, and do not close a miss on a rule alone.** A miss links the earlier miss it repeats, and it closes only when it names a check that runs where the mistake happens (a gate, a CI job, a test or a form field). `brain repeats` reports the repeat rate and the longest chains, so the weekly review sees whether rules are working.
2. **Own records by role, not by person.** An owner can be a role such as `role:finance-lead`. The role is held by one person in `config.yaml`, so when that person leaves, one line changes and every record follows. This answers open question 4 in the outline.
3. **No orphans.** `config.yaml` records when a person left. A live record owned or checked by someone who has left fails `brain check`, and `brain handoff` moves every live record from one person to another in one step, refusing if it would break a gate.

Not covered yet, and left for later work items: a decision log that meetings must write to, and a left-behind list for migrations.

## Limits

The companies, people and events are invented. A language model's idea of how a company behaves is not evidence of how one does. The repeat judge is also a model. The value of the run is that it was cheap, repeatable and pointed at specific failures to test with real teams.
