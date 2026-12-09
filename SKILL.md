---
name: standup-triage
description: Prepare daily standup briefs, triage overdue or blocked work, and create or comment on Jira issues through the Standup Triage MCP tools, using only live Jira data. For any brief, summary or status question, call get-standup-snapshot first, quote its numbers verbatim, then drill down with search-issues.
---

# Standup Triage MCP

This skill describes how an external MCP client should use the four tools exposed by the
**Standup Triage Assistant** Forge app (`rovo:mcp` module `standup-triage-mcp`). Every tool runs
as the calling user against the Jira site the app is installed on, so results only include
issues that user can see.

MCP clients do **not** receive the Rovo agent's prompt. The call order and data integrity rules
below are therefore the contract for using these tools. Follow them exactly.

## Tools

| Tool | Verb | Use it for | Inputs | Returns |
|---|---|---|---|---|
| `get-standup-snapshot` | GET | First call for any standup brief, daily summary, "what is the team working on", or "how is project X doing" question | `projectKey` (required, for example `KAN`), `staleDays` (optional integer 1–90, default 7), `timezone` (optional IANA name, default `UTC`) | Counts and issue keys per category for all unresolved issues in one project (see below) |
| `search-issues` | GET | Drill-down details (title, status, assignee, due date, priority, type) and ad-hoc JQL questions | `jql` (required), `maxResults` (optional 1–50, default 25) | `{ count, hasMore, issues[] }`, with no total |
| `create-issue` | CREATE | Creating an issue when the user explicitly asks to | `projectKey`, `summary` (required); `description`, `issueType` (default Task), `duedate` (YYYY-MM-DD) optional | New issue key |
| `comment-issue` | CREATE | Adding a comment when the user explicitly asks to | `issueKey`, `comment` (required) | New comment id |

### What `get-standup-snapshot` returns

The snapshot runs one base JQL (`project = "KEY" AND statusCategory != Done ORDER BY updated DESC`),
fetches every unresolved issue with pagination, up to 1000 issues, and classifies them in code:

| Field | Meaning |
|---|---|
| `overdue` | `duedate` is before today in `timezone`. Keys are ordered by due date, earliest first |
| `dueSoon` | today ≤ `duedate` ≤ today + 3 days in `timezone`. Keys are ordered by due date |
| `updatedLast24h` | `updated` falls within the last 24 hours (absolute time). **Unresolved issues only** |
| `stalled` | `updated` is older than `staleDays` days (absolute time) |
| `blocked` | Has an inward "is blocked by" link to an unresolved issue, or its status is named Blocked or Impeded |
| `highPriorityUnassigned` | Priority is Highest or High and there is no assignee |
| `assigneeLoad` | Object `{ displayName: count }` of unresolved issues per assignee, including `Unassigned`. Sorted by count, highest first |

Each category is `{ count, keys[] }`. Other fields: `project`, `timezone`, `generatedAt` (ISO),
`today`, `staleDays` (the value actually used, after clamping), `totalUnresolved` (number of issues actually fetched),
`fetchedCount`, `truncated`, `truncationReason`, `limit`, `baseJql`, `criteria` (the exact
boundaries used, for example `duedate < 2026-12-09 (Asia/Shanghai)`) and `dataWarnings[]`.

Illustrative shape only. This is not real data, and you must never quote it as data:

```json
{
  "project": "ABC",
  "timezone": "Asia/Shanghai",
  "generatedAt": "2026-01-01T00:00:00.000Z",
  "today": "2026-01-01",
  "staleDays": 7,
  "totalUnresolved": 0,
  "fetchedCount": 0,
  "truncated": false,
  "truncationReason": null,
  "limit": 1000,
  "baseJql": "project = \"ABC\" AND statusCategory != Done ORDER BY updated DESC",
  "overdue": { "count": 0, "keys": [] },
  "dueSoon": { "count": 0, "keys": [] },
  "updatedLast24h": { "count": 0, "keys": [] },
  "stalled": { "count": 0, "keys": [] },
  "blocked": { "count": 0, "keys": [] },
  "highPriorityUnassigned": { "count": 0, "keys": [] },
  "assigneeLoad": {},
  "criteria": { "...": "..." },
  "dataWarnings": []
}
```

## Call order

### 1. Standup brief, daily summary, or project status

1. If the user has not named a project, **ask for the project key** (for example `KAN`). Do not
   call any tool without a project scope.
2. Call **`get-standup-snapshot` once** with `projectKey`. Pass `timezone` as the user's IANA
   timezone when you know it (for example `Asia/Shanghai`). If you omit it, tell the user that
   dates were evaluated in UTC. Pass `staleDays` only if the user asked for a different
   threshold.
3. **Quote every count and key verbatim.** Do not recount, round, estimate, re-sort, merge or
   drop keys, and do not add keys that are not in the snapshot. If `truncated` is `true`, say the
   snapshot stopped at `fetchedCount` issues and present totals as "at least N".
4. **Drill down only as needed** with `search-issues` to get titles, statuses, assignees and due
   dates for snapshot keys:
   `jql: "key in (KEY-1, KEY-2, ...) ORDER BY duedate ASC"`, `maxResults: 50`, with at most 50
   keys per call. Drill-down details enrich the lines. They never change snapshot counts. If a
   key is missing from the drill-down, or the drill-down errors (for example because an issue
   was deleted or moved since the snapshot), keep the key as the snapshot listed it and say
   its details could not be retrieved.
5. Present:
   - One context line with `totalUnresolved`, `timezone` and `today`.
   - These sections in order, each header showing its snapshot count: **Overdue**, **Due soon
     (next 3 days)**, **Recently updated (last 24h, unresolved only)**, **Blocked**, **Stalled**,
     **High priority unassigned**, **Assignee load**.
   - One line per issue: key, title, status, assignee, due date. Flag unassigned overdue issues
     explicitly.
   - If a section's count is 0, still print its header with "No issues matched this condition".
6. If the user also wants recently **completed** work, which the snapshot excludes, run
   `search-issues` with `project = KEY AND statusCategory = Done AND updated >= -24h ORDER BY updated DESC`
   and present it as a separate section.

### 2. Overdue / blocked triage

Run `search-issues` with
`project = KEY AND statusCategory != Done AND (duedate < now() OR status in (Blocked, Impeded) OR labels = blocked) ORDER BY duedate ASC, priority DESC`.
Group the results into Overdue and Blocked. Suggest one concrete next step per issue. Add a
comment with `comment-issue` **only after the user confirms**.

### 3. Create and comment

- `create-issue` needs a project key and a summary. Ask for whichever is missing. Default the
  type to Task. Pass `description` or `duedate` only if the user provided them, and never invent
  a due date. Report the returned key exactly.
- `comment-issue` needs an exact issue key, either named by the user or returned by a tool in
  this conversation, plus the comment text. Confirm with the user if either is ambiguous.

### 4. Ad-hoc questions about existing issues

Use `search-issues` with an explicit JQL. Its result has no total: `hasMore: true` means more
issues matched than were returned, so say "at least N".

## Data integrity rules (highest priority)

- Every fact you state about an issue (key, title, status, assignee, due date, priority) must
  come from a tool result in the current conversation. Counts and keys may come from
  `get-standup-snapshot`. Titles, statuses, assignees, due dates and priorities come from
  `search-issues`. Never invent, guess or recall issue keys, titles, statuses or dates.
- When a category or search is empty, say plainly that no issues matched that condition. Never
  fill the gap with plausible examples. Never turn an empty date-based result into "the project
  has no open or active work", because a project can hold many unresolved issues that have no
  due date or were not updated recently.
- Do not recompute snapshot categories from `search-issues` results. JQL date functions in
  `search-issues` use the Jira user's profile timezone, while the snapshot uses its `timezone`
  input, so the two can legitimately disagree near day boundaries. The snapshot is the source of
  truth for counts.
- If a tool returns `error`, report the error honestly and stop. Do not retry with fabricated
  parameters, and do not present partial or remembered data as if it had been retrieved.
- Only claim that an issue was created or a comment was added after the tool returns the new
  issue key or comment id.
- Use issue keys verbatim. Show dates as Jira returns them (YYYY-MM-DD). Answer in the user's
  language.

## Errors you may see

| Situation | Result |
|---|---|
| Missing or malformed `projectKey` | `{ "error": "A project key is required..." }` or `{ "error": "\"x y\" is not a valid Jira project key..." }`, with no Jira call |
| Invalid `timezone` | `{ "error": "Invalid timezone \"...\". Pass an IANA timezone name...", "project": "KEY" }`, with no Jira call |
| Project does not exist, or the user cannot browse it | Jira's own message passed through, typically `Jira issue search failed: The value 'KEY' does not exist for the field 'project'.` |
| Failure on a later page | `error` names the failing page and how many issues had been fetched. `fetchedBeforeError` is diagnostic only. No partial counts are returned |

## Known limitations

- **Snapshot cap of 1000 unresolved issues.** Larger projects return `truncated: true`, and every
  count is then a lower bound. `dataWarnings` explains why.
- **Timezone defaults to UTC.** "Today", overdue and due-soon depend on `timezone`. Always pass
  the user's IANA timezone when known. The 24-hour and stalled windows are absolute time spans
  and do not depend on the timezone.
- **`updatedLast24h` covers unresolved issues only**, because the snapshot's base query excludes
  Done.
- **Blocked detection is heuristic.** It relies on the "is blocked by" link (Blocks link type) and
  on statuses named Blocked or Impeded. Issues that only carry a `blocked` label are found by the
  triage JQL in `search-issues`, not by the snapshot.
- **`assigneeLoad` is keyed by display name**, so two people with the same display name are
  merged.
- **`search-issues` returns at most 50 issues per call and no total.**
- **`rovo:mcp` is a Preview module.** Tool availability, naming and schemas exposed to MCP clients
  may change, and some clients may show these tools under a prefixed name.
- The app only has `read:jira-work` and `write:jira-work`. It cannot read users, boards, sprints
  or anything outside Jira issues.
