# Contract: version and structured logs (PA#5)

## GET /version

No sign-in. `200 {"service":"ai-travel-planner","commit":"<hash>"}`. The hash comes from `GIT_COMMIT`,
else `RENDER_GIT_COMMIT`, else `"unknown"`.

## Log lines

One JSON object per line on stdout. Every line has `time` (ISO 8601 UTC), `level` (`info`, `warn`, `error`),
`service`, `id` and `event`. All lines of one agent run have the run id as `id`.

| event           | fields                                                                              |
| --------------- | ----------------------------------------------------------------------------------- |
| `run.start`     | `kind`, `groupId`, `model`                                                          |
| `model.call`    | `call`, `ms`, `ok`, `timedOut`, `model`, `inputTokens`, `outputTokens`              |
| `tool.call`     | `seq`, `tool`, `ms`, `structureOk`, `ok`                                            |
| `repair.round`  | `round`, `rules`                                                                    |
| `run.end`       | `kind`, `seconds`, `modelCalls`, `toolCalls`, `repairRounds`, `violations`, `limit` |
| `validator.run` | `stage` (`draft` or `save`), `planId`, `violations`, `rules`                        |

A `validator.run` line has the id of the schedule run that made the plan.

A log line never holds a name, an email address, a password, a token, the model key, prompt text or tool arguments.

## GET /ops/dashboard

No sign-in (same reason as `/version`: holds counts and rates derived from log lines, never a log
line's own fields). `200`:

```json
{
  "service": "ai-travel-planner",
  "commit": "<hash>",
  "totals": { "plans": 0, "estimatedSpendUsd": 0, "spendCapUsd": null },
  "runs": { "windowSize": 0, "successRate": null, "p95Seconds": null },
  "modelCalls": { "windowSize": 0, "okRate": null },
  "alerts": [{ "name": "run-success-rate-low", "firing": false, "detail": "..." }]
}
```

`totals` counts since the process started (a restart resets it): `since`, `plans` (`run.end` lines with
`kind: "schedule"`), `plansPerHour` (UTC hours, last 48 with a plan), `planSeconds` (`p50`, `p90`, last 500
plans), `toolCalls`, `toolStructureOkRate`, `repairRounds`, `violationsBlocked` (summed over
`validator.run`), `stoppedByLimit` (`toolCalls`, `seconds`), `modelErrors`, `modelTimeouts`, `inputTokens`,
`outputTokens`, `estimatedSpendUsd` and `spendCapUsd`. The spend is tokens times
`MODEL_PRICE_INPUT_USD_PER_MTOK` and `MODEL_PRICE_OUTPUT_USD_PER_MTOK` (defaults 0.30 and 2.50): an
estimate, not the provider's bill. The cap is `MODEL_MONTHLY_SPEND_CAP_USD`, or `null`.

`runs` is the trailing window (last 20 `run.end` lines): `successRate` is the share with
`violations === 0`; `modelCalls` is the trailing window (last 50 `model.call` lines): `okRate` is the
share with `ok === true`. Both are `null` until there is at least one sample. `alerts` always lists
every alert this service knows, firing or not; `GET /ops/alerts` returns the same list filtered to
`firing: true`, for a check that only cares whether anything is currently wrong.

See `docs/observability/slo.md` for the thresholds and `docs/observability/dashboard.md` for how to
read this alongside the host's own log search.

## Alerts

`alert.fired` (`level: "error"`) and `alert.resolved` (`level: "info"`) are logged under id `"ops"`
only on the transition — a steady outage logs `alert.fired` once, not on every run. Fields: `alert`
(the name from `/ops/dashboard`'s `alerts[].name`), `detail` (the same plain-language reason, with the
counts that tripped it — no user data).

## Read-only logs and traces (for markers)

`GET /ops/logs` and `GET /ops/traces/:id` expose the bounded in-process structured log buffer (last
2,000 lines, newest discarded last on overflow; resets on restart) as **read-only** JSON so markers
can inspect run logs and traces without needing Render dashboard access.

- **Auth:** `Authorization: Bearer <OPS_READ_TOKEN>` (timing-safe compare against server env
  `OPS_READ_TOKEN`) **or** an authenticated admin session (`isAdmin === true`). Missing/invalid
  token: `401 unauthenticated`. Signed-in non-admin: `403 not-admin`.
- **`GET /ops/logs?limit=100&id=<runId>&event=<event>`:** returns `200 { count, lines }` newest
  last (chronological). `limit` is clamped to `1..500` (default `100`).
- **`GET /ops/traces/:id`:** returns `200 { id, lines }` in chronological order for that run id, or
  `404 trace-not-found` if no buffered line matches `:id`.
- **Privacy:** lines come straight from the structured logger (`src/log.ts`), so they contain only
  ids, counts, durations, rule codes, token counts and event names — never names, emails, passwords,
  bearer tokens, model keys, prompts or tool arguments.
