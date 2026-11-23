/**
 * Forge Custom UI Resolver Entry Point
 * TradeStacker Codegeist 2026
 *
 * This module exports resolver functions that the Custom UI (embedded in Jira)
 * can call via @forge/bridge invoke. These provide the data backbone for the
 * interactive dashboard: KPI cards, zone-matrix tables, and Rovo conflict panels.
 */

const { invoke } = require('@forge/bridge');
const atlassianService = require('./atlassianService');
const conflictEngine = require('./conflictEngine');
const graphService = require('./graphService');

/**
 * Get context data for the TradeStacker dashboard.
 * Populates KPI cards, zone-matrix table, and initial collision summary.
 *
 * @param {Object} args - Resolver arguments (optional)
 * @param {String} args.projectKey - Jira project key (defaults to 'TS')
 * @returns {Object} Context data for dashboard rendering
 */
async function getContextData(args = {}) {
  const projectKey = args.projectKey || 'TS';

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
    const contextGraph = await graphService.getContextGraph({ projectKey });

    return {
      success: true,
      projectKey,
      kpis,
      zoneMatrix,
      collisionSummary,
      zoneSpecs,
      contextGraph,
      lastRefreshed: new Date().toISOString(),
      hasSeedData: jiraIssues.length > 0 ? 'loaded' : 'none'
    };
  } catch (error) {
    console.error('Error getting context data:', error);
    return {
      success: false,
      error: error.message,
      projectKey: args.projectKey || 'TS',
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
}

/**
 * Compute KPI values from Jira issues and conflict graph.
 */
function computeKpis(jiraIssues, graph) {
  const activeZones = new Set(
    jiraIssues
      .filter(i => i.labels && i.labels.some(l => l.startsWith('zone:')))
      .map(i => i.labels.find(l => l.startsWith('zone:')).replace('zone:', ''))
  ).size;

  const scheduledWorkOrders = jiraIssues.filter(i => i.status !== 'Done' && i.status !== 'Closed').length;

  const detectedCollisions = graph.totalCascadeDelay > 0 ? graph.zoneCollisionReports ? Object.values(graph.zoneCollisionReports).flat().length : 0 : 0;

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
  const zoneMap = new Map(); // zoneName -> [issue, ...]
  jiraIssues.forEach(issue => {
    const zoneLabels = issue.labels.filter(l => l.startsWith('zone:'));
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
    // Sort by start date
    const sorted = [...issues].sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime());

    // Get zone spec for prerequisite info
    const zoneSpec = zoneSpecs.find(s => s.zone === zoneName) || {};
    const mandatorySequence = zoneSpec.mandatoryTradeSequence || [];

    sorted.forEach(issue => {
      const tradeLabels = issue.labels.filter(l => l.startsWith('trade:'));
      const trade = tradeLabels.length > 0 ? tradeLabels[0].replace('trade:', '') : 'Unknown';

      // Determine prerequisite for this issue
      let prerequisite = '—';
      let prerequisiteStatus = 'On Track';

      // Check if this trade has prerequisites in the mandated sequence
      const tradeSeqIndex = mandatorySequence.indexOf(trade);
      if (tradeSeqIndex > 0 && tradeSeqIndex !== -1) {
        const prerequisiteTrade = mandatorySequence[tradeSeqIndex - 1];
        const prereqIssues = zoneMap.get(zoneName).filter(i =>
          i.labels.some(l => l.startsWith('trade:') && l.replace('trade:', '') === prerequisiteTrade)
        );

        if (prereqIssues.length > 0) {
          const prereqIssue = prereqIssues[0];
          prerequisite = `${prereqIssue.key}: ${prereqIssue.summary}`;

          // Check status: At Risk if prerequisite is Pending and overlap exists
          if (prereqIssue.status !== 'Done' && prereqIssue.status !== 'Completed') {
            prerequisiteStatus = 'At Risk';
          } else {
            prerequisiteStatus = 'Completed';
          }
        }
      }

      // Determine collision status
      let statusBadge = 'On Track';
      let statusColor = 'green';

      // Check if this issue has a collision
      const hasCollision = graph.zoneCollisionReports[zoneName] &&
        graph.zoneCollisionReports[zoneName].some(c =>
          c.issueKey === issue.key ||
          c.issueKeyA === issue.key ||
          c.issueKeyB === issue.key
        );

      if (hasCollision) {
        // Check severity
        const collision = graph.zoneCollisionReports[zoneName].find(c =>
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
      } else {
        statusBadge = 'On Track';
        statusColor = 'green';
      }

      rows.push({
        key: issue.key,
        summary: issue.summary,
        tradeCrew: issue.assignee || 'Unassigned',
        zone: zoneName,
        windowStart: formatDateShort(new Date(issue.startDate)),
        windowEnd: formatDateShort(new Date(issue.endDate)),
        window: `${formatDateShort(new Date(issue.startDate))} - ${formatDateShort(new Date(issue.endDate))}`,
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

  // Sort by zone, then by start date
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
  let zonesAffected = new Set();

  for (const [zoneName, zoneCollisions] of Object.entries(graph.zoneCollisionReports)) {
    zonesAffected.add(zoneName);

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
 * Format date as MMM D, YYYY for display.
 */
function formatDate(dateStr) {
  if (!dateStr) return '—';
  const date = new Date(dateStr);
  const options = { year: 'numeric', month: 'short', day: 'numeric' };
  return date.toLocaleDateString(undefined, options);
}

/**
 * Format date as YYYY-MM-DD (short string).
 */
function formatDateShort(dateStr) {
  if (!dateStr) return '—';
  const date = new Date(dateStr);
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Invoke helper for bridge communication.
 * Calls a Forge module function by name.
 */
async function invokeBridge(functionName, args = {}) {
  try {
    const result = await invoke(functionName, args);
    return { success: true, result };
  } catch (error) {
    console.error(`Bridge invoke error for ${functionName}:`, error);
    return { success: false, error: error.message };
  }
}

module.exports = {
  getContextData,
  computeKpis,
  buildZoneMatrix,
  computeCollisionSummary,
  formatDate,
  formatDateShort,
  invokeBridge
};