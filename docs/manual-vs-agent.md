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

## Agent mode: automated, in `scripts/manual-vs-agent/run-agent-timing.mjs`

This half needs no human in the loop (confirming a proposal mechanically, as above, is not a judgment
call), so it is a script, not a protocol — see that file's own header for exact usage. It times wall
clock from the proposal request to a successful Save, for each of the 10 scenarios, against a running
instance (local dev or the deployed service — your choice via `--base-url`), and writes
`scripts/manual-vs-agent/results-agent.csv`.

It was not run as part of building this repository: it calls the real model (cost and quota, like
`docs/contract/agent-command.md`'s batch runs — see `docs/postmortem/2026-12-16-gemini-429-quota-exhaustion.md`
for why that is not free to do carelessly), which this sandboxed environment cannot reach. **Run it
yourselves** before submission, with one of the seeded accounts (`PA3.md`, "Test accounts") against
either `npm run dev` locally or the deployed URL in `PA5.md`.

## Manual mode: a human, with a stopwatch

This half genuinely needs a person — building a schedule by hand is the thing being measured, so it
cannot be scripted without defeating the point. Protocol, one person, same browser session throughout:

1. Sign in, start a fresh group (or reuse one — a group is just a container, scope item 4's own caps
   and totals are not what's being measured here).
2. For each of the 10 scenarios in `scripts/manual-vs-agent/requests.json`, in order:
   a. **Start the stopwatch** the moment you decide to begin that scenario.
   b. Click "Lập thủ công (không dùng AI)" to open an empty draft for that scenario's `date`.
   c. Using the place list/search, pick places that match the scenario's `preferences` (the same
   interests the agent was given) and add them as stops with the "add stop" control, filling in a
   reasonable `start`/`end` for each and at least one item where the place has a menu.
   d. Click Save.
   e. **Stop the stopwatch.** Record the elapsed time, whether Save succeeded, and how many
   violations (if any) `PUT /stops` reported along the way, in
   `scripts/manual-vs-agent/results-manual.csv` (same columns as the agent script's output:
   `id,date,elapsedMs,saved,violations,note`).
3. Do not look at what the agent produced for the same scenario before doing it by hand — that would
   make the manual run an edit of the agent's answer, not an independent one.

A blank `results-manual.csv` with the right header is at
`scripts/manual-vs-agent/results-manual.csv`; fill in one row per scenario.

## Results

**Not filled in yet — this needs the two runs above, which this environment could not perform itself**
(no real model access for the agent script's cost/quota reasons above, and no human available to run
the manual protocol). Whoever runs both sides should replace this section with:

- The two CSVs (`results-agent.csv`, `results-manual.csv`), committed alongside this file.
- A short table: median and p90 elapsed time for each mode, success rate (`saved: true` out of 10),
  and violation counts.
- One or two sentences on what actually explains the gap (if any) — e.g. network/model latency vs.
  time spent searching the place list by hand, rather than assuming one mode is "obviously" faster.
