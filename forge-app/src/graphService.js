/**
 * Teamwork Graph Context Layer
 * Normalized graph nodes and edges representing cross-product entities
 * TradeStacker Codegeist 2026
 */

const atlassianService = require('./atlassianService');

/**
 * Graph node types
 */
const NodeType = {
  PROJECT: 'Project',
  SITE_ZONE: 'SiteZone',
  TRADE_CREW: 'TradeCrew',
  JIRA_WORK_ORDER: 'JiraWorkOrder',
  CONFLUENCE_SPEC: 'ConfluenceSpec'
};

/**
 * Edge types representing relationships
 */
const EdgeType = {
  LOCATED_IN_ZONE: 'LOCATED_IN_ZONE',
  REQUIRES_PREREQUISITE: 'REQUIRES_PREREQUISITE',
  ASSIGNED_TO_CREW: 'ASSIGNED_TO_CREW',
  GOVERNED_BY_SPEC: 'GOVERNED_BY_SPEC'
};

/**
 * Build the complete context graph from Jira issues and Confluence zone specs.
 *
 * @param {Array} jiraIssues - Array of Jira issue objects
 * @param {Array} zoneSpecs - Array of Confluence zone specification objects
 * @returns {Object} Graph with nodes and edges
 */
function buildContextGraph(jiraIssues, zoneSpecs) {
  const nodes = [];
  const edges = [];

  const issueMap = new Map();
  jiraIssues.forEach(issue => issueMap.set(issue.key, issue));

  // --- NODES ---

  // Project node
  nodes.push({
    id: 'project-tradestacker',
    type: NodeType.PROJECT,
    label: 'TradeStacker Project',
    metadata: { key: 'TS' }
  });

  // Zone nodes from Confluence specs
  zoneSpecs.forEach(spec => {
    const zoneId = `zone-${spec.zone.replace(/\s+/g, '-')}`;
    const specId = `spec-${spec.zone.replace(/\s+/g, '-')}`;

    nodes.push({
      id: zoneId,
      type: NodeType.SITE_ZONE,
      label: spec.zone,
      metadata: { tradeSequence: spec.mandatoryTradeSequence }
    });

    nodes.push({
      id: specId,
      type: NodeType.CONFLUENCE_SPEC,
      label: `Zone Prerequisite: ${spec.zone}`,
      metadata: { zone: spec.zone }
    });

    edges.push({
      source: zoneId,
      target: specId,
      type: EdgeType.GOVERNED_BY_SPEC
    });
  });

  // Work order nodes from Jira
  jiraIssues.forEach(issue => {
    const zoneLabels = (issue.labels || []).filter(l => l.startsWith('zone:'));
    const tradeLabels = (issue.labels || []).filter(l => l.startsWith('trade:'));

    nodes.push({
      id: `workorder-${issue.key}`,
      type: NodeType.JIRA_WORK_ORDER,
      label: `${issue.key}: ${issue.summary}`,
      metadata: {
        status: issue.status,
        assignee: issue.assignee,
        zone: zoneLabels[0] || 'Unzoned',
        trade: tradeLabels[0] || 'Unknown',
        duedate: issue.duedate,
        startDate: issue.startDate,
        endDate: issue.endDate
      }
    });

    // Edge: WORK_ORDER -> LOCATED_IN_ZONE
    if (zoneLabels.length > 0) {
      const zoneName = zoneLabels[0].replace('zone:', '');
      edges.push({
        source: `workorder-${issue.key}`,
        target: `zone-${zoneName.replace(/\s+/g, '-')}`,
        type: EdgeType.LOCATED_IN_ZONE
      });
    }

    // Edge: WORK_ORDER -> ASSIGNED_TO_CREW
    if (issue.assignee && issue.assignee !== 'Unassigned') {
      const crewId = `crew-${issue.assignee.toLowerCase().replace(/\s+/g, '-')}`;
      if (!nodes.some(n => n.id === crewId)) {
        nodes.push({
          id: crewId,
          type: NodeType.TRADE_CREW,
          label: issue.assignee,
          metadata: { assignee: issue.assignee }
        });
      }
      edges.push({
        source: `workorder-${issue.key}`,
        target: crewId,
        type: EdgeType.ASSIGNED_TO_CREW
      });
    }
  });

  // --- EDGES: Prerequisite relationships within zones ---
  const zoneIssuesMap = new Map();
  zoneSpecs.forEach(spec => zoneIssuesMap.set(spec.zone, []));

  jiraIssues.forEach(issue => {
    const zoneLabels = (issue.labels || []).filter(l => l.startsWith('zone:'));
    if (zoneLabels.length > 0) {
      const zoneName = zoneLabels[0].replace('zone:', '');
      if (zoneIssuesMap.has(zoneName)) {
        zoneIssuesMap.get(zoneName).push(issue);
      }
    }
  });

  zoneSpecs.forEach(spec => {
    const mandatedSequence = spec.mandatoryTradeSequence || [];
    const zoneIssues = zoneIssuesMap.get(spec.zone) || [];

    const tradeIssueMap = new Map();
    zoneIssues.forEach(issue => {
      const tradeLabels = (issue.labels || []).filter(l => l.startsWith('trade:'));
      if (tradeLabels.length > 0) {
        tradeIssueMap.set(tradeLabels[0].replace('trade:', ''), issue.key);
      }
    });

    for (let i = 1; i < mandatedSequence.length; i++) {
      const currentTrade = mandatedSequence[i];
      const prerequisiteTrade = mandatedSequence[i - 1];
      const currentIssueKey = tradeIssueMap.get(currentTrade);
      const prereqIssueKey = tradeIssueMap.get(prerequisiteTrade);

      if (currentIssueKey && prereqIssueKey) {
        edges.push({
          source: `workorder-${prereqIssueKey}`,
          target: `workorder-${currentIssueKey}`,
          type: EdgeType.REQUIRES_PREREQUISITE,
          metadata: { prerequisiteTrade, currentTrade, zone: spec.zone }
        });
      }
    }
  });

  return {
    nodes,
    edges,
    nodeCount: nodes.length,
    edgeCount: edges.length,
    getNodesByType: type => nodes.filter(n => n.type === type),
    getEdgesByType: type => edges.filter(e => e.type === type),
    getIssueByKey: key => issueMap.get(key),
    getZoneByName: name =>
      nodes.find(n => n.type === NodeType.SITE_ZONE && n.label === name)
  };
}

/**
 * Get the full context graph for the active project.
 */
async function getContextGraph(args = {}) {
  const projectKey = args.projectKey || 'TS';

  try {
    const jiraIssues = await atlassianService.requestJira(projectKey);
    const zoneSpecs = await atlassianService.requestConfluence();
    const graph = buildContextGraph(jiraIssues, zoneSpecs);

    // Return a serialisable subset (no functions)
    return {
      nodes: graph.nodes,
      edges: graph.edges,
      nodeCount: graph.nodeCount,
      edgeCount: graph.edgeCount
    };
  } catch (error) {
    console.error('Error building context graph:', error);
    return { nodes: [], edges: [], nodeCount: 0, edgeCount: 0, error: error.message };
  }
}

/**
 * Get a specific issue's context path through the dependency graph.
 */
function getIssueContextPath(issueKey, graph) {
  const workorderNode = graph.nodes
    ? graph.nodes.find(n => n.id === `workorder-${issueKey}`)
    : null;

  if (!workorderNode) {
    return { error: `Issue ${issueKey} not found in graph` };
  }

  const incomingEdges = (graph.edges || []).filter(
    e =>
      e.target === `workorder-${issueKey}` &&
      e.type === EdgeType.REQUIRES_PREREQUISITE
  );

  const zoneEdges = (graph.edges || []).filter(
    e =>
      e.source === `workorder-${issueKey}` &&
      e.type === EdgeType.LOCATED_IN_ZONE
  );

  const path = {
    issueKey,
    issueSummary: workorderNode.label,
    zone: workorderNode.metadata.zone,
    trade: workorderNode.metadata.trade,
    traversal: incomingEdges.map(edge => ({
      type: edge.type,
      from: edge.source,
      fromKey: edge.source.replace('workorder-', ''),
      metadata: edge.metadata
    })),
    zoneContext: zoneEdges.map(edge => ({
      type: edge.type,
      zone: edge.target.replace('zone-', '').replace(/-/g, ' ')
    })),
    rootCause: ''
  };

  if (incomingEdges.length > 0) {
    const prereq = incomingEdges[0].metadata;
    path.rootCause =
      `Issue "${issueKey}" requires prerequisite "${prereq.prerequisiteTrade}" ` +
      `to complete in zone "${prereq.zone}" before starting.`;
  } else {
    path.rootCause = `Issue "${issueKey}" has no prerequisite dependencies in the current zone.`;
  }

  return path;
}

module.exports = {
  buildContextGraph,
  getContextGraph,
  getIssueContextPath,
  NodeType,
  EdgeType
};
