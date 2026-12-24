# Manual mode vs. the AI agent (PA#5 criterion 4)

## What is being compared, and why this is a fair comparison

Both modes end at the same place: a saved `Plan` that passed the same validator
(`docs/contract/plans.md`, `docs/contract/save-plan.md`) — manual mode (`docs/contract/plans.md`'s
`createManualPlanHandler`, PA#5 scope item 6) reuses the exact same `PUT /plans/{id}/stops` and
`POST /plans/{id}/save` code path as the agent, with no separate validator. So the only thing that can
differ between the two runs for the "same" request is **how the stops got chosen and typed in** — by
the agent from a natural-language proposal, or by a person using the place list and the add-stop form
by hand. That is what this comparison times.

The same 10 scenarios (`scripts/manual-vs-agent/requests.json`) are used for both modes, so neither
side gets easier requests. Each scenario names a date and one or two interests/categories — in agent
mode that becomes the proposal's `preferences`; in manual mode the person building the schedule by hand
uses the same interests as their own guide for which places to add, so both modes are solving the same
problem.

**Confirmation policy, so the agent side is not timing a person's judgment.** In agent mode, the first
confirmation (`POST /proposals/{id}/confirm`) always pins every place the agent proposed and removes
none (`scripts/manual-vs-agent/run-agent-timing.mjs`). That keeps the timed agent path to "ask once, get
a schedule" with no human picking among candidates — the fastest honest reading of "using the agent."

## Agent mode: optional script, `scripts/manual-vs-agent/run-agent-timing.mjs`

The script below is a rehearsal aid; the reported runs follow the protocol in the next section. It confirms
proposals mechanically, as above — see that file's own header for exact usage. It times wall
clock from the proposal request to a successful Save, for each of the 10 scenarios, against a running
instance (local dev or the deployed service — your choice via `--base-url`), and writes
`scripts/manual-vs-agent/results-agent.csv`.

It was not run as part of building this repository: it calls the real model (cost and quota, like
`docs/contract/agent-command.md`'s batch runs — see `docs/postmortem/2026-12-16-gemini-429-quota-exhaustion.md`
for why that is not free to do carelessly), which this sandboxed environment cannot reach. **Run it
yourselves** before submission, with one of the seeded accounts (`PA3.md`, "Test accounts") against
either `npm run dev` locally or the deployed URL in `PA5.md`.

## Protocol: both modes on the deployment, timed from the logs

One named person runs all ten requests in both modes through the web UI on the deployment. Record whether
that person had seen each request before. Alternate which mode goes first: agent first for odd ids, manual
first for even ids.

Times come from the service's own log lines, not from a stopwatch:

- **Manual:** from the `manual.start` line to the `validator.run` line with `"stage":"save"` and the same `id`.
- **Agent:** from the first `run.start` line of the request to the `validator.run` line with `"stage":"save"`
  of its plan.

For each run, keep the raw lines, the violations the validator blocked on the way, and (agent only) the number
of edits made before Save. Manual mode starts with "Lập thủ công (không dùng AI)".

## Requests

Written by the team (`scripts/manual-vs-agent/requests.json`), not taken from the dev set. Hours, budget and
group are those of the group used for the run and are recorded with it.

| Id  | Date       | Interests       | Starting point |
| --- | ---------- | --------------- | -------------- |
| s01 | 2026-12-28 | museum, history | p001           |
| s02 | 2026-12-28 | street_food     | p017           |
| s03 | 2026-12-29 | shopping        | p017           |
| s04 | 2026-12-29 | art_culture     | p003           |
| s05 | 2026-12-30 | park_nature     | p001           |
| s06 | 2026-12-30 | religious_site  | p001           |
| s07 | 2026-12-31 | cafe, nightlife | p017           |
| s08 | 2026-12-31 | market          | p017           |
| s09 | 2027-01-02 | landmark        | p001           |
| s10 | 2027-01-02 | entertainment   | p017           |

## Results (partial — agent runs `s01`–`s04` recorded live; manual runs pending)

Live run executed on `2026-12-24` against `https://ai-travel-planner-80ym.onrender.com` (commit
`b7e9a91`, model `gemini-3.5-flash-lite`) using `scripts/manual-vs-agent/run-agent-timing.mjs`.
Raw partial output is saved in [`scripts/manual-vs-agent/results-agent.csv`](../scripts/manual-vs-agent/results-agent.csv).

| Id  | Shortlist run ID  | Shortlist (s) | Schedule run ID   | Schedule (s) | Tool calls | Repair rounds | Limit hit    | Note                                                                 |
| --- | ----------------- | ------------: | ----------------- | -----------: | ---------: | ------------: | ------------ | -------------------------------------------------------------------- |
| s01 | `run_3_5c828656`  |        14.918 | `run_5_bdf5d07e`  |       80.556 |         12 |             0 | `tool_calls` | Hit 502 `agent-failed`; call 10 alone took `49,275 ms` in live trace |
| s02 | `run_7_4c65fc95`  |         7.211 | `run_9_012a9a97`  |       42.155 |         12 |             1 | —            | `violations=0`; Save returned `400` (missing `Idempotency-Key` bug)  |
| s03 | `run_12_f907983c` |        62.795 | `run_14_08ee065c` |       34.335 |         12 |             2 | —            | `violations=0`; Save returned `400` (missing `Idempotency-Key` bug)  |
| s04 | `run_17_90a0a825` |        81.186 | `run_19_e0e79e3a` |       15.499 |         12 |             0 | `tool_calls` | Run halted after `s04` to fix script bug without burning extra quota |

- **Bug found & fixed by running it for real:** `scripts/manual-vs-agent/run-agent-timing.mjs` omitted
  the required `Idempotency-Key` header and `{ "confirmed": true }` body on `POST /plans/{id}/save`.
  Both are fixed in this PR.
- **Live dashboard totals across those 4 runs:** `p50 = 34.335s`, `p90 = 80.556s`, `63` tool calls
  (`92.1%` structure OK), `177,623` input / `3,545` output tokens, estimated spend `$0.062149`
  (`~$0.0155`/plan). This also tripped the real **`run-latency-high`** SLO alert (`p95 80.556s > 8s`).
- **Still pending (not fabricated):** agent runs `s05`–`s10` and all 10 **manual-mode** runs
  (`results-manual.csv`), which require a team member at the keyboard. There is therefore no
  median of `agent time ÷ manual time` yet.
