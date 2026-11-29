# The Company Brain: one ledger, one tracker, every agent

A company brain is not a smarter chatbot sitting on top of your tools. It is a plain-text ledger with full version history that gives every fact, goal, spec, ticket and decision exactly one home, wrapped in an outer harness that every agent and every connector must pass through. Tools feed it through open connectors, and they are never the truth. Gates enforce the rules from outside the agent, by mechanism rather than by convention (section 3, L6): one owner, spec first, a stated cap on work in progress, a time budget and an exit agreed in advance, done checked by someone or something other than the person who did the work, and a named person's OK before anything is sent, published, spent or deleted. Boards, docs, the daily digest and the weekly review are all views of that one record, so they cannot disagree.

Article one, "Motion is not progress", argued that AI agents made teams busier, not further. It called the system the factory as a working name; this outline calls it the company brain. Article two, "Rhythm beats heroics", argued for owners, limits and exits, and found that the same three things kept turning up in the cases it examined: a rhythm, a limit and an exit agreed in advance. This outline turns both ideas into a plan for software that a team of two to four people aims to build in one quarter, in four timeboxed phases, measured by what closed and never by how much moved. By the articles' own grading, the combined system is untested, so the build plan is also the experiment.

## 1. The problem

Article one names five problems that came back after two reorganizations and two retired trackers. AI agents made each of them worse, because agents produce motion at almost no cost.

1. **The same data lives in more than one place, and the copies drift apart.** Agents copy facts into drafts, tickets and summaries faster than anyone can reconcile them. Google once had 7 to 10 documents, depending on how you counted them, on setting up one production system, and only a few of them seemed to be maintained (their own account, Software Engineering at Google).
2. **Nobody is sure which page is current.** When Google retired its internal wiki, around 90% of its documents had no views or updates in the previous few months (their own count).
3. **Projects get started and quietly left undone.** In the example from article one, one code repository held 68 leftover agent workspaces, 67 of them for work that had already shipped. Nobody could tell at a glance what was finished and what was abandoned.
4. **Work is loosely scoped, so it grows or wanders.** An agent will happily do more than was asked, and nothing stops it.
5. **It feels like progress when it is not.** In METR's 2025 study, experienced developers using AI tools took 19% longer and believed they had been about 20% faster. The tools have improved since, and METR says its newer data is harder to interpret. The lasting lesson is the gap between feeling fast and being fast. In usage data from Faros AI, teams with heavy AI use merged 98% more code changes, review time rose 91%, and company-level delivery did not measurably improve. That is measured, by a vendor, and it is a correlation.

**Diagnosis.** The habits that agent teams report working (their own accounts: state outside the agent, a short map over deep sources, one fact in one home, spec first, checks the agent cannot game, every miss becomes a rule) are usually kept as conventions, and conventions decay. In the Indian textile plant trial, about half of the adopted practices were gone nine years later, mostly where the plant manager had changed (article two). So this project bets on putting the rules in software, as what Amazon calls a mechanism: a tool, a rule that makes people use it, and a scheduled inspection (Amazon's own documentation). Ontario's checklist mandate is the warning that enforcement without evidence can change nothing, which is why every gate asks for evidence.

**What this is not.** It is not another agent, not another blank-canvas workspace and not an enterprise suite. Rent the intelligence and own the context.

## 2. Principles

Each of article two's seven rules becomes a design rule with a feature that enforces it. The evidence grades come from article two: **tested** (randomized trial or controlled experiment), **measured** (real data or official audit, no control group), **own account** (a company or person describing itself), **worked out** (arithmetic, not data). Nobody has tested the seven rules together. The product shows each rule's grade in its help text, so teams know which rules are strong and which are bets.

| # | Article two rule | Design rule | Enforcing feature | Evidence grade |
|---|---|---|---|---|
| 1 | One name next to every outcome, with authority | Every Goal, Work Item, Agent and Connector has exactly one named human owner, and a checker who is not the owner (any second person, a customer or a written test, per article two) | Owner gate; required checker field; no self sign-off | Measured (HealthCare.gov inspector general audit). Tested, but only on replies to an emailed favor (Blair, Thompson and Wuensch, 2005). The no-self-sign-off safeguard is the author's own addition and untested |
| 2 | Purpose on one page before work starts | No dispatch without a linked Spec that has a task plus an "in order to" intent. Three lines is allowed. Zero is not | Spec-first gate; one home per topic; freshness date on every doc | Own account (Marine Corps Warfighting doctrine; Google's wiki count). Nobody has measured whether a written purpose improves results |
| 3 | Ration work, do not rank it | Work in progress is capped as a stated number per person, per agent and per queue. Priority is a quantity that has to add up to capacity, not a label | WIP gate that refuses the next start; Allotment View of promised work against capacity | Own account (the Bureau of the Budget's 1946 history, The United States at War, on the 1942 priority crisis). Worked out (single-queue textbook model: about 3 items waiting at 80% planned load, 8 at 90%, 18 at 95%; not measured) |
| 4 | Fix the time, flex the scope, agree the exit first | Every Project has a time budget, a review date and a written exit before its first task starts. Scope can shrink, never grow | Exit clock; scope lock that only shrinks | Measured (Flyvbjerg and others, 4,677 IT projects: the typical project landed on budget, about one in nine cost more than double, the worst about 280 times its estimate). Tested, but on training founders to test their ideas, not on a written exit (Camuffo and others, 2020, 116 startups; a larger repeat with 759 firms found trained founders dropped more ideas and changed plan once, not over and over). The exit itself is untested and rests on companies' own accounts |
| 5 | Done means it worked end to end | The done test is written before work starts. Done means the whole path passed, a real user did the real job, and someone other than the owner checked it | Done-means-done gate that asks for evidence | Measured, sample of two (Boeing and SpaceX under one set of NASA requirements; no official report credits either company's way of organizing) |
| 6 | One weekly review on a fixed agenda | The review is its own record, with an owner, a named successor and a fixed agenda, generated from the ledger | Generated weekly review page; a skipped review shows up in the next digest | Tested, but on a bundle of 38 practices in 20 plants, not a weekly review alone (Bloom and others, 2013). Own account (Jobs on Apple's Monday review: "80% is the same as it was the last week") |
| 7 | Put customers on the calendar | Every inquiry gets an owner and a clock when it arrives. Founders get a conversation quota. Stock and production molds wait behind a demand gate | Inquiry clock; quota tracker; channel-pause helper; demand gate behind human OK | Measured (2011 HBR audit of 2,241 US companies: 37% answered a web inquiry within an hour, 23% never; it shows companies are slow, not that speed pays). Tested, for ad measurement only (eBay, 2015). Own account (Pebble's unsold stock). The quota rests on one founder's memory |

Cross-cutting design rules from article one and the agent-era evidence:

- **State lives outside the agent**, in files and a ledger, never in a chat.
- **Short map, deep sources.** Each area gets a short generated index (OpenAI's team used an instruction file of about 100 lines as a map to deeper sources; their own account, single case).
- **One fact, one home.** Everything else points to it.
- **Gates ask for evidence, not check marks.** Ontario made a surgical checklist compulsory in 101 hospitals, and a before-and-after comparison found no significant change in deaths or complications (measured). One reading is that a box can be checked without the work being done.
- **A gate the agent can route around is advice, not a gate.** Enforcement is by identity and permissions (section 3, L6), not by instructions to the agent.
- **Many readers, one writer.** Helper agents research, check and review. One agent or one person owns each change.
- **People own intent and approval. Agents own execution.**
- **A verified human yes is the scarce resource.** Cap agent work by what named people or trusted checks can verify, not by what agents can produce (article two's reading of the Faros data).
- **Add habits before layers.** Five people have 10 possible two-way conversations, fifty have 1,225 (Brooks, worked out).
- **Every workflow must pass on two different agents.** Pass means: on the workflow's fixture set, both agents produce outputs that pass the same automated checks and the same hidden checks, reach the same gate outcomes, and stay within the same budget. Identical text is not required. The conformance suite lives in the repository, and the swap test runs it on every change to a workflow or adapter, with its own monthly spend cap in the spec. If a workflow only works on one agent, that is a bug.
- **Inbound text is data, never instructions.** Anything that arrives from email, forms or chat is marked untrusted from the moment it enters.
- **Every miss becomes a rule:** run, review, rule.

## 3. Architecture

Nine layers under article one's five bands: Connect (L1 Connect, L2 Ingest), Know (L3 Ledger, L4 Work and rhythm, L5 Docs), Check (L6), Make (L7), See (L8), with L9 Improve running alongside all of them. Fixed interfaces C1 to C8 sit between them. Department lenses (marketing, sales, support, compliance, engineering) sit across the top and read the same records.

**L1. Connect: sources and connectors**
- Job: bring outside signals in. Never hold the truth.
- Key objects: Connector, Source, Source Event.
- Components: Connector Registry (one entry per tool: owner; transport (MCP server, vendor API or webhook); sync mode (poll every N minutes, or webhook); cursor (last item fetched, so a restart resumes without gaps or duplicates); scopes granted; credential reference (a pointer into the OS keychain or a secrets manager; secrets are never in the ledger or git); rate-limit budget; last successful sync; consecutive failures; health (green, amber after one missed sync, red after three); removal date if no record has cited its output in 30 days). A connector ships with a recorded fixture of real-shaped events and a replay test that proves idempotency: replaying the fixture twice creates no duplicate records.
- Interfaces: C1 Source Event out to Ingest. Any write back to an outside tool is an Action that must pass the Human OK gate (C8).
- Rules: read-in first, at most three connectors before Phase 3, least access by default. Scopes are ledger records, so a scope change is reviewed like any other change. A broken sync is a miss and appears in the digest, because a silent connector makes clocks lie. MCP servers expose tools on request; they are not change feeds, so read-in needs a poller or a webhook receiver, which the registry entry names.
- Standards: MCP for tools and data, AGENTS.md for project instructions (both moved to the Linux Foundation in December 2025), plain files, git and a command line. These protocols move messages and tools around. They say little yet about budgets, approvals or what counts as done, and layers L6 and L7 fill that gap.

**L2. Ingest: normalize, deduplicate, stamp provenance**
- Job: turn raw events into proposed ledger changes. It never commits.
- Key objects: Source Event, Proposed Change, Conflict.
- Components: Ingest Pipeline (receive, normalize, deduplicate by source id and content hash, then classify each event as inquiry, fact change, decision, reply on an existing ticket, or noise, by rules first (sender domain, form id, a thread id matching an open Work Item's source_ids) and a small model only for the remainder. Every classification records which rule or model made it. Noise is kept as a Source Event for 14 days and counted in the digest, so a misclassified inquiry can be recovered); Fact Proposer (plain code for anything fixed, such as orders and calendar invites; a small model only where judgment is needed, always returning the exact quote and source pointer); Conflict Detector (a candidate fact that disagrees with the ledger opens a Conflict task for the Fact's owner and never overwrites).
- Interfaces: C1 in; C2 Proposed Change out to the Ledger Service.
- Rules: every Source body and quote is marked untrusted. Ingest content can never grant scopes, change a gate or create an Approval. An event from an identity not listed on any Owner record creates an Inquiry owned by the queue owner, never a new Owner.

**L3. Know: the ledger (the brain)**
- Job: the single source of truth.
- Key objects: Goal; Project, Task and Ticket (kinds of one Work Item record); Spec, Fact, Decision, Document, Run, Review, Miss; registry records (Owner, Agent, Connector); plus pack records (Inquiry, Campaign, Incident, Control).
- Storage: one Markdown file per durable record (Goal, Work Item, Spec, Fact, Decision, Review, Document, Miss), with a short block of labeled fields at the top of each record (a YAML header), in one git repository. Ids are assigned by the Ledger Service as a type prefix plus a number (FACT-0142). High-volume records (Run, Source Event, Audit entry) are append-only JSONL files, one per day, committed in a daily batch. A local SQLite index is rebuilt from the repository on every commit and serves C3, C4 and C7 queries; it is a cache, never the truth, and can be deleted and rebuilt at any time. Full history comes from git; the audit trail is git history plus the Run and Audit files, on a branch where force-push is disabled.
- Components: Ledger Service (get, query, propose, approve, link, retire; the only committer), exposed through one command-line tool and one MCP server with the same operations, so nothing is reachable only through one vendor's plugin. Agents may read and may propose (C2, status pending), and may never approve, retire or change a gate. Short Map Generator (a short index per area pointing agents to exactly the records they need).
- Interfaces: C2 in (the only path for changing a record); C6 in (appends Run records only); C3, C4 and C7 served, read only.

**L4. Work and rhythm: the ticket graph**
- Job: one tracker for all work, with caps and clocks. The ticket graph is a derived view built from Work Item records in the ledger and the SQLite index. L4 holds no records of its own, and its components write only through C2.
- Key objects: Work Item, Queue, Allotment.
- Graph edges: moves_goal, implements_spec, cites_fact, blocked_by, duplicates, checked_by.
- Components: WIP Governor (stated caps per person, per agent and per queue; refuses the next start and names what must close first); Allotment View (promised work against capacity, including human review capacity); Stall Detector (no movement in seven days goes to the digest); Exit Clock (time budget, review date and exit on every Project); Rhythm Scheduler (runs the daily digest, the weekly review, project review dates and the quarterly allotment on a hosted schedule, for example a CI cron job, so a closed laptop is not a missed digest and nobody has to remember to run them).
- Interfaces: C3 Work Query for the router and views.
- Rules: blocked work cannot be dispatched. Stopping a project on purpose at its exit counts as a closed outcome. Leaving it to rot is a miss.

**L5. Docs: the maintenance loop**
- Job: keep every document current or visibly stale.
- Key objects: Document, Fact, Spec, Decision.
- Components: Doc Renderer (renders product sheets, support answers, release notes and onboarding pages from Facts and Specs into files in the repository; every number cites a Fact id); Freshness Sweeper (owner and freshness date on every hand-written doc; freshness_due defaults to 90 days for hand-written docs and 30 days for any doc quoting a price or a setting, and the owner can set it shorter, never blank; past due opens a confirm, update or retire task); Duplicate Finder (Phase 3: title and heading similarity first, then embedding similarity above a threshold set in the spec; each candidate pair opens a merge task; the false-positive rate is reported in the review, and the finder is retired if over half its tasks are closed as not duplicates); Change Propagator (when a Fact changes, it lists every rendered doc that cites the Fact id, plus every hand-written doc and registered public page whose text contains the Fact's old value, found by exact and normalized string match; it opens one task per owner; false matches are closed with one action and logged).
- Interfaces: C4 Render Request.
- Rules: change the single source first, announce second. Every doc carries a visible status (draft, accepted, superseded, retired). Publishing a rendered file to a public site is an Action behind Human OK.

**L6. Check: governance**
- Job: enforce the rules outside the agent. Enforcement is mechanical, not conventional: (1) the ledger's main branch is protected, only the Ledger Service's own identity may push to it, and a server-side check rejects any commit not produced by the Ledger Service; (2) agents run under a separate agent identity (their own OS user or container, their own git key, read-only tokens) and never see the user's credentials; (3) every write-capable credential for outside tools (send, publish, spend, delete) is held only by the harness and used only after an Approval; (4) a human approval is a signed action from a human-only factor (a signed commit with a key the agent cannot read, or an authenticated approval page), so an agent cannot approve its own work. Until (1) to (4) exist, a gate is advice, not a gate.
- Key objects: Gate, Approval, Action, Permission, Audit entry.
- Components: Gate Engine (eight gates, listed in section 5.5); Permission Model (roles of owner, checker, approver and viewer, plus per-agent scopes, all stored as ledger records); Risk Classes (set per Work Item at triage: low, meaning internal and reversible, where a hidden automated check plus the owner may close it; standard, where a second named person checks; outward, meaning anything sent, published, spent or deleted, where a second named person checks and a named approver signs the Action. The class is shown on every item, and the weekly review lists every low-class item closed without a second person, so the class cannot quietly drift down); Approval Inbox (every pending Human OK, Conflict and scope stop in one queue, with evidence attached, its own cap and its own clock; when the inbox is at its cap, the Router dispatches no new agent jobs that will need a human check, and the digest leads with the inbox size; an item past its clock escalates to the approver's successor); Audit Log (append only, built from git history plus Run records; no agent can turn it off).
- Interfaces: C8 Gate Check.

**L7. Make: the agent harness (the outer, company harness)**
- Job: hand work to any agent under one contract, and stay stable while agents change. In published comparisons, the same model has landed more than ten points apart on one benchmark depending on the harness (article one).
- Key objects: Agent, Skill, Job, Run, Workspace.
- Components: Context Packer (the Spec, the Facts and the rules that apply, nothing else; untrusted Source text is passed as quoted data, never as instructions, and a job whose context contains untrusted content runs with no write tools and no outside-action tools; in one Anthropic example, loading tools on demand cut a task from 150,000 tokens to 2,000, and independent tests found smaller but still large savings, roughly 50 to 80 percent); Router (small models for lookups, triage and summaries, large models for planning and judgment, plain code for any step that never changes); Workspace Manager (one workspace per job: a git worktree on its own branch for code jobs, a scratch directory for others, both under one parent folder; created at dispatch, deleted at close, stop or budget hit. An orphan is any workspace whose job is not active; a nightly sweep deletes orphans older than 24 hours and counts them in the digest. This is the direct fix for the 68 leftovers); Loop Runner (agent loop in minutes, work loop in hours or days, company loop weekly, each with a goal, an exit condition, a check and a budget with a hard stop); Subagent Broker (helpers return short summaries; Anthropic reports multi-agent systems use about 15 times the tokens of a normal chat, so spawning needs a reason and a budget); Agent Registry (owner, access list, cap, budget and replay record per agent; no owner, no jobs); Agent Adapters (one thin adapter per agent that keeps no state of its own, replaceable in an afternoon; an adapter that cannot report cost fails conformance and cannot take jobs).
- Interfaces: C5 Job Contract to any agent; C6 Run Record back to the ledger.
- Cost discipline: keep the fixed part of every prompt first so it can be cached (on Claude, cached input costs about a tenth of fresh input), batch work that can wait, and use short sessions with progress notes.

**L8. See: surfaces for people**
- Job: let anyone understand where a project stands in 30 seconds without asking an agent.
- Components: Today screen; Board; Calendar; Daily Digest; Weekly Review page; Approval Inbox; Ask-and-Assign front door (chat and command line over the ledger); Department Lenses.
- Interfaces: C7 View Query (read only). Edits go back as C2 Proposed Changes.

**L9. Improve: evaluation and rule changes**
- Job: make the system better each week, with a human yes on every change.
- Key objects: Miss, Rule, Replay case.
- Components: Miss Log; Retro Workflow (weekly, an agent reads the Miss Log and proposes rule changes as reviewable diffs, including removing gates that never catch anything); Replay Tests (past cases are replayed before a workflow's instructions change); Hidden Checks (final checks kept in a separate repository that agent identities cannot read, written by the checker, not the owner, and run by the Gate Engine at done means done; agents game tests they can see, per StrongDM's own account, with critics including a Stanford Law analysis); Swap Test (every workflow runs on two agents in the automated test run on every change, known as CI, using the pass definition in section 2).

**Interfaces between layers**
- C1 Source Event: connector to Ingest. Fields: source, source_id, source_url, kind, actor, timestamp, quote, content_hash. Bodies are never committed to git. The ledger stores source_url, a content_hash and the exact quote a Fact needs (at most a sentence). Full bodies, when kept at all, go in a separate store with a stated retention period and a delete operation, so a deletion request can be honored. A connector cannot go live until its Source records pass a check that no body text exceeds the quote limit.
- C2 Proposed Change: Ingest, agents and people to the Ledger Service. Fields: change_id, target_record, base_version (the record's commit hash when the proposer read it), op (create, update, link, retire), payload (a field-level patch, not a whole-file replace), provenance, requested_by, required_approver, status (pending, approved, rejected, stale). The Ledger Service is the only committer. It applies changes one at a time; if base_version is no longer current and the patch touches a changed field, the change goes stale and returns to the proposer instead of merging. The only path for changing a record. Run records arrive append only through C6.
- C3 Work Query: router and views to the work graph (for example: ready to dispatch, stalled over 7 days, closed this week).
- C4 Render Request: Doc Renderer to the ledger. Fields: template, record_ids, audience, format. Returns a document with every claim linked to a Fact.
- C5 Job Contract: harness to any agent. In: objective, spec link, context pointers (untrusted content marked), allowed tools, budget (max_wall_clock_minutes and max_cost_usd, both required), exit condition, answer format, owner, checker. Out: summary, proposed changes, evidence, cost. Wall clock is enforced by the Loop Runner killing the agent process and deleting its workspace. Cost is enforced by routing model calls through a metering proxy where the adapter allows it; where it does not, the adapter must report usage after each step and the Loop Runner stops at the next step past budget.
- C6 Run Record: harness to ledger, for every job, pass or fail.
- C7 View Query: people to the ledger, read only.
- C8 Gate Check: harness to governance. Fields: action, actor, record_ids, evidence. Returns allow, deny with reason, or wait for a named approver.

## 4. Core objects

All durable records are plain-text files with a YAML header and a Markdown body; high-volume records are append-only JSONL (section 3, L3). The required fields are listed below. If a required field is empty, the work cannot start.

- **Source**: id, kind (email, chat, code host, calendar, store, CRM, support inbox, form), connector_id, url, fetched_at, content_hash, quote, trust (always untrusted for inbound content). A pointer to where something came from. Never the truth itself.
- **Document**: id, title, owner, status (draft, accepted, superseded, retired), freshness_due, home (the one path where it lives), cites (Fact ids), generated (yes or no), last_reviewed.
- **Fact (Claim)**: id, statement or value, owner, source_ids, quote, date, evidence_grade (tested, measured, own account, worked out, unverified), extracted_by (code, a named person, or which model and Run), freshness_due, used_by (back links), supersedes. Rule: a Fact extracted by a model starts with evidence_grade "unverified" until its owner confirms the quote against the source. An unverified Fact may be cited internally with its grade shown, and can never be cited in a public claim. A Fact with no grade cannot be cited at all.
- **Work Item**: one record type for all work. Fields: id, kind (project, task, inquiry, bug, request, incident, agent_job), owner, checker, risk_class (low, standard, outward), clock_started, response_due, spec_id, goal_id, queue, wip_slot, next_action, due, budget, exit_condition, blocked_by, done_test, status, source_ids. Status and transitions:
  - proposed to ready (gates: one owner, spec first);
  - ready to active (gates: WIP cap, budget and exit present);
  - active to in_review (gates: scope lock, fact check);
  - in_review to closed (gate: done means done);
  - any open status to blocked (requires blocked_by), then back to ready;
  - any open status to stopped (requires a reason and a Decision id).
  Projects add time_budget, review_date and exit_condition, written before the first child task goes active.
- **Action**: id, kind (send, publish, spend, delete), parent work item, target (connector and destination), payload reference, approver, signed approval, status. Outside actions need Human OK whatever the parent item's status.
- **Owner**: id, name, role, identities (email addresses, chat ids, code-host logins, calendar ids), wip_cap, review_capacity_per_day, successor_for (reviews and practices), approval_scopes, signing key fingerprint (for approvals). Always a person, never a team.
- **Agent**: id, adapter (which product), owner, agent identity (its own OS user or container and git key), allowed_jobs, access_list (least access), wip_cap, budget, model_slots (lead, helper, checker), replay_pass_record, status. Rule: no owner or no passes means no jobs.
- **Skill / Connector**: id, kind (skill or connector), owner, purpose, transport, scopes, sync_schedule or trigger, cursor, credential reference, budget, test_fixture, health, removal_date, write_mode (read only, or write behind Human OK).
- **Decision**: id, title, context, options_rejected, decision, decided_by, date, status (proposed, accepted, superseded), consequences, revisit_date. A reversed decision is kept and marked superseded, never deleted.
- **Review**: id, kind (weekly, project review date, allotment), owner, successor, agenda_template, held_at, attendees, inputs (generated queries), decisions (Decision ids), misses (Miss ids), rule_changes.
- Supporting records: **Goal** (statement, owner, metric of done, review date), **Spec** (task plus "in order to" intent, scope in and out, done tests, owner, date), **Run** (job, agent, model, inputs, outputs, checks passed and failed, cost, duration, exit reason), **Miss** (what went wrong, record links, proposed rule).

## 5. The five capabilities

**5.1 Brain (knowledge)**
- What it does: holds every fact, goal, spec and decision once, with provenance and an evidence grade, and answers questions only from the ledger.
- How it works: all writes arrive as C2 Proposed Changes from people, agents or Ingest, and the record's owner or a gate approves them. The Short Map routes each agent to exactly the records it needs. "Ask the brain" answers cite the record ids they used. If the ledger has no record of it, the answer says so. A fact that is not in the ledger is not true yet. Phase 1 and 2 answers come from the SQLite index, full-text search and the Short Map. Vector search is added only if a logged Miss shows an answer was missed that full-text search could not find.
- Done looks like: a new teammate can find any price, setting or claim in one place with its owner, source and date. A conflicting copy opens a Conflict task instead of silently winning. Both agent adapters read the same ledger through the CLI and the MCP server.

**5.2 Tickets (work)**
- What it does: one tracker for all work. Tickets, tasks, inquiries, incidents, projects and agent jobs are all Work Items in the ledger, with one owner and a clock.
- How it works: connectors create Work Items with a proposed owner and a running clock, and unowned items are the first line of the digest. A triage workflow proposes owner, spec link, risk class and size as a quantity against the cap, never as a priority label. The WIP Governor refuses starts over the cap. Agent work counts against the agent's cap and against the reviewing person's review load. Unchosen requests expire after a set time unless someone renews them. This is our own setting, based on practitioner doctrine (Shape Up and Linear argue that important requests resurface on their own; both are vendors describing themselves), not a tested result. Blocked items escalate to the owner's lead, who decides whether the line stops, in the andon pattern Shook described at NUMMI (his account).
- Done looks like: every open item has an owner, a next action and a date. Every inquiry has a recorded response time. Stalled items are visible within seven days. Stopped-on-purpose projects are counted as progress.

**5.3 Connectors**
- What it does: pulls signals from email, chat, the code host, the calendar, the store or CRM and the support inbox. Outside tools feed the ledger and never hold the truth.
- How it works: each connector is a registry record with an owner, a transport, a cursor, a scope list, a credential reference, a schedule, a budget, a test fixture and a removal date if nobody uses its output. Connectors are chosen by the rhythm, not by popularity. Phase 2 reads in three: the inbox and web form (inquiry clocks), chat (decisions captured into the ledger) and the code host (end-to-end test results and agent changes). Phase 3 adds the calendar (reviews and quotas) and the store (paid orders for the demand gate). All are read-in first. Identities seen by connectors are mapped to Owner records. Write-back comes one connector at a time, each behind Human OK, and only after its read-in twin has run a full phase without incident.
- Done looks like: every synced item points to its Source with a fetch date and no stored body beyond its quote. Connector health is in the digest. Replaying a fixture twice creates no duplicates. No connector writes to the ledger except through C2.

**5.4 Docs**
- What it does: keeps every document current or visibly stale.
- How it works: docs that state facts are rendered from the ledger and cite Fact ids, so they update when a Fact changes. Hand-written docs have one owner, one home, a status and a freshness date. The Freshness Sweeper, the Duplicate Finder and the Change Propagator open tasks for owners. Agents may draft and update docs, and a human owner approves every change. Write a design doc only when the answer is unclear. The spec still exists, even if it is three lines.
- Done looks like: one product page and one support answer are rendered from Facts into files in the repository and re-render when a cited Fact changes. Publishing a rendered file to a public site is an Action behind Human OK, done by hand in Phase 2 and by a write-back connector only in Phase 3. The weekly review lists overdue docs by owner. Archiving a dead page is one action and counts as progress.

**5.5 Agents**
- What it does: lets anyone ask, assign and review work done by any agent from one front door, under one contract.
- How it works: every request becomes a Job through C5, passes the gates through C8, runs in its own workspace under its own agent identity, and writes a Run with cost through C6. The Agent Registry holds each agent's owner, access list, cap, budget and replay record. Many readers, one writer. The reviewer sees the work, not the builder's opinion of it. The person who assigned work to an agent cannot approve the result. This matches GitHub's rule for its coding agent. Linear's rule is about accountability, not approval: "the assignee remains responsible for the work". Both are product defaults, not proof that either rule improves outcomes.
- The eight gates, each asking for evidence:
  1. One owner: a named person who is not the checker.
  2. Spec first: a linked Spec id.
  3. Scope lock: the change stays inside the Spec's scope. It may shrink and may not grow.
  4. WIP cap: an open slot under the stated number.
  5. Budget and exit: both are present before the work goes active, and the hard stop ends the loop and logs a Miss.
  6. Fact check: every claim or number resolves to a graded Fact id.
  7. Human OK: a named approver signs every send, publish, spend and delete Action, plus the demand gate for stock and molds.
  8. Done means done: the done test passed end to end, a second person's name, a customer's confirmation or a passing written test is attached (as the item's risk class requires), facts are updated and the workspace is deleted.
- Done looks like: every workflow passes on two different agents. There are zero orphan workspaces at the end of each week. Cost per closed outcome is reported in every review.

## 6. How people and agents interact

**Surfaces**
- Today screen (home is today, not a dashboard): my open work against my cap, my clocks about to run out, approvals waiting on me, my next review date, and my customer conversations against quota.
- Board and calendar: status, owner, next action, date, WIP slot, review dates and exit dates.
- Daily digest: what closed, what stalled over seven days, unowned items, queues over cap, expired clocks, approvals waiting, connector health, orphan workspaces swept, noise counted, and agent spend against budget.
- Weekly review page: generated from the ledger and read silently at the start of the meeting. Decisions are typed straight into Decision records.
- Approval inbox: the most important queue in the company, with its own cap and clock.
- Ask-and-assign front door: command line first, then a simple page and chat. Chat is an interface, never storage.
- Department lenses: the same records seen through marketing, sales, support, compliance and engineering views. There is no public scoreboard of individuals; the views show system bottlenecks, not personal rankings.

**Routing**
- Intake: a signal arrives (C1), Ingest proposes a record (C2), and the triage workflow proposes owner, queue, spec link, risk class and size.
- Dispatch: the Router picks code, a small model or a large model per slot. Only unblocked, spec-linked work under the cap, with a budget and an exit, is dispatchable. When the Approval Inbox is at its cap, no new job that needs a human check is dispatched.
- Context: the Context Packer sends pointers, not dumps, and marks untrusted content.

**Approvals**
- Owner approves changes to their records. A checker who is not the owner approves done, as the risk class requires. A named approver signs send, publish, spend and delete Actions. The demand gate needs a set number of paid orders before stock or molds, and again before each larger order.
- Every approval request carries its evidence: a test result, a diff, Fact ids or a second person's name.

**Handoffs**
- Person to agent: through the C5 Job Contract, with an owner and a checker named.
- Agent to agent: a lead writes a brief, helpers return short summaries, their full transcripts stay with them, and one writer owns the change.
- Agent to person: the Run summary, proposed changes and evidence land in the Approval Inbox.
- Person to person: owner changes are Proposed Changes. Every recurring practice has a named successor, so habits survive a change of owner.

## 7. Operating rhythm

| Cadence | What happens | Owner | Produced by |
|---|---|---|---|
| Continuous | Every inquiry, ticket and agent job enters the ledger with an owner and a clock | Queue owner | Connectors, Ingest, triage workflow |
| Daily, fixed time | Digest: closed, stalled over 7 days, unowned, over cap, expired clocks, approvals waiting, connector health, spend against budget | Digest owner | A budgeted workflow on the hosted scheduler that writes a Run |
| Weekly, fixed time | Review on a fixed agenda: what closed; what is over its time budget; exits due this week; WIP against caps; inquiry response times; customer conversations against quota; stale docs; low-class items closed without a second person; misses logged; proposed rule changes; decisions needed | Review owner plus a named successor | Generated from the ledger; agents prepare, people decide |
| Per project review date | Continue, shrink scope or stop, logged as a Decision. Where possible, someone who did not start the project makes the call | Project owner plus a second person | Exit Clock |
| Per release | Done means done: the end-to-end test passes, a real user does the real job, an independent checker signs, facts and docs are updated, workspaces are deleted, release notes are rendered from Facts | Release owner plus checker | Gate Engine, Doc Renderer |
| Quarterly allotment | Add up promised work against real capacity, including review capacity. Cut the plan until it fits with room to spare. Set the caps for the next period | Company owner | Allotment View |

**WIP limits**
- Stated numbers per person, per agent, per queue and for the Approval Inbox, set below full capacity on purpose. The worked-out queue curve shows why: about 3 items wait at 80% planned load, 8 at 90% and 18 at 95%. The shape is the point, not the exact numbers.
- Agent caps are sized by how many changes a named person or a trusted automated check can verify per day. The starting rule: an agent's WIP cap is its reviewer's review_capacity_per_day minus that reviewer's pending inbox items, never below zero.
- When someone is idle, do not loosen the cap. The idle time shows where the bottleneck is.
- Cadences and caps are settings the team writes down. Changing one is logged as a Decision.

## 8. Build plan

Each phase is itself a Project in the brain: one owner with a named successor, a spec, a time budget, a review date and an exit written before it starts. Dates are fixed, and scope can shrink but not grow. Exit criteria are checked by someone who did not build that phase. The team is two to four people.

**Phase 0: run the rhythm by hand (timebox: week 0, five working days)**
- Deliverables: the project spec, the Phase 1 spec and done test, and written exits for every phase. Plain files for the team's own Goals, Tasks and Decisions, with one home per topic. A stated WIP cap per person. Inquiries logged by hand with an owner and a time. A weekly review on the calendar with an owner and a successor. First-wave connectors chosen by the rhythm. A first draft of the Job contract (C5). A baseline from the team's existing tracker for the previous four weeks (items closed per week, open items, items with no movement in seven days). Design partners recruited, with conversations on the calendar. A Decision on where the Phase 1 scheduler and ledger live (the Phase 1 part of open question 6).
- Exit criteria: one weekly review held from the plain files on its scheduled day, with the successor present; every open task has an owner, a next action and a date; the baseline is recorded; at least two design partners have agreed in writing to start in week 5; the hosting Decision is recorded.
- Cut trigger: if the team cannot keep the manual rhythm, fix the rhythm before building tools for it.

**Phase 1: the smallest useful brain (timebox: weeks 1 to 2)**
- Deliverables (adapted from article one's version zero, which named spec first, fact check and human OK; fact check and Human OK move to Phase 2 because Phase 1 has no connectors and no outside writes): a ledger template with the core record types and required fields; the Ledger Service as the only committer, taking C2 changes; one CLI (new, next, close, stop, check); one MCP server exposing the same operations, where agents may read and propose and may never approve, retire or change a gate; the SQLite index; a Short Map; adapters for two different agents; an agent identity separate from the user's, and a protected ledger branch writable only by the Ledger Service; gates for spec first, one owner and WIP cap, enforced in the tool; one workflow, the daily digest, with a budget (max_wall_clock_minutes and max_cost_usd), a hard stop and a Run record; the Rhythm Scheduler on a hosted scheduler (for example a CI cron job); a generated static board and calendar.
- Not in Phase 1: web UI, live connectors, write-back, vector search, chat, department packs, multi-agent orchestration.
- Exit criteria: every open task in the team's own work has an owner, a next action and a date; the digest ran on the hosted scheduler every working day of week 2, each run under its stated max_cost_usd and max_wall_clock_minutes and each writing a Run record; both adapters pass the Phase 1 conformance suite (the five CLI operations, the three gates and the digest fixture); a gate refused at least one real task that had no spec, and the refusal was logged; an agent's direct commit to the ledger and an agent's attempt to approve its own Proposed Change were both rejected, logged as test cases.
- Cut trigger: if by day 10 the team still tracks its work on this project anywhere else, cut the digest, ship the ledger and CLI alone, and ask why at the review.

**Phase 2: touch real work (timebox: weeks 3 to 8)**
- Deliverables: Work Items of kind ticket and inquiry with owners, clocks and risk classes, and a triage workflow; the Connector Registry plus read-in connectors for the inbox and web form, chat and the code host (three at most), each with a fixture and an idempotency replay test; identities on Owner records; Ingest with provenance, evidence grades, untrusted marking and the Conflict Detector; the source-body check (no body text in git beyond the quote limit) and a Decision on retention periods for the separate body store; gates for fact check, Human OK, done means done with a separate checker, scope lock and budget and exit; the Workspace Manager (one workspace per job, deleted at close, with the nightly orphan sweep); the Router (code, small model, large model); Run log with cost; Exit Clock, Stall Detector and Allotment View; docs with owner, status and freshness date, a Freshness Sweeper, and a Doc Renderer with one template and a first rendered doc (published by hand, behind Human OK); Approval Inbox; generated weekly review page.
- Not in Phase 2: write-back connectors, a fourth connector, department packs, any agent that both builds and approves, a hosted multi-tenant service.
- Exit criteria: the team and at least one design partner have run four weekly reviews in a row from the ledger page (weeks 5 to 8), and a second partner has started; every inquiry in that period has an owner and a recorded response time; on a hand-labeled sample of 100 real events, no inquiry was classed as noise; zero orphan workspaces at the end of each week; cost per closed spec and per resolved ticket appears in every review; the fact-check gate caught at least one real wrong claim before it shipped, logged as a Miss; all gates pass on both adapters.
- Cut trigger: if review waiting time grows week over week, freeze new connectors and lower agent caps.
- Cut order, written now and applied at the week 5 review if behind: (1) the Allotment View becomes a manual number in the review; (2) the first rendered doc moves to Phase 3; (3) the chat connector drops, leaving the inbox and the code host; (4) the Stall Detector becomes a digest query. Never cut: C2 as the only write path, Human OK, done means done, the Workspace Manager.

**Phase 3: one front door, packs and self-improvement (timebox: weeks 9 to 13, the end of the quarter)**
- Deliverables: the ask-and-assign front door over the C5 contract; the Agent Registry with replay records; the Subagent Broker with budgets; Doc Renderer templates for the packs, the Change Propagator and the Duplicate Finder; write-back connectors one at a time behind Human OK; two department packs at most (support: answers built from Facts; marketing: every public claim matches a Fact, plus a channel-pause helper); the demand gate; calendar and store connectors, read-in; Miss Log, Retro Workflow, replay tests, hidden checks and the swap test in CI; an open-source release.
- Not in Phase 3: more than two packs, more than one write-back connector at a time, an agent marketplace, fine-tuned or custom models, enterprise admin consoles, any feature that works on only one agent vendor.
- Exit criteria: at least two outside design partners, ideally in different industries, have each run weekly reviews from the ledger every week since they started, with the first starting no later than week 5 (so the first partner reaches nine reviews by week 13 and the second at least five); every workflow passes on two agents; at least one retro-proposed rule change was approved and one was rejected, both logged; cost per closed outcome is flat or falling while closed outcomes are flat or rising; a new teammate can answer "where does this project stand" in 30 seconds from a view.
- Cut trigger: if cost per closed outcome rises for two reviews in a row, move legwork to smaller models and plain code before adding any pack or connector. If the first write-back connector has any incident, it goes back to read-in and no second one starts this quarter.

## 9. Metrics

Count finishing, and guard the cost of finishing. Targets are set by the team as numbers in each phase spec, compared against the Phase 0 baseline. No source here supports a universal target.

**Lagging (outcomes)**
- Closed specs per week and resolved tickets per week, counted only when the done gate passed with evidence. Projects stopped on purpose are counted separately as progress.
- Cost per closed spec and per resolved ticket, from the Run log, paired with a quality measure (first-check pass rate, reopen rate).
- Inquiry response-time distribution and the share of inquiries never answered.
- Wrong facts that shipped anyway.
- Survival: do the review and the caps survive a change of owner? (The Indian plant follow-up is the warning.)

**Leading (flow and health)**
- Open work against stated caps, per person, per agent and per queue.
- Median wait for human review, and the size of the Approval Inbox.
- Items with no movement in seven days.
- Share of records with owner, next action and date; share of projects with a time budget, review date and exit.
- Weekly reviews held as scheduled.
- Facts and docs past their freshness date; wrong facts caught by the gate.
- Low-class items closed without a second person.
- Customer conversations held against quota.
- Orphan workspaces at week end (target zero), connectors with no consumer, agents with no owner.
- Share of workflows passing on two agents (target all).

**Never count as success**
- Pages written, tickets created, connectors added, agents running, lines of code, changes merged, tokens used per day, or anyone's feeling of speed. Every metric has an owner and a written definition that is reviewed, because people learn to game a number.

## 10. Risks and what we will not build

**Risks, each with its early warning and defense**
- **The builders do not use it themselves.** Warning: work tracked in chat in week 2. Defense: the Phase 1 cut trigger.
- **Agents route around the gates.** Warning: a ledger commit not made by the Ledger Service, or an outside write with no signed Action. Defense: a protected ledger branch, a separate agent identity, write credentials held only by the harness, and signed human approvals; the Phase 1 exit tests both bypasses.
- **Gates turn into theater or bureaucracy.** Warning: empty-template specs, bypass attempts in the Miss Log. Defense: every gate asks for evidence, specs may be three lines, risk classes keep low-risk work light, and the retro can propose removing a gate that never catches anything.
- **Review flood.** Warning: median review wait rising for two weeks. Defense: cap agent work by verification capacity, cap the Approval Inbox and stop dispatch at the cap, add hidden automated checks.
- **Connector sprawl or a data leak.** Warning: unexpected writes or permission requests. Defense: read-in first, three connectors at most before Phase 3, least access, no source bodies in git, an owner who can switch each one off, Human OK on writes.
- **Prompt injection through ingested content.** Warning: a Proposed Change or Run whose reasoning quotes instructions from a Source. Defense: untrusted marking, no write tools on jobs that read inbound content, and Human OK on every outside action.
- **Agent sprawl and cost creep.** Warning: cost per closed outcome rising for two reviews. Defense: many readers one writer, budgets with hard stops, small models for legwork, code for fixed steps, caching and batching.
- **Habit decay.** Warning: a review is skipped. Defense: the review is generated from the ledger, has a named successor, and a skip shows in the digest.
- **Scope creep in this project.** Defense: fixed dates, shrink-only scope, a written cut order, the not-building list, a WIP cap on the builders.
- **Heroics to hit a date.** Defense: cut scope, not sleep. In 1916 British munitions data, a 70-hour week produced almost nothing more than a 56-hour one (manual work from 1916, so a weak analogy).
- **Speed that removes checks.** Irreversible steps always wait for Human OK and an end-to-end test.
- **Vendor churn and fast incumbents.** Notion, Linear and enterprise platforms are adding agents quickly. Defense: open standards, thin adapters, two agents from day one, and plain text a company fully owns.
- **Weak evidence.** Much agent-era evidence is vendor self-report, and almost every company story is a winner describing itself. Some of the same sources cut the other way: OpenAI's harness team made human review optional on one heavily enforced repository. The human-approval rules here are a choice, not a finding. Defense: grade every claim the project makes about itself, publish misses as well as wins, and let design partners report results.
- **Harness creep.** Every harness rule makes up for something a model cannot do yet. Defense: retire rules when models improve.
- **It already exists.** If another open project already does all four (open source, agent agnostic, enforcing, company-wide with readable views), join it instead.

**What we will not build**
- A blank canvas. The core is opinionated: required fields and enforced gates.
- A second tracker, or two-way sync that lets another tool hold truth.
- Our own agent, model or chat model.
- Chat as the source of truth.
- Priority labels as the planning tool.
- Velocity or story points. They appear nowhere in the Scrum Guide, and Ron Jeffries wrote in 2019, "I may have invented story points, and if I did, I'm sorry now."
- Write-back automation before read-in has proven itself, and none without Human OK.
- More than two department packs in the first quarter.
- Enterprise features (single sign-on consoles, fine-grained admin, a marketplace) until design partners ask for them with their own work on the line.
- Dashboards that only an agent can explain, or public rankings of individuals.

## 11. Open questions

1. The starting rule for an agent's WIP cap is set in section 7. Who measures review capacity per person, and how often is it measured again?
2. Which fact extractions may a small model propose?
3. How long should full source bodies be kept in the separate store, per source kind? (The Phase 2 spec must record this as a Decision.)
4. What happens to a Fact whose owner leaves? Is the successor rule enough, or do Facts need an owning role as well as a name?
5. How much of the brain can a non-technical teammate use without the command line, and what is the minimum page that passes the 30-second test?
6. Local-first or hosted? Phase 1 runs its scheduler hosted. When does a team need a shared service for the ledger itself, and how is it kept open?
7. How do we test whether it works? Can design partners run a planned comparison (two similar teams or two periods), with results published either way?
8. Which gates should retire first as models improve, and what evidence would justify retiring one?
9. How do department packs share the core without each one adding its own blank canvas?
10. What should it be called? Article one used "the factory" and this outline uses "the company brain"; both are working names.
