# PA#5: AI Travel Planner — final build and operations

**Team:** Nguyễn Trần Minh Thư (22127403), Hoàng Trí Luật (22127253)
**Class:** 23KTPM1

| Evidence                  | Where                                                                                                                                                                                                                            |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository                | https://github.com/minhthuwinnie1505/ai-travel-planner (public)                                                                                                                                                                  |
| Tag `pa5`                 | https://github.com/minhthuwinnie1505/ai-travel-planner/tree/pa5                                                                                                                                                                  |
| Deployment (kept running) | https://ai-travel-planner-80ym.onrender.com (Render free plan; first request after idle may take ~1 min). Accounts & read-only ops token: see `ACCESS.md` (in submission zip, never in git).                                     |
| Version endpoint          | `GET /version` → `{"service":"ai-travel-planner","commit":"<the deployed commit>"}` (`docs/contract/observability.md`)                                                                                                           |
| Observability             | `GET /ops/dashboard`, `GET /ops/alerts`, read-only `GET /ops/logs`, `GET /ops/traces/:id`; SLO in [`docs/observability/slo.md`](docs/observability/slo.md); [`docs/observability/dashboard.md`](docs/observability/dashboard.md) |
| Post-mortem               | [`docs/postmortem/2026-12-16-gemini-429-quota-exhaustion.md`](docs/postmortem/2026-12-16-gemini-429-quota-exhaustion.md)                                                                                                         |
| Manual mode vs. agent     | [`docs/manual-vs-agent.md`](docs/manual-vs-agent.md) · [`scripts/manual-vs-agent/results-agent.csv`](scripts/manual-vs-agent/results-agent.csv)                                                                                  |
| What we did not build/cut | [What we did not manage](#what-we-did-not-manage) below                                                                                                                                                                          |
| AI log, self-assessment   | [`AI-LOG.md`](AI-LOG.md), [`SELF_ASSESSMENT_REPORT.md`](SELF_ASSESSMENT_REPORT.md)                                                                                                                                               |
| Walkthrough recording     | **pending** — see [What we did not manage](#what-we-did-not-manage)                                                                                                                                                              |
| Checks and tests          | `npm ci`, then `npm run check` (lint, format, typecheck, 34 test files / 405 tests)                                                                                                                                              |

## 1. Deploy, and rolling back

The service is deployed on Render (free plan, service `srv-dcfpqhlg1s2s73bf4fi0`), linked to this
repository's `main` branch. `GET /version` reports the exact commit the running instance was built
from, so anyone can confirm the deployment matches `main` / the `pa5` tag without needing Render access.

**Where each environment's configuration lives** (variable names and comments: `.env.example`; no value
is committed):

| Environment       | Configuration                                                                                                                           |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Local development | `.env`, copied from `.env.example` (ignored by git)                                                                                     |
| CI                | GitHub Actions repository secrets and variables: `MODEL_PROVIDER`, `MODEL_NAME`, `MODEL_API_KEY`                                        |
| Production        | Render dashboard → **Environment** (`MODEL_*`, `SEED_USERS`, `SEED_ADMIN_IDS=u1`, `SEED_BUSINESS_IDS=u4`, `OPS_READ_TOKEN`, and others) |

The service runs with build command `npm install`, start command `npm run start`, and
`NPM_CONFIG_INCLUDE=dev` (without it `NODE_ENV=production` skips `tsx` and startup fails).

**To roll back:** open Render → **Events / Deploys** → click **Rollback to this deploy** on an earlier
successful deploy. Confirm with `GET /version`.

### Real rollback drill exercised on Render (2026-12-24, GMT+7)

| Step | Action                                                       | Deploy ID                  | Commit SHA                                 | Duration | Timestamp | `/version` verified |
| ---- | ------------------------------------------------------------ | -------------------------- | ------------------------------------------ | -------: | --------- | ------------------- |
| 1    | Deploy PR #32 with `SEED_BUSINESS_IDS=u4` & `OPS_READ_TOKEN` | `dep-dcmggacs728c738rlvf0` | `b7e9a91c69f8d63f9d21c806ed6fc4d601444ba3` |  `33.9s` | 18:55:21  | `b7e9a91...` ✅     |
| 2    | Rollback to prior `06f1eb0` (`dep-dcmg5bgae00c73da8710`)     | `dep-dcmggrbl550s738ko0tg` | `06f1eb00a21587503c0f07a89fffaa7ea7c1b648` |  `10.8s` | 18:56:29  | `06f1eb0...` ✅     |
| 3    | Roll-forward back to `b7e9a91` (`dep-dcmggacs728c738rlvf0`)  | `dep-dcmgh83l550s738kp8t0` | `b7e9a91c69f8d63f9d21c806ed6fc4d601444ba3` |  `12.1s` | 18:57:20  | `b7e9a91...` ✅     |

_(Render automatically pauses Auto-Deploy after a dashboard rollback; re-enable it under Settings → Deploy after rolling forward if desired.)_

## 2. Scope: the 10 required product features

All ten features are implemented and verified by automated tests and live checks on Render.

| #   | Feature                                                                     | Status                                                                                                                                                                                                                                                                                                             |
| --- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Place detail: description, photos, map, menu+prices                         | Done. Licensed photos and OpenStreetMap links are credited outbound links (CSP keeps `img-src` to `'self' data:`); places without photos show the category placeholder.                                                                                                                                            |
| 2   | Interests profile                                                           | Done (`GET`/`PUT /me/interests`, `docs/contract/profile.md`); `GET /me` returns server-assigned `isAdmin` and `isBusiness`.                                                                                                                                                                                        |
| 3   | Want-to-go / check-in / review, review gated on check-in                    | Done (`src/visits.ts`, `docs/contract/visits.md`). Visits view renders a sorted coordinate table (same CSP/no-image-files constraint).                                                                                                                                                                             |
| 4   | Groups: invite, total, caps                                                 | Done (pre-existing from PA#3).                                                                                                                                                                                                                                                                                     |
| 5   | Weather/holiday awareness                                                   | Done (pre-existing from PA#3; `get_weather` tool and rain/holiday validator rules).                                                                                                                                                                                                                                |
| 6   | Manual mode (no agent), same validator                                      | Done (`POST /groups/{id}/plans/manual`, `docs/contract/plans.md`) — reuses `PUT /plans/{id}/stops` and `POST /plans/{id}/save`.                                                                                                                                                                                    |
| 7   | Two accounts editing the same draft, no silent overwrite                    | Done (`POST /plans/{id}/editors`, optimistic `version` check returning `409 edit-conflict`).                                                                                                                                                                                                                       |
| 8   | Report a stop as closed/wrongly priced, linked to that run's log            | Done (`src/reports.ts`, `docs/contract/reports.md`) — `runId` links straight to `/ops/traces/:id`.                                                                                                                                                                                                                 |
| 9   | Posts: moments, business promo posts needing admin approval, likes/comments | Done (`src/posts.ts`, `docs/contract/posts.md`). Server-side `SEED_BUSINESS_IDS` gates `kind:"promo"` (`403 not-business` for regular members); `u4` is business, `u1` is admin. Live verified: `u2`→`403`, `u4`→`201 pending_approval`, `u4` self-approve→`403`, `u1` approve→`200 visible`.                      |
| 10  | Travel companions (opt-in, AI match score, block/report)                    | Done (`src/companions.ts`, `docs/contract/companions.md`, "Bạn đồng hành" tab). Strictly anonymous R5 prompt (no names/emails), deterministic fallback if model fails, mutual block/unblock, abuse reports (admin-only list). Live verified on Render (`scoredBy: "model"`, `matchScore: 50`, block→0, unblock→1). |

## 3. Observability

- **Structured logs & read-only marker access:** `src/log.ts` emits JSON lines keyed by run id (never names, emails, tokens, keys, prompts, or tool arguments) into stdout **and** a bounded 2,000-line in-process `LogBuffer`. Markers can inspect logs/traces read-only without Render access via `GET /ops/logs?limit=100&id=...&event=...` and `GET /ops/traces/:id` using `Authorization: Bearer <OPS_READ_TOKEN>` (from `ACCESS.md`) or an admin session (`u1`). Live verified: unauth→`401`, `u2`→`403`, `OPS_READ_TOKEN`→`200`, `u1`→`200`.
- **Dashboard & SLO** (`docs/observability/slo.md`): `GET /ops/dashboard` and `GET /ops/alerts` track run success rate (`>= 80%`), run latency p95 (`<= 8s`), and model-call success rate (`>= 70%`) over trailing windows (min 5 samples), plus totals and estimated spend since startup.
- **Real production alert fired (2026-12-24, commit `b7e9a91`):** during live agent timing (`s01`–`s04`), `GET /ops/alerts` genuinely fired:
  ```json
  {
    "name": "run-latency-high",
    "firing": true,
    "detail": "p95 run time 80.556s over 8 runs (SLO: <= 8s)."
  }
  ```
  Live trace `run_5_bdf5d07e` (via `GET /ops/traces/run_5_bdf5d07e`) shows model call #10 alone took `49,275 ms` and call #11 returned an invalid tool call (`structureOk: false`), hitting the `12` tool-call cap cleanly. Across 4 schedule runs (`8` total runs): `p50 = 34.335s`, `p90 = 80.556s`, `63` tool calls (`92.1%` structure OK), `177,623` input / `3,545` output tokens, estimated spend `$0.062149` (`~$0.0155`/plan).
- **Bug caught & fixed:** initially `alert.fired` logged to `stdout` bypassing `LogBuffer` because of sink wrapping order in `src/app.ts`; fixed in this PR so `alert.fired` / `alert.resolved` also appear in `/ops/logs`.

## 4. Agent vs. manual mode

See [`docs/manual-vs-agent.md`](docs/manual-vs-agent.md) and [`scripts/manual-vs-agent/results-agent.csv`](scripts/manual-vs-agent/results-agent.csv). Live agent runs `s01`–`s04` were captured on `2026-12-24`, which also exposed and fixed a bug in `run-agent-timing.mjs` (missing `Idempotency-Key` header and `{ "confirmed": true }` on Save). Remaining agent runs `s05`–`s10` and all 10 **manual-mode** runs (requiring a person at the keyboard) are pending.

## 5. Post-mortem

[`docs/postmortem/2026-12-16-gemini-429-quota-exhaustion.md`](docs/postmortem/2026-12-16-gemini-429-quota-exhaustion.md)
documents the real PA#4 Gemini free-tier 429 quota incident with **exact UTC+7 timestamps** from GitHub
Actions and PR logs (`PR #21`, `PR #23`, runs `49757270346`–`50026908784`). `.github/workflows/eval.yml`
was updated in PR #32 to stop duplicate post-merge `push` runs on `main` (runs only on `pull_request`,
`tags: ["pa4", "pa5"]`, and `workflow_dispatch`).

## What we did not manage

- **Walkthrough recording (≤ 12 min):** Not yet recorded.
- **Full 10-request manual-vs-agent comparison:** Partial live agent runs (`s01`–`s04`) are recorded, and the script bug is fixed, but `s05`–`s10` and all 10 human manual-mode runs remain to be executed by a team member at the keyboard.
- **Interactive map & embedded licensed photos:** Credits/outbound OpenStreetMap & Wikimedia links and a visit-coordinate table are shipped instead due to CSP (`img-src 'self' data:`) and no bundled image files.
- **External persistent log sink:** `/ops/logs` and `/ops/traces/:id` serve a bounded 2,000-line in-process ring (resets on restart); older logs require Render's dashboard Logs tab.
- **Eval as a required GitHub status check:** Still a repository setting follow-up (`admin` access needed on `main`).
