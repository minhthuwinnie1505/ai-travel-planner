# Contract: version and structured logs (PA#5)

## GET /version

No sign-in. `200 {"service":"ai-travel-planner","commit":"<hash>"}`. The hash comes from `GIT_COMMIT`,
else `RENDER_GIT_COMMIT`, else `"unknown"`.

## Log lines

One JSON object per line on stdout. Every line has `time` (ISO 8601 UTC), `level` (`info`, `warn`, `error`),
`service`, `id` and `event`. All lines of one agent run have the run id as `id`.

| event           | fields                                                                      |
| --------------- | --------------------------------------------------------------------------- |
| `run.start`     | `kind`, `groupId`, `model`                                                  |
| `model.call`    | `call`, `ms`, `ok`, `model`, `inputTokens`, `outputTokens`                  |
| `tool.call`     | `seq`, `tool`, `ms`, `structureOk`, `ok`                                    |
| `repair.round`  | `round`, `rules`                                                            |
| `run.end`       | `seconds`, `modelCalls`, `toolCalls`, `repairRounds`, `violations`, `limit` |
| `validator.run` | `stage` (`draft` or `save`), `planId`, `violations`, `rules`                |

A `validator.run` line has the id of the schedule run that made the plan.

A log line never holds a name, an email address, a password, a token, the model key, prompt text or tool arguments.

## GET /ops/dashboard

No sign-in (same reason as `/version`: holds counts and rates derived from log lines, never a log
line's own fields). `200`:

```json
{
  "service": "ai-travel-planner",
  "commit": "<hash>",
  "runs": { "windowSize": 0, "successRate": null, "p95Seconds": null },
  "modelCalls": { "windowSize": 0, "okRate": null },
  "alerts": [{ "name": "run-success-rate-low", "firing": false, "detail": "..." }]
}
```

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
