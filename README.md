# Standup Triage Assistant

A Forge app for Jira Cloud that prepares daily standup briefs and triages
overdue or blocked work from **live Jira data only**. It ships as two modules
that share the same four actions:

- a **Rovo agent** (`rovo:agent`) that teams talk to in Rovo Chat, and
- an **MCP server** (`rovo:mcp`) that exposes the same tools to external MCP
  clients, with a public [SKILL.md](SKILL.md) describing the call order and
  data-integrity contract (MCP clients never see the agent prompt, so the
  rules travel with the tools).

Built for Atlassian Codegeist 2026 (Apps for Software Teams; Rovo agents and
Atlassian MCP bonus tracks).

## The four actions

| Action | What it does |
|---|---|
| `get-standup-snapshot` | Fetches **all** unresolved issues of one project (paginated, cap 1000, truncation reported honestly) and classifies them **in code** with explicit date math: overdue, due in 3 days, updated in 24h, stalled, blocked (open "is blocked by" link or Blocked/Impeded status), high-priority unassigned, and load per assignee. Returns counts + issue keys as structured JSON, with the exact criteria and timezone used. |
| `search-issues` | JQL search via `POST /rest/api/3/search/jql`, returning a compact issue list for drill-downs and ad-hoc questions. |
| `create-issue` | Creates an issue; optional due date is validated as a real calendar date in `YYYY-MM-DD` form. |
| `comment-issue` | Adds a plain-text comment (converted to ADF) to an issue. |

The snapshot exists because an LLM should not do arithmetic over search
results: counts computed in code cannot be hallucinated, re-sorted, or
dropped. The agent prompt requires the brief to quote snapshot counts and
keys verbatim, then drill down with `search-issues` for titles and details.

## Data integrity rules

- Every issue fact comes from an action result in the current conversation.
- An empty category is reported as "no issues matched this condition" —
  never rephrased as "the project has no pending work".
- Errors are reported honestly; partial snapshot counts are never returned
  (a failed page fetch returns an error, not incomplete totals).
- The app only requests `read:jira-work` and `write:jira-work`.

## Try it

1. Install the app on a Jira Cloud site (installation link is provided on
   the Devpost project page).
2. Create a project and a few issues with due dates (yesterday, tomorrow,
   next week), then open Rovo Chat, pick **Standup Triage Assistant**, and
   ask: *"Prepare today's standup brief for project KEY"*.
3. Or connect an MCP client to the app's Forge MCP endpoint and follow
   [SKILL.md](SKILL.md).

## Known limitations

- Snapshot covers at most 1000 unresolved issues per project; larger
  projects get `truncated: true` and counts are lower bounds.
- "Today" for due-date checks uses the snapshot's `timezone` input
  (IANA name, default UTC).
- Blocked detection is heuristic: the "is blocked by" link and
  Blocked/Impeded status names; a `blocked` label alone is found by the
  triage JQL, not the snapshot.
- `rovo:mcp` is a Preview module; tool naming/exposure may change.

## Support and privacy

- Support: [GitHub Issues](https://github.com/dongjiayu65-coder/standup-triage-assistant/issues)
- Privacy: [PRIVACY.md](PRIVACY.md) — the app stores no personal data and
  runs entirely on Atlassian Forge infrastructure.
