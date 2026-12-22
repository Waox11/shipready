import apiModule, { route } from '@forge/api';

const api = apiModule.default ?? apiModule;
import { kvs } from '@forge/kvs';
import { computeReadiness, DEFAULT_SETTINGS, validateSettings } from './readiness.js';

// Shared Jira access for both the UI Kit resolvers and the Rovo action.
// Kept separate from src/resolvers/index.js so the action handler (a plain
// Forge function, not a resolver) can reuse the exact same logic.

const ISSUE_FIELDS = [
  'summary',
  'status',
  'priority',
  'assignee',
  'updated',
  'duedate',
  'timeoriginalestimate',
  'issuelinks',
  'subtasks',
  'fixVersions',
];

const MAX_SEARCH_PAGES = 5; // 5 x 100 = 500 issues max per readiness check
const PAGE_SIZE = 100;

export function settingsKey(projectKey) {
  return `shipready:settings:${projectKey}`;
}

// Jira project keys are short uppercase codes (e.g. PROJ, SHIP). The key is
// interpolated into JQL, so reject anything else instead of letting a
// crafted value (e.g. from a Rovo chat input) break or inject into the query.
export function assertProjectKey(projectKey) {
  if (!projectKey || !/^[A-Za-z][A-Za-z0-9]*$/.test(projectKey)) {
    throw new Error(`Invalid Jira project key: ${JSON.stringify(projectKey)} — expected a short code like PROJ.`);
  }
  return projectKey;
}

export function escapeJqlString(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export { route };

export async function requestJiraJson(routePath, options = {}) {
  const response = await api.asApp().requestJira(routePath, options);
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Jira API ${response.status}: ${text.slice(0, 300)}`);
  }
  return response.json();
}

export async function searchIssues(jql) {
  const issues = [];
  let nextPageToken;
  let truncated = false;
  for (let page = 0; page < MAX_SEARCH_PAGES; page++) {
    const body = { jql, fields: ISSUE_FIELDS, maxResults: PAGE_SIZE };
    if (nextPageToken) body.nextPageToken = nextPageToken;
    const data = await requestJiraJson(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
    issues.push(...(data.issues || []));
    if (data.isLast || !data.nextPageToken) break;
    nextPageToken = data.nextPageToken;
    if (page === MAX_SEARCH_PAGES - 1) truncated = true;
  }
  return { issues, truncated };
}

export async function loadSettings(projectKey) {
  if (!projectKey) return { ...DEFAULT_SETTINGS };
  const stored = await kvs.get(settingsKey(projectKey));
  // Re-validate on load: stored values predate the clamp, or were written
  // by an older build, must not bypass the 1..90 day range.
  return validateSettings(stored || {});
}

export async function getReadinessData(projectKey, versionName) {
  assertProjectKey(projectKey);
  const settings = await loadSettings(projectKey);
  const jql = versionName
    ? `project = ${projectKey} AND fixVersion = "${escapeJqlString(versionName)}"`
    : `project = ${projectKey}`;
  const { issues, truncated } = await searchIssues(jql);
  const result = computeReadiness(issues, settings);
  return { ...result, versionName: versionName || null, truncated, generatedAt: new Date().toISOString() };
}
