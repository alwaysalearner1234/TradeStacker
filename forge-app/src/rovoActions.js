/**
 * Rovo Agent Action Handlers
 * TradeStacker Site Coordinator - analyze-site-conflicts and apply-safe-reschedule
 * Codegeist 2026
 */

const { invoke } = require('@forge/bridge');
const conflictEngine = require('./conflictEngine');
const graphService = require('./graphService');
const atlassianService = require('./atlassianService');

/**
 * Rovo Action: analyze-site-conflicts
 * Runs the Conflict Impact Engine across the active project.
 * Returns structured JSON detailing every collision, missing prerequisite,
 * downstream delay in days, affected crews, and exact reschedule recommendations.
 *
 * @param {Object} args - Action arguments (optional)
 * @param {String} args.projectKey - Jira project key (defaults to 'TS')
 * @returns {Promise<Object>} Structured conflict analysis results
 */
async function analyzeSiteConflicts(args = {}) {
  const projectKey = args.projectKey || 'TS';

  try {
    // 1. Fetch Jira issues
    const jiraIssues = await atlassianService.requestJira(projectKey);

    // 2. Fetch Confluence zone specs
    const zoneSpecs = await atlassianService.requestConfluence();

    // 3. Build schedule graph and detect collisions
    const graph = conflictEngine.buildScheduleGraph(jiraIssues, zoneSpecs);

    // 4. Format results for Rovo Agent consumption
    const formattedResults = formatConflictAnalysis(graph, jiraIssues, zoneSpecs);

    // 5. enrich with Teamwork Graph traversal paths
    const enrichedResults = enrichWithGraphTraversals(formattedResults, graph, jiraIssues);

    return {
      success: true,
      projectKey,
      totalIssues: jiraIssues.length,
      totalZones: new Set(jiraIssues.map(i => i.labels.filter(l => l.startsWith('zone:')).map(l => l.replace('zone:', '')))).size,
      collisionSummary: {
        totalCollisions: formattedResults.totalCollisions,
        criticalCollisions: formattedResults.criticalCollisions,
        highSeverityCollisions: formattedResults.highSeverityCollisions,
        zonesAffected: formattedResults.zonesAffected
      },
      collisions: formattedResults.collisions,
      cascadeDelay: {
        totalDelayDays: graph.totalCascadeDelay,
        affectedSubcontractors: [...new Set(formattedResults.collisions.flatMap(c => c.affectedSubcontractors).filter(Boolean))]
      },
      recommendations: formattedResults.recommendations,
      generatedAt: new Date().toISOString()
    };
  } catch (error) {
    console.error('Error analyzing site conflicts:', error);
    return {
      success: false,
      error: error.message,
      projectKey: args.projectKey || 'TS'
    };
  }
}

/**
 * Format the raw conflict engine output into structured Rovo response.
 */
function formatConflictAnalysis(graph, jiraIssues, zoneSpecs) {
  const collisions = [];
  const zonesAffected = new Set();
  let totalCollisions = 0;
  let criticalCollisions = 0;
  let highSeverityCollisions = 0;

  // Iterate through all zones and their collisions
  for (const [zoneName, zoneCollisions] of Object.entries(graph.zoneCollisionReports)) {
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

      // Get issue details
      const violatingIssue = graph.zoneIssues.get(zoneName)
        ? graph.zoneIssues.get(zoneName).find(i => i.key === collision.issueKey || i.key === collision.issueKeyA || i.key === collision.issueKeyB)
        : null;

      const prerequisiteIssue = graph.zoneIssues.get(zoneName)
        ? graph.zoneIssues.get(zoneName).find(i => i.key === collision.prerequisiteIssueKey)
        : null;

      // Get assignee info
      const affectedCrews = violatingIssue
        ? [violatingIssue.assignee || 'Unknown']
        : ['Unknown'];

      collisions.push({
        id: `${collision.type}-${zoneName}-${Date.now()}`,
        type: collision.type,
        severity,
        zone: collision.zone,
        issueKey: collision.issueKey || collision.issueKeyA || collision.issueKeyB,
        issueSummary: violatingIssue ? violatingIssue.summary : 'Unknown',
        prerequisiteIssueKey: collision.prerequisiteIssueKey,
        prerequisiteSummary: prerequisiteIssue ? prerequisiteIssue.summary : 'Unknown',
        prerequisiteTrade: collision.prerequisiteTrade || 'Unknown',
        window: collision.currentWindow || collision.windowA || collision.windowB,
        prerequisiteWindow: collision.prerequisiteWindow,
        cascadeDelayDays: collision.cascadeDelayDays || 0,
        affectedSubcontractors: affectedCrews,
        recommendedWindow: collision.recommendedWindow || null,
        rootCause: collision.violation || getRootCause(collision, violatingIssue, prerequisiteIssue),
        status: severity === 'critical' ? 'Collision Detected' :
                severity === 'high' ? 'At Risk' : 'On Track'
      });

      // Store for recommendation generation
      if (!collision.recommendedWindow) {
        if (prerequisiteIssue && violatingIssue) {
          const recommended = computeRecommendedWindowForCollision(
            violatingIssue,
            prerequisiteIssue,
            (collision.cascadeDelayDays || 0),
            collision.zone
          );
          collision.recommendedWindow = recommended;
        }
      }
    });
  }

  // Generate aggregate recommendations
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

/**
 * Get root cause text for a collision.
 */
function getRootCause(collision, violatingIssue, prerequisiteIssue) {
  if (collision.type === 'prerequisite-violation') {
    return collision.violation || `Trade "${violatingIssue?.summary}" starts before prerequisite "${prerequisiteIssue?.summary}" is complete in zone "${collision.zone}".`;
  } else if (collision.type === 'same-zone-crew-overlap') {
    return `Two trades (${collision.tradeA} and ${collision.tradeB}) are scheduled in zone "${collision.zone}" with overlapping dates.`;
  }
  return 'Collision detected';
}

/**
 * Compute recommended window for a single collision.
 */
function computeRecommendedWindowForCollision(violatingIssue, prereqIssue, cascadeDelayDays, zoneName) {
  const prereqEndDate = new Date(prereqIssue.endDate);
  const recommendedStart = new Date(prereqEndDate);
  recommendedStart.setDate(recommendedStart.getDate() + 1);

  const adjustedStart = addWorkingDays(recommendedStart, cascadeDelayDays);
  const typicalDurationDays = 10;
  const recommendedEnd = addWorkingDays(adjustedStart, typicalDurationDays);

  return {
    start: adjustedStart.toISOString().split('T')[0],
    end: recommendedEnd.toISOString().split('T')[0],
    description: `Conflict-free window after ${prereqIssue.summary} completes (${cascadeDelayDays} day cascade delay)`
  };
}

/**
 * Add working days to a date.
 */
function addWorkingDays(startDate, workingDays) {
  const date = new Date(startDate);
  let added = 0;

  while (added < workingDays) {
    date.setDate(date.getDate() + 1);
    const day = date.getDay();
    if (day !== 0 && day !== 6) {
      added++;
    }
  }

  return date;
}

/**
 * Generate aggregate recommendations across all collisions.
 */
function generateAggregateRecommendations(collisions, zoneSpecs) {
  const recommendations = [];

  // Group by zone for targeted recommendations
  const byZone = {};
  collisions.forEach(c => {
    if (!byZone[c.zone]) byZone[c.zone] = [];
    byZone[c.zone].push(c);
  });

  for (const [zoneName, zoneCollisions] of Object.entries(byZone)) {
    const zoneSpec = zoneSpecs.find(s => s.zone === zoneName) || {};
    const mandatorySequence = zoneSpec.mandatoryTradeSequence || [];

    // Find the most critical collision in this zone
    const criticalOnes = zoneCollisions.filter(c => c.severity === 'critical');

    if (criticalOnes.length > 0) {
      const mostCritical = criticalOnes[0];
      recommendations.push({
        priority: 'high',
        zone: zoneName,
        action: 'Reschedule critical path collisions first',
        affectedTrades: criticalOnes.map(c => c.issueSummary).join(', '),
        recommendedSequence: mandatorySequence,
        message: ` ${criticalOnes.length} critical collision(s) detected in ${zoneName}. ` +
          `Re-align trades according to prerequisite sequence: ${mandatorySequence.join(' -> ')}`
      });
    }

    // Check for at-risk issues
    const atRisk = zoneCollisions.filter(c => c.severity === 'high');
    if (atRisk.length > 0) {
      recommendations.push({
        priority: 'medium',
        zone: zoneName,
        action: 'Monitor and adjust before critical path is impacted',
        affectedTrades: atRisk.map(c => c.issueSummary).join(', '),
        message: ` ${atRisk.length} high-severity overlap(s) in ${zoneName}. ` +
          `Review dates to prevent cascade delays.`
      });
    }
  }

  // If no collisions, all clear
  if (collisions.length === 0) {
    recommendations.push({
      priority: 'info',
      zone: 'All Zones',
      action: 'No conflicts detected - schedule is clear',
      message: 'All work orders are properly sequenced and within zone prerequisites. No rescheduling required.'
    });
  }

  return recommendations;
}

/**
 * Enrich collision results with Teamwork Graph traversal paths.
 */
function enrichWithGraphTraversals(formattedResults, graph, jiraIssues) {
  // Add context path to each collision
  formattedResults.collisions.forEach(collision => {
    if (collision.issueKey) {
      const issueKey = collision.type === 'prerequisite-violation'
        ? collision.issueKey
        : collision.issueKeyA || collision.issueKeyB;

      const issue = graph.getIssueByKey(issueKey);
      if (issue) {
        const contextPath = graphService.getIssueContextPath(issueKey, graph);

        collision.teamworkGraphPath = {
          issueKey,
          traversal: contextPath.traversal,
          zoneContext: contextPath.zoneContext,
          rootCause: contextPath.rootCause,
          affectedNodes: contextPath.traversal.length > 0
            ? [issueKey, ...contextPath.traversal.slice(0, 3).map(t => t.fromKey)]
            : [issueKey]
        };
      }
    }
  });

  return formattedResults;
}

/**
 * Rovo Action: apply-safe-reschedule
 * Shifts the Jira issue to its calculated conflict-free window,
 * adds a Jira comment citing the Confluence prerequisite rule,
 * and returns the updated schedule state.
 *
 * @param {Object} args - Action arguments
 * @param {String} args.issueKey - Jira issue key to reschedule
 * @returns {Promise<Object>} Updated schedule state after reschedule
 */
async function applySafeReschedule(args) {
  const issueKey = args.issueKey;

  if (!issueKey) {
    return {
      success: false,
      error: 'issueKey is required for apply-safe-reschedule action'
    };
  }

  try {
    // 1. Fetch fresh data
    const jiraIssues = await atlassianService.requestJira('TS');
    const zoneSpecs = await atlassianService.requestConfluence();

    // 2. Build graph and find collision for this issue
    const graph = conflictEngine.buildScheduleGraph(jiraIssues, zoneSpecs);

    // Find the collision report for this issue
    let collisionReport = null;
    for (const [zoneName, collisions] of Object.entries(graph.zoneCollisionReports)) {
      const found = collisions.find(c =>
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

    // 3. Get prerequisite issue
    const prerequisiteIssue = jiraIssues.find(i => i.key === collisionReport.prerequisiteIssueKey);
    const violatingIssue = jiraIssues.find(i => i.key === collisionReport.issueKey);

    if (!prerequisiteIssue || !violatingIssue) {
      return {
        success: false,
        error: 'Could not find prerequisite or violating issue',
        issueKey
      };
    }

    // 4. Compute recommended conflict-free window
    const recommendedWindow = conflictEngine.computeRecommendedWindow(
      violatingIssue,
      prerequisiteIssue,
      collisionReport.cascadeDelayDays || 0,
      collisionReport.zone
    );

    // 5. Update the issue window with audit comment
    const updateResult = await atlassianService.updateIssueWindow(
      issueKey,
      recommendedWindow.start,
      recommendedWindow.end,
      `TradeStacker Safe Reschedule: Auto-resolved by Rovo Agent "TradeStacker Site Coordinator". ` +
      `Prerequisite "${prerequisiteIssue.summary}" (${collisionReport.prerequisiteTrade}) must complete first. ` +
      `New schedule: ${recommendedWindow.start} to ${recommendedWindow.end}. ` +
      `Cascade delay: ${collisionReport.cascadeDelayDays} working days. ` +
      `Root cause: ${collisionReport.violation || 'Prerequisite violation detected'}`
    );

    // 6. Return updated schedule state
    return {
      success: updateResult.success,
      issueKey,
      action: 'apply-safe-reschedule',
      originalIssueKey: issueKey,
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
      cascadeDelayDays: collisionReport.cascadeDelayDays,
      rootCause: collisionReport.violation,
      commentAdded: updateResult.commentAdded,
      updatedAt: new Date().toISOString(),
      scheduleState: {
        before: {
          start: violatingIssue.startDate,
          end: violatingIssue.endDate,
          status: violatingIssue.status
        },
        after: {
          start: recommendedWindow.start,
          end: recommendedWindow.end,
          status: 'Scheduled' // Will be updated by Jira API
        }
      }
    };
  } catch (error) {
    console.error(`Error applying safe reschedule for ${issueKey}:`, error);
    return {
      success: false,
      error: error.message,
      issueKey
    };
  }
}

module.exports = {
  analyzeSiteConflicts,
  applySafeReschedule
};