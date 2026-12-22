import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeReadiness,
  computeIssueRisk,
  validateSettings,
  DEFAULT_SETTINGS,
} from '../src/lib/readiness.js';
import { assertProjectKey, escapeJqlString } from '../src/lib/jira.js';

const NOW = Date.parse('2026-11-19T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

function makeIssue({
  key = 'PROJ-1',
  done = false,
  priority = 'Medium',
  assignee = 'Ada',
  updatedDaysAgo = 1,
  dueDaysFromNow = 7,
  estimate = 3600,
  blockedBy = null,
  blockerStatus = 'indeterminate',
  subtasks = [],
} = {}) {
  const issue = {
    key,
    fields: {
      summary: `Issue ${key}`,
      status: {
        name: done ? 'Done' : 'In Progress',
        statusCategory: { key: done ? 'done' : 'indeterminate' },
      },
      priority: { name: priority },
      assignee: assignee ? { displayName: assignee, accountId: 'acc-1' } : null,
      updated: new Date(NOW - updatedDaysAgo * DAY).toISOString(),
      duedate: dueDaysFromNow === null ? null : new Date(NOW + dueDaysFromNow * DAY).toISOString().slice(0, 10),
      timeoriginalestimate: estimate,
      issuelinks: blockedBy
        ? [{ type: { name: 'Blocks' }, inwardIssue: { key: blockedBy, fields: { status: { statusCategory: { key: blockerStatus } } } } }]
        : [],
      subtasks,
    },
  };
  return issue;
}

test('all issues done -> 100, Ready to ship, no risks', () => {
  const issues = [makeIssue({ key: 'PROJ-1', done: true }), makeIssue({ key: 'PROJ-2', done: true })];
  const r = computeReadiness(issues, DEFAULT_SETTINGS, NOW);
  assert.equal(r.score, 100);
  assert.equal(r.verdict, 'Ready to ship');
  assert.deepEqual(r.risks, []);
  assert.equal(r.counts.done, 2);
});

test('empty scope -> flagged empty, "No issues yet", not "Ready to ship"', () => {
  const r = computeReadiness([], DEFAULT_SETTINGS, NOW);
  assert.equal(r.score, 100);
  assert.equal(r.empty, true);
  assert.equal(r.verdict, 'No issues yet');
  assert.match(r.recommendation, /No issues/);
});

test('high score with one open blocker recommends clearing the blocker, not "Green"', () => {
  // 9 done + 1 open Highest-priority issue: score is 94, but a blocker stands.
  const issues = [
    ...Array.from({ length: 9 }, (_, i) => makeIssue({ key: `PROJ-${i + 1}`, done: true })),
    makeIssue({ key: 'PROJ-10', priority: 'Highest' }),
  ];
  const r = computeReadiness(issues, DEFAULT_SETTINGS, NOW);
  assert.ok(r.score >= 85, `expected score >= 85, got ${r.score}`);
  assert.equal(r.counts.openBlockers, 1);
  assert.match(r.recommendation, /1 open blocker/);
  assert.doesNotMatch(r.recommendation, /Green across the board/);
});

test('mixed release -> low score, blockers first in risk table', () => {
  const issues = [
    makeIssue({ key: 'PROJ-1', done: true }),
    makeIssue({ key: 'PROJ-2', priority: 'Highest', assignee: null, updatedDaysAgo: 30, dueDaysFromNow: -5, estimate: null }),
    makeIssue({ key: 'PROJ-3', blockedBy: 'PROJ-9', updatedDaysAgo: 20, estimate: null }),
    makeIssue({ key: 'PROJ-4', assignee: null }),
    makeIssue({ key: 'PROJ-5' }),
  ];
  const r = computeReadiness(issues, DEFAULT_SETTINGS, NOW);
  assert.ok(r.score < 50, `expected score < 50, got ${r.score}`);
  assert.equal(r.verdict, 'Not ready');
  assert.equal(r.counts.openBlockers, 2); // Highest + blocked-by
  assert.equal(r.counts.unassignedOpen, 2);
  assert.equal(r.counts.staleOpen, 2);
  assert.equal(r.counts.overdueOpen, 1);
  assert.equal(r.risks[0].key, 'PROJ-2'); // blocker + overdue + stale + unassigned + unestimated
  assert.ok(r.risks[0].reasons.includes('Blocked by an open issue') === false, 'PROJ-2 is the blocker itself, not blocked-by');
  assert.ok(r.risks.some((x) => x.key === 'PROJ-3' && x.reasons.includes('Blocked by an open issue')));
});

test('stale threshold is respected', () => {
  const issues = [makeIssue({ key: 'PROJ-1', updatedDaysAgo: 20 })];
  assert.equal(computeReadiness(issues, { staleDays: 14 }, NOW).counts.staleOpen, 1);
  assert.equal(computeReadiness(issues, { staleDays: 30 }, NOW).counts.staleOpen, 0);
});

test('issue risk: done issue is clean', () => {
  const r = computeIssueRisk(makeIssue({ done: true }), DEFAULT_SETTINGS, NOW);
  assert.equal(r.level, 'Done');
  assert.equal(r.score, 100);
  assert.deepEqual(r.flags, []);
});

test('issue risk: blocked + overdue is High risk with actions', () => {
  const r = computeIssueRisk(
    makeIssue({ blockedBy: 'PROJ-9', dueDaysFromNow: -3 }),
    DEFAULT_SETTINGS,
    NOW,
  );
  assert.equal(r.level, 'High risk');
  assert.equal(r.flags.filter((f) => f.severity === 'high').length, 2);
  assert.ok(r.flags.every((f) => f.action && f.action.length > 10));
});

test('issue risk: clean open issue looks good', () => {
  const r = computeIssueRisk(makeIssue({}), DEFAULT_SETTINGS, NOW);
  assert.equal(r.level, 'Looks good');
  assert.equal(r.flags.length, 0);
});

test('issue risk: open subtasks are flagged', () => {
  const sub = makeIssue({ key: 'PROJ-1-SUB', done: false });
  const r = computeIssueRisk(makeIssue({ subtasks: [sub, makeIssue({ key: 'PROJ-2-SUB', done: true })] }), DEFAULT_SETTINGS, NOW);
  assert.ok(r.flags.some((f) => f.title.includes('1 of 2 subtasks')));
});

test('issue risk: blocker that is already done is not flagged', () => {
  const r = computeIssueRisk(
    makeIssue({ blockedBy: 'PROJ-9', blockerStatus: 'done' }),
    DEFAULT_SETTINGS,
    NOW,
  );
  assert.ok(!r.flags.some((f) => f.title.includes('Blocked by')), 'done blocker must not be flagged');
  assert.equal(r.level, 'Looks good');
});

test('assertProjectKey accepts real keys and rejects JQL injection', () => {
  assert.equal(assertProjectKey('PROJ'), 'PROJ');
  assert.equal(assertProjectKey('SHIP2'), 'SHIP2');
  assert.throws(() => assertProjectKey('PROJ" OR 1=1 --'), /Invalid Jira project key/);
  assert.throws(() => assertProjectKey(''), /Invalid Jira project key/);
  assert.throws(() => assertProjectKey(undefined), /Invalid Jira project key/);
  assert.throws(() => assertProjectKey('PROJ; DROP'), /Invalid Jira project key/);
});

test('escapeJqlString escapes quotes and backslashes', () => {
  assert.equal(escapeJqlString('v1.0 "x"'), 'v1.0 \\"x\\"');
  assert.equal(escapeJqlString('a\\b'), 'a\\\\b');
});

test('validateSettings clamps staleDays to 1..90', () => {
  assert.deepEqual(validateSettings({ staleDays: 0 }), { staleDays: 1 });
  assert.deepEqual(validateSettings({ staleDays: 500 }), { staleDays: 90 });
  assert.deepEqual(validateSettings({ staleDays: 'abc' }), { staleDays: 14 });
  assert.deepEqual(validateSettings({ staleDays: '21' }), { staleDays: 21 });
});
