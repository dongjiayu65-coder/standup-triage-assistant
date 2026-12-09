# Privacy Policy — Standup Triage Assistant

_Last updated: 2026-12-09_

Standup Triage Assistant is an Atlassian Forge app for Jira Cloud,
developed by DJY66 for the Codegeist 2026 hackathon.

## What the app accesses

The app runs entirely on Atlassian Forge infrastructure and acts **as the
signed-in user** who invokes it. With the Jira scopes `read:jira-work` and
`write:jira-work` it can:

- search and read issues on the Jira site where it is installed, and
- create issues and add comments, only when a user explicitly asks.

The app only ever sees issues that the invoking user is allowed to see.

## What the app stores

**Nothing.** The app has no database, no external servers, and no
analytics. It does not store, transmit, or sell personal data. Issue data
flows from Jira to the app's functions and back to the requesting user or
AI client within a single request, and is not retained afterwards.

## Third parties

The app sends no data to any third party. When used through Rovo or an
external MCP client, those platforms process the conversation under their
own privacy policies.

## Contact

Questions about this policy: open an issue at
https://github.com/dongjiayu65-coder/standup-triage-assistant/issues
