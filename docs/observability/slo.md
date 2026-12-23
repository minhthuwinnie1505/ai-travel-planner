# SLO: AI Travel Planner (PA#5)

## Service level indicators (SLIs)

Computed in-process from the structured log stream (`docs/contract/observability.md`), over a
trailing window so a long-dead incident stops counting once enough new runs replace it:

| SLI                     | Definition                                              | Window              |
| ----------------------- | ------------------------------------------------------- | ------------------- |
| Run success rate        | share of agent runs (`run.end`) with `violations === 0` | last 20 runs        |
| Run latency (p95)       | 95th percentile of `run.end`'s `seconds`                | last 20 runs        |
| Model call success rate | share of `model.call` lines with `ok === true`          | last 50 model calls |

## Service level objectives (SLOs)

| SLO                                | Why this number                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Run success rate **>= 80%**        | The repair loop (`docs/contract/agent-command.md`) already gives a run several rounds to reach zero violations; a run still failing after that is the user-visible failure this app exists to avoid. 80%, not 100%, because a free-tier model provider does have transient failures (`docs/contract/agent-tools.md`'s "the model is unreachable" case) that one retry (a repair round) doesn't always clear. |
| Run latency p95 **<= 8s**          | Interactive use: a person is waiting for a draft schedule on the group's screen. 8s is roughly one model call plus a repair round at this app's usual tool-call counts (see `/dev/runs` in a non-production run).                                                                                                                                                                                            |
| Model call success rate **>= 70%** | Looser than the run SLO on purpose: one bad model call is recoverable (a repair round can still land the run on target); it's a _run ending_ with violations that is the real SLI the first row already covers. This SLO exists to catch a degrading provider before it drags the run SLO down with it.                                                                                                      |

Alerting does not evaluate any of these until the window has at least 5 samples
(`MIN_SAMPLES_BEFORE_ALERTING` in `src/metrics.ts`), so one bad run right after a redeploy does not
fire an alert on its own.

## Alert

`GET /ops/alerts` (and `GET /ops/dashboard`, which always lists every alert, firing or not) reports
three alerts, one per row above: `run-success-rate-low`, `run-latency-high`,
`model-call-failure-rate-high`. Each is logged as `alert.fired` (`level: "error"`, id `"ops"`) the
moment it starts firing, and `alert.resolved` the moment it stops — never on every run while it
stays in the same state, so an ongoing incident is one line, not a flood (`docs/contract/observability.md`).

## How this was exercised

`test/metrics.test.ts` drives the in-process `Metrics` tracker directly with synthetic `run.end` and
`model.call` lines (never a real run) past each threshold and back, and asserts: no alert fires below
`MIN_SAMPLES_BEFORE_ALERTING`; each alert fires once the window breaches its threshold; the same alert
does not log a second `alert.fired` line while it keeps firing; and `alert.resolved` logs once the
window recovers. That is the "an alert that has fired at least once" evidence for this submission —
see that test's output for the exact log lines.
