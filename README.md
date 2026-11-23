# TradeStacker - AI Construction Schedule & Conflict Impact Intelligence

**Atlassian Codegeist 2026** | Theme: Build with context. Ship with confidence.

## Overview

TradeStacker is an Atlassian Forge app that connects Jira, Confluence, Teamwork Graph, and Rovo to provide AI-powered construction schedule conflict detection and cascade delay impact analysis.

## Features

- **Jira Integration**: Query subcontractor work orders, extract trade zones, dates, and labels
- **Confluence Integration**: Parse site zone prerequisite sequences and mandatory trade orders
- **Conflict Detection Engine**: Rule-based collision detection (prerequisite violations, same-zone crew overlaps)
- **Cascade Delay Calculation**: Deterministic DAG traversal to compute downstream impact in working days
- **Teamwork Graph Context**: Cross-product entity relationship mapping
- **Rovo Agent**: `analyze-site-conflicts` and `apply-safe-reschedule` actions
- **Interactive Dashboard**: KPI cards, zone-matrix table, conflict impact panel with one-click fixes

## Quick Start

```powershell
cd TradeStacker/forge-app
npm install
forge login
forge register
forge deploy
forge install
```

## Directory Structure

```
TradeStacker/
├── README.md
├── .gitignore
├── docs/
│   └── seed-data.json              # Sample Jira issues & Confluence zone table schema
└── forge-app/
    ├── manifest.yml                # Forge modules: Jira projectPage, Rovo Agent, Actions, Permissions
    ├── package.json
    ├── src/
    │   ├── index.js                # Forge Custom UI Resolver entry point
    │   ├── conflictEngine.js       # Core dependency & cascade delay impact calculator
    │   ├── atlassianService.js     # Jira & Confluence REST API fetchers/updaters
    │   ├── graphService.js         # Teamwork Graph entity & relationship builder
    │   └── rovoActions.js          # Rovo Agent action handlers (analyze & reschedule)
    └── static/
        └── dashboard/
            └── index.html          # Interactive Custom UI dashboard wired to @forge/bridge
```

## Technology Stack

- **Forge Framework**: Atlassian Forge custom UI and Rovo actions
- **Data Sources**: Jira REST API, Confluence REST API
- **Graph Processing**: Teamwork Graph entity/relationship modeling
- **UI**: Vanilla HTML/JS + `@forge/bridge` invoke
- **Styling**: Dark-mode CSS, responsive grid

## License

Built for Atlassian Codegeist 2026.