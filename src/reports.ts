import type { Request, Response } from "express";
import type { Deps } from "./app.js";
import { logEvent } from "./log.js";
import { ProblemError } from "./problem.js";
import type { Store } from "./store.js";
import { visiblePlan } from "./plans.js";

type UserOf = (req: Request) => string;

const bad = (detail: string) =>
  new ProblemError(400, "validation-error", "Request validation failed", detail);

const KINDS = ["closed", "wrong_price", "too_far", "not_a_fit"] as const;

/**
 * POST /plans/:id/reports: report a stop (closed, wrong price, too far, not a fit) (PA5 scope item 8).
 * Filed against whichever plan the caller can already see; logged under that run's id so it
 * shows up next to the rest of that run's log lines (docs/contract/observability.md).
 */
export function addReportHandler(store: Store, deps: Deps, userOf: UserOf) {
  return (req: Request, res: Response): void => {
    const userId = userOf(req);
    const plan = visiblePlan(store, String(req.params.id), userId);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const placeId = body.placeId;
    if (typeof placeId !== "string" || placeId === "") throw bad("'placeId' is required.");
    if (!(plan.stops ?? []).some((s) => s.placeId === placeId)) {
      throw bad(`Place ${placeId} is not a stop of this plan.`);
    }
    const kind = body.kind;
    if (!KINDS.includes(kind as (typeof KINDS)[number])) {
      throw bad(`'kind' must be one of ${KINDS.join(", ")}.`);
    }
    const note = body.note;
    if (note !== undefined && (typeof note !== "string" || note.length > 300)) {
      throw bad("'note' must be a string of at most 300 characters.");
    }
    const runId = plan.runId ?? plan.id;
    const report = {
      id: store.nextId("rp"),
      planId: plan.id,
      runId,
      placeId,
      kind: kind as (typeof KINDS)[number],
      note: note as string | undefined,
      userId,
      at: new Date().toISOString(),
    };
    store.reports.push(report);
    logEvent(deps.log, runId, "report.filed", { reportId: report.id, placeId, kind: report.kind });
    res.status(201).json(report);
  };
}

/** GET /plans/:id/reports: the report list for this plan, visible to whoever can see the plan. */
export function getReportsHandler(store: Store, userOf: UserOf) {
  return (req: Request, res: Response): void => {
    const userId = userOf(req);
    const plan = visiblePlan(store, String(req.params.id), userId);
    const reports = store.reports.filter((r) => r.planId === plan.id);
    res.json({ reports });
  };
}
