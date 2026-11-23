/**
 * Teamwork Graph Context Layer
 * Normalized graph nodes and edges representing cross-product entities
 * TradeStacker Codegeist 2026
 */

const { invoke } = require('@forge/bridge');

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
 * Exposes nodes and edges for Rovo Agent and Dashboard UI inspection.
 *
 * @param {Array} jiraIssues - Array of Jira issue objects
 * @param {Array} zoneSpecs - Array of Confluence zone specification objects
 * @returns {Object} Graph with nodes and edges
 */
function buildContextGraph(jiraIssues, zoneSpecs) {
  const nodes = [];
  const edges = [];

  // Build issue map
  const issueMap = new Map();
  jiraIssues.forEach(issue => {
    issueMap.set(issue.key, issue);
  });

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
    nodes.push({
      id: `zone-${spec.zone.replace(' ', '-')}`,
      type: NodeType.SITE_ZONE,
      label: spec.zone,
      metadata: { tradeSequence: spec.mandatoryTradeSequence }
    });

    // Edge: ZONE -> GOVERNED_BY_SPEC (Confluence spec)
    nodes.push({
      id: `spec-${spec.zone.replace(' ', '-')}`,
      type: NodeType.CONFLUENCE_SPEC,
      label: `Zone Prerequisite: ${spec.zone}`,
      metadata: { zone: spec.zone }
    });

    edges.push({
      source: `zone-${spec.zone.replace(' ', '-')}`,
      target: `spec-${spec.zone.replace(' ', '-')}`,
      type: EdgeType.GOVERNED_BY_SPEC
    });
  });

  // Work order nodes from Jira
  jiraIssues.forEach(issue => {
    // Extract zone label
    const zoneLabels = issue.labels.filter(l => l.startsWith('zone:'));
    const tradeLabels = issue.labels.filter(l => l.startsWith('trade:'));

    // Node: Jira Work Order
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
        target: `zone-${zoneName.replace(' ', '-')}`,
        type: EdgeType.LOCATED_IN_ZONE
      });
    }

    // Edge: WORK_ORDER -> ASSIGNED_TO_CREW
    if (issue.assignee && issue.assignee !== 'Unassigned') {
      const crewId = `crew-${issue.assignee.toLowerCase().replace(/\s+/g, '-')}`;
      // Crew node if not already exists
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

    // Edge: WORK_ORDER -> GOVERNED_BY_SPEC (through zone)
    if (zoneLabels.length > 0) {
      const zoneRef = `zone-${zoneLabels[0].replace('zone:', '')}`;
      edges.push({
        source: `workorder-${issue.key}`,
        target: zoneRef,
        type: EdgeType.GOVERNED_BY_SPEC
      });
    }
  });

  // --- EDGES: Prerequisite relationships within zones ---
  // Build prerequisite edges based on mandated trade sequences

  // Group issues by zone
  const zoneIssuesMap = new Map(); // zoneName -> [issue, ...]
  zoneSpecs.forEach(spec => {
    if (!zoneIssuesMap.has(spec.zone)) {
      zoneIssuesMap.set(spec.zone, []);
    }
  });

  jiraIssues.forEach(issue => {
    const zoneLabels = issue.labels.filter(l => l.startsWith('zone:'));
    if (zoneLabels.length > 0) {
      zoneIssuesMap.get(zoneLabels[0].replace('zone:', '')).push(issue);
    }
  });

  // Add prerequisite edges based on mandated trade sequence
  zoneSpecs.forEach(spec => {
    const mandatedSequence = spec.mandatoryTradeSequence || [];
    const zoneIssues = zoneIssuesMap.get(spec.zone) || [];

    // Create trade-to-issue mapping for this zone
    const tradeIssueMap = new Map(); // tradeName -> issue key
    zoneIssues.forEach(issue => {
      const tradeLabels = issue.labels.filter(l => l.startsWith('trade:'));
      if (tradeLabels.length > 0) {
        tradeIssueMap.set(tradeLabels[0].replace('trade:', ''), issue.key);
      }
    });

    // Add REQUIRES_PREREQUISITE edges between consecutive trades in the sequence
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
          metadata: {
            prerequisiteTrade,
            currentTrade,
            zone: spec.zone
          }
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
    getZoneByName: name => nodes.find(n => n.type === NodeType.SITE_ZONE && n.label === name)
  };
}

/**
 * Get the full context graph for the active project.
 * Resolver for both Rovo Agent and Dashboard UI.
 *
 * @param {Object} args - Optional arguments { projectKey?: string }
 * @returns {Promise<Object>} Graph with nodes and edges
 */
async function getContextGraph(args = {}) {
  const projectKey = args.projectKey || 'TS';

  try {
    // Fetch Jira issues
    const atlassianService = require('./atlassianService');
    const jiraIssues = await atlassianService.requestJira(projectKey);

    // Fetch Confluence zone specs
    const zoneSpecs = await atlassianService.requestConfluence();

    // Build the context graph
    return buildContextGraph(jiraIssues, zoneSpecs);
  } catch (error) {
    console.error('Error building context graph:', error);

    // Return minimal fallback graph
    return {
      nodes: [],
      edges: [],
      nodeCount: 0,
      edgeCount: 0,
      getNodesByType: () => [],
      getEdgesByType: () => [],
      getIssueByKey: () => null,
      getZoneByName: () => null,
      error: error.message
    };
  }
}

/**
 * Get a specific issue's context path (traversal) through the dependency graph.
 * Returns the path from this issue through prerequisites and dependents.
 *
 * @param {String} issueKey - Jira issue key
 * @param {Object} graph - Graph object from getContextGraph()
 * @returns {Object} Context path with traversal details
 */
function getIssueContextPath(issueKey, graph) {
  const issue = graph.getIssueByKey(issueKey);
  if (!issue) {
    return { error: `Issue ${issueKey} not found in graph` };
  }

  const path = {
    issueKey,
    issueSummary: issue.summary,
    zone: issue.metadata.zone,
    trade: issue.metadata.trade,
    traversal: [],
    rootCause: ''
  };

  // Find prerequisite edges (edges going INTO this issue)
  const incomingEdges = graph.getEdgesByType(EdgeType.REQUIRES_PREREQUISITE).filter(
    e => e.target === `workorder-${issueKey}`
  );

  // Find locale edges
  const zoneEdges = graph.getEdgesByType(EdgeType.LOCATED_IN_ZONE).filter(
    e => e.source === `workorder-${issueKey}`
  );

  // Build traversal path
  if (incomingEdges.length > 0) {
    path.traversal = incomingEdges.map(edge => ({
      type: edge.type,
      from: edge.source,
      fromKey: edge.source.replace('workorder-', ''),
      metadata: edge.metadata
    }));
  }

  if (zoneEdges.length > 0) {
    path.zoneContext = zoneEdges.map(edge => ({
      type: edge.type,
      zone: edge.target.replace('zone-', '').replace('-', ' ')
    }));
  }

  // Generate root cause summary
  if (incomingEdges.length > 0) {
    const prereq = incomingEdges[0].metadata;
    path.rootCause = `Issue "${issueKey}" requires prerequisite "${prereq.prerequisiteTrade}" ` +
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
  EdgeType,
  NodeType as nodeType,
  EdgeType as edgeType
};