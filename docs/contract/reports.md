# Contract: reporting a stop (PA#5 scope item 8)

## POST /plans/:id/reports

Report one stop of a plan as closed, wrongly priced, too far or not a good fit. The caller must be able to see the plan
already (owner/editor of a draft, any group member of a saved plan — same rule as `GET
/plans/:id`); otherwise `404 plan-not-found`.

Body: `{"placeId": "p1", "kind": "closed" | "wrong_price" | "too_far" | "not_a_fit", "note?": "up to 300 characters"}`.
`placeId` must be one of this plan's stops. `201`, the report (`id`, `planId`, `runId`, `placeId`,
`kind`, `note?`, `userId`, `at`).

`runId` is `plan.runId` for an agent-made plan, else the plan's own id (manual mode has no
agent run) — the same id `docs/contract/observability.md`'s log lines use, so a report always
has a matching `report.filed` log line under that id.

## GET /plans/:id/reports

The report list for this plan (same visibility rule as above). `200 {"reports": [...]}`.
