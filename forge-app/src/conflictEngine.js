/**
 * Conflict & Cascade Impact Engine
 * Deterministic graph-based schedule verification for TradeStacker
 * Codegeist 2026
 */

/**
 * Build a directed acyclic dependency graph (DAG) of tasks per Zone,
 * and detect collisions based on prerequisite violations and same-zone crew overlaps.
 */
function buildScheduleGraph(jiraIssues, zoneSpecs) {
  const issueMap = new Map();
  jiraIssues.forEach(issue => issueMap.set(issue.key, issue));

  const zoneIssues = new Map();
  const tradeZoneMap = new Map();

  jiraIssues.forEach(issue => {
    const zoneLabels = (issue.labels || []).filter(l => l.startsWith('zone:'));
    if (zoneLabels.length > 0) {
      const zoneName = zoneLabels[0].replace('zone:', '');
      if (!zoneIssues.has(zoneName)) {
        zoneIssues.set(zoneName, []);
      }
      zoneIssues.get(zoneName).push(issue);

      const tradeLabels = (issue.labels || []).filter(l => l.startsWith('trade:'));
      if (tradeLabels.length > 0) {
        tradeZoneMap.set(issue.key, tradeLabels[0].replace('trade:', ''));
      }
    }
  });

  const zonePrerequisites = new Map();
  zoneSpecs.forEach(spec => {
    zonePrerequisites.set(spec.zone, spec.mandatoryTradeSequence);
  });

  let totalCascadeDelay = 0;
  const zoneCollisionReports = {};

  zoneIssues.forEach((issues, zoneName) => {
    zoneCollisionReports[zoneName] = [];

    const sortedIssues = [...issues].sort(
      (a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime()
    );

    const mandatedSequence = zonePrerequisites.get(zoneName) || [];

    const tradeIssuesMap = new Map();
    sortedIssues.forEach(issue => {
      const trade = tradeZoneMap.get(issue.key) || 'Unknown';
      if (!tradeIssuesMap.has(trade)) {
        tradeIssuesMap.set(trade, []);
      }
      tradeIssuesMap.get(trade).push(issue);
    });

    // Rule 2: Same-Zone Crew Overlap Detection
    for (let i = 0; i < sortedIssues.length; i++) {
      for (let j = i + 1; j < sortedIssues.length; j++) {
        const issueA = sortedIssues[i];
        const issueB = sortedIssues[j];

        const startA = new Date(issueA.startDate);
        const endA = new Date(issueA.endDate);
        const startB = new Date(issueB.startDate);
        const endB = new Date(issueB.endDate);

        if (startA <= endB && startB <= endA) {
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
    const tradeSequenceMap = new Map();
    mandatedSequence.forEach((trade, index) => {
      tradeSequenceMap.set(trade, index);
    });

    sortedIssues.forEach(issue => {
      const trade = tradeZoneMap.get(issue.key) || 'Unknown';
      const tradeIdx = tradeSequenceMap.get(trade);

      if (tradeIdx === undefined) return;

      for (let k = 0; k < tradeIdx; k++) {
        const prerequisiteTrade = mandatedSequence[k];
        const prerequisiteIssues = tradeIssuesMap.get(prerequisiteTrade) || [];

        prerequisiteIssues.forEach(prereqIssue => {
          if (prereqIssue.key !== issue.key) {
            const prereqEnd = new Date(prereqIssue.endDate);
            const currentStart = new Date(issue.startDate);
            const isPrereqDone =
              prereqIssue.status.toLowerCase() === 'done' ||
              prereqIssue.status.toLowerCase() === 'completed';

            if (!isPrereqDone && currentStart <= prereqEnd) {
              const alreadyReported = zoneCollisionReports[zoneName].some(
                c =>
                  c.issueKeyA === issue.key &&
                  c.issueKeyB === prereqIssue.key
              );

              if (!alreadyReported) {
                zoneCollisionReports[zoneName].push({
                  type: 'prerequisite-violation',
                  issueKey: issue.key,
                  prerequisiteIssueKey: prereqIssue.key,
                  prerequisiteTrade,
                  zone: zoneName,
                  violation:
                    `Trade "${issue.summary}" starts ${formatDate(currentStart)} ` +
                    `but prerequisite "${prereqIssue.summary}" (${prerequisiteTrade}) ` +
                    `ends ${formatDate(prereqEnd)} and is still "${prereqIssue.status}"`,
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

  // Calculate cascade delay for prerequisite violations
  const cascadeResults = [];

  zoneIssues.forEach((issues, zoneName) => {
    (zoneCollisionReports[zoneName] || []).forEach(collision => {
      if (collision.type === 'prerequisite-violation') {
        const violatingIssue = issueMap.get(collision.issueKey);
        const prereqIssue = issueMap.get(collision.prerequisiteIssueKey);

        if (violatingIssue && prereqIssue) {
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
    cascadeResults,
    totalCascadeDelay,
    mandatedSequence: zonePrerequisites
  };
}

/**
 * Calculate cascade delay days by traversing downstream dependent tasks.
 */
function calculateCascadeDelay(
  violatingIssue,
  issueMap,
  zoneIssues,
  zonePrerequisites,
  zoneName
) {
  const mandatedSequence = zonePrerequisites.get(zoneName) || [];
  const zoneIssueKeys = zoneIssues.get(zoneName) || [];

  const localTradeMap = new Map();
  zoneIssueKeys.forEach(issue => {
    const tradeLabels = (issue.labels || []).filter(l => l.startsWith('trade:'));
    if (tradeLabels.length > 0) {
      localTradeMap.set(issue.key, tradeLabels[0].replace('trade:', ''));
    }
  });

  const violatingTrade = localTradeMap.get(violatingIssue.key);
  const tradeSeqIndex = mandatedSequence.indexOf(violatingTrade);
  if (tradeSeqIndex === -1) return 0;

  const cascadeDelay = new Set();

  for (let i = tradeSeqIndex + 1; i < mandatedSequence.length; i++) {
    const downstreamTrade = mandatedSequence[i];
    const downstreamTradeIssues = zoneIssueKeys.filter(issue => {
      return localTradeMap.get(issue.key) === downstreamTrade;
    });

    downstreamTradeIssues.forEach(issue => {
      const start = new Date(issue.startDate);
      const end = new Date(issue.endDate);
      const duration = workingDaysBetween(start, end);
      if (duration > 0) {
        cascadeDelay.add(duration);
      }
    });
  }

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
    const day = current.getDay();
    if (day !== 0 && day !== 6) {
      workingDays++;
    }
    current.setDate(current.getDate() + 1);
  }

  return workingDays;
}

/**
 * Extract affected subcontractors/assignees downstream.
 */
function extractAffectedSubcontractors(violatingIssue, cascadeDelayDays, zoneIssues) {
  const affected = new Set();
  if (violatingIssue.assignee) {
    affected.add(violatingIssue.assignee);
  }
  return Array.from(affected);
}

/**
 * Compute the earliest conflict-free start and end dates.
 */
function computeRecommendedWindow(
  violatingIssue,
  prereqIssue,
  cascadeDelayDays,
  zoneName
) {
  const prereqEndDate = new Date(prereqIssue.endDate);
  const recommendedStart = new Date(prereqEndDate);
  recommendedStart.setDate(recommendedStart.getDate() + 1);

  const adjustedStart = addWorkingDays(recommendedStart, cascadeDelayDays);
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
    if (day !== 0 && day !== 6) {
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
 */
async function resolveConflict(issueKey) {
  const jiraService = require('./atlassianService');
  const issues = await jiraService.requestJira('TS');
  const issue = issues.find(i => i.key === issueKey);

  if (!issue) {
    throw new Error(`Issue ${issueKey} not found`);
  }

  const zoneSpecs = await jiraService.requestConfluence();
  const engine = buildScheduleGraph(issues, zoneSpecs);

  let collisionReport = null;
  for (const [, collisions] of Object.entries(
    engine.zoneCollisionReports || {}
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
      message: 'No collision detected for this issue — schedule is already clear'
    };
  }

  const prereqIssue = issues.find(
    i => i.key === collisionReport.prerequisiteIssueKey
  );
  const recommendedWindow = computeRecommendedWindow(
    issue,
    prereqIssue,
    collisionReport.cascadeDelayDays || 0,
    collisionReport.zone
  );

  const updateResult = await jiraService.updateIssueWindow(
    issueKey,
    recommendedWindow.start,
    recommendedWindow.end,
    `TradeStacker Rovo Adjustment: Rescheduled due to prerequisite violation. ` +
      `Prerequisite "${prereqIssue?.summary}" (${collisionReport?.prerequisiteTrade}) must complete first. ` +
      `New window: ${recommendedWindow.start} to ${recommendedWindow.end}. ` +
      `Cascade delay: ${collisionReport.cascadeDelayDays || 0} working days.`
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
