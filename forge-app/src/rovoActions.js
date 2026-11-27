/**
 * Rovo Agent Action Handlers
 * TradeStacker Site Coordinator - analyze-site-conflicts and apply-safe-reschedule
 * Codegeist 2026
 */

const conflictEngine = require('./conflictEngine');
const graphService = require('./graphService');
const atlassianService = require('./atlassianService');

/**
 * Rovo Action: analyze-site-conflicts
 * Runs the Conflict Impact Engine across the active project.
 */
async function analyzeSiteConflicts(args = {}) {
  const projectKey = args.projectKey || 'TS';

  try {
    const jiraIssues = await atlassianService.requestJira(projectKey);
    const zoneSpecs = await atlassianService.requestConfluence();
    const graph = conflictEngine.buildScheduleGraph(jiraIssues, zoneSpecs);
    const contextGraph = graphService.buildContextGraph(jiraIssues, zoneSpecs);

    const formattedResults = formatConflictAnalysis(graph, jiraIssues, zoneSpecs);
    enrichWithGraphTraversals(formattedResults, contextGraph);

    const allZones = new Set();
    jiraIssues.forEach(i => {
      (i.labels || [])
        .filter(l => l.startsWith('zone:'))
        .forEach(l => allZones.add(l.replace('zone:', '')));
    });

    return {
      success: true,
      projectKey,
      totalIssues: jiraIssues.length,
      totalZones: allZones.size,
      collisionSummary: {
        totalCollisions: formattedResults.totalCollisions,
        criticalCollisions: formattedResults.criticalCollisions,
        highSeverityCollisions: formattedResults.highSeverityCollisions,
        zonesAffected: formattedResults.zonesAffected
      },
      collisions: formattedResults.collisions,
      cascadeDelay: {
        totalDelayDays: graph.totalCascadeDelay,
        affectedSubcontractors: [
          ...new Set(
            formattedResults.collisions
              .flatMap(c => c.affectedSubcontractors)
              .filter(Boolean)
          )
        ]
      },
      recommendations: formattedResults.recommendations,
      generatedAt: new Date().toISOString()
    };
  } catch (error) {
    console.error('Error analyzing site conflicts:', error);
    return { success: false, error: error.message, projectKey };
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatConflictAnalysis(graph, jiraIssues, zoneSpecs) {
  const collisions = [];
  const zonesAffected = new Set();
  let totalCollisions = 0;
  let criticalCollisions = 0;
  let highSeverityCollisions = 0;

  for (const [zoneName, zoneCollisions] of Object.entries(
    graph.zoneCollisionReports || {}
  )) {
    if (zoneCollisions.length === 0) continue;
    zonesAffected.add(zoneName);

    zoneCollisions.forEach(collision => {
      totalCollisions++;

      let severity = 'medium';
      if (collision.severity === 'critical') {
        criticalCollisions++;
        severity = 'critical';
      } else if (collision.severity === 'high') {
        highSeverityCollisions++;
        severity = 'high';
      }

      const zoneIssues = graph.zoneIssues ? graph.zoneIssues.get(zoneName) || [] : [];
      const violatingIssue = zoneIssues.find(
        i =>
          i.key === collision.issueKey ||
          i.key === collision.issueKeyA ||
          i.key === collision.issueKeyB
      );
      const prerequisiteIssue = zoneIssues.find(
        i => i.key === collision.prerequisiteIssueKey
      );

      collisions.push({
        id: `${collision.type}-${zoneName}-${totalCollisions}`,
        type: collision.type,
        severity,
        zone: collision.zone,
        issueKey:
          collision.issueKey || collision.issueKeyA || collision.issueKeyB,
        issueSummary: violatingIssue ? violatingIssue.summary : 'Unknown',
        prerequisiteIssueKey: collision.prerequisiteIssueKey,
        prerequisiteSummary: prerequisiteIssue
          ? prerequisiteIssue.summary
          : 'Unknown',
        prerequisiteTrade: collision.prerequisiteTrade || 'Unknown',
        window:
          collision.currentWindow || collision.windowA || collision.windowB,
        prerequisiteWindow: collision.prerequisiteWindow,
        cascadeDelayDays: collision.cascadeDelayDays || 0,
        affectedSubcontractors: violatingIssue
          ? [violatingIssue.assignee || 'Unknown']
          : ['Unknown'],
        recommendedWindow: collision.recommendedWindow || null,
        rootCause:
          collision.violation ||
          getRootCause(collision, violatingIssue, prerequisiteIssue),
        status:
          severity === 'critical'
            ? 'Collision Detected'
            : severity === 'high'
            ? 'At Risk'
            : 'On Track'
      });
    });
  }

  const recommendations = generateAggregateRecommendations(collisions, zoneSpecs);

  return {
    totalCollisions,
    criticalCollisions,
    highSeverityCollisions,
    zonesAffected: Array.from(zonesAffected),
    collisions,
    recommendations
  };
}

function getRootCause(collision, violatingIssue, prerequisiteIssue) {
  if (collision.type === 'prerequisite-violation') {
    return (
      collision.violation ||
      `Trade "${violatingIssue?.summary}" starts before prerequisite "${prerequisiteIssue?.summary}" is complete in zone "${collision.zone}".`
    );
  }
  if (collision.type === 'same-zone-crew-overlap') {
    return `Two trades (${collision.tradeA} and ${collision.tradeB}) are scheduled in zone "${collision.zone}" with overlapping dates.`;
  }
  return 'Collision detected';
}

function generateAggregateRecommendations(collisions, zoneSpecs) {
  const recommendations = [];
  const byZone = {};
  collisions.forEach(c => {
    if (!byZone[c.zone]) byZone[c.zone] = [];
    byZone[c.zone].push(c);
  });

  for (const [zoneName, zoneCollisions] of Object.entries(byZone)) {
    const zoneSpec = zoneSpecs.find(s => s.zone === zoneName) || {};
    const mandatorySequence = zoneSpec.mandatoryTradeSequence || [];
    const criticalOnes = zoneCollisions.filter(c => c.severity === 'critical');

    if (criticalOnes.length > 0) {
      recommendations.push({
        priority: 'high',
        zone: zoneName,
        action: 'Reschedule critical path collisions first',
        affectedTrades: criticalOnes.map(c => c.issueSummary).join(', '),
        recommendedSequence: mandatorySequence,
        message: `${criticalOnes.length} critical collision(s) in ${zoneName}. Re-align trades: ${mandatorySequence.join(' → ')}`
      });
    }

    const atRisk = zoneCollisions.filter(c => c.severity === 'high');
    if (atRisk.length > 0) {
      recommendations.push({
        priority: 'medium',
        zone: zoneName,
        action: 'Monitor and adjust before critical path is impacted',
        affectedTrades: atRisk.map(c => c.issueSummary).join(', '),
        message: `${atRisk.length} high-severity overlap(s) in ${zoneName}. Review dates to prevent cascade delays.`
      });
    }
  }

  if (collisions.length === 0) {
    recommendations.push({
      priority: 'info',
      zone: 'All Zones',
      action: 'No conflicts detected — schedule is clear',
      message:
        'All work orders are properly sequenced and within zone prerequisites. No rescheduling required.'
    });
  }

  return recommendations;
}

function enrichWithGraphTraversals(formattedResults, contextGraph) {
  formattedResults.collisions.forEach(collision => {
    if (collision.issueKey) {
      const contextPath = graphService.getIssueContextPath(
        collision.issueKey,
        contextGraph
      );

      if (!contextPath.error) {
        collision.teamworkGraphPath = {
          issueKey: collision.issueKey,
          traversal: contextPath.traversal,
          zoneContext: contextPath.zoneContext,
          rootCause: contextPath.rootCause,
          affectedNodes:
            contextPath.traversal.length > 0
              ? [
                  collision.issueKey,
                  ...contextPath.traversal.slice(0, 3).map(t => t.fromKey)
                ]
              : [collision.issueKey]
        };
      }
    }
  });
}

/**
 * Rovo Action: apply-safe-reschedule
 */
async function applySafeReschedule(args) {
  const issueKey = args && args.issueKey;

  if (!issueKey) {
    return {
      success: false,
      error: 'issueKey is required for apply-safe-reschedule action'
    };
  }

  try {
    const jiraIssues = await atlassianService.requestJira('TS');
    const zoneSpecs = await atlassianService.requestConfluence();
    const graph = conflictEngine.buildScheduleGraph(jiraIssues, zoneSpecs);

    let collisionReport = null;
    for (const [, collisions] of Object.entries(
      graph.zoneCollisionReports || {}
    )) {
      const found = collisions.find(
        c =>
          c.issueKey === issueKey ||
          c.issueKeyA === issueKey ||
          c.issueKeyB === issueKey
      );
      if (found) {
        collisionReport = found;
        break;
      }
    }

    if (!collisionReport) {
      return {
        success: false,
        message: `No collision detected for issue ${issueKey}. Schedule may already be clear.`,
        issueKey
      };
    }

    const prerequisiteIssue = jiraIssues.find(
      i => i.key === collisionReport.prerequisiteIssueKey
    );
    const violatingIssue = jiraIssues.find(
      i => i.key === (collisionReport.issueKey || issueKey)
    );

    if (!prerequisiteIssue || !violatingIssue) {
      return {
        success: false,
        error: 'Could not find prerequisite or violating issue',
        issueKey
      };
    }

    const recommendedWindow = conflictEngine.computeRecommendedWindow(
      violatingIssue,
      prerequisiteIssue,
      collisionReport.cascadeDelayDays || 0,
      collisionReport.zone
    );

    const updateResult = await atlassianService.updateIssueWindow(
      issueKey,
      recommendedWindow.start,
      recommendedWindow.end,
      `TradeStacker Safe Reschedule: Auto-resolved by Rovo Agent "TradeStacker Site Coordinator". ` +
        `Prerequisite "${prerequisiteIssue.summary}" (${collisionReport.prerequisiteTrade}) must complete first. ` +
        `New schedule: ${recommendedWindow.start} to ${recommendedWindow.end}. ` +
        `Cascade delay: ${collisionReport.cascadeDelayDays || 0} working days. ` +
        `Root cause: ${collisionReport.violation || 'Prerequisite violation detected'}`
    );

    return {
      success: updateResult.success,
      issueKey,
      action: 'apply-safe-reschedule',
      prerequisiteIssueKey: collisionReport.prerequisiteIssueKey,
      prerequisiteIssueSummary: prerequisiteIssue.summary,
      zone: collisionReport.zone,
      originalWindow: {
        start: violatingIssue.startDate,
        end: violatingIssue.endDate
      },
      newWindow: {
        start: recommendedWindow.start,
        end: recommendedWindow.end
      },
      cascadeDelayDays: collisionReport.cascadeDelayDays || 0,
      rootCause: collisionReport.violation,
      commentAdded: updateResult.commentAdded,
      updatedAt: new Date().toISOString()
    };
  } catch (error) {
    console.error(`Error applying safe reschedule for ${issueKey}:`, error);
    return { success: false, error: error.message, issueKey };
  }
}

module.exports = {
  analyzeSiteConflicts,
  applySafeReschedule
};
