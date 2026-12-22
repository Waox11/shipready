// ShipReady scoring logic — pure functions, no Forge imports, so this file is
// unit-testable with plain node (see test/readiness.test.js).
//
// The score answers one question: "is this release safe to ship?"
// It is a weighted composite of five 0-100 health components, each explained
// in the UI so a team can see exactly what is dragging the score down.

export const DEFAULT_SETTINGS = {
  // An open issue counts as "stale" when it has not been updated for this long.
  staleDays: 14,
};

const DAY_MS = 24 * 60 * 60 * 1000;

export function isDone(issue) {
  return issue?.fields?.status?.statusCategory?.key === 'done';
}

function isOpen(issue) {
  return !isDone(issue);
}

function isHighestPriority(issue) {
  return issue?.fields?.priority?.name === 'Highest';
}

function updatedAtMs(issue) {
  const t = Date.parse(issue?.fields?.updated || '');
  return Number.isNaN(t) ? null : t;
}

function dueAtMs(issue) {
  const raw = issue?.fields?.duedate;
  if (!raw) return null;
  const t = Date.parse(raw.length === 10 ? `${raw}T23:59:59Z` : raw);
  return Number.isNaN(t) ? null : t;
}

// True when some *other* open issue blocks this one (Jira "Blocks" link where
// this issue is on the receiving end). Linked issues arrive with a status
// when the search requests the issuelinks field; when the linked status is
// missing we treat the link as open (conservative: a possible blocker is
// worse than a missed one).
export function isBlockedByOpen(issue) {
  const links = issue?.fields?.issuelinks || [];
  return links.some((link) => {
    const typeName = link?.type?.name;
    const blocker = link?.inwardIssue;
    if (typeName !== 'Blocks' || !blocker) return false;
    const cat = blocker?.fields?.status?.statusCategory?.key;
    return cat !== 'done'; // undefined status => assume still open
  });
}

function isStale(issue, staleDays, nowMs) {
  const updated = updatedAtMs(issue);
  if (updated === null) return false;
  return nowMs - updated > staleDays * DAY_MS;
}

function isOverdue(issue, nowMs) {
  const due = dueAtMs(issue);
  if (due === null) return false;
  return due < nowMs;
}

function hasEstimate(issue) {
  // Jira's standard original time estimate (seconds). Story points live in a
  // custom field whose id varies per site, so we deliberately do NOT guess it.
  const v = issue?.fields?.timeoriginalestimate;
  return typeof v === 'number' && v > 0;
}

export function verdictFor(score) {
  if (score >= 85) return { label: 'Ready to ship', tone: 'success' };
  if (score >= 70) return { label: 'Almost ready', tone: 'inprogress' };
  if (score >= 50) return { label: 'At risk', tone: 'moved' };
  return { label: 'Not ready', tone: 'removed' };
}

export function recommendationFor(score, counts) {
  if (counts.total === 0) return 'No issues in this scope yet — add issues to the release to get a readiness score.';
  // Blockers first: a release can score >= 85 on the other components while
  // still having one open blocker (97 max), and "Green across the board"
  // would be wrong then. The blocker message takes precedence over the
  // high-score message.
  if (counts.openBlockers > 0) return `${counts.openBlockers} open blocker${counts.openBlockers === 1 ? '' : 's'} stand${counts.openBlockers === 1 ? 's' : ''} between this release and done. Clear or descope them first.`;
  if (score >= 85) return 'Green across the board. Ship it — and re-check after the next sprint if anything reopens.';
  if (score >= 70) return 'Close. Fix the top risks in the table below and the score will follow.';
  if (score >= 50) return 'Too much unfinished, stale or unowned work to ship with confidence. Work the risk list top-down.';
  return 'Do not ship this release yet — most of the scope is unfinished or blocked.';
}

// Per-issue risk points used to rank the risk table (highest first).
export function riskPoints(issue, settings, nowMs) {
  let points = 0;
  const reasons = [];
  if (isBlockedByOpen(issue)) { points += 5; reasons.push('Blocked by an open issue'); }
  if (isHighestPriority(issue)) { points += 2; reasons.push('Highest priority'); }
  if (isOverdue(issue, nowMs)) { points += 4; reasons.push('Overdue'); }
  if (isStale(issue, settings.staleDays, nowMs)) { points += 3; reasons.push(`Stale (${settings.staleDays}d+ without update)`); }
  if (!issue?.fields?.assignee) { points += 2; reasons.push('No assignee'); }
  if (!hasEstimate(issue)) { points += 1; reasons.push('No estimate'); }
  return { points, reasons };
}

export function computeReadiness(issues, settings = DEFAULT_SETTINGS, nowMs = Date.now()) {
  const cfg = { ...DEFAULT_SETTINGS, ...settings };
  const list = Array.isArray(issues) ? issues : [];
  const total = list.length;
  const done = list.filter(isDone);
  const open = list.filter(isOpen);
  const openCount = open.length;

  const openBlockers = open.filter((i) => isHighestPriority(i) || isBlockedByOpen(i)).length;
  const unassignedOpen = open.filter((i) => !i?.fields?.assignee).length;
  const staleOpen = open.filter((i) => isStale(i, cfg.staleDays, nowMs)).length;
  const overdueOpen = open.filter((i) => isOverdue(i, nowMs)).length;
  const unestimatedOpen = open.filter((i) => !hasEstimate(i)).length;

  const completion = total === 0 ? 100 : (done.length / total) * 100;
  const blockerHealth = 100 - Math.min(100, openBlockers * 15);
  const assignmentHealth = openCount === 0 ? 100 : 100 - (unassignedOpen / openCount) * 100;
  const freshnessHealth = openCount === 0 ? 100 : 100 - (staleOpen / openCount) * 100;
  const estimateHealth = openCount === 0 ? 100 : 100 - (unestimatedOpen / openCount) * 100;

  const score = Math.round(
    0.35 * completion +
    0.20 * blockerHealth +
    0.15 * assignmentHealth +
    0.15 * freshnessHealth +
    0.15 * estimateHealth,
  );

  const components = [
    { key: 'completion', label: 'Scope complete', value: Math.round(completion), detail: `${done.length} of ${total} issues done` },
    { key: 'blockers', label: 'Blockers clear', value: Math.round(blockerHealth), detail: openBlockers === 0 ? 'No open blockers' : `${openBlockers} open blocker${openBlockers === 1 ? '' : 's'}` },
    { key: 'assignment', label: 'Work owned', value: Math.round(assignmentHealth), detail: unassignedOpen === 0 ? 'Every open issue has an owner' : `${unassignedOpen} open issue${unassignedOpen === 1 ? '' : 's'} without an assignee` },
    { key: 'freshness', label: 'Work fresh', value: Math.round(freshnessHealth), detail: staleOpen === 0 ? `Nothing stale (>${cfg.staleDays}d)` : `${staleOpen} open issue${staleOpen === 1 ? '' : 's'} untouched for ${cfg.staleDays}d+` },
    { key: 'estimates', label: 'Work estimated', value: Math.round(estimateHealth), detail: unestimatedOpen === 0 ? 'Every open issue has a time estimate' : `${unestimatedOpen} open issue${unestimatedOpen === 1 ? '' : 's'} without an estimate` },
  ];

  const risks = open
    .map((issue) => {
      const { points, reasons } = riskPoints(issue, cfg, nowMs);
      return {
        key: issue.key,
        summary: issue?.fields?.summary || '(no summary)',
        status: issue?.fields?.status?.name || '—',
        priority: issue?.fields?.priority?.name || '—',
        assignee: issue?.fields?.assignee?.displayName || null,
        points,
        reasons,
      };
    })
    .filter((r) => r.points > 0)
    .sort((a, b) => b.points - a.points || a.key.localeCompare(b.key))
    .slice(0, 10);

  const counts = { total, done: done.length, open: openCount, openBlockers, unassignedOpen, staleOpen, overdueOpen, unestimatedOpen };
  // An empty scope has no evidence either way: keep the numeric score at 100
  // (nothing is blocking) but say so explicitly instead of claiming
  // "Ready to ship" — the UI and the Rovo action both surface `empty`.
  const empty = total === 0;
  const verdict = empty ? { label: 'No issues yet', tone: 'inprogress' } : verdictFor(score);

  return {
    score,
    empty,
    verdict: verdict.label,
    tone: verdict.tone,
    recommendation: recommendationFor(score, counts),
    components,
    counts,
    risks,
  };
}

// Per-issue risk for the jira:issuePanel module.
export function computeIssueRisk(issue, settings = DEFAULT_SETTINGS, nowMs = Date.now()) {
  const cfg = { ...DEFAULT_SETTINGS, ...settings };
  const flags = [];
  const push = (severity, title, action) => flags.push({ severity, title, action });

  if (isDone(issue)) {
    return { key: issue?.key, level: 'Done', tone: 'success', score: 100, flags: [] };
  }

  if (!issue?.fields?.assignee) {
    push('medium', 'No assignee', 'Assign an owner — unowned work is the first thing to slip.');
  }
  if (isBlockedByOpen(issue)) {
    // Name only the blockers that are still open — a resolved blocker must
    // not appear in the flag title (it was listed unfiltered before).
    const blockerKeys = (issue.fields.issuelinks || [])
      .filter((l) => l?.type?.name === 'Blocks' && l?.inwardIssue)
      .filter((l) => l.inwardIssue?.fields?.status?.statusCategory?.key !== 'done')
      .map((l) => l.inwardIssue.key)
      .filter(Boolean);
    push('high', `Blocked by ${blockerKeys.join(', ') || 'an open issue'}`, 'Unblock it, or descope this issue from the release.');
  }
  if (isOverdue(issue, nowMs)) {
    const days = Math.floor((nowMs - dueAtMs(issue)) / DAY_MS);
    push('high', `Overdue by ${days} day${days === 1 ? '' : 's'}`, 'Re-plan the due date or split the work so it can land.');
  }
  if (isHighestPriority(issue)) {
    push('medium', 'Highest priority and still open', 'Make sure this is actively being worked, not just watched.');
  }
  if (isStale(issue, cfg.staleDays, nowMs)) {
    const days = Math.floor((nowMs - updatedAtMs(issue)) / DAY_MS);
    push('medium', `Stale — no update for ${days} days`, 'Ask for a status update in a comment.');
  }
  if (!hasEstimate(issue)) {
    push('low', 'No time estimate', 'Add an estimate so the release can be sized.');
  }
  const subtasks = issue?.fields?.subtasks || [];
  if (subtasks.length > 0) {
    const openSubs = subtasks.filter((s) => s?.fields?.status?.statusCategory?.key !== 'done').length;
    if (openSubs > 0) {
      push('low', `${openSubs} of ${subtasks.length} subtask${subtasks.length === 1 ? '' : 's'} still open`, 'Check whether the remaining subtasks are really needed for this release.');
    }
  }

  const deduction = flags.reduce((sum, f) => sum + (f.severity === 'high' ? 25 : f.severity === 'medium' ? 12 : 5), 0);
  const score = Math.max(0, 100 - deduction);
  const level = flags.some((f) => f.severity === 'high') ? 'High risk' : flags.length > 0 ? 'Needs attention' : 'Looks good';
  const tone = flags.some((f) => f.severity === 'high') ? 'removed' : flags.length > 0 ? 'moved' : 'success';

  return { key: issue?.key, level, tone, score, flags };
}

export function validateSettings(input) {
  const staleDays = Number.parseInt(input?.staleDays, 10);
  return {
    staleDays: Number.isFinite(staleDays) ? Math.max(1, Math.min(90, staleDays)) : DEFAULT_SETTINGS.staleDays,
  };
}
