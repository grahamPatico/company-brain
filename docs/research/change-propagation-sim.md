# What happens when a fact changes: 11 simulated companies, with and without company-brain

- Ledger: FACT-0005, evidence for SPEC-0004 (change propagation, gate G6)
- Updated: 2026-11-30
- Grade: worked out. These are simulated companies, not real ones. Treat every number here as a hypothesis to test with design partners, not as a measurement.

## The question

A supplier's lead time gets longer. That one fact is repeated on the store's shipping line, the returns policy, the sales deck, the support macros and the onboarding doc. Who has to be told, what has to change, and how would anyone know it all got done? You can't manage what you can't measure, so this run measures it.

## What was run

The same 11 fictional companies as [company-sim.md](company-sim.md) (hardware, accounting, restaurants, civil engineering, software, cleaning, pest control, a builder and three that struggle), each for 20 quarters. For each company a language model (DeepSeek V4.1 Flash, through OpenRouter) wrote the roles, 20 to 22 surfaces (store pages, policies, decks, docs, macros), the facts each surface repeats, and 32 to 39 changes over five years. The four hardware and construction companies were given a supplier lead time that gets much longer.

Each company then ran twice, on exactly the same facts, changes, departures and staff time:

- **As is.** People get a list of the places the company maintains. Nobody keeps a list of which facts each place repeats, or which are out of date.
- **With company-brain.** Every surface is a SURF record citing its facts. A change is made with `brain change`, which prints who must update what. The weekly review sees `brain check` (G6 in sync lines) and `brain metrics`, recorded each quarter with `brain metrics --record`. Roles are owners, so what a role knows survives a departure.

A plain program holds the truth: fact versions, which surface cites which fact, who knows about a change, and a cap on how many surface updates fit in a quarter (headcount / 4, at least 4). The model only decides who is told, what is updated and how people hand off. Complaints come from a fixed hash over customer-facing surfaces that are out of date, the same in both runs. Total cost about 2.30 US dollars for 44 runs.

![Pages out of date, as is and with company-brain](../images/sim-brain-vs-baseline.png)

## Results (main run, 1,691 surface and change pairs)

| Measure | As is | With company-brain |
|---|---|---|
| Surfaces fixed the same quarter the fact changed | 58.0% | 75.2% |
| Fixed within one quarter | 66.6% | 79.8% |
| Changes some surface never caught up with | 9.5% | 3.7% |
| Average days a surface showed a wrong fact | 166 | 83 |
| Surface quarters out of date | 1,745 | 989 |
| Customer-facing surface quarters out of date | 1,145 | 584 |
| Customer complaints about wrong information | 577 | 274 |
| Updates spent on a surface that was already correct | 256 | 27 |
| Updates by someone who had not been told of the change | 236 | 0 |
| Surfaces out of date at the end | 68 | 36 |

Every company improved on days wrong and complaints. The biggest gains were where the change list was the bottleneck (the pest control company: 267 to 76 days; the restaurant group: 122 to 31). The smallest were where staff time was (the builder: 315 to 182 days, and still 15% of changes never fully caught up).

**Half the staff time** (cap headcount / 8, at least 2): the gap narrows but holds. Days wrong 316 to 240, complaints 854 to 619, never caught up 21.2% to 12.5%. When people cannot do the work, knowing exactly what is stale helps less. company-brain makes the backlog visible; it does not make it smaller.

**The lead time story.** In the restaurant group, catering lead time changed three times; with company-brain all three surfaces were fixed in the same quarter every time, against a lag of up to six quarters as is. In the hardware startup the two shipping surfaces lagged equally in both runs early on, because the work did not fit in the quarter, not because nobody knew.

## Is the CLI telling the truth?

Every quarter, the brain run compared the number of out-of-sync surfaces `brain check` reported with the engine's own count. They matched in all 440 company quarters (220 per capacity setting), with no other gate problems.

## Is the ledger usable?

After five years, a model was given only what `brain timeline`, `brain impact` (for the two most changed facts) and `brain metrics --history` print, and asked five questions a new hire would ask: how many times did this fact change, which surfaces citing it are still out of date, how many surfaces are out of sync in total, which surfaces repeat this fact. Graded against the engine: **55 of 55 correct** across the 11 companies, from 145 to 208 timeline lines each.

## What this changes in the design

- G6 and `brain change` are worth having: the effect comes from the notify list and the weekly stale list, not from more effort.
- `brain metrics --record` belongs in the weekly review: the history is what made the trend visible and answerable.
- Open: staff time, not knowledge, is the limit once the list exists. A next step to test is ordering the stale list by customer exposure, so a short week fixes the store page before the internal doc.

## Limits

Simulated companies and a simulated workforce. The model may follow a printed list more faithfully than people do. Complaints are a fixed function of stale customer-facing surfaces, not observed behavior. The code is in the session's `company-sim` folder (`brainsim.py`, `analyze_brain.py`, `usability.py`) and is not part of this repository.
