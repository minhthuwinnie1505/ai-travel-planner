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

## Protocol notes (how the data below was actually collected)

- **Environment:** `https://ai-travel-planner-80ym.onrender.com` (Render free plan, commit `4dcf0bc`,
  model `gemini-3.5-flash-lite`, service `srv-dcfpqhlg1s2s73bf4fi0`).
- **Manual mode (`s01`–`s10`):** executed through the web UI by **Hoàng Trí Luật (`u1`)** on
  `2026-12-24`. Times are measured strictly from the service's JSON logs: `manual.start` to the
  final passing `validator.run` (`stage: "save"`, `violations: 0`).
  - `s01`–`s03` ran just before Render auto-deployed PR #35/#36 (preserved in Render Logs screenshot,
    UTC `12:59:53`–`13:05:41`).
  - `s04`–`s10` ran right after restart with the new inline place autocomplete (PR #35), pulled directly
    from `GET /ops/logs` (UTC `13:14:02`–`13:19:17`).
- **Agent mode (`s01`–`s10`):** executed in one batch via
  `scripts/manual-vs-agent/run-agent-timing.mjs` (UTC `13:22:16`–`13:33:32`). Times are reported both
  from server logs (`run.start` of shortlist → final `run.end` or `validator.run` `stage: "save"`) and
  wall clock (`results-agent.csv`).
- **Honest deviation from ideal protocol:** manual and agent runs were executed in two batches rather
  than strictly alternating odd/even inside the UI, and the scripted agent run pinned every proposed
  place mechanically (no human deselection), which makes scheduling harder for the agent when the
  shortlist is large (e.g., 8–10 places).

## Requests

Written by the team (`scripts/manual-vs-agent/requests.json`), not taken from the dev set.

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

## Full 10-scenario results (`2026-12-24`)

Raw CSVs: [`scripts/manual-vs-agent/results-manual.csv`](../scripts/manual-vs-agent/results-manual.csv)
and [`scripts/manual-vs-agent/results-agent.csv`](../scripts/manual-vs-agent/results-agent.csv).

| Id  | Manual planId  | Manual (s) | Manual blocked saves | Agent log (s) | Agent wall (s) | Agent saved | Agent outcome / limit hit                             | Agent ÷ Manual |
| --- | -------------- | ---------: | -------------------- | ------------: | -------------: | :---------: | ----------------------------------------------------- | -------------: |
| s01 | `p_2_a778a0c7` |      36.23 | `0`                  |         98.03 |          98.33 |     no      | `502` — hit `90s` limit (`run_12_ef73beaa`, 9 calls)  |         `2.71` |
| s02 | `p_3_bf386ebe` |      90.24 | `1` (`V2`)           |         67.13 |          67.42 |     no      | `422 V2` at Save (stop 9 closed, `run_16_87add9ea`)   |         `0.74` |
| s03 | `p_4_8b131d16` |     190.65 | `0`                  |         31.87 |          32.17 |     no      | `502` — hit `12` tool-call cap (`run_21_2c0a08e6`)    |         `0.17` |
| s04 | `p_2_6a6365c5` |      94.22 | `3` (`V2`×3)         |        106.53 |         106.83 |   **yes**   | `run_25_b8ba49b6` (`2` repairs); `save` had `0` viol. |         `1.13` |
| s05 | `p_3_2dee6661` |      19.28 | `0`                  |         94.18 |          94.47 |     no      | `502` — hit `90s` limit (`run_30_e2bd02dc`, 9 calls)  |         `4.89` |
| s06 | `p_4_1a9f3bd3` |      17.92 | `0`                  |         26.90 |          27.19 |     no      | `502` — hit `12` tool-call cap (`run_34_1351d8f2`)    |         `1.50` |
| s07 | `p_5_8b92b997` |      56.76 | `1` (`V2`×2)         |         94.98 |          95.28 |     no      | `502` — hit `90s` limit (`run_38_da49eec8`, 10 calls) |         `1.67` |
| s08 | `p_6_a88f0a80` |      13.80 | `0`                  |         16.64 |          16.93 |     no      | `502` — hit `12` tool-call cap (`run_42_fe4ff51a`)    |         `1.21` |
| s09 | `p_7_c2791068` |      14.64 | `0`                  |         96.01 |          96.31 |     no      | `502` — hit `90s` limit (`run_46_9f103d5e`, 10 calls) |         `6.56` |
| s10 | `p_8_2e817b0f` |      53.37 | `1` (`V3`)           |         32.55 |          32.84 |   **yes**   | `run_50_ece871dc` (`1` repair); `save` had `0` viol.  |         `0.61` |

## Summary statistics & honest interpretation

| Metric                         | Manual (`u1`, UI)                         | Agent (`gemini-3.5-flash-lite`, scripted)                                                                                                                                                                         |
| ------------------------------ | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scenarios completed / saved    | **10 / 10** saved                         | **2 / 10** saved (`s04`, `s10`)                                                                                                                                                                                   |
| Median duration (all 10, logs) | **`44.80s`**                              | **`80.65s`** (wall: `80.94s`)                                                                                                                                                                                     |
| Min / Max duration (logs)      | `13.80s` / `190.65s`                      | `16.64s` / `106.53s`                                                                                                                                                                                              |
| Validator blocks during Save   | **6 attempts** (`6` `V2`, `1` `V3` total) | **1 Save block** (`s02`: `422 V2`); 7 stopped by caps                                                                                                                                                             |
| Guardrail caps hit             | —                                         | `4` hit `90s` limit (`s01`, `s05`, `s07`, `s09`), `5` hit `12` tool calls (`s02`, `s03`, `s06`, `s08`, `s10` — `s10` still saved after `retimeStops`), `1` hit `repair_rounds` (`s04`, saved after `retimeStops`) |
| Median `agent ÷ manual` ratio  | —                                         | **`1.36×`** across all 10 · **`0.87×`** on the 2 saved (`s04`, `s10`)                                                                                                                                             |

- **Live `/ops/dashboard` totals during this run (`since: 2026-12-24T13:13:12.284Z`):** `10` plans
  (`20` total runs = 10 shortlist + 10 schedule), `p50 = 28.842s`, `p90 = 90.003s`, `135` tool calls
  (`96.3%` structure OK), `3` repair rounds, `23` violations blocked, `4` model timeouts, `0` model
  errors, **`335,431` input / `5,593` output tokens**, estimated spend **`$0.114612`**
  (**`~$0.0115`/plan** on list pricing; `$0` billed on free tier).
- **Real alerts logged inside `/ops/logs` during this run:**
  - `13:25:14.091Z` — `alert.fired`: **`run-latency-high`** (`p95 run time 60.334s over 5 runs`, SLO `<= 8s`; ended at `90.003s` over 20 runs).
  - `13:27:22.812Z` — `alert.fired`: **`run-success-rate-low`** (`8 runs in window, 75% ended with no unresolved violation`, SLO `>= 80%`).
  - `13:28:58.607Z` — `alert.resolved`: **`run-success-rate-low`** (`10 runs in window, 80%`).
- **Key takeaways:**
  1. **Manual mode was faster and far more reliable on this free-tier model:** a human saved **10/10**
     plans with median `44.80s` (and after PR #35's Vietnamese-accent-insensitive autocomplete shipped,
     `s05`–`s09` dropped to `13.8s–56.8s`, vs. `36.2s–190.7s` on `s01`–`s03` when typing raw place IDs).
  2. **The guardrails held honestly:** every failing agent run stopped cleanly at `90s` or `12` tool
     calls (`502 agent-failed`), or was blocked by Save (`s02`: `422 V2`). No invalid plan was ever
     saved or silently bypassed.
  3. **Note on `s04` and `s10`:** the `confirm` response reported pre-retime draft violation counts
     (`7` and `8` in `results-agent.csv`), while `retimeStops` (PR #33) resolved the overlaps before
     Save so `validator.run` (`stage: "save"`) logged **`0` violations** and saved cleanly.
