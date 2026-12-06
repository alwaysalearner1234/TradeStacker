# TradeStacker

**Schedule and delivery risk specialist for construction. Stop crew collisions before they happen.**

Kaya AI Grand Challenge, Track 03 (Vertical Agents). Repository: https://github.com/alwaysalearner1234/TradeStacker

TradeStacker is a specialist agent that Amber (or any MCP client) can call. It reads a site schedule and per-zone trade sequence rules, then reports:

- **Prerequisite violations:** a trade starts before its required predecessor in the same zone is Done or has finished.
- **Crew overlaps:** two different trades share a zone and dates, unless the rules allow it.
- **Delivery risks:** an item's expected delivery date is later than the start of the work that needs it.
- **Cascade delay:** downstream slip in working days (longest path) and the subcontractors affected.
- **Inspection gates:** a trade starts before a required inspection on its prerequisite has passed.
- **Minimum gaps and exclusive trades:** rules such as curing time between trades, and trades that need a zone to themselves.
- **Crew double-booking:** one subcontractor is booked into two zones at once.
- **Milestone and turnover impact:** zone turnover slip in working days, whether a milestone is hit, and an optional standby cost when you supply daily crew rates.
- **Reschedule proposals:** the earliest safe window, checked so it adds no new conflict. The agent only proposes. It never writes to an outside system.
- **Ranked resolution options:** move to another zone, delay the start, expedite the prerequisite, or accept the slip. Each is re-checked for new conflicts and ranked.
- **What-if simulation:** test a move without changing anything.
- **Data-health report:** lists records that are missing a zone, trade, dates or subcontractor, so bad data is visible.
- **Notification drafts:** ready-to-send text for affected subcontractors. The agent never sends it.
- **Optional:** a three-week look-ahead report with collision hotspots, and AI-assisted rule extraction from plain text where a person confirms each rule.

Every finding has source references, a confidence score from 0 to 1, and a `human_review` flag. Low-confidence findings, records that match no rule, and conflicts with no safe fix are handed to a person instead of guessed at.

## Why this matters

These figures come from industry reports and summaries, linked below. Check the original studies before citing them.

| Statistic | Source |
|---|---|
| About 57% of data center projects had a construction delay of three months or more in 2025 (JLL). | [nextmsc.com](https://www.nextmsc.com/industry-deep-dive/tariffs-vs-component-shortages) |
| 76% of over 70,000 reviewed critical-path schedules finished later than baseline. | [ArchDesk](https://archdesk.com/blog/construction-delays-cost-overruns-2026) |
| McKinsey: projects over $1 billion averaged about 80% cost overrun and about 50% schedule delay. | [OpenSpace](https://www.openspace.ai/blog/construction-project-delay-statistics/) |
| Rework averages about 5% of cost, up to 12 to 15% on some projects (CII). 52% of rework traces to poor project data and miscommunication. | [InspectMind](https://www.inspectmind.ai/resources/articles/true-cost-construction-rework) |
| Rework and conflict resolution cost the US industry an estimated $177 billion a year. | [BuildCheck](https://buildcheck.ai/insights-case-studies/construction-rework-statistics) |
| Medium-voltage switchgear: about 12 to 16 weeks before the pandemic, 40 to 60 weeks or more by early 2026. | [Substack](https://bradfordstanleycfa.substack.com/p/the-physical-renaissance-d17) |
| Medium-voltage switchgear lead times of 44 to 84 weeks, depending on market. | [Global Data Center Hub](https://www.globaldatacenterhub.com/p/procurement-strategy-equipment-epc) |
| Power transformer lead times averaged 128 weeks (Wood Mackenzie, Q2 2025). | [CMiC](https://cmicglobal.com/resources/article/Why-Data-Centers-Break-Traditional-Construction-Forecasting) |

Equipment lead times vary by source and market, so treat them as ranges.

## What makes it different

- The core runs no model: $0 per run, works offline, identical output for identical input.
- Cascade impact is reported in working days with the subcontractors named, not only an overlap flag.
- Each reschedule proposal is re-checked and returned only if it adds no new conflict.
- MCP tools with published JSON Schemas, so Amber can call it directly.
- Every finding has sources, a confidence score and a human-review flag.

## Existing solutions and gap analysis

This comparison is based on public vendor and review pages. We have not tested these products, so a gap means the public description doesn't mention the feature.

| Category | Examples | What they do | Links |
|---|---|---|---|
| Full CPM schedulers | Oracle Primavera P6, Microsoft Project, InEight | Build the critical path, show float, track against a baseline and update downstream dates | [Planera](https://www.planera.io/post/best-construction-scheduling-software), [Owner Builder Network](https://theownerbuildernetwork.co/construction-scheduling-software-for-large-projects/) |
| Field and lean planners | Touchplan, Procore Scheduling | Pull planning and trade coordination in the field | [Construction Coverage](https://constructioncoverage.com/construction-scheduling-software) |
| Conflict follow-up tools | Trade-coordination tools | Assign and track actions on cross-trade schedule conflicts | [ONES guide](https://ones.com/blog/what-are-the-best-software-tools-for-tracking-and-coordinating-construction-schedule-conflicts-across-trades-in-2026/) |
| AI schedule optimizers | ALICE Technologies | Simulate scenarios, work with P6, generate delay recovery plans | [ALICE: delay cascade](https://blog.alicetechnologies.com/planners-guide-delays-industrial-construction-projects), [ALICE: recovery plan](https://blog.alicetechnologies.com/the-project-recovery-plan-conquer-construction-project-delays) |
| Procurement agent | Kaya's Amber | Drafts RFPs, levels bids, tracks equipment, coordinates deliveries, flags schedule problems | [Kaya](https://usekaya.ai/), [Amber](https://usekaya.ai/products/amber) |
| Similar hackathon entry | Material ETA Confidence Engine | Ranks risky material orders and simulates disruptions | [Devpost](https://devpost.com/software/material-eta-confidence-engine) |

| Gap | TradeStacker approach |
|---|---|
| Physical zone sequence rules are usually not a rule set checked against the schedule | Per-zone dependency graphs built from structured zone rules |
| Same-zone crew overlaps are often caught by people in coordination meetings | Automatic detection, with allowed-concurrency pairs |
| Heavy tools are built for planners, not for another agent to call | MCP server with JSON Schemas and structured output |
| Scenario optimizers can be hard to audit | Deterministic result, longest path shown, sources on every finding |
| Delivery dates and schedule logic live in different systems | Optional delivery items checked against work order start dates |
| AI output can be unexplained | Confidence score, human-review flag, no inferred rules for unknown records |
| Cloud-only tools exclude owners with private data | Runs offline with no model required |

### Limits and how we address them

| Limit | How we address it | Next step |
|---|---|---|
| Narrow scope. It doesn't optimize schedules, simulate scenarios or manage resources like ALICE or P6. | The narrow scope is deliberate. It does one job a specialist can be checked on: find the conflict, size the cascade, propose the earliest safe fix and verify it adds no new conflict. It is designed to sit next to a scheduler, not replace one. | Accept outputs from other specialists, such as lead-time predictions, through the shared schema. |
| It needs structured zone rules and can't read drawings or free text. | Rules are a small, documented JSON format with schemas and an example. Bad records are rejected with the exact field, and unknown zones or trades are flagged for a person, never guessed. | Extract zone sequences from specs and drawings, with a person confirming every extracted rule before use. |
| No interface beyond JSON and the CLI. | The MCP server is the interface. Amber or any MCP client calls the tools and shows the results. The CLI covers direct use. | A small read-only viewer for findings and proposals. |
| Unproven on real project data. The sample data is synthetic. | Property-based tests check the engine against brute-force reference models on generated inputs. Accuracy is measured against a hand-written answer key. Nothing is hard-coded to the sample data. | Run it on an anonymized real schedule with a project partner and publish the results. |

TradeStacker is meant to sit next to P6, Procore or Amber as a checker they can call. It does not replace them.

## Projected performance (targets, not yet measured)

These are design targets and estimates. They are not benchmark results. They will be replaced with measured values after the benchmark and answer-key evaluation run.

| Metric | Projected value | Basis |
|---|---|---|
| Analysis time, 500 work orders | Under 5 seconds on a standard laptop (expected well under 1 second) | Spec requirement 11.3. The core is graph traversal with no model or network calls. |
| Cost per run | $0 for the core. Optional explanation model: [tokens x model price]. | The core makes no model calls. |
| Conflict detection precision and recall on the sample data | Target of 95% or higher on both | Detection follows explicit rules, so errors should come from input edge cases such as date boundaries and missing fields. |
| Reproducibility | Same input gives the same output | Design goal, checked by a property test. |
| Invented names in output | 0 | Design goal, checked by a property test. |
| Manual baseline | Estimate: a person checking a 100-work-order schedule against zone rules by hand takes tens of minutes. The agent should take seconds. | Assumption. Measure by timing one person on the same sample. |

### How these will be measured

1. Write an answer key by hand for the sample data before running the agent, then compute precision and recall.
2. Run the 500-work-order benchmark several times and report the median with the hardware used.
3. Time one person on the same sample with no tool.
4. Report the property test count and pass rate.

## Architecture

![TradeStacker architecture](docs/architecture.png)

The same flow as an editable diagram:

```mermaid
flowchart LR
  subgraph Inputs
    S[Schedule JSON]
    R[Zone rules JSON]
    D[Delivery items, optional]
    H[Holidays, optional]
  end

  subgraph Engine[TradeStacker engine]
    V[Validator and schemas]
    G[Zone dependency graphs]
    C[Conflict detector]
    X[Cascade calculator]
    P[Reschedule planner]
    F[Confidence scorer]
    E[Explainer: template or optional model]
  end

  subgraph Interfaces
    M[MCP server: analyze_schedule, explain_finding, propose_reschedule]
    L[CLI]
  end

  subgraph State
    RS[(Run store)]
    AL[(Audit log)]
  end

  S --> V
  R --> V
  D --> V
  H --> V
  V --> G --> C --> X --> P --> F --> E
  M --> V
  L --> V
  E --> RS
  M --> AL
  L --> AL
  E --> O[Findings: sources, confidence, human-review flag]
  O --> A[Amber or other MCP client]
  O --> PH[Person approves any change]
```

| Component | Role |
|---|---|
| Validator | Checks inputs against JSON Schemas. Rejects bad records with their source and field, and continues with the rest. |
| Zone dependency graphs | One graph per zone from the zone rules. Reports cycles. Flags unknown zones and trades. |
| Conflict detector | Finds prerequisite violations, missing prerequisites, same-zone overlaps and late deliveries. |
| Cascade calculator | Computes the longest-path slip in working days and lists affected parties. |
| Reschedule planner | Finds the earliest safe window, shifts downstream work and re-checks for new conflicts. Never writes to outside systems. |
| Confidence scorer | Scores each finding from 0 to 1 and sets the human-review flag below the threshold. |
| Explainer | Writes the explanation from computed fields. Uses a template, or an optional model that cannot change a finding. |
| Run store and audit log | Saves each run so later calls work after a restart. Logs every tool call in an append-only file. |
| MCP server and CLI | Two interfaces over the same engine, producing the same JSON. |

The core is pure functions with no model or network calls. Storage and logging are separate, so the engine can be tested with generated data.

## How it works

1. **Validate.** Inputs are checked against JSON Schemas. A bad record is rejected with its source and field, and the rest still run.
2. **Build graphs.** Zone rules become one dependency graph per zone. A cycle in the rules is reported and that zone is skipped. Records with an unknown zone or trade are flagged and never given an inferred rule.
3. **Detect.** The agent finds prerequisite violations (including minimum gaps), missing prerequisites, inspection gates not passed, same-zone crew overlaps (window edges count as overlapping), exclusive-trade conflicts, crew double-booking and late deliveries.
4. **Cascade.** For each conflict, it walks the downstream graph and reports the longest-path slip in working days, the affected parties and the path.
5. **Propose.** It finds the earliest safe window, shifts downstream work, keeps each duration in working days, and re-checks the result. If no conflict-free option exists, it returns no proposal and a reason.
6. **Score and explain.** Confidence starts at 1.0 and drops for missing or defaulted fields and unmatched records. Anything below the threshold (default 0.7) is flagged for a person.
7. **Record.** The run is saved and each call is logged.

## Input formats

- **Schedule:** work orders with `id`, `trade`, `zone`, `start`, `end` (`YYYY-MM-DD`), `status` (`Planned`, `InProgress` or `Done`) and optional `subcontractor`.
- **Zone rules:** per zone, a trade sequence where each trade lists the trades it `requires`, plus optional `concurrent_allowed` trade pairs.
- **Delivery items (optional):** `id`, `expected_delivery`, `work_order_id`.
- **Holidays (optional):** a list of dates excluded from working-day counts.
- **Inspections (optional):** a work order can carry `inspection_status` (`Pending`, `Passed` or `Failed`) and `inspection_date`. Zone rules can set `inspection_required`, `min_gap_days` and `exclusive` per trade.
- **Milestones (optional):** `name`, `zone`, `date`.
- **Crew rates (optional):** a daily rate per trade. Without it, no cost figure is reported.

Schemas and an example payload are in `schemas/`.

## Severity

Severity follows the cascade delay: 0 to 1 working days is `low`, 2 to 5 is `medium`, and above 5 is `high`.

## Testing

```bash
npm test
```

- Property-based tests (`fast-check`, at least 100 runs each) check the engine against simple brute-force reference models. They cover violations, overlaps, cascade delay, safe proposals, determinism, no invented names, schema conformance, persistence and the audit log.
- Unit and integration tests cover the MCP tools, restart recovery, the no-model path and edge cases.
- A benchmark checks that 500 work orders analyze in under 5 seconds.

## Sources for the statistics

Links are in the "Why this matters" table above. All figures are from secondary summaries of industry research.

> The original Atlassian Forge version (Jira, Confluence, Rovo) is kept in `forge-app/` for reference. The Kaya agent does not depend on it.

## Requirements

- Node.js 20 or later
- npm

No API keys, no network access and no GPU are needed. The agent works fully offline.

## Setup

```bash
git clone https://github.com/alwaysalearner1234/TradeStacker.git
cd TradeStacker
npm install
npm test
```

## Run the demo

```bash
npm run demo
```

This analyzes the synthetic project in `sample-data/` and prints the findings and reschedule proposals as JSON.

## Run the CLI on your own files

```bash
npx tradestacker analyze --schedule schedule.json --rules zone-rules.json
```

Optional flags: `--deliveries deliveries.json`, `--holidays holidays.json`, `--threshold 0.7`.

## Generate a fresh sample project

```bash
npx tradestacker generate-sample --out ./my-sample --seed 42
```

The same seed always writes the same files. The output includes an answer key that lists the seeded conflicts, so you can check the agent against it.

## Run as an MCP server

```bash
npm start
```

This starts the server over stdio. To connect an MCP client such as Amber, add:

```json
{
  "mcpServers": {
    "tradestacker": {
      "command": "npm",
      "args": ["start", "--silent"],
      "cwd": "/path/to/TradeStacker"
    }
  }
}
```

### Tools

| Tool | Input | Output |
|---|---|---|
| `analyze_schedule` | `schedule`, `zone_rules`, optional `delivery_items`, `holidays`, `confidence_threshold` | `run_id`, `findings[]`, `rejected[]`, `unmatched[]`, `summary` |
| `explain_finding` | `run_id`, `finding_id` | `explanation`, `sources[]` |
| `propose_reschedule` | `run_id`, `finding_id` | `proposal`, or `null` with a `reason` |
| `propose_resolutions` | `run_id`, `finding_id` | Ranked `options[]` with cascade delay, turnover slip, affected parties and a new-conflict flag |
| `simulate_move` | `run_id`, `work_order_id`, new `zone` or `start` | Findings resolved and created by the move. Nothing is saved. |
| `data_health` | `run_id` | Counts and list of rejected, unmatched and incomplete records |
| `draft_notifications` | `run_id`, `option_id` | One message draft per affected subcontractor. Never sent. |
| `generate_lookahead` (optional) | `run_id`, `start` | Three-week look-ahead as Markdown and JSON, plus hotspot counts |
| `extract_rules` (optional, needs a model) | `text` | Draft zone rules with the quoted source sentence for each. Analysis ignores them until a person confirms. |

`analyze_schedule` also accepts optional `zone`, `trade`, `from` and `to` filters, plus `milestones` and `crew_rates`.

Errors return `{ code, message, field? }` with codes `INVALID_ARGUMENT` and `NOT_FOUND`. Input and output JSON Schemas are in `schemas/`, with an example payload.

## Finding format

```json
{
  "id": "F-001",
  "type": "prerequisite_violation",
  "zone": "Zone A",
  "work_order_ids": ["WO-104", "WO-101"],
  "severity": "high",
  "cascade_delay_days": 3,
  "affected_parties": ["Example Drywall Co"],
  "sources": [{ "file": "schedule.json", "path": "$.orders[3]", "id": "WO-104" }],
  "confidence": 0.9,
  "human_review": false
}
```

Values above are illustrative. Run the demo to see real output.

## State and audit log

Each run is saved to `runs/<run_id>.json`, so `explain_finding` and `propose_reschedule` still work after a restart. Every tool call is appended to `audit.log` as one JSON line. Existing entries are never changed.

## Models, cost and speed

- **Detection, cascade delay, rescheduling and confidence scoring:** no model. Deterministic TypeScript code. Cost per run: $0.
- **Explanation text:** template-based by default. An optional model can rewrite explanations from computed fields only. It cannot change a finding. If it fails, the template is used.
- **Development tool:** Kiro, with automatic model selection, was used to write the spec and help with code. It is not part of the shipped agent.
- **Response time:** [fill in from the benchmark: seconds for 500 work orders on your machine, and your hardware].

## Data

`sample-data/` is synthetic and was written by the team for this challenge. It covers several zones, a prerequisite violation, a crew overlap and a multi-path cascade. No real personal or client data is included.

## Project layout

```
src/            engine, validator, calendar, graph, store, explainer
src/mcp/        MCP server
src/cli.ts      command line interface
schemas/        JSON Schemas and example payload
sample-data/    synthetic demo project
tests/          unit, integration and property-based tests
forge-app/      original Atlassian Forge version
```

## Limits

- Rules must be given as structured JSON. The agent does not read free text or drawings.
- Proposals are suggestions. A person approves any schedule change.
- Dates are working days (Monday to Friday) minus any holiday list you supply.
