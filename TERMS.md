# Terms of Service — Standup Triage Assistant

_Last updated: 2026-12-13_

Standup Triage Assistant is an Atlassian Forge app for Jira Cloud,
developed by DJY66 for the Codegeist 2026 hackathon. By installing or
using the app, you agree to these terms.

## What the app does

The app builds standup briefs from Jira issue data and, when a user
explicitly asks, creates issues and adds comments. It runs entirely on
Atlassian Forge infrastructure and acts **as the signed-in user** who
invokes it, using the Jira scopes `read:jira-work` and
`write:jira-work`. It only ever sees issues that the invoking user is
allowed to see.

## Your responsibilities

- You are responsible for the content of issues and comments created
  through the app, and for confirming write actions before they run.
- You must use the app in compliance with your Atlassian agreement,
  your organization's policies, and applicable law.
- Do not use the app to access data you are not authorized to access.

## Data

The app stores nothing: it has no database, no external servers, and
no analytics. Issue data is processed within a single request and is
not retained afterwards. See the Privacy Policy (PRIVACY.md) for
details.

## Availability and changes

The app is provided for evaluation in connection with Codegeist 2026.
Features may change or be discontinued at any time, including after
the hackathon ends. The external MCP (rovo:mcp) module is an Atlassian
Preview feature and may not function as described; the Rovo agent is
the primary path.

## Disclaimer and liability

The app is provided "as is", without warranty of any kind, express or
implied, including fitness for a particular purpose. To the maximum
extent permitted by law, the developer is not liable for any damages
arising from the use or inability to use the app, including loss of
data or incorrect issue information. Always verify brief contents
against Jira before acting on them.

## Contact

Questions about these terms: open an issue at
https://github.com/dongjiayu65-coder/standup-triage-assistant/issues
