/**
 * Forge Resolver Entry Point
 * TradeStacker Codegeist 2026
 *
 * This module exports resolver handler functions that the Custom UI
 * calls via @forge/bridge invoke(). These provide the data backbone
 * for the interactive dashboard: KPI cards, zone-matrix tables, and
 * Rovo conflict panels.
 *
 * Also exports top-level handler functions for Rovo Agent actions.
 */

const Resolver = require('@forge/resolver');
const atlassianService = require('./atlassianService');
const conflictEngine = require('./conflictEngine');
const graphService = require('./graphService');
const { analyzeSiteConflicts, applySafeReschedule } = require('./rovoActions');

const resolver = new Resolver();

// ─── Custom UI Resolver Functions ────────────────────────────────────────────

/**
 * Get context data for the TradeStacker dashboard.
 * Populates KPI cards, zone-matrix table, and initial collision summary.
 */
resolver.define('getContextData', async ({ payload }) => {
  const projectKey = (payload && payload.projectKey) || 'TS';

  try {
    // 1. Fetch Jira issues
    const jiraIssues = await atlassianService.requestJira(projectKey);

    // 2. Fetch Confluence zone specs
    const zoneSpecs = await atlassianService.requestConfluence();

    // 3. Build conflict engine graph
    const graph = conflictEngine.buildScheduleGraph(jiraIssues, zoneSpecs);

    // 4. Compute KPI values
    const kpis = computeKpis(jiraIssues, graph);

    // 5. Build zone-matrix table data
    const zoneMatrix = buildZoneMatrix(jiraIssues, graph, zoneSpecs);

    // 6. Get high-level collision summary
    const collisionSummary = computeCollisionSummary(graph);

    // 7. Build Teamwork Graph context for UI inspection
    const contextGraph = graphService.buildContextGraph(jiraIssues, zoneSpecs);

    return {
      success: true,
      projectKey,
      kpis,
      zoneMatrix,
      collisionSummary,
      zoneSpecs,
      contextGraph: {
        nodeCount: contextGraph.nodeCount,
        edgeCount: contextGraph.edgeCount,
        nodes: contextGraph.nodes,
        edges: contextGraph.edges
      },
      lastRefreshed: new Date().toISOString(),
      hasSeedData: jiraIssues.length > 0 ? 'loaded' : 'none'
    };
  } catch (error) {
    console.error('Error getting context data:', error);
    return {
      success: false,
      error: error.message,
      projectKey,
      kpis: {
        activeZones: 0,
        scheduledWorkOrders: 0,
        detectedCollisions: 0,
        projectedCascadeDelay: { days: 0, label: '0 Days' }
      },
      zoneMatrix: [],
      collisionSummary: {
        totalCollisions: 0,
        criticalCollisions: 0,
        zonesAffected: []
      }
    };
  }
});

/**
 * Analyze conflicts via Rovo panel invoke.
 */
resolver.define('analyzeConflicts', async ({ payload }) => {
  return analyzeSiteConflicts(payload || {});
});

/**
 * Resolve a single conflict issue from the dashboard.
 */
resolver.define('resolveConflict', async ({ payload }) => {
  const issueKey = payload && payload.issueKey;
  if (!issueKey) {
    return { success: false, error: 'issueKey is required' };
  }
  return conflictEngine.resolveConflict(issueKey);
});

/**
 * Load demo seed data into Jira and Confluence.
 */
resolver.define('loadDemoSeedData', async () => {
  return atlassianService.loadDemoSeedData();
});

/**
 * Get context graph for inspection.
 */
resolver.define('getContextGraph', async ({ payload }) => {
  return graphService.getContextGraph(payload || {});
});

// ─── Top-level Forge Function Handlers ───────────────────────────────────────
// These are referenced by manifest.yml function keys.

/**
 * Main resolver handler for the Custom UI bridge.
 */
exports.handler = resolver.getDefinitions();

/**
 * Rovo Action: analyze-site-conflicts
 */
exports.analyzeConflictsHandler = async ({ payload, context }) => {
  return analyzeSiteConflicts(payload || {});
};

/**
 * Rovo Action: apply-safe-reschedule
 */
exports.rescheduleIssueHandler = async ({ payload, context }) => {
  return applySafeReschedule(payload || {});
};

/**
 * Resolver: get context graph
 */
exports.contextGraphHandler = async ({ payload, context }) => {
  return graphService.getContextGraph(payload || {});
};

// ─── Helper Functions ────────────────────────────────────────────────────────

/**
 * Compute KPI values from Jira issues and conflict graph.
 */
function computeKpis(jiraIssues, graph) {
  const activeZones = new Set(
    jiraIssues
      .filter(i => i.labels && i.labels.some(l => l.startsWith('zone:')))
      .map(i => i.labels.find(l => l.startsWith('zone:')).replace('zone:', ''))
  ).size;

  const scheduledWorkOrders = jiraIssues.filter(
    i => i.status !== 'Done' && i.status !== 'Closed'
  ).length;

  let detectedCollisions = 0;
  if (graph.zoneCollisionReports) {
    for (const collisions of Object.values(graph.zoneCollisionReports)) {
      detectedCollisions += collisions.length;
    }
  }

  const projectedCascadeDelay = {
    days: graph.totalCascadeDelay,
    label: `${graph.totalCascadeDelay} ${graph.totalCascadeDelay === 1 ? 'Day' : 'Days'}`
  };

  return {
    activeZones,
    scheduledWorkOrders,
    detectedCollisions,
    projectedCascadeDelay
  };
}

/**
 * Build the zone-matrix table data.
 * Displays: Jira Key, Trade Crew, Zone, Window, Prerequisite, Status badge.
 */
function buildZoneMatrix(jiraIssues, graph, zoneSpecs) {
  const zoneMap = new Map();
  jiraIssues.forEach(issue => {
    const zoneLabels = (issue.labels || []).filter(l => l.startsWith('zone:'));
    if (zoneLabels.length > 0) {
      const zoneName = zoneLabels[0].replace('zone:', '');
      if (!zoneMap.has(zoneName)) {
        zoneMap.set(zoneName, []);
      }
      zoneMap.get(zoneName).push(issue);
    }
  });

  const rows = [];

  zoneMap.forEach((issues, zoneName) => {
    const sorted = [...issues].sort(
      (a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime()
    );

    const zoneSpec = zoneSpecs.find(s => s.zone === zoneName) || {};
    const mandatorySequence = zoneSpec.mandatoryTradeSequence || [];

    sorted.forEach(issue => {
      const tradeLabels = (issue.labels || []).filter(l => l.startsWith('trade:'));
      const trade = tradeLabels.length > 0 ? tradeLabels[0].replace('trade:', '') : 'Unknown';

      let prerequisite = '—';
      let prerequisiteStatus = 'On Track';

      const tradeSeqIndex = mandatorySequence.indexOf(trade);
      if (tradeSeqIndex > 0) {
        const prerequisiteTrade = mandatorySequence[tradeSeqIndex - 1];
        const prereqIssues = (zoneMap.get(zoneName) || []).filter(i =>
          (i.labels || []).some(
            l => l.startsWith('trade:') && l.replace('trade:', '') === prerequisiteTrade
          )
        );

        if (prereqIssues.length > 0) {
          const prereqIssue = prereqIssues[0];
          prerequisite = `${prereqIssue.key}: ${prereqIssue.summary}`;

          if (prereqIssue.status !== 'Done' && prereqIssue.status !== 'Completed') {
            prerequisiteStatus = 'At Risk';
          } else {
            prerequisiteStatus = 'Completed';
          }
        }
      }

      let statusBadge = 'On Track';
      let statusColor = 'green';

      const zoneCollisions = graph.zoneCollisionReports[zoneName] || [];
      const hasCollision = zoneCollisions.some(
        c =>
          c.issueKey === issue.key ||
          c.issueKeyA === issue.key ||
          c.issueKeyB === issue.key
      );

      if (hasCollision) {
        const collision = zoneCollisions.find(
          c =>
            c.issueKey === issue.key ||
            c.issueKeyA === issue.key ||
            c.issueKeyB === issue.key
        );

        if (collision && collision.severity === 'critical') {
          statusBadge = 'Collision Detected';
          statusColor = 'red';
        } else if (collision && collision.severity === 'high') {
          statusBadge = 'At Risk';
          statusColor = 'orange';
        } else {
          statusBadge = 'Collision Detected';
          statusColor = 'red';
        }
      } else if (prerequisiteStatus === 'At Risk') {
        statusBadge = 'At Risk';
        statusColor = 'orange';
      }

      rows.push({
        key: issue.key,
        summary: issue.summary,
        tradeCrew: issue.assignee || 'Unassigned',
        zone: zoneName,
        windowStart: formatDateShort(issue.startDate),
        windowEnd: formatDateShort(issue.endDate),
        window: `${formatDateShort(issue.startDate)} – ${formatDateShort(issue.endDate)}`,
        prerequisite,
        prerequisiteStatus,
        statusBadge,
        statusColor,
        duedate: issue.duedate,
        startDate: issue.startDate,
        endDate: issue.endDate
      });
    });
  });

  rows.sort((a, b) => {
    const zoneCompare = a.zone.localeCompare(b.zone);
    if (zoneCompare !== 0) return zoneCompare;
    return new Date(a.startDate).getTime() - new Date(b.startDate).getTime();
  });

  return rows;
}

/**
 * Compute high-level collision summary.
 */
function computeCollisionSummary(graph) {
  let totalCollisions = 0;
  let criticalCollisions = 0;
  const zonesAffected = new Set();

  for (const [zoneName, zoneCollisions] of Object.entries(
    graph.zoneCollisionReports || {}
  )) {
    if (zoneCollisions.length > 0) {
      zonesAffected.add(zoneName);
    }
    zoneCollisions.forEach(collision => {
      totalCollisions++;
      if (collision.severity === 'critical') {
        criticalCollisions++;
      }
    });
  }

  return {
    totalCollisions,
    criticalCollisions,
    zonesAffected: Array.from(zonesAffected),
    hasCritical: criticalCollisions > 0,
    overallStatus: criticalCollisions > 0 ? 'Collision Detected' : 'On Track'
  };
}

/**
 * Format date as YYYY-MM-DD.
 */
function formatDateShort(dateStr) {
  if (!dateStr) return '—';
  const date = new Date(dateStr);
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}
