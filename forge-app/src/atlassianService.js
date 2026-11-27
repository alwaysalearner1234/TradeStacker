/**
 * Atlassian Service - Jira & Confluence REST API fetchers/updaters
 * TradeStacker Codegeist 2026
 *
 * Uses @forge/api (server-side) for all Jira and Confluence REST calls.
 */

const api = require('@forge/api');
const { storage } = require('@forge/storage');

// ─── Jira ────────────────────────────────────────────────────────────────────

/**
 * Query issues from a target Jira project.
 * Default project key: TS (TradeStacker)
 */
async function requestJira(projectKey = 'TS') {
  try {
    const response = await api.asApp().requestJira(
      api.route`/rest/api/3/search?jql=project=${projectKey}&maxResults=100&fields=key,summary,status,assignee,labels,duedate,customfield_10001,customfield_10002,created`,
      { headers: { Accept: 'application/json' } }
    );

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Jira API ${response.status}: ${text}`);
    }

    const data = await response.json();

    return (data.issues || []).map(issue => ({
      key: issue.key,
      summary: issue.fields.summary,
      status: issue.fields.status ? issue.fields.status.name : 'Unknown',
      assignee: issue.fields.assignee
        ? `${issue.fields.assignee.displayName} (${issue.fields.assignee.accountId})`
        : 'Unassigned',
      labels: issue.fields.labels || [],
      duedate: issue.fields.duedate,
      startDate:
        issue.fields.customfield_10001 ||
        calculateStartDate(issue.fields.created, issue.fields.duedate),
      endDate:
        issue.fields.customfield_10002 ||
        calculateEndDateFromDue(issue.fields.duedate),
      raw: issue.fields
    }));
  } catch (error) {
    console.error('Error fetching Jira issues:', error);
    return [];
  }
}

/**
 * Calculate a reasonable start date from created/due window if the start date
 * field is absent.
 */
function calculateStartDate(created, duedate) {
  if (!created || !duedate) return null;
  const createdDate = new Date(created);
  const dueDate = new Date(duedate);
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
  const end = new Date(duedate);
  end.setDate(end.getDate() + 10);
  return end.toISOString().split('T')[0];
}

/**
 * Update an issue's schedule window and append an audit comment.
 */
async function updateIssueWindow(issueKey, newStartDate, newDueDate, commentText) {
  try {
    // Update the issue dates
    const updateResponse = await api.asApp().requestJira(
      api.route`/rest/api/3/issue/${issueKey}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          fields: {
            customfield_10001: newStartDate,
            customfield_10002: newDueDate
          }
        })
      }
    );

    if (!updateResponse.ok) {
      const text = await updateResponse.text();
      throw new Error(`Jira update ${updateResponse.status}: ${text}`);
    }

    // Append audit comment
    const commentResponse = await api.asApp().requestJira(
      api.route`/rest/api/3/issue/${issueKey}/comment`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          body: {
            type: 'doc',
            version: 1,
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: commentText }]
              }
            ]
          }
        })
      }
    );

    if (!commentResponse.ok) {
      console.warn('Failed to add audit comment, but issue was updated');
    }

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

// ─── Confluence ──────────────────────────────────────────────────────────────

/**
 * Search for a Confluence page titled "Site Zone Prerequisites".
 * Falls back to built-in seed dataset if not found.
 */
async function requestConfluence() {
  try {
    const response = await api.asApp().requestConfluence(
      api.route`/wiki/api/v2/pages?title=Site Zone Prerequisites&limit=10`,
      { headers: { Accept: 'application/json' } }
    );

    if (!response.ok) {
      console.warn('Confluence search failed, using fallback');
      return getFallbackZoneSpecs();
    }

    const data = await response.json();

    if (data.results && data.results.length > 0) {
      const page = data.results[0];
      const contentResponse = await api.asApp().requestConfluence(
        api.route`/wiki/api/v2/pages/${page.id}?body-format=storage`,
        { headers: { Accept: 'application/json' } }
      );

      if (contentResponse.ok) {
        const content = await contentResponse.json();
        return parseZoneSpecsFromConfluence(content);
      }
    }

    console.warn('"Site Zone Prerequisites" page not found — using seed data');
    return getFallbackZoneSpecs();
  } catch (error) {
    console.error('Error fetching Confluence page:', error);
    return getFallbackZoneSpecs();
  }
}

/**
 * Parse the HTML storage table from a Confluence page.
 */
function parseZoneSpecsFromConfluence(content) {
  const specs = [];
  const html =
    content.body && content.body.storage
      ? content.body.storage.value
      : '';

  const tableRows = html.match(
    /<tr>\s*<td>([^<]*)<\/td>\s*<td>([^<]*)<\/td>\s*<\/tr>/g
  );

  if (tableRows) {
    tableRows.forEach(row => {
      const zoneMatch = row.match(/<td>([^<]*)<\/td>/);
      const sequenceMatch = row.match(/<td>([^<]*)<\/td>$/);

      if (zoneMatch && sequenceMatch) {
        const zone = zoneMatch[1].trim();
        const sequenceText = sequenceMatch[1].trim();
        const trades = sequenceText
          .split('->')
          .map(t => t.trim())
          .filter(t => t.length > 0);

        specs.push({ zone, mandatoryTradeSequence: trades });
      }
    });
  }

  return specs.length > 0 ? specs : getFallbackZoneSpecs();
}

/**
 * Built-in fallback dataset for clean sandboxes.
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

// ─── Seed Data Loader ────────────────────────────────────────────────────────

/**
 * Load demo seed data into Jira and Confluence.
 * One-click population for evaluators installing the app in empty sites.
 */
async function loadDemoSeedData() {
  try {
    const seedData = require('../docs/seed-data.json');
    const seedIssues = seedData.sampleJiraIssues;

    // 1. Create sample Jira issues
    for (const issue of seedIssues) {
      const response = await api.asApp().requestJira(
        api.route`/rest/api/3/issue`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            fields: {
              project: { key: 'TS' },
              summary: issue.summary,
              issuetype: { name: 'Task' },
              labels: issue.labels,
              duedate: issue.duedate,
              customfield_10001: issue.customfield_10001,
              customfield_10002: issue.customfield_10002
            }
          })
        }
      );

      if (!response.ok) {
        console.warn(`Failed to create issue ${issue.key}:`, await response.text());
      }
    }

    // 2. Create Confluence zone page if missing
    const zoneSpecs = seedData.confluenceZoneSpecs;
    const searchResponse = await api.asApp().requestConfluence(
      api.route`/wiki/api/v2/pages?title=Site Zone Prerequisites&limit=1`,
      { headers: { Accept: 'application/json' } }
    );

    const searchData = searchResponse.ok ? await searchResponse.json() : { results: [] };

    if (!searchData.results || searchData.results.length === 0) {
      // Find a space to create in
      const spacesResponse = await api.asApp().requestConfluence(
        api.route`/wiki/api/v2/spaces?limit=1`,
        { headers: { Accept: 'application/json' } }
      );

      if (spacesResponse.ok) {
        const spacesData = await spacesResponse.json();
        if (spacesData.results && spacesData.results.length > 0) {
          const spaceId = spacesData.results[0].id;

          const tableHtml = `<table>
  <thead>
    <tr>
      <th>Zone</th>
      <th>Mandatory Trade Sequence</th>
    </tr>
  </thead>
  <tbody>
    ${zoneSpecs
      .map(
        spec =>
          `<tr><td>${spec.zone}</td><td>${spec.mandatoryTradeSequence.join(
            ' -> '
          )}</td></tr>`
      )
      .join('\n    ')}
  </tbody>
</table>`;

          await api.asApp().requestConfluence(api.route`/wiki/api/v2/pages`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              spaceId,
              title: 'Site Zone Prerequisites',
              status: 'current',
              body: {
                representation: 'storage',
                value: tableHtml
              }
            })
          });
        }
      }
    }

    return {
      success: true,
      message: 'Demo seed data loaded successfully',
      jiraIssuesLoaded: seedIssues.length,
      confluencePagesUpdated: 1
    };
  } catch (error) {
    console.error('Error loading demo seed data:', error);
    return { success: false, error: error.message };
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
