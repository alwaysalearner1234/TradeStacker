# TradeStacker

**Schedule and delivery risk specialist for construction. Stop crew collisions before they happen.**

Kaya AI Grand Challenge, Track 03 (Vertical Agents). Repository: https://github.com/alwaysalearner1234/TradeStacker

TradeStacker is a specialist agent that Amber (or any MCP client) can call. It reads a site schedule and per-zone trade sequence rules, then reports:

- **Prerequisite violations:** a trade starts before its required predecessor in the same zone is Done or has finished.
- **Crew overlaps:** two different trades share a zone and dates, unless the rules allow it.
- **Delivery risks:** an item's expected delivery date is later than the start of the work that needs it.
- **Cascade delay:** downstream slip in working days (longest path) and the subcontractors affected.
- **Reschedule proposals:** the earliest safe window, checked so it adds no new conflict. The agent only proposes. It never writes to an outside system.

Every finding has source references, a confidence score from 0 to 1, and a `human_review` flag. Low-confidence findings, records that match no rule, and conflicts with no safe fix are handed to a person instead of guessed at.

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
