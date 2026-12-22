import ResolverModule from '@forge/resolver';

const Resolver = ResolverModule.default ?? ResolverModule;
import { kvs } from '@forge/kvs';
import { computeIssueRisk, validateSettings } from '../lib/readiness.js';
import {
  route,
  requestJiraJson,
  loadSettings,
  getReadinessData,
  settingsKey,
  assertProjectKey,
} from '../lib/jira.js';

const resolver = new Resolver();

function requireProjectKey(projectKey) {
  assertProjectKey(projectKey);
}

resolver.define('getProject', async (req) => {
  const { projectKey } = req.payload;
  requireProjectKey(projectKey);
  const project = await requestJiraJson(route`/rest/api/3/project/${projectKey}`);
  return { key: project.key, name: project.name };
});

resolver.define('getVersions', async (req) => {
  const { projectKey } = req.payload;
  requireProjectKey(projectKey);
  const versions = await requestJiraJson(route`/rest/api/3/project/${projectKey}/versions`);
  return (Array.isArray(versions) ? versions : [])
    .filter((v) => !v.released && !v.archived)
    .map((v) => ({ id: v.id, name: v.name, releaseDate: v.releaseDate || null }))
    .sort((a, b) => (a.releaseDate || '9999').localeCompare(b.releaseDate || '9999'));
});

resolver.define('getReadiness', async (req) => {
  const { projectKey, versionName } = req.payload;
  return getReadinessData(projectKey, versionName || null);
});

resolver.define('getIssueRisk', async (req) => {
  const { issueKey, projectKey } = req.payload;
  if (!issueKey || typeof issueKey !== 'string') {
    throw new Error('issueKey is required.');
  }
  requireProjectKey(projectKey);
  const settings = await loadSettings(projectKey);
  const fields = ['summary', 'status', 'priority', 'assignee', 'updated', 'duedate', 'timeoriginalestimate', 'issuelinks', 'subtasks'].join(',');
  const issue = await requestJiraJson(
    route`/rest/api/3/issue/${issueKey}?fields=${fields}`,
  );
  return computeIssueRisk(issue, settings);
});

resolver.define('getSettings', async (req) => {
  return loadSettings(req.payload.projectKey);
});

resolver.define('saveSettings', async (req) => {
  const { projectKey, settings } = req.payload;
  requireProjectKey(projectKey);
  const clean = validateSettings(settings);
  await kvs.set(settingsKey(projectKey), clean);
  return clean;
});

export const handler = resolver.getDefinitions();
