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

## Results

**No run has been performed yet**, so there is no median of agent time ÷ manual time, no verdict against the
"at most half" target, and no case where the agent lost.
