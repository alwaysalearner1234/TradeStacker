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
cd forge-app
npm install
forge login
forge register        # first time only — registers the app with Atlassian
forge deploy
forge install         # select your Atlassian site
```

### Development (tunnel mode)

```powershell
cd forge-app
forge tunnel          # live-reload against your site
```

## Directory Structure

```
TradeStacker/
├── README.md
├── .gitignore
├── docs/
│   └── seed-data.json              # Sample Jira issues & Confluence zone table
└── forge-app/
    ├── manifest.yml                # Forge modules: Jira projectPage, Rovo Agent, Actions, Permissions
    ├── package.json
    ├── src/
    │   ├── index.js                # Forge Resolver entry point (Custom UI bridge + Rovo handlers)
    │   ├── conflictEngine.js       # Core dependency & cascade delay impact calculator
    │   ├── atlassianService.js     # Jira & Confluence REST API calls via @forge/api
    │   ├── graphService.js         # Teamwork Graph entity & relationship builder
    │   └── rovoActions.js          # Rovo Agent action handlers (analyze & reschedule)
    └── static/
        └── dashboard/
            ├── package.json        # Custom UI resource metadata
            └── index.html          # Interactive Custom UI dashboard
```

## Technology Stack

- **Forge Framework**: Atlassian Forge Custom UI + Rovo Agent actions
- **Backend**: `@forge/api` for Jira & Confluence REST, `@forge/resolver` for Custom UI bridge
- **Data Sources**: Jira REST API v3, Confluence REST API v2
- **Graph Processing**: Teamwork Graph entity/relationship modelling
- **UI**: Vanilla HTML/CSS/JS, `@forge/bridge` invoke (injected by Forge runtime)
- **Styling**: Dark-mode CSS with Inter font, responsive layout

## How It Works

1. **Dashboard loads** → `getContextData` resolver fetches Jira issues + Confluence zone specs
2. **Conflict Engine** builds a DAG per zone, detects prerequisite violations and crew overlaps
3. **KPIs** (Active Zones, Scheduled Work Orders, Detected Collisions, Cascade Delay) are computed
4. **Zone Matrix** shows every work order with its trade crew, zone, window, prerequisite status
5. **Rovo Agent** can run `analyze-site-conflicts` for a full JSON report or `apply-safe-reschedule` to auto-fix

## License

Built for Atlassian Codegeist 2026.
