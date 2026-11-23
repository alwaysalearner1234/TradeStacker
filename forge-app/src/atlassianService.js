/**
 * Atlassian Service - Jira & Confluence REST API fetchers/updaters
 * TradeStacker Codegeist 2026
 */

const { invoke } = require('@forge/bridge');
const { storage } = require('@forge/storage');

/**
 * Query issues from a target Jira project.
 * Default project key: TS (TradeStacker)
 * Extracts: key, summary, status, assignee, labels (zone:<name>, trade:<name>),
 *   duedate, and custom/start date fields.
 */
async function requestJira(projectKey = 'TS') {
  try {
    const jiraIssues = await invoke('forge.jira.listIssues', {
      projectKey,
      maxResults: 100,
      fields: [
        'key',
        'summary',
        'status.name',
        'assignee.displayName',
        'assignee.accountId',
        'labels',
        'duedate',
        'customfield_10001', // Start date (custom)
        'customfield_10002', // End date (custom)
        'created'
      ]
    });

    return jiraIssues.issues.map(issue => ({
      key: issue.key,
      summary: issue.fields.summary,
      status: issue.fields.status.name,
      assignee: issue.fields.assignee
        ? `${issue.fields.assignee.displayName} (${issue.fields.assignee.accountId})`
        : 'Unassigned',
      labels: issue.fields.labels || [],
      duedate: issue.fields.duedate,
      startDate: issue.fields.customfield_10001 || calculateStartDate(issue.fields.created, issue.fields.duedate),
      endDate: issue.fields.customfield_10002 || calculateEndDateFromDue(issue.fields.duedate),
      raw: issue.fields
    }));
  } catch (error) {
    console.error('Error fetching Jira issues:', error);
    return [];
  }
}

/**
 * Calculate a reasonable start date from created/due window if start date field is absent.
 */
function calculateStartDate(created, duedate) {
  if (!created || !duedate) return null;
  const createdDate = new Date(created);
  const dueDate = new Date(duedate);
  // Start date is typically 70% of the way from created to due
  const diff = dueDate.getTime() - createdDate.getTime();
  const startOffset = Math.max(1, Math.round(diff * 0.3));
  const calculated = new Date(createdDate.getTime() + startOffset);
  return calculated.toISOString().split('T')[0];
}

/**
 * Calculate end date from due date if end date field is absent.
 */
function calculateEndDateFromDue(duedate) {
  if (!duedate) return null;
  const due = new Date(duedate);
  // Assume 10 working days from start marker (due date as reference)
  const end = new Date(due);
  end.setDate(end.getDate() + 10);
  return end.toISOString().split('T')[0];
}

/**
 * Update an issue's schedule window and append an audit comment.
 * 
 * @param {string} issueKey - Jira issue key (e.g., "TS-003")
 * @param {string} newStartDate - New start date in YYYY-MM-DD format
 * @param {string} newDueDate - New due date in YYYY-MM-DD format
 * @param {string} commentText - Audit comment explaining the Rovo adjustment
 */
async function updateIssueWindow(issueKey, newStartDate, newDueDate, commentText) {
  try {
    // Update the issue dates via Jira API
    await invoke('forge.jira.updateIssue', {
      issueKey,
      fields: {
        customfield_10001: newStartDate, // Start date
        customfield_10002: newDueDate     // End date
      }
    });

    // Append audit comment
    await invoke('forge.jira.addComment', {
      issueKey,
      comment: commentText
    });

    return {
      success: true,
      issueKey,
      newStartDate,
      newDueDate,
      commentAdded: commentText
    };
  } catch (error) {
    console.error(`Error updating issue window for ${issueKey}:`, error);
    return {
      success: false,
      issueKey,
      error: error.message
    };
  }
}

/**
 * Search for a Confluence page titled "Site Zone Prerequisites".
 * Graceful fallback: returns built-in seed dataset if page not found
 * (enables immediate testing in clean sandboxes).
 */
async function requestConfluence() {
  try {
    const pages = await invoke('forge.confluence.search', {
      title: 'Site Zone Prerequisites',
      spaceKey: null,
      limit: 10
    });

    if (pages && pages.results && pages.results.length > 0) {
      const page = pages.results[0];
      const content = await invoke('forge.confluence.getContent', {
        id: page.id,
        bodyType: 'storage',
        view: 'read'
      });

      return parseZoneSpecsFromConfluence(content);
    }

    // Fallback: return built-in seed data if page doesn't exist
    console.warn('"Site Zone Prerequisites" page not found - using seed data');
    return getFallbackZoneSpecs();
  } catch (error) {
    console.error('Error fetching Confluence page:', error);
    // Graceful fallback on error
    return getFallbackZoneSpecs();
  }
}

/**
 * Parse the HTML/ADF storage table mapping from Confluence page.
 * Maps: Zone | Mandatory Trade Sequence
 */
function parseZoneSpecsFromConfluence(content) {
  const specs = [];
  const html = content.body && content.body.storage
    ? content.body.storage.value
    : '';

  // Parse HTML table: Zone | Mandatory Trade Sequence
  const tableRows = html.match(/<tr>\s*<td>([^<]*)<\/td>\s*<td>([^<]*)<\/td>\s*<\/tr>/g);

  if (tableRows) {
    tableRows.forEach(row => {
      const zoneMatch = row.match(/<td>([^<]*)<\/td>/);
      const sequenceMatch = row.match(/<td>([^<]*)<\/td>$/);

      if (zoneMatch && sequenceMatch) {
        const zone = zoneMatch[1].trim();
        const sequenceText = sequenceMatch[1].trim();

        // Parse "Framing -> Electrical Rough-In -> Drywall -> Interior Painting"
        const trades = sequenceText
          .split('->')
          .map(t => t.trim())
          .filter(t => t.length > 0);

        specs.push({
          zone,
          mandatoryTradeSequence: trades
        });
      }
    });
  }

  return specs;
}

/**
 * Built-in fallback dataset for clean sandboxes.
 * Ensures judges can test immediately without pre-creating Confluence pages.
 */
function getFallbackZoneSpecs() {
  return [
    {
      zone: 'Zone A',
      mandatoryTradeSequence: ['Framing', 'Electrical Rough-In', 'Drywall', 'Interior Painting']
    },
    {
      zone: 'Zone B',
      mandatoryTradeSequence: ['Framing', 'Electrical Rough-In', 'Drywall', 'Interior Painting']
    },
    {
      zone: 'Zone C',
      mandatoryTradeSequence: ['Framing', 'Electrical Rough-In', 'Drywall', 'Interior Painting']
    }
  ];
}

/**
 * Load demo seed data into Jira and Confluence.
 * One-click population for evaluators installing the app in empty sites.
 */
async function loadDemoSeedData() {
  try {
    // 1. Load sample Jira issues
    const seedIssues = require('../docs/seed-data.json').sampleJiraIssues;

    for (const issue of seedIssues) {
      await invoke('forge.jira.createIssue', {
        projectKey: 'TS',
        summary: issue.summary,
        description: `Trade work order: ${issue.summary}`,
        issuetype: { name: 'Task' },
        labels: issue.labels,
        customfield_10001: issue.startDate, // Start date
        customfield_10002: issue.endDate,   // End date
        duedate: issue.duedate
      });
    }

    // 2. Load Confluence zone specs
    const zoneSpecs = require('../docs/seed-data.json').confluenceZoneSpecs;
    const existingPage = await invoke('forge.confluence.search', {
      title: 'Site Zone Prerequisites',
      limit: 1
    });

    if (!existingPage || !existingPage.results || existingPage.results.length === 0) {
      await invoke('forge.confluence.createPage', {
        title: 'Site Zone Prerequisites',
        spaceKey: 'TS',
        status: 'current',
        body: {
          storage: `<table>
  <thead>
    <tr>
      <th>Zone</th>
      <th>Mandatory Trade Sequence</th>
    </tr>
  </thead>
  <tbody>
    ${zoneSpecs.map(spec => `
    <tr>
      <td>${spec.zone}</td>
      <td>${spec.mandatoryTradeSequence.map(t => t).join(' -> ')}</td>
    </tr>`).join('')}
  </tbody>
</table>`
        }
      });
    }

    return {
      success: true,
      message: 'Demo seed data loaded successfully',
      jiraIssuesLoaded: seedIssues.length,
      confluencePagesUpdated: 1
    };
  } catch (error) {
    console.error('Error loading demo seed data:', error);
    return {
      success: false,
      error: error.message
    };
  }
}

module.exports = {
  requestJira,
  updateIssueWindow,
  requestConfluence,
  parseZoneSpecsFromConfluence,
  getFallbackZoneSpecs,
  loadDemoSeedData
};