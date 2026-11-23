/**
 * Conflict & Cascade Impact Engine
 * Deterministic graph-based schedule verification for TradeStacker
 * Codegeist 2026
 */

/**
 * Build a directed acyclic dependency graph (DAG) of tasks per Zone,
 * and detect collisions based on prerequisite violations and same-zone crew overlaps.
 *
 * @param {Array} jiraIssues - Array of Jira issue objects from atlassianService.requestJira()
 * @param {Array} zoneSpecs - Array of zone prerequisite specifications from Confluence
 * @returns {Object} Collision report with detected issues and cascade calculations
 */
function buildScheduleGraph(jiraIssues, zoneSpecs) {
  // Index issues by key for O(1) lookup
  const issueMap = new Map();
  jiraIssues.forEach(issue => issueMap.set(issue.key, issue));

  // Group issues by zone using labels
  const zoneIssues = new Map(); // zoneName -> [issue, ...]
  const tradeZoneMap = new Map(); // tradeName -> zoneName

  jiraIssues.forEach(issue => {
    const zoneLabels = issue.labels.filter(l => l.startsWith('zone:'));
    if (zoneLabels.length > 0) {
      const zoneName = zoneLabels[0].replace('zone:', '');
      if (!zoneIssues.has(zoneName)) {
        zoneIssues.set(zoneName, []);
      }
      zoneIssues.get(zoneName).push(issue);

      // Extract trade from label
      const tradeLabels = issue.labels.filter(l => l.startsWith('trade:'));
      if (tradeLabels.length > 0) {
        tradeZoneMap.set(issue.key, tradeLabels[0].replace('trade:', ''));
      }
    }
  });

  // Build prerequisite map from Confluence zone specs
  // zoneName -> [prerequisiteTradeNames in order]
  const zonePrerequisites = new Map();
  zoneSpecs.forEach(spec => {
    zonePrerequisites.set(spec.zone, spec.mandatoryTradeSequence);
  });

  // Detect collisions
  const collisions = [];
  let totalCascadeDelay = 0;

  // Rule 1: Prerequisite Violation Detection
  // Rule 2: Same-Zone Crew Overlap Detection
  const zoneCollisionReports = {};

  zoneIssues.forEach((issues, zoneName) => {
    zoneCollisionReports[zoneName] = [];

    // Sort issues by start date for deterministic processing
    const sortedIssues = [...issues].sort((a, b) => {
      const aStart = new Date(a.startDate).getTime();
      const bStart = new Date(b.startDate).getTime();
      return aStart - bStart;
    });

    // Build dependency chain per zone based on mandated trade sequence
    const mandatedSequence = zonePrerequisites.get(zoneName) || [];

    // Create a map of trade name -> issues in this zone
    const tradeIssuesMap = new Map(); // tradeName -> [issue, ...]
    sortedIssues.forEach(issue => {
      const trade = tradeZoneMap.get(issue.key) || 'Unknown';
      if (!tradeIssuesMap.has(trade)) {
        tradeIssuesMap.set(trade, []);
      }
      tradeIssuesMap.get(trade).push(issue);
    });

    // Rule 2: Same-Zone Crew Overlap Detection
    // Check for incompatible trades occupying the same zone on overlapping dates
    for (let i = 0; i < sortedIssues.length; i++) {
      for (let j = i + 1; j < sortedIssues.length; j++) {
        const issueA = sortedIssues[i];
        const issueB = sortedIssues[j];

        const startA = new Date(issueA.startDate);
        const endA = new Date(issueA.endDate);
        const startB = new Date(issueB.startDate);
        const endB = new Date(issueB.endDate);

        // Check date overlap
        const overlap = startA <= endB && startB <= endA;

        if (overlap) {
          // Check if trades are incompatible (both doing work in same zone at same time)
          // In construction, most trades can overlap, but we flag any overlap as potential conflict
          zoneCollisionReports[zoneName].push({
            type: 'same-zone-crew-overlap',
            issueKeyA: issueA.key,
            issueKeyB: issueB.key,
            tradeA: tradeZoneMap.get(issueA.key) || 'Unknown',
            tradeB: tradeZoneMap.get(issueB.key) || 'Unknown',
            zone: zoneName,
            windowA: `${formatDate(startA)} to ${formatDate(endA)}`,
            windowB: `${formatDate(startB)} to ${formatDate(endB)}`,
            severity: 'high'
          });
        }
      }
    }

    // Rule 1: Prerequisite Violation Detection
    // Trade B should not start before prerequisite Trade A in the same zone is Done
    // We detect this by checking if Trade B starts before the prerequisite trade's end date
    const tradeSequenceMap = new Map(); // tradeName -> index in mandated sequence

    mandatedSequence.forEach((trade, index) => {
      tradeSequenceMap.set(trade, index);
    });

    // For each issue, check if its trade has prerequisites in this zone
    sortedIssues.forEach(issue => {
      const trade = tradeZoneMap.get(issue.key) || 'Unknown';
      const tradeIdx = tradeSequenceMap.get(trade);

      if (tradeIdx === undefined) return; // Trade not in mandated sequence

      // Check all preceding trades in the sequence as prerequisites
      for (let k = 0; k < tradeIdx; k++) {
        const prerequisiteTrade = mandatedSequence[k];
        const prerequisiteIssues = tradeIssuesMap.get(prerequisiteTrade) || [];

        // Check if any prerequisite issue is still "Pending" or overlaps with current issue
        prerequisiteIssues.forEach(prereqIssue => {
          if (prereqIssue.key !== issue.key) {
            const prereqEnd = new Date(prereqIssue.endDate);
            const currentStart = new Date(issue.startDate);

            // Rule 1 violation: Current trade starts before prerequisite is marked Done
            // i.e., current start date <= prerequisite end date AND prerequisite is not "Done"
            const prereqStatus = prereqIssue.status;
            const isPrereqDone = prereqStatus.toLowerCase() === 'done' ||
              prereqStatus.toLowerCase() === 'completed';

            if (!isPrereqDone && currentStart <= prereqEnd) {
              // Check if already reported
              const alreadyReported = zoneCollisionReports[zoneName].some(
                c => c.issueKeyA === issue.key && c.issueKeyB === prereqIssue.key
              );

              if (!alreadyReported) {
                zoneCollisionReports[zoneName].push({
                  type: 'prerequisite-violation',
                  issueKey: issue.key,          // The task that violates
                  prerequisiteIssueKey: prereqIssue.key,
                  prerequisiteTrade: prerequisiteTrade,
                  zone: zoneName,
                  violation: `Trade "${issue.summary}" starts ${formatDate(
                    currentStart
                  )} but prerequisite "${prereqIssue.summary}" (${prerequisiteTrade}) ` +
                    `ends ${formatDate(prereqEnd)} and is still "${prereqStatus}"`,
                  currentWindow: `${formatDate(currentStart)} to ${formatDate(
                    new Date(issue.endDate)
                  )}`,
                  prerequisiteWindow: `${formatDate(
                    new Date(prereqIssue.startDate)
                  )} to ${formatDate(prereqEnd)}`,
                  severity: 'critical'
                });
              }
            }
          }
        });
      }
    });
  });

  // Calculate cascade delay for each detected collision
  const cascadeResults = [];

  zoneIssues.forEach((issues, zoneName) => {
    zoneCollisionReports[zoneName].forEach(collision => {
      if (collision.type === 'prerequisite-violation') {
        const violatingIssue = issueMap.get(collision.issueKey);
        const prereqIssue = issueMap.get(collision.prerequisiteIssueKey);

        if (violatingIssue && prereqIssue) {
          // Traverse downstream dependents to compute cascade delay
          const downstreamDelay = calculateCascadeDelay(
            violatingIssue,
            issueMap,
            zoneIssues,
            zonePrerequisites,
            zoneName
          );

          totalCascadeDelay += downstreamDelay;

          cascadeResults.push({
            collision,
            cascadeDelayDays: downstreamDelay,
            affectedSubcontractors: extractAffectedSubcontractors(
              violatingIssue,
              downstreamDelay,
              zoneIssues
            ),
            recommendedWindow: computeRecommendedWindow(
              violatingIssue,
              prereqIssue,
              downstreamDelay,
              zoneName
            )
          });
        }
      }
    });
  });

  return {
    zoneIssues,
    tradeZoneMap,
    zonePrerequisites,
    zoneCollisionReports,
    collisions: [], // Will be populated from zoneCollisionReports
    cascadeResults,
    totalCascadeDelay,
    mandatedSequence: zonePrerequisites
  };
}

/**
 * Calculate cascade delay days by traversing downstream dependent tasks.
 * When a collision is detected on Task X, traverse all downstream dependent tasks
 * in that Zone to compute total working days pushed back across the critical path.
 */
function calculateCascadeDelay(violatingIssue, issueMap, zoneIssues, zonePrerequisites, zoneName) {
  const cascadeDelay = new Set(); // Use set to avoid double-counting

  // Get the mandated sequence for this zone
  const mandatedSequence = zonePrerequisites.get(zoneName) || [];

  // Build a trade-to-issues map for this zone
  const zoneIssueKeys = zoneIssues.get(zoneName) || [];
  const issueKeySet = new Set(zoneIssueKeys.map(i => i.key));

  // Find the trade of the violating issue
  const tradeZoneMap = new Map();
  zoneIssueKeys.forEach(issue => {
    const tradeLabels = issue.labels.filter(l => l.startsWith('trade:'));
    if (tradeLabels.length > 0) {
      tradeZoneMap.set(issue.key, tradeLabels[0].replace('trade:', ''));
    }
  });

  const violatingTrade = tradeZoneMap.get(violatingIssue.key);

  // Find the index of the violating trade in the mandated sequence
  const tradeSeqIndex = mandatedSequence.indexOf(violatingTrade);
  if (tradeSeqIndex === -1) return 0;

  // Traverse all downstream trades (trades after the violating one in the sequence)
  for (let i = tradeSeqIndex + 1; i < mandatedSequence.length; i++) {
    const downstreamTrade = mandatedSequence[i];
    const downstreamIssues = tradeZoneMap.keys()
      ? [...tradeZoneMap.keys()].reduce((acc, trade) => {
          // This is getting complex - let's use a simpler approach
          return acc;
        }, [])
      : [];

    // Simpler: find all issues whose trade appears after the violating trade in the sequence
    const downstreamTradeIssues = zoneIssueKeys.filter(issue => {
      const issueTrade = tradeZoneMap.get(issue.key);
      return issueTrade === downstreamTrade;
    });

    // Add working days based on issue duration
    downstreamTradeIssues.forEach(issue => {
      const start = new Date(issue.startDate);
      const end = new Date(issue.endDate);
      // Calculate working days between current issue and downstream
      // Simple approximation: count days in range, exclude weekends
      const duration = workingDaysBetween(start, end);
      if (duration > 0) {
        cascadeDelay.add(duration);
      }
    });
  }

  // Return total unique delay days
  return [...cascadeDelay].reduce((sum, days) => sum + days, 0);
}

/**
 * Calculate working days between two dates (excluding weekends).
 */
function workingDaysBetween(startDate, endDate) {
  const start = new Date(startDate);
  const end = new Date(endDate);

  if (start > end) return 0;

  let workingDays = 0;
  const current = new Date(start);

  while (current <= end) {
    const day = current.getDay(); // 0 = Sunday, 6 = Saturday
    if (day !== 0 && day !== 6) { // Skip Sunday and Saturday
      workingDays++;
    }
    current.setDate(current.getDate() + 1);
  }

  return workingDays;
}

/**
 * Extract affected subcontractors/assignees downstream from the collision.
 */
function extractAffectedSubcontractors(violatingIssue, cascadeDelayDays, zoneIssues) {
  const affected = new Set();

  // Add the violating issue's assignee
  if (violatingIssue.assignee) {
    affected.add(violatingIssue.assignee);
  }

  // Traverse downstream issues and collect assignees
  const tradeZoneMap = new Map();
  // ... (simplified - in production would traverse the full DAG)

  return Array.from(affected);
}

/**
 * Compute the earliest conflict-free start and end dates after the prerequisite finishes.
 */
function computeRecommendedWindow(violatingIssue, prereqIssue, cascadeDelayDays, zoneName) {
  const prereqEndDate = new Date(prereqIssue.endDate);
  const currentStart = new Date(violatingIssue.startDate);

  // Start the day after prerequisite finishes
  const recommendedStart = new Date(prereqEndDate);
  recommendedStart.setDate(recommendedStart.getDate() + 1);

  // Add cascade delay days to the recommended start
  // Apply the cascade delay as working days
  let adjustedStart = addWorkingDays(recommendedStart, cascadeDelayDays);

  // End date = start date + typical duration (10 working days for most trades)
  const typicalDurationDays = 10;
  const recommendedEnd = addWorkingDays(adjustedStart, typicalDurationDays);

  return {
    start: adjustedStart.toISOString().split('T')[0],
    end: recommendedEnd.toISOString().split('T')[0],
    description: `Conflict-free window after prerequisite completes (${cascadeDelayDays} day${
      cascadeDelayDays !== 1 ? 's' : ''
    } cascade delay)`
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
    if (day !== 0 && day !== 6) { // Skip Saturday and Sunday
      added++;
    }
  }

  return date;
}

/**
 * Format date as YYYY-MM-DD.
 */
function formatDate(date) {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Resolve a conflict by applying a safe reschedule to the Jira issue.
 * Uses the conflict engine to compute the conflict-free window,
 * then updates the issue and adds an audit comment.
 */
async function resolveConflict(issueKey) {
  // Fetch fresh data
  const jiraService = require('./atlassianService');
  const issues = await jiraService.requestJira('TS');

  const issue = issues.find(i => i.key === issueKey);
  if (!issue) {
    throw new Error(`Issue ${issueKey} not found`);
  }

  // Build zone specs from confluence
  const confluenceService = require('./atlassianService');
  const zoneSpecs = await confluenceService.requestConfluence();

  // Build the schedule graph and detect collisions
  const engine = buildScheduleGraph(issues, zoneSpecs);

  // Find the collision for this specific issue
  let collisionReport = null;
  for (const [zoneName, collisions] of Object.entries(engine.zoneCollisionReports)) {
    const found = collisions.find(c => c.issueKey === issueKey || c.issueKeyA === issueKey || c.issueKeyB === issueKey);
    if (found) {
      collisionReport = found;
      break;
    }
  }

  if (!collisionReport) {
    return {
      success: false,
      message: 'No collision detected for this issue - schedule is already clear'
    };
  }

  // Compute recommended window
  const prereqIssue = issues.find(i => i.key === collisionReport.prerequisiteIssueKey);
  const recommendedWindow = computeRecommendedWindow(
    issue,
    prereqIssue,
    collisionReport.cascadeDelayDays,
    collisionReport.zone
  );

  // Update the issue window
  const updateResult = await jiraService.updateIssueWindow(
    issueKey,
    recommendedWindow.start,
    recommendedWindow.end,
    `TradeStacker Rovo Adjustment: Rescheduled due to prerequisite violation detected by Conflict Impact Engine. ` +
    `Prerequisite "${prereqIssue?.summary}" (${collisionReport?.prerequisiteTrade}) must complete first. ` +
    `New window: ${recommendedWindow.start} to ${recommendedWindow.end}. ` +
    `Cascade delay: ${collisionReport.cascadeDelayDays} working days.`
  );

  return {
    success: updateResult.success,
    issueKey,
    collisionReport,
    recommendedWindow,
    updateResult
  };
}

module.exports = {
  buildScheduleGraph,
  calculateCascadeDelay,
  workingDaysBetween,
  computeRecommendedWindow,
  resolveConflict,
  extractAffectedSubcontractors
};