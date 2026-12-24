# Post-mortem: Gemini free-tier rate limits broke the eval gate (PA#5)

- **Date of incident:** 2026-12-16 to 2026-12-17 (Vietnam time, UTC+7)
- **Author:** Nguyễn Trần Minh Thư, with Hoàng Trí Luật (who wrote the fixing commits)
- **Status:** Resolved; the daily-quota risk the fix still leaves open is tracked below, not closed.

## 1. Summary

The PA#4 eval-gate CI job (`.github/workflows/eval.yml`) calls the real model (Gemini,
`gemini-3.5-flash-lite` at the time) once per request, for all 26 requests (12 published dev + 14 of
our own), on every pull request, on every push to `main`, and on the `pa4` tag. The Google AI Studio
free-tier key backing `MODEL_API_KEY` enforces two quotas: 15 requests per minute and 500 requests per
day. Pull request [#21](https://github.com/minhthuwinnie1505/ai-travel-planner/pull/21) added no new
pacing between model calls, so a full 26-request run could burst past 15 requests/minute. The gate
turned red from the per-minute limit, then red again from the daily limit once enough red/retried CI
runs had spent the 500-request budget for the day — on `main`, not just on the PR. The fix was pacing
(wait out the per-minute window, then later space calls ~5.5s apart) plus retry/fallback behavior in
the agent itself; no validator, test, `eval.mjs`, or data file was touched to make the gate pass.

## 2. Impact

- **CI:** the eval gate went red on pull request #21 and, separately, on a run directly on `main`
  (`26778a5`) — i.e. the quota exhaustion was not confined to PR runs and could have blocked `main`
  itself if `eval` had been a required status check at the time (it was not yet; see §6).
- **Evidence, not inferred:** gate run
  [49757270346](https://github.com/minhthuwinnie1505/ai-travel-planner/actions/runs/49757270346) on
  `dceaa7e` lost 6 of 14 of our own requests (`MISSING_PLAN`) to "429 … requests per minute limit
  exceeded on Free Tier" (limit 15/minute). Gate run
  [49761114424](https://github.com/minhthuwinnie1505/ai-travel-planner/actions/runs/49761114424) on
  `26778a5` lost 3 of 12 dev-set requests and all 14 of our own to "requests per day limit exceeded on
  Free Tier" (limit 500/day) — a full day's quota, spent by the CI runs taken together, not by one run.
- **No correctness impact:** of the runs that did finish, 0 of the produced plans ever went over a
  cap or a group total. The quota outage affected _throughput_ (whether a request got a plan at all
  and how long it took), never the validator's correctness guarantee.
- **No user-facing outage:** this is a CI/eval-time incident, not a production incident — the
  deployed app uses its own `MODEL_API_KEY`/quota, separate from CI's.
- **Cost:** $0 charged (free tier), but the daily quota being spent by CI blocked further CI runs
  (including a manual tag-commit run) until the quota reset the next day.

## 3. Timeline (Vietnam time, UTC+7; "run" links are GitHub Actions run ids)

| Time                     | Event                                                                                                                                                                                                                                                                             |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-16, before 15:00 | PR #21 (`fix/pa4-agent-reliability`) opened against commit `dceaa7e`.                                                                                                                                                                                                             |
| 2026-12-16               | Gate run `49757270346` on `dceaa7e`: **red**. Dev set 12/12 plans; own set only 8/14 (`MISSING_PLAN x6`). Log shows 11 responses of `429 … requests per minute limit exceeded` (15/minute).                                                                                       |
| 2026-12-16, 15:33        | Commit `e781078` — retries a 429 and an empty reply, adds a fallback to the best validator-passing draft, caps `search_places` at 10 places, tightens the prompt.                                                                                                                 |
| 2026-12-16, 15:59        | Commit `276aeab` — `src/gemini.ts` may now wait up to 65s for the per-minute window to reset, instead of failing the request.                                                                                                                                                     |
| 2026-12-16               | Gate run `49759003402` on `276aeab`: **green** on both sets (structure 98.2%/100.0%, p90 55.81s/52.24s).                                                                                                                                                                          |
| 2026-12-16, 16:11        | PR #21 merged.                                                                                                                                                                                                                                                                    |
| 2026-12-16/17            | A run directly on `main` at `26778a5` (`49761114424`): **red** — not a per-minute 429 this time, but "requests per day limit exceeded on Free Tier" (500/day); the day's quota had been spent across the PR's own red/retried runs plus this one. 9/12 dev plans, 0/14 own plans. |
| 2026-12-17, 15:18        | Commit `3245d07` — adds a 2s buffer to the 429 retry delay (avoids waking up just before the window actually resets) and a 3rd retry for 503 spikes.                                                                                                                              |
| 2026-12-17               | PR #23 (`fix/gemini-429-buffer`) also adds batch pacing of the model calls themselves (`7e7fed0`, ~5.5s between calls, draining the trailing window) — the per-minute limit is now avoided by never bursting past it, not only survived by waiting it out.                        |
| 2026-12-17, 16:02        | PR #23 merged (`a682efd`). Gate run `50016184813`: **green**, p90 down to 10.84s/12.30s (pacing removed most of the 429-wait time from `seconds`).                                                                                                                                |
| 2026-12-17, 16:17        | `7bc34f0` (docs only, `PA4.md`) on top of `a682efd`: gate run `50018864855` **green**.                                                                                                                                                                                            |
| later                    | A further manual run on `main` (`50026908784`, commit `966badf`) and the attempt to run the `pa4` tag both hit the daily 500/day limit again, from the accumulated runs above — see §6.                                                                                           |

## 4. Root cause

Two independent causes, both about the shape of the _load_ the gate puts on a free-tier quota, not
about the agent's correctness:

1. **No pacing between model calls.** The gate calls the model once per request with no minimum
   spacing. 26 requests fired close together can exceed 15 requests/minute on a free-tier key, so some
   calls get a `429` before the agent's own retry logic (which, before `276aeab`, did not wait for a
   per-minute reset) gives up and the request ends with no plan.
2. **No budget awareness across runs.** The 500/day quota is shared by _every_ CI run that day — every
   push, every PR update, every manual retry. Nothing in the gate or in `MODEL_API_KEY`'s usage
   tracked how much of the daily budget prior runs that day had already spent, so a run late in the
   day could fail for a reason entirely outside that run's own commit.

Contributing factor: the gate runs the **full** 26-request set on every PR and push (deliberate, per
`PA4.md` §1 — "we do not use a subset"), which maximizes both per-minute burst size and daily spend
per run; this was a known, accepted trade-off for eval completeness, not an oversight, but it is what
made the quota the binding constraint once the key moved from Groq (PA#3) to Gemini (PA#4) with a
different free-tier shape.

## 5. Detection

Detected the only way this project has for it: the CI job itself went red, with the model provider's
own `429` message in the job log (the gate does not need a separate alert for this — a failed exit
code from `eval.mjs`, which treats `MISSING_PLAN` as a failure, is already a hard stop). There was no
dashboard or SLO at the time of this incident (`docs/observability/slo.md`'s alerting was added later,
in this same PA#5); the equivalent production-side signal that _would_ exist now is the
`model-call-failure-rate-high` alert (same document) — a sustained run of `model.call` lines with
`ok: false` is exactly what a provider-side 429 outage looks like under that alert.

## 6. Resolution

- `e781078`, `276aeab`: the agent retries a 429 by waiting out the per-minute window (up to 65s)
  instead of giving up immediately, and falls back to the best validator-passing draft on an empty
  model reply.
- `3245d07`, `7e7fed0` (PR #23): add a buffer to the retry wait (avoid waking up just before the
  window actually resets, which re-triggers the same 429) and pace the batch's own model calls about
  5.5s apart, so the gate stops bursting past 15/minute in the first place rather than only recovering
  from it.
- None of this touched `src/trip.ts`, `src/validator.ts`, the published eval data, or `eval.mjs` —
  confirmed by `git diff d43073f 26778a5 -- src/trip.ts src/validator.ts travel-eval data/shared`
  being empty (`PA4.md` §1). The fix is entirely in how the agent and the gate _use_ the model, never
  in loosening what counts as a correct plan.
- **Not resolved, and explicitly left open:** the 500/day quota is still shared across every CI run
  that day, with no run-level or day-level budget check. The team's workaround so far has been timing
  (retrying later once the quota resets) rather than a structural fix (e.g., a smaller gate subset for
  ordinary pushes with the full 26 reserved for tag/release runs, or a paid-tier key for CI). This is
  why the tag-commit run for PA#4 itself ran into the same daily limit and had to wait for the reset
  (`PA4.md`, "What we did not manage").
- Also still open from this incident: `eval` was not a required status check on `main` during PR #21
  (branch protection required `lint`/`format`/`typecheck`/`test` only), so a red eval gate did not by
  itself block a merge — the merge was delayed by choice, not by GitHub. Making `eval` required is a
  one-time repository setting (Settings → Branches → `main` → required status checks) that was not
  done as part of this incident's fix.

## 7. Lessons learned / action items

| Action                                                                                                                                                                                                                   | Owner                                  | Status                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- | ------------------------------------------------------------------ |
| Pace model calls to stay under the provider's per-minute limit, rather than only retrying after a 429                                                                                                                    | Luật (`3245d07`, `7e7fed0`)            | Done                                                               |
| Retry a per-minute 429 by waiting out the window, with a buffer against waking up early                                                                                                                                  | Luật (`e781078`, `276aeab`, `3245d07`) | Done                                                               |
| Fall back to the best validator-passing draft rather than losing the request entirely on an empty/failed model reply                                                                                                     | Luật (`e781078`)                       | Done                                                               |
| Make `eval` a required status check on `main`, so a red gate blocks the merge button itself, not just by convention                                                                                                      | Nguyễn Trần Minh Thư                   | **Open** (still manual discipline only)                            |
| Give the CI gate a day-level request budget (e.g., skip the own-requests half of the matrix on ordinary pushes, run the full 26 only on PRs/tags) so one busy day of pushes cannot spend the quota a later tag run needs | Nguyễn Trần Minh Thư                   | **Open** — considered, not implemented, by this deadline           |
| In production (not just CI), watch for this same failure mode via `model-call-failure-rate-high` (`docs/observability/slo.md`) rather than only noticing it as a CI red                                                  | This PA#5's observability work         | Done (alert exists; it was not available yet during this incident) |

This incident is also why `docs/observability/slo.md`'s model-call SLO is deliberately looser (70%)
than the run-success SLO (80%): a single bad model call during a provider-side rate-limit window is
expected to be recoverable by a retry/repair round, and should not page on its own — it is a
_sustained_ drop that this incident shows is the real signal.
