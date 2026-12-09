import api, { route } from '@forge/api';
import { slimIssue, parseJson, clampInt } from './jira.js';

// Action: get-standup-snapshot (GET)
// Pulls every unresolved issue of one project with a single base JQL via
// POST /rest/api/3/search/jql (token pagination, no total) and classifies
// the issues in code with explicit date math. No JQL relative date functions
// (now(), -24h, 3d) are used, so "today" is decided in the caller's timezone
// rather than the Jira user's profile timezone, and every category is
// computed from the same fetched set of issues.

// Fields requested from Jira: what slimIssue() reads, plus issuelinks for
// blocker detection (handled locally here; jira.js stays unchanged).
const SNAPSHOT_FIELDS = [
  'summary',
  'status',
  'assignee',
  'duedate',
  'priority',
  'issuetype',
  'updated',
  'issuelinks',
];

const PAGE_SIZE = 100;
const MAX_ISSUES = 1000;
// Safety valve against a paginator that never ends. 1000 issues at a page
// size of 100 needs 10 pages; this leaves room for smaller server pages.
const MAX_PAGES = 40;
const DUE_SOON_DAYS = 3;
const DEFAULT_STALE_DAYS = 7;
const MIN_STALE_DAYS = 1;
const MAX_STALE_DAYS = 90;
const DEFAULT_TIMEZONE = 'UTC';
const DAY_MS = 24 * 60 * 60 * 1000;
const UNASSIGNED = 'Unassigned';
const NAMELESS_ASSIGNEE = '(assignee without display name)';
const BLOCKED_STATUS_NAMES = new Set(['blocked', 'impeded']);
const HIGH_PRIORITY_NAMES = new Set(['highest', 'high']);
// Jira project keys: an uppercase letter followed by uppercase letters,
// digits or underscores. Validating the key also keeps it safe inside JQL.
const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9_]*$/;
const PROJECT_KEY_MAX_LENGTH = 255;

export async function getStandupSnapshot(payload) {
  const input = payload || {};

  const projectKey = normalizeProjectKey(input.projectKey);
  if (projectKey.error) {
    return { error: projectKey.error };
  }
  const project = projectKey.value;

  const tz = resolveTimezone(input.timezone);
  if (tz.error) {
    return { error: tz.error, project };
  }
  const timezone = tz.value;

  const staleDays = clampInt(
    input.staleDays,
    MIN_STALE_DAYS,
    MAX_STALE_DAYS,
    DEFAULT_STALE_DAYS,
  );

  // The key is validated above; it is quoted so that a key that happens to
  // be a JQL reserved word still parses.
  const baseJql = `project = "${project}" AND statusCategory != Done ORDER BY updated DESC`;

  const fetched = await fetchUnresolvedIssues(baseJql);
  if (fetched.error) {
    // No partial snapshot: counts from an incomplete fetch would look like
    // real totals. Report how far the fetch got, for diagnostics only.
    return {
      error: fetched.error,
      project,
      timezone,
      baseJql,
      fetchedBeforeError: fetched.fetchedBeforeError,
    };
  }

  // "Now" is taken after the fetch so that no fetched issue can have an
  // updated timestamp later than the reference time.
  const now = new Date();
  const nowMs = now.getTime();
  const todayDay = localDayNumber(now, timezone);

  const result = classifyIssues(fetched.issues, { todayDay, nowMs, staleDays });

  const dataWarnings = [];
  if (fetched.truncated) {
    dataWarnings.push(
      `Snapshot is truncated (${fetched.truncationReason}). Only ${fetched.issues.length} unresolved issues were fetched; real totals are higher.`,
    );
  }
  if (fetched.duplicates > 0) {
    dataWarnings.push(
      `${fetched.duplicates} duplicate issue(s) returned across pages were counted once.`,
    );
  }
  if (result.unparseableDueDates > 0) {
    dataWarnings.push(
      `${result.unparseableDueDates} issue(s) had a due date that could not be parsed and were left out of overdue/dueSoon.`,
    );
  }
  if (result.unparseableUpdated > 0) {
    dataWarnings.push(
      `${result.unparseableUpdated} issue(s) had an updated timestamp that could not be parsed and were left out of updatedLast24h/stalled.`,
    );
  }

  const fetchedCount = fetched.issues.length;
  const today = formatDay(todayDay);

  return {
    project,
    timezone,
    generatedAt: now.toISOString(),
    today,
    staleDays,
    // Number of unresolved issues actually fetched. When truncated is true
    // this is a lower bound, not the project total.
    totalUnresolved: fetchedCount,
    fetchedCount,
    truncated: fetched.truncated,
    truncationReason: fetched.truncationReason,
    limit: MAX_ISSUES,
    baseJql,
    // Keys in overdue and dueSoon are ordered by due date (earliest first);
    // all other categories keep the base JQL order (most recently updated
    // first).
    overdue: bucket(result.overdue),
    dueSoon: bucket(result.dueSoon),
    updatedLast24h: bucket(result.updatedLast24h),
    stalled: bucket(result.stalled),
    blocked: bucket(result.blocked),
    highPriorityUnassigned: bucket(result.highPriorityUnassigned),
    assigneeLoad: result.assigneeLoad,
    criteria: {
      overdue: `duedate < ${today} (${timezone})`,
      dueSoon: `${today} <= duedate <= ${formatDay(todayDay + DUE_SOON_DAYS)} (${timezone})`,
      updatedLast24h: `updated >= ${new Date(nowMs - DAY_MS).toISOString()}`,
      stalled: `updated < ${new Date(nowMs - staleDays * DAY_MS).toISOString()}`,
      blocked:
        'has an inward "is blocked by" link to an unresolved issue, or status is Blocked/Impeded',
      highPriorityUnassigned: 'priority is Highest or High and there is no assignee',
      scope: 'unresolved issues only (statusCategory != Done) visible to the calling user',
    },
    dataWarnings,
  };
}

// Fetch all unresolved issues for the base JQL, page by page, up to
// MAX_ISSUES. Returns { issues, truncated, truncationReason, duplicates } on
// success or { error, fetchedBeforeError } on any failure, at any page.
async function fetchUnresolvedIssues(jql) {
  const issues = [];
  const seenKeys = new Set();
  let nextPageToken = null;
  let page = 0;
  let duplicates = 0;

  for (;;) {
    if (issues.length >= MAX_ISSUES) {
      return {
        issues,
        truncated: true,
        truncationReason: `limit of ${MAX_ISSUES} issues reached`,
        duplicates,
      };
    }
    if (page >= MAX_PAGES) {
      return {
        issues,
        truncated: true,
        truncationReason: `stopped after ${MAX_PAGES} pages`,
        duplicates,
      };
    }
    page += 1;

    const body = {
      jql,
      maxResults: Math.min(PAGE_SIZE, MAX_ISSUES - issues.length),
      fields: SNAPSHOT_FIELDS,
    };
    if (nextPageToken) body.nextPageToken = nextPageToken;

    let response;
    try {
      response = await api
        .asUser()
        .requestJira(route`/rest/api/3/search/jql`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
    } catch (err) {
      return {
        error: describeFailure(
          `Jira issue search request failed: ${errorText(err)}`,
          page,
          issues.length,
        ),
        fetchedBeforeError: issues.length,
      };
    }

    const data = await parseJson(response, 'issue search');
    if (data.error) {
      return {
        error: describeFailure(data.error, page, issues.length),
        fetchedBeforeError: issues.length,
      };
    }

    const pageIssues = Array.isArray(data.issues) ? data.issues : [];
    let overflow = false;
    for (const raw of pageIssues) {
      if (!raw || typeof raw.key !== 'string') continue;
      if (seenKeys.has(raw.key)) {
        // An issue updated during pagination can move between pages.
        duplicates += 1;
        continue;
      }
      if (issues.length >= MAX_ISSUES) {
        overflow = true;
        break;
      }
      seenKeys.add(raw.key);
      issues.push(raw);
    }

    if (overflow) {
      return {
        issues,
        truncated: true,
        truncationReason: `limit of ${MAX_ISSUES} issues reached`,
        duplicates,
      };
    }

    const token =
      typeof data.nextPageToken === 'string' && data.nextPageToken
        ? data.nextPageToken
        : null;
    // Same rule as search-issues: a token or isLast === false means more.
    const hasMore = Boolean(token) || data.isLast === false;
    if (!hasMore) {
      return { issues, truncated: false, truncationReason: null, duplicates };
    }
    if (!token || token === nextPageToken || pageIssues.length === 0) {
      // Jira says there is more but the next page cannot be reached safely.
      return {
        issues,
        truncated: true,
        truncationReason:
          'Jira reported more results but did not return a usable nextPageToken',
        duplicates,
      };
    }
    nextPageToken = token;
  }
}

// Classify raw Jira issues into the snapshot categories.
function classifyIssues(rawIssues, { todayDay, nowMs, staleDays }) {
  const overdue = [];
  const dueSoon = [];
  const updatedLast24h = [];
  const stalled = [];
  const blocked = [];
  const highPriorityUnassigned = [];
  const load = new Map();
  const recentCutoffMs = nowMs - DAY_MS;
  const staleCutoffMs = nowMs - staleDays * DAY_MS;
  const dueSoonLastDay = todayDay + DUE_SOON_DAYS;
  let unparseableDueDates = 0;
  let unparseableUpdated = 0;

  for (const raw of rawIssues) {
    const issue = slimIssue(raw);
    const fields = raw.fields || {};

    // Due dates are calendar dates (YYYY-MM-DD) compared with "today" in
    // the requested timezone.
    if (issue.dueDate) {
      const dueDay = parseDueDay(issue.dueDate);
      if (dueDay === null) {
        unparseableDueDates += 1;
      } else if (dueDay < todayDay) {
        overdue.push({ key: issue.key, dueDay });
      } else if (dueDay <= dueSoonLastDay) {
        dueSoon.push({ key: issue.key, dueDay });
      }
    }

    // Updated windows are absolute time spans back from now.
    const updatedMs = parseJiraTimestamp(issue.updated);
    if (updatedMs === null) {
      unparseableUpdated += 1;
    } else {
      if (updatedMs >= recentCutoffMs) updatedLast24h.push(issue.key);
      if (updatedMs < staleCutoffMs) stalled.push(issue.key);
    }

    const statusName = (issue.status || '').trim().toLowerCase();
    if (BLOCKED_STATUS_NAMES.has(statusName) || hasOpenBlocker(fields.issuelinks)) {
      blocked.push(issue.key);
    }

    // Use the raw assignee object for "is assigned": slimIssue() maps an
    // assignee without a displayName to undefined, which is not unassigned.
    const isAssigned = Boolean(fields.assignee);
    const priorityName = (issue.priority || '').trim().toLowerCase();
    if (HIGH_PRIORITY_NAMES.has(priorityName) && !isAssigned) {
      highPriorityUnassigned.push(issue.key);
    }

    const owner = isAssigned ? issue.assignee || NAMELESS_ASSIGNEE : UNASSIGNED;
    load.set(owner, (load.get(owner) || 0) + 1);
  }

  // Array.prototype.sort is stable, so issues sharing a due date keep the
  // base JQL order (most recently updated first).
  const byDueDate = (a, b) => a.dueDay - b.dueDay;
  overdue.sort(byDueDate);
  dueSoon.sort(byDueDate);

  const assigneeLoad = Object.fromEntries(
    Array.from(load.entries()).sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    ),
  );

  return {
    overdue: overdue.map((item) => item.key),
    dueSoon: dueSoon.map((item) => item.key),
    updatedLast24h,
    stalled,
    blocked,
    highPriorityUnassigned,
    assigneeLoad,
    unparseableDueDates,
    unparseableUpdated,
  };
}

// True when the issue has an inward "is blocked by" link to an issue that is
// not resolved. On issue X, a link entry carrying inwardIssue Y reads
// "X <type.inward> Y", i.e. "X is blocked by Y" for the Blocks link type.
function hasOpenBlocker(issuelinks) {
  if (!Array.isArray(issuelinks)) return false;
  for (const link of issuelinks) {
    const other = link && link.inwardIssue;
    if (!other) continue;
    const type = link.type || {};
    const inwardText = String(type.inward || '').trim().toLowerCase();
    const typeName = String(type.name || '').trim().toLowerCase();
    if (inwardText !== 'is blocked by' && typeName !== 'blocks') continue;
    if (!isResolvedLinkedIssue(other)) return true;
  }
  return false;
}

// A linked issue counts as resolved only when its status category is known
// to be Done. Jira includes the status of linked issues in issuelinks, so an
// unknown status is rare; it is treated as unresolved (still blocking).
function isResolvedLinkedIssue(linked) {
  const status = linked.fields && linked.fields.status;
  const category = status && status.statusCategory;
  if (!category) return false;
  return (
    category.key === 'done' ||
    String(category.name || '').trim().toLowerCase() === 'done'
  );
}

function normalizeProjectKey(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) {
    return { error: 'A project key is required, for example KAN.' };
  }
  const key = raw.toUpperCase();
  if (key.length > PROJECT_KEY_MAX_LENGTH || !PROJECT_KEY_PATTERN.test(key)) {
    return {
      error: `"${raw}" is not a valid Jira project key. Pass the project key (for example KAN), not the project name.`,
    };
  }
  return { value: key };
}

function resolveTimezone(value) {
  if (value === undefined || value === null) return { value: DEFAULT_TIMEZONE };
  if (typeof value !== 'string') {
    return {
      error:
        'Invalid timezone: it must be an IANA timezone name string, for example Asia/Shanghai.',
    };
  }
  const name = value.trim();
  if (!name) return { value: DEFAULT_TIMEZONE };
  try {
    // Throws RangeError for unknown zones; resolvedOptions() returns the
    // canonical spelling (for example "asia/shanghai" -> "Asia/Shanghai").
    const resolved = new Intl.DateTimeFormat('en-US', { timeZone: name })
      .resolvedOptions().timeZone;
    return { value: resolved };
  } catch {
    return {
      error: `Invalid timezone "${name}". Pass an IANA timezone name such as Asia/Shanghai, Europe/Berlin or UTC.`,
    };
  }
}

// Calendar day number (days since 1970-01-01) of the given instant as seen
// in the given timezone.
function localDayNumber(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const pick = (type) => {
    const part = parts.find((p) => p.type === type);
    return Number.parseInt(part ? part.value : '', 10);
  };
  return toDayNumber(pick('year'), pick('month'), pick('day'));
}

function toDayNumber(year, month, day) {
  return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
}

function formatDay(dayNumber) {
  return new Date(dayNumber * DAY_MS).toISOString().slice(0, 10);
}

// Parse a Jira due date (YYYY-MM-DD) to a day number, rejecting impossible
// dates such as 2026-02-31 instead of letting Date roll them over.
function parseDueDay(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  if (!match) return null;
  const dayNumber = toDayNumber(
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2], 10),
    Number.parseInt(match[3], 10),
  );
  return formatDay(dayNumber) === match[0] ? dayNumber : null;
}

// Parse a Jira timestamp such as 2026-12-09T10:15:30.123+0800. The offset is
// normalised to +08:00 so parsing does not depend on engine leniency.
function parseJiraTimestamp(value) {
  if (typeof value !== 'string' || !value) return null;
  const normalised = value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const ms = Date.parse(normalised);
  return Number.isNaN(ms) ? null : ms;
}

function bucket(keys) {
  return { count: keys.length, keys };
}

function describeFailure(message, page, fetchedSoFar) {
  if (page <= 1) return message;
  return `${message} (failed on page ${page} after ${fetchedSoFar} issues had been fetched; no partial snapshot is returned because its counts would be incomplete)`;
}

function errorText(err) {
  if (err && typeof err.message === 'string' && err.message) return err.message;
  return String(err);
}
