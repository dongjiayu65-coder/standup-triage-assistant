import api, { route } from '@forge/api';
import { parseJson, textToAdf } from './jira.js';

// Action: comment-issue (CREATE)
// Adds a comment to an existing issue via
// POST /rest/api/3/issue/{issueIdOrKey}/comment. Comment text is plain text
// converted to ADF.
export async function commentIssue(payload) {
  const issueKey =
    payload && typeof payload.issueKey === 'string'
      ? payload.issueKey.trim().toUpperCase()
      : '';
  const comment =
    payload && typeof payload.comment === 'string' ? payload.comment.trim() : '';
  if (!issueKey || !comment) {
    return { error: 'Both issueKey and comment are required to add a comment.' };
  }

  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: textToAdf(comment) }),
    });

  const data = await parseJson(response, 'adding a comment');
  if (data.error) {
    return { error: data.error };
  }
  return {
    commented: true,
    issueKey,
    commentId: data.id,
  };
}
