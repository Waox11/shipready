# ShipReady — Release Readiness Radar for Jira

> **"Is this release safe to ship?" — answered with a number, not a gut feeling.**

ShipReady is a Forge app (UI Kit 2) for **Codegeist 2026 — Apps for Software Teams**.
It reads a Jira project's live issues and scores release readiness 0–100, shows
exactly what is dragging the score down, and tells the team what to fix first.
No LLM, no external service, no demo data: every number comes from the Jira
REST API at view time.

## What it does

### 1. Project page — "ShipReady" (`jira:projectPage`)
Pick a fix version (or "All open issues") and get:
- **Readiness score 0–100** with a verdict: Ready to ship / Almost ready /
  At risk / Not ready, plus a one-line recommendation.
- **Score breakdown** — five transparent 0–100 components, each with its own
  explanation: scope complete, blockers clear, work owned, work fresh,
  work estimated.
- **Top 10 risks table** — the riskiest open issues first (blockers, overdue,
  stale, unassigned, unestimated), with the reason for each.
- **Settings** — how many days without an update makes an issue "stale"
  (default 14), stored per project in Forge KVS.

### 2. Issue panel — "Ship Risk" (`jira:issuePanel`)
On any open issue: a risk level (High risk / Needs attention / Looks good),
a 0–100 score, and a checklist of concrete flags — no assignee, blocked by an
open issue, overdue, Highest priority still open, stale, no estimate, open
subtasks — each with the next action to take.

### 3. Rovo agent — "ShipReady Guide" (`rovo:agent` + reusable `action`)
Ask in Rovo chat: *"Is our next release ready to ship?"* The agent calls the
`get-release-readiness` action (same scoring code as the UI, no duplication)
and answers with the score, the verdict, the named blocking issues, and the
single most useful next step.

## How the score works

Weighted composite of five 0–100 health components:

| Component | Weight | What it measures |
|---|---|---|
| Scope complete | 35% | % of issues in status category Done |
| Blockers clear | 20% | open blockers (Highest priority, or blocked by an open issue) |
| Work owned | 15% | % of open issues with an assignee |
| Work fresh | 15% | % of open issues updated within the stale window |
| Work estimated | 15% | % of open issues with a time estimate |

Verdicts: ≥85 Ready to ship · 70–84 Almost ready · 50–69 At risk · <50 Not ready.
Full logic lives in `src/lib/readiness.js` — pure functions, unit-tested.

Deliberate limits (honest, by design):
- "Estimated" uses Jira's standard `timeoriginalestimate` only. Story points
  live in a custom field whose id differs per site, so the app does not guess it.
- Readiness checks cap at 500 issues (5 pages × 100) and say so in the UI.
- A linked blocker's status is read from the `issuelinks` field; if Jira does
  not return it, the link is treated as open (conservative).

## Tech

- Forge, `nodejs22.x` runtime, UI Kit 2 (`@forge/react` 12.5)
- Jira Cloud REST API v3 via `@forge/api` (`POST /rest/api/3/search/jql`,
  `GET /rest/api/3/project/{key}/versions`, `GET /rest/api/3/issue/{key}`)
- Settings in Forge KVS (`@forge/kvs`, `storage:app` scope)
- Scopes: `read:jira-work`, `read:jira-user`, `storage:app`

## Project layout

```
manifest.yml                  # modules, resources, permissions, app id
package.json
src/
  index.js                    # re-exports resolver + Rovo action handler
  lib/
    readiness.js              # pure scoring logic (unit-tested)
    jira.js                   # Jira REST + KVS access shared by UI + agent
  resolvers/index.js          # UI Kit resolver functions
  frontend/
    project-page.jsx          # ShipReady dashboard
    issue-panel.jsx           # Ship Risk panel
test/readiness.test.js         # 13 unit tests (node:test, no mocks needed)
```

## Deploy (needs an Atlassian account — see STATUS.md)

```bash
cd shipready
npm install
forge register        # replaces the placeholder app id in manifest.yml
forge deploy          # builds + deploys to the development environment
forge install         # pick Jira, enter your <site>.atlassian.net
forge tunnel          # optional: live-reload while developing
```

Then open any Jira project → the **ShipReady** tab, and any issue →
the **Ship Risk** panel. In Rovo chat, ask *"Is our next release ready
to ship?"*

## Verification done without an Atlassian account

- `npm test` — 13/13 unit tests pass (scoring, risk flags, settings clamping,
  JQL-injection guard, empty-scope handling).
- Manifest validated with the official `@forge/manifest` validator — `success: true`.
- All three entry points bundle cleanly with esbuild (both frontends +
  resolver/action bundle); all `@forge/react` component names and key props
  (Select value = option object, DynamicTable, ProgressBar 0–1, Lozenge
  appearances) checked against the installed package's exports and types.
- **Not yet verified (needs login):** `forge deploy`, `forge install`,
  tunnel, and any live run inside Jira/Rovo. Nothing here is claimed as
  deployed or tested on Atlassian Cloud.
```

## License

Built for Atlassian Codegeist 2026. Free to use and modify.
