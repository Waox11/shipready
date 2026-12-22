import { getReadinessData } from './lib/jira.js';

export { handler } from './resolvers/index.js';

// Rovo action handler for `get-release-readiness` (see manifest.yml).
// Rovo invokes the function with the action's inputs; the shape varies
// slightly by caller, so inputs are read defensively from the event.
export async function readinessAction(event) {
  const projectKey = event?.projectKey ?? event?.payload?.projectKey ?? event?.input?.projectKey;
  const versionName = event?.versionName ?? event?.payload?.versionName ?? event?.input?.versionName ?? null;
  if (!projectKey) {
    throw new Error('projectKey is required — pass the Jira project key, e.g. PROJ.');
  }
  const data = await getReadinessData(projectKey, versionName || null);
  return {
    score: data.score,
    empty: data.empty,
    total: data.counts.total,
    versionName: data.versionName,
    truncated: data.truncated,
    verdict: data.verdict,
    recommendation: data.recommendation,
    counts: data.counts,
    components: data.components,
    topRisks: data.risks,
  };
}
