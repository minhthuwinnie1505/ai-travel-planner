# Contract: manual mode (PA#5, scope item 6)

Manual mode builds a schedule with no agent call: a member starts an empty draft, adds stops
themselves, and saves it through the same backend validator the agent path uses
(`validateSchedule`, `docs/contract/save-plan.md`). Used to compare agent time against manual
time (`docs/manual-vs-agent.md`, PA5 criterion 4).

## POST /groups/:id/plans/manual

Request: `{"date": "YYYY-MM-DD"}`. Caller must be a member of the group (else `404
group-not-found`, same as every other group route).

Response `201`, the plan as `GET /plans/:id` already returns it (`docs/contract/save-plan.md`),
with `stops: []`, `status: "draft"`, `mode: "manual"`.

A log line is written at creation (`event: "manual.start"`, `id` = the plan's id, `kind:
"manual"`) so the time from "request opened" to Save can be read back from the logs, the same
way an agent run's `run.start` / `validator.run` lines are read (`docs/contract/observability.md`).

## After creation

- `PUT /plans/:id/stops` (existing route) adds, edits or removes stops; unchanged.
- `POST /plans/:planId/save` (existing route) validates and shares; unchanged. A manual plan
  has no `proposalId` and no agent `runId`; `logValidator` then logs under the plan's own id.

Every rule that applies to an agent-made draft (owner-only edits, no sharing before Save, V1-V5
on Save) applies identically here: `savePlan.ts` and `putStopsHandler` do not look at `mode`.
