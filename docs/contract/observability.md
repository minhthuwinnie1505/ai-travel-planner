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
