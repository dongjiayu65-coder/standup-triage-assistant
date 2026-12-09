// Shared helpers for the Jira REST calls used by the three action functions.

// Reduce a raw Jira issue to the compact shape the agent (and MCP clients)
// actually need. Keeps action results small and stops the model from having
// to dig through the full Jira field payload.
export function slimIssue(issue) {
  const f = (issue && issue.fields) || {};
  return {
    key: issue.key,
    summary: f.summary || '',
    issueType: f.issuetype ? f.issuetype.name : null,
    status: f.status ? f.status.name : null,
    statusCategory:
      f.status && f.status.statusCategory ? f.status.statusCategory.name : null,
    assignee: f.assignee ? f.assignee.displayName : null,
    dueDate: f.duedate || null,
    priority: f.priority ? f.priority.name : null,
    updated: f.updated || null,
  };
}

// Parse a Jira REST response. On success returns the decoded JSON body; on
// failure returns { error: "..." } with Jira's own error messages included,
// so the agent can report honestly instead of guessing.
export async function parseJson(response, what) {
  if (response.ok) {
    try {
      return await response.json();
    } catch {
      return {};
    }
  }
  let detail = `HTTP ${response.status}`;
  try {
    const body = await response.json();
    const messages = []
      .concat(body.errorMessages || [])
      .concat(
        Object.entries(body.errors || {}).map(([field, msg]) => `${field}: ${msg}`),
      );
    if (messages.length > 0) detail = messages.join('; ');
  } catch {
    // Keep the HTTP status as the detail.
  }
  return { error: `Jira ${what} failed: ${detail}` };
}

// Jira REST v3 expects issue descriptions and comments in Atlassian Document
// Format (ADF). Convert plain text: one paragraph per line.
export function textToAdf(text) {
  const paragraphs = String(text)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => ({
      type: 'paragraph',
      content: [{ type: 'text', text: line }],
    }));
  return {
    type: 'doc',
    version: 1,
    content:
      paragraphs.length > 0
        ? paragraphs
        : [{ type: 'paragraph', content: [{ type: 'text', text: String(text) }] }],
  };
}

export function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
