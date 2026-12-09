import api, { route } from '@forge/api';
import { parseJson, textToAdf } from './jira.js';

// Action: create-issue (CREATE)
// Creates a Jira issue via POST /rest/api/3/issue. Description, when given,
// is plain text converted to ADF. An optional duedate (YYYY-MM-DD) is
// validated strictly and passed through as the Jira `duedate` field.

// Strict YYYY-MM-DD check: shape plus a real calendar date (rejects e.g.
// 2026-02-30, which Date.parse would silently roll over).
function isValidDuedate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) {
    return false;
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day
  );
}
export async function createIssue(payload) {
  const projectKey =
    payload && typeof payload.projectKey === 'string'
      ? payload.projectKey.trim().toUpperCase()
      : '';
  const summary =
    payload && typeof payload.summary === 'string' ? payload.summary.trim() : '';
  if (!projectKey || !summary) {
    return { error: 'Both projectKey and summary are required to create an issue.' };
  }
  const issueType =
    payload && typeof payload.issueType === 'string' && payload.issueType.trim()
      ? payload.issueType.trim()
      : 'Task';

  const fields = {
    project: { key: projectKey },
    summary,
    issuetype: { name: issueType },
  };
  if (payload && typeof payload.description === 'string' && payload.description.trim()) {
    fields.description = textToAdf(payload.description);
  }
  if (
    payload &&
    payload.duedate !== undefined &&
    payload.duedate !== null &&
    payload.duedate !== ''
  ) {
    const duedate = typeof payload.duedate === 'string' ? payload.duedate.trim() : '';
    if (!isValidDuedate(duedate)) {
      return {
        error: `Invalid duedate "${payload.duedate}": expected a real calendar date in YYYY-MM-DD format.`,
      };
    }
    fields.duedate = duedate;
  }

  const response = await api.asUser().requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  });

  const data = await parseJson(response, 'issue creation');
  if (data.error) {
    return { error: data.error };
  }
  return {
    created: true,
    key: data.key,
    id: data.id,
    browsePath: `/browse/${data.key}`,
  };
}
