import api, { route } from '@forge/api';
import { slimIssue, parseJson, clampInt } from './jira.js';

// Fields requested from Jira: exactly what slimIssue() reads, nothing more.
const SEARCH_FIELDS = [
  'summary',
  'status',
  'assignee',
  'duedate',
  'priority',
  'issuetype',
  'updated',
];

// Action: search-issues (GET)
// Runs a JQL query via POST /rest/api/3/search/jql (the current Jira Cloud
// search endpoint; the old GET /rest/api/3/search is deprecated) and returns
// a compact issue list for standup briefs and overdue/blocked triage.
export async function searchIssues(payload) {
  const jql = payload && typeof payload.jql === 'string' ? payload.jql.trim() : '';
  if (!jql) {
    return { error: 'A JQL query is required.', count: 0, issues: [] };
  }
  const maxResults = clampInt(payload.maxResults, 1, 50, 25);

  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jql, maxResults, fields: SEARCH_FIELDS }),
    });

  const data = await parseJson(response, 'issue search');
  if (data.error) {
    return { error: data.error, count: 0, issues: [] };
  }

  const issues = (data.issues || []).map(slimIssue);
  return {
    count: issues.length,
    // The /search/jql endpoint paginates with a token instead of a total.
    hasMore: Boolean(data.nextPageToken) || data.isLast === false,
    issues,
  };
}
