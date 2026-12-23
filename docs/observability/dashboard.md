# Reading this service's observability (PA#5)

Two complementary views — neither alone is the "dashboard":

## 1. The host's log search — for one run's full story

Every log line (`docs/contract/observability.md`) carries the run's `id`. On the host (this team
deploys to Render; open the service → **Logs**), search for that id to see every `run.start`,
`model.call`, `tool.call`, `repair.round`, `run.end` and `validator.run` line belonging to one run, in
order. This is the trace view: there is no in-app trace endpoint, because the log lines already are
the trace, and the host's own search is the simplest way to find them by id (no extra service to run,
nothing extra to secure).

To find the id for a specific plan or report: `GET /plans/{id}` and `GET /plans/{id}/reports`
(`docs/contract/plans.md`, `docs/contract/reports.md`) return the plan/report as usual; the run id a
plan came from is not itself returned by those endpoints (it is never shown to a user — only used to
line up log lines), so to look one up from a support request, search the host's logs for
`"planId":"<the plan's id>"` (every `validator.run` line carries it) and read off that line's own `id`.

## 2. `GET /ops/dashboard` — for "is anything currently wrong", at a glance

Counts and rates over a trailing window (`docs/observability/slo.md`), no sign-in needed because it
holds no user data — just how many of the last N runs/model calls were fine. Useful for:

- A quick health check before a demo: hit `/ops/dashboard`, expect `alerts: []` all `firing: false`.
- `GET /ops/alerts` alone, for a script or a status-page check that only wants a yes/no.

It is **not** a historical dashboard — it holds only the current trailing window, nothing older, and
nothing survives a redeploy (it lives in the running process, like the rest of this app's in-memory
store — see `docs/contract/observability.md`'s "never persists" note on the store, which applies here
too). For history beyond the window, or for an incident after the fact, use the host's log search
instead.

## What would come next

A real deployment would ship these log lines to a log platform (e.g. a Render log stream to an
external sink) and graph the same three SLIs there over weeks, not the last 20 runs. That is out of
scope for this assignment's time and infrastructure budget; `/ops/dashboard` is the in-process
approximation of the same three numbers, good for "right now," not for a trend line.
