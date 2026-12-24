# PA#5: AI Travel Planner — final build and operations

**Team:** Nguyễn Trần Minh Thư (22127403), Hoàng Trí Luật (22127253)
**Class:** 23KTPM1

| Evidence                  | Where                                                                                                                                                                                              |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository                | https://github.com/minhthuwinnie1505/ai-travel-planner (public)                                                                                                                                    |
| Tag `pa5`                 | https://github.com/minhthuwinnie1505/ai-travel-planner/tree/pa5                                                                                                                                    |
| Deployment (kept running) | https://ai-travel-planner-x2z7.onrender.com (Render free plan; the first request after an idle period may take about a minute). Accounts: see `ACCESS.md`.                                         |
| Version endpoint          | `GET /version` → `{"service":"ai-travel-planner","commit":"<the deployed commit>"}` (`docs/contract/observability.md`)                                                                             |
| Observability             | `GET /ops/dashboard`, `GET /ops/alerts`; SLO in [`docs/observability/slo.md`](docs/observability/slo.md); how to read both in [`docs/observability/dashboard.md`](docs/observability/dashboard.md) |
| Post-mortem               | [`docs/postmortem/2026-12-16-gemini-429-quota-exhaustion.md`](docs/postmortem/2026-12-16-gemini-429-quota-exhaustion.md)                                                                           |
| Manual mode vs. agent     | [`docs/manual-vs-agent.md`](docs/manual-vs-agent.md)                                                                                                                                               |
| What we did not build/cut | [What we did not manage](#what-we-did-not-manage) below                                                                                                                                            |
| AI log, self-assessment   | [`AI-LOG.md`](AI-LOG.md), [`SELF_ASSESSMENT_REPORT.md`](SELF_ASSESSMENT_REPORT.md)                                                                                                                 |
| Walkthrough recording     | **pending** — see [What we did not manage](#what-we-did-not-manage)                                                                                                                                |
| Checks and tests          | `npm ci`, then `npm run check` (lint, format, typecheck, 395 tests)                                                                                                                                |

## 1. Deploy, and rolling back

The service is deployed on Render (free plan), connected to this repository's `main` branch: a push to
`main` (including this PR's merge) triggers a new build and release automatically. `GET /version`
reports the exact commit the running instance was built from, so anyone can confirm the deployment
matches `main`/the `pa5` tag without needing Render access.

**Where each environment's configuration lives** (variable names and comments: `.env.example`; no value is
committed):

| Environment       | Configuration                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------- |
| Local development | `.env`, copied from `.env.example` (ignored by git)                                                     |
| CI                | GitHub Actions repository secrets and variables: `MODEL_PROVIDER`, `MODEL_NAME`, `MODEL_API_KEY`        |
| Production        | Render dashboard → the service → **Environment** (`MODEL_*`, `SEED_USERS`, `SEED_ADMIN_IDS` and others) |

The service runs with build command `npm install`, start command `npm run start` and
`NPM_CONFIG_INCLUDE=dev` (without it `NODE_ENV=production` leaves out `tsx` and the start fails).

**To roll back:** on Render's dashboard, open the service's **Deploys** tab and click **Redeploy** on
an earlier successful deploy — Render keeps a history of built images, so this does not require a new
commit or a `git revert`. Confirm the rollback with `GET /version`: the `commit` field should go back to
the earlier commit's hash. (A `git revert` on `main` and a fresh push is the alternative, slower, path
if a specific commit's build was itself broken.)

## 2. Scope: the 10 required product features

All ten were attempted; nothing was cut. We saw no post on the class forum naming features to drop for
either team, so we built the full scope rather than guessing at a cut.

| #   | Feature                                                                  | Status                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Place detail: description, photos, map, menu+prices                      | Done. Photos: the shared dataset ships photo _credit metadata_ (author, license, a Wikimedia Commons page) but not the image files, so a licensed photo is a credited outbound link, not an embedded `<img>` (the CSP keeps `img-src` to `'self' data:`); a place with none gets the category placeholder the dataset's own README asks for. Map: an outbound OpenStreetMap link from the place's coordinates, same CSP reason. |
| 2   | Interests profile                                                        | Done (pre-existing from PA#3/4; `GET`/`PUT /me/interests`, `docs/contract/profile.md`).                                                                                                                                                                                                                                                                                                                                         |
| 3   | Want-to-go / check-in / review, review gated on check-in                 | Done (`src/visits.ts`, `docs/contract/visits.md`). "Map of visits" is a sorted list/table of place, district, coordinates and time, not an interactive map widget — same CSP/no-image-files constraint as item 1.                                                                                                                                                                                                               |
| 4   | Groups: invite, total, caps                                              | Done (pre-existing from PA#3).                                                                                                                                                                                                                                                                                                                                                                                                  |
| 5   | Weather/holiday awareness                                                | Done (pre-existing from PA#3; the agent's `get_weather` tool and the validator's rain/holiday rules).                                                                                                                                                                                                                                                                                                                           |
| 6   | Manual mode (no agent), same validator                                   | Done (`POST /groups/{id}/plans/manual`, `docs/contract/plans.md`) — creates an empty draft and reuses the existing `PUT /plans/{id}/stops` / `POST /plans/{id}/save`, so there is no second validator path to keep in sync.                                                                                                                                                                                                     |
| 7   | Two accounts editing the same draft, no silent overwrite                 | Done: an owner can invite one co-editor (`POST /plans/{id}/editors`); `PUT /plans/{id}/stops` takes an optional `version` and returns `409 edit-conflict` with the current draft on a stale write, instead of overwriting.                                                                                                                                                                                                      |
| 8   | Report a stop as closed/wrongly priced, linked to that run's log         | Done (`src/reports.ts`, `docs/contract/reports.md`) — a report's `runId` is the same id the structured log lines for that run use.                                                                                                                                                                                                                                                                                              |
| 9   | Posts: moments, promotional posts needing admin approval, likes/comments | Done (`src/posts.ts`, `docs/contract/posts.md`, the "Bài đăng" tab): a moment is visible immediately; a promo post waits until an admin approves or rejects it; likes are idempotent; comments are length-validated. There is no separate business account type.                                                                                                                                                                |
| 10  | Travel companions (opt-in, AI match score, block/report)                 | **Not built** — see [What we did not manage](#what-we-did-not-manage).                                                                                                                                                                                                                                                                                                                                                          |

## 3. Observability

`docs/contract/observability.md` defines the structured JSON log lines this service emits (one per
line to stdout, keyed by a run/report id, never a name, email, token, prompt or tool argument).
`src/metrics.ts` taps that same stream in-process to compute three rates over a trailing window —
run success rate, run latency p95, model-call success rate — exposed at `GET /ops/dashboard` (full
snapshot) and `GET /ops/alerts` (only what's currently firing).

**SLO** (`docs/observability/slo.md`): run success rate ≥ 80%, run latency p95 ≤ 8s, model-call success
rate ≥ 70%, each evaluated only once the window has at least 5 samples.

**Alert:** a breach logs `alert.fired` (`level: "error"`, id `"ops"`) once, on the transition, and
`alert.resolved` once it recovers — never once per run while the state holds. `test/metrics.test.ts`
drives the tracker past each threshold and back as evidence that each of the three alerts has fired at
least once (output of that test file is the "has fired" evidence, since no real incident has happened
on the live deployment to show this from production logs).

**Trace view:** there is no separate trace endpoint — every log line carries the run's id, so the
host's own log search (Render → the service → Logs → search by id) is the trace view, in order,
end to end. `docs/observability/dashboard.md` explains why that and `/ops/dashboard` are complementary,
not duplicates.

## 4. Agent vs. manual mode

See [`docs/manual-vs-agent.md`](docs/manual-vs-agent.md) for the methodology and why the two modes are
a fair comparison (manual mode reuses the agent's own save/validate path, so only how the stops get
chosen differs). **The actual timed runs have not been performed yet** — see
[What we did not manage](#what-we-did-not-manage).

## 5. Post-mortem

[`docs/postmortem/2026-12-16-gemini-429-quota-exhaustion.md`](docs/postmortem/2026-12-16-gemini-429-quota-exhaustion.md)
writes up a real incident from PA#4: the eval gate's full 26-request CI run exhausted Gemini's
free-tier per-minute and daily quotas, documented from the actual PR/commit history (PR #21, PR #23)
rather than invented. It also names what is still open (the daily quota is shared across every CI run
that day, with no budget check) rather than claiming the incident is fully closed.

## What we did not manage

- **Travel companions (scope item 10).** Not started. Of the ten scope items this is the one we would
  ask to cut first if time ran out, given it needs new matching logic (an "AI match score") on top of
  everything else in this PA — we are flagging this honestly rather than shipping something shallow
  under that name.
- **Manual-vs-agent timed runs.** `scripts/manual-vs-agent/run-agent-timing.mjs` and the stopwatch
  protocol in `docs/manual-vs-agent.md` are ready, but neither has actually been run: the agent side
  needs the real model (cost/quota — see the post-mortem above on why that is not done carelessly) and
  the manual side needs a person at the keyboard, which the environment preparing this submission does
  not have.
- **Walkthrough recording.** Not yet recorded.
- **Read-only access to the run logs** for markers is not set up.
