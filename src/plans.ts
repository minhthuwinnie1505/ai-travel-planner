import type { Request, Response } from "express";
import { runAgent, type AgentResult, type AgentTask } from "./agent.js";
import type { Deps } from "./app.js";
import { computeCost } from "./cost.js";
import type { Forecast } from "./data.js";
import { memberGroup } from "./groups.js";
import { logEvent } from "./log.js";
import { ProblemError } from "./problem.js";
import { parseStops, type Stop } from "./schedule.js";
import { weekdayOf } from "./search.js";
import type { Group, Plan, Proposal, Store } from "./store.js";
import { scheduleTask, shortlistTask, type AgentRequest } from "./tasks.js";
import { createTools, TOOL_NAMES, type ToolContext } from "./tools.js";
import { validateSchedule, type Violation } from "./validator.js";

type UserOf = (req: Request) => string;

const bad = (detail: string) =>
  new ProblemError(400, "validation-error", "Request validation failed", detail);
const proposalNotFound = () =>
  new ProblemError(404, "proposal-not-found", "Proposal not found", "No such proposal.");
const planNotFound = (id: string) =>
  new ProblemError(404, "plan-not-found", "Plan not found", `No plan ${id}.`);

/** The backend validator run, under the id of the run that made the plan. */
export function logValidator(
  deps: Deps,
  plan: Plan,
  stage: "draft" | "save" | "edit",
  found: Violation[],
) {
  logEvent(deps.log, plan.runId ?? plan.id, "validator.run", {
    stage,
    planId: plan.id,
    violations: found.length,
    rules: found.map((v) => String(v.rule ?? v.code)),
  });
}

/** The context of one agent run, built from the session and the group: never from the model. */
export function buildToolContext(
  store: Store,
  deps: Deps,
  group: Group,
  userId: string,
  date: string,
): ToolContext {
  const users = group.memberIds.map((m) => store.users.get(m));
  return {
    userId,
    groupId: group.id,
    date,
    memberIds: [...group.memberIds],
    caps: { ...group.caps },
    interests: Object.fromEntries(group.memberIds.map((m, i) => [m, users[i]?.interests ?? []])),
    groupTotal: group.total,
    places: deps.dataset.places,
    weather: deps.weather,
    holidays: deps.holidays,
    // Names and emails must never reach a model, not even inside an interest someone typed.
    redactTerms: [...store.users.values()].flatMap((u) => [u.name, u.email]),
    seenPlaceIds: new Set(),
  };
}

async function runModel<T>(
  store: Store,
  deps: Deps,
  kind: "shortlist" | "schedule",
  ctx: ToolContext,
  task: AgentTask<T>,
): Promise<{ result: AgentResult<T>; runId: string }> {
  if (!deps.model) {
    throw new ProblemError(
      503,
      "model-unavailable",
      "Model unavailable",
      "No model is configured.",
    );
  }
  if (store.activeAgentUsers.has(ctx.userId)) {
    throw new ProblemError(
      429,
      "rate-limit-exceeded",
      "Too many concurrent requests",
      "Another AI planning request is already running for your account. Wait for it to finish.",
    );
  }
  const model = deps.model();
  const startedAt = new Date().toISOString();
  store.activeAgentUsers.add(ctx.userId);
  const runId = store.nextId("run");
  const log = (event: string, fields: Record<string, unknown>) =>
    logEvent(deps.log, runId, event, fields);
  log("run.start", { kind, groupId: ctx.groupId, model: model.name });
  let result: AgentResult<T>;
  try {
    result = await runAgent({
      model,
      tools: createTools(ctx),
      task,
      limits: deps.limits,
      clock: deps.clock,
      onEvent: (e) => {
        if (e.type === "model") {
          const { type: _type, ...fields } = e;
          void _type;
          log("model.call", { ...fields, model: model.name });
        } else if (e.type === "tool") {
          // The name and the error come from the model: log only known names and a yes or no.
          const known = (TOOL_NAMES as readonly string[]).includes(e.name);
          log("tool.call", {
            seq: e.seq,
            tool: known ? e.name : "unknown",
            ms: e.ms,
            ok: e.ok,
            structureOk: known && !e.error?.startsWith("Bad arguments"),
          });
        } else {
          log("repair.round", { round: e.round, rules: e.rules });
        }
      },
    });
  } finally {
    store.activeAgentUsers.delete(ctx.userId);
  }
  log("run.end", {
    kind,
    seconds: result.seconds,
    modelCalls: result.modelCalls,
    toolCalls: result.toolCalls.length,
    repairRounds: result.repairRounds,
    violations: result.violations.length,
    limit: result.warning?.limit ?? null,
  });
  store.recordRun({
    id: runId,
    kind,
    groupId: ctx.groupId,
    userId: ctx.userId,
    model: model.name,
    startedAt,
    seconds: result.seconds,
    modelCalls: result.modelCalls,
    repairRounds: result.repairRounds,
    toolCalls: result.toolCalls.map((c) => ({
      seq: c.seq,
      name: c.name,
      args: c.args,
      ok: c.ok,
      ms: c.ms,
    })),
    warning: result.warning,
    usage: result.usage,
    modelCallUsage: result.modelCallUsage,
    messages: result.messages,
  });
  return { result, runId };
}

function parseRequest(body: unknown): AgentRequest {
  const b = (body ?? {}) as Record<string, unknown>;
  const date = b.date;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date))
    throw bad("'date' must be YYYY-MM-DD.");
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== date)
    throw bad("'date' is not a real date.");
  weekdayOf(date);
  const prefs = b.preferences ?? [];
  if (
    !Array.isArray(prefs) ||
    prefs.length > 10 ||
    prefs.some((p) => typeof p !== "string" || p.length > 40)
  ) {
    throw bad("'preferences' must be a list of at most 10 short strings.");
  }
  return { date, preferences: prefs as string[] };
}

/** Optional starting point and hours of the day (docs/contract/plans.md, v1.2). */
function parseWindow(deps: Deps, body: unknown): Pick<AgentRequest, "startPlaceId" | "hours"> {
  const b = (body ?? {}) as Record<string, unknown>;
  const out: Pick<AgentRequest, "startPlaceId" | "hours"> = {};
  if (b.startPlaceId !== undefined) {
    const id = b.startPlaceId;
    if (typeof id !== "string" || !deps.dataset.places.some((p) => p.id === id))
      throw bad("'startPlaceId' must be an existing place.");
    out.startPlaceId = id;
  }
  if (b.hours !== undefined) {
    const h = (b.hours ?? {}) as Record<string, unknown>;
    const time = /^([01]\d|2[0-3]):[0-5]\d$/;
    const { from, to } = h;
    if (typeof from !== "string" || typeof to !== "string" || !time.test(from) || !time.test(to))
      throw bad("'hours' must be {from, to} as HH:MM.");
    if (from >= to) throw bad("'hours.from' must be before 'hours.to'.");
    out.hours = { from, to };
  }
  return out;
}

function proposalView(deps: Deps, p: Proposal) {
  const places = p.placeIds
    .map((id) => deps.dataset.places.find((x) => x.id === id))
    .filter((x) => x !== undefined)
    .map((x) => ({
      id: x.id,
      name: x.name,
      type: x.type,
      district: x.district,
      priceLevel: x.priceLevel,
      ticketPrice: x.ticketPrice,
      outdoor: x.outdoor,
    }));
  return {
    id: p.id,
    groupId: p.groupId,
    date: p.date,
    status: p.status,
    places,
    warning: p.warning,
    ...(p.planId ? { planId: p.planId } : {}),
  };
}

async function forecastOf(deps: Deps): Promise<Forecast | null> {
  try {
    return await deps.weather.getForecast();
  } catch {
    return null;
  }
}

/** The plan as the screen shows it. Spending is recomputed from the data every time. */
export async function planView(
  store: Store,
  deps: Deps,
  plan: Plan,
  agentViolations?: Violation[],
) {
  const stops = plan.stops ?? [];
  let spending: { perMember: Record<string, number>; total: number } | null = null;
  try {
    spending = computeCost(deps.dataset.places, stops, plan.memberIds);
  } catch {
    spending = null; // a schedule with an invented place or item has no price
  }
  let violations: Violation[] = [];
  if (plan.status === "draft") {
    violations =
      agentViolations ?? validateSchedule(stops, await validationContext(store, deps, plan));
  }
  return {
    id: plan.id,
    groupId: plan.groupId,
    ownerId: plan.ownerId,
    date: plan.date,
    status: plan.status,
    mode: plan.mode ?? "agent",
    version: plan.version ?? 1,
    editorIds: plan.editorIds ?? [],
    stops,
    spending,
    violations,
    warning: plan.warning ?? null,
    ...(plan.savedAt ? { savedAt: plan.savedAt } : {}),
  };
}

/** What the validator needs, with the caps and the total as they are now. */
export async function validationContext(store: Store, deps: Deps, plan: Plan) {
  const group = plan.groupId ? store.groups.get(plan.groupId) : undefined;
  return {
    places: deps.dataset.places,
    memberIds: group ? [...group.memberIds] : plan.memberIds,
    caps: group ? group.caps : {},
    groupTotal: group ? group.total : plan.groupTotal,
    date: plan.date as string,
    forecast: await forecastOf(deps),
  };
}

/** POST /groups/:id/proposals: the agent proposes 8 to 12 places. No schedule yet (H1). */
export function createProposalHandler(store: Store, deps: Deps, userOf: UserOf) {
  return async (req: Request, res: Response): Promise<void> => {
    const userId = userOf(req);
    const group = memberGroup(store, String(req.params.id), userId);
    const request = { ...parseRequest(req.body), ...parseWindow(deps, req.body) };
    const ctx = buildToolContext(store, deps, group, userId, request.date);
    const { result, runId } = await runModel(
      store,
      deps,
      "shortlist",
      ctx,
      shortlistTask(ctx, request),
    );
    const proposal: Proposal = {
      id: store.nextId("pr"),
      groupId: group.id,
      creatorId: userId,
      date: request.date,
      preferences: request.preferences,
      startPlaceId: request.startPlaceId,
      hours: request.hours,
      placeIds: result.draft ?? [],
      status: "awaiting_place_confirmation",
      warning: result.warning,
      runId,
    };
    store.proposals.set(proposal.id, proposal);
    res.status(201).json(proposalView(deps, proposal));
  };
}

/** The proposal, only for the member who made it. Everyone else gets the same 404. */
function ownProposal(store: Store, id: string, userId: string): Proposal {
  const p = store.proposals.get(id);
  if (!p || p.creatorId !== userId) throw proposalNotFound();
  return p;
}

export function getProposalHandler(store: Store, deps: Deps, userOf: UserOf) {
  return (req: Request, res: Response): void => {
    const p = ownProposal(store, String(req.params.id), userOf(req));
    res.json(proposalView(deps, p));
  };
}

const stringList = (v: unknown, name: string): string[] => {
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string"))
    throw bad(`'${name}' must be a list of place ids.`);
  return v as string[];
};

/** POST /proposals/:id/confirm: the first confirmation (pin and remove), then the schedule. */
export function confirmProposalHandler(store: Store, deps: Deps, userOf: UserOf) {
  return async (req: Request, res: Response): Promise<void> => {
    const userId = userOf(req);
    const proposal = ownProposal(store, String(req.params.id), userId);
    if (proposal.status === "confirmed" || proposal.status === "confirming") {
      throw new ProblemError(
        409,
        "proposal-already-confirmed",
        "Proposal already confirmed",
        "The places of this proposal are already confirmed or currently being scheduled.",
      );
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const pinned = stringList(body.pinned, "pinned");
    const removed = stringList(body.removed, "removed");
    const known = new Set(proposal.placeIds);
    if ([...pinned, ...removed].some((id) => !known.has(id)))
      throw bad("Every id must be a place of this proposal.");
    if (pinned.some((id) => removed.includes(id)))
      throw bad("A place cannot be both pinned and removed.");
    if (proposal.placeIds.every((id) => removed.includes(id)))
      throw bad("At least one place must stay.");

    const group = memberGroup(store, proposal.groupId, userId);
    const request: AgentRequest = {
      date: proposal.date,
      preferences: proposal.preferences,
      startPlaceId: proposal.startPlaceId,
      hours: proposal.hours,
    };
    const ctx = buildToolContext(store, deps, group, userId, proposal.date);
    const confirmed = { shortlist: proposal.placeIds, pinned, removed };
    const task = scheduleTask(ctx, request, confirmed, await forecastOf(deps));
    proposal.status = "confirming";
    let result: AgentResult<Stop[]>;
    let scheduleRunId: string;
    try {
      const run = await runModel(store, deps, "schedule", ctx, task);
      result = run.result;
      scheduleRunId = run.runId;
    } catch (err) {
      proposal.status = "awaiting_place_confirmation";
      throw err;
    }
    if (result.draft === null) {
      proposal.status = "awaiting_place_confirmation";
      throw new ProblemError(
        502,
        "agent-failed",
        "The agent could not build a schedule",
        "No usable schedule was produced. Try again.",
        { warning: result.warning },
      );
    }

    const plan: Plan = {
      id: store.nextId("p"),
      ownerId: userId,
      memberIds: [...group.memberIds],
      status: "draft",
      totalCost: 0,
      groupTotal: group.total,
      groupId: group.id,
      date: proposal.date,
      stops: result.draft,
      warning: result.warning,
      proposalId: proposal.id,
      runId: scheduleRunId,
    };
    store.addPlan(plan);
    logValidator(deps, plan, "draft", result.violations);
    proposal.status = "confirmed";
    proposal.planId = plan.id;
    res.status(201).json(await planView(store, deps, plan, result.violations));
  };
}

/** A draft is visible to its owner only; a saved plan to every member of its group. Otherwise 404. */
export function visiblePlan(store: Store, id: string, userId: string): Plan {
  const plan = store.plans.get(id);
  const inGroup = Boolean(
    plan?.groupId && store.groups.get(plan.groupId)?.memberIds.includes(userId),
  );
  const visible =
    plan !== undefined &&
    (plan.status === "saved"
      ? plan.memberIds.includes(userId) || inGroup
      : plan.ownerId === userId || (plan.editorIds ?? []).includes(userId));
  if (!plan || !visible) throw planNotFound(id);
  return plan;
}

export function getPlanHandler(store: Store, deps: Deps, userOf: UserOf) {
  return async (req: Request, res: Response): Promise<void> => {
    const plan = visiblePlan(store, String(req.params.id), userOf(req));
    res.json(await planView(store, deps, plan));
  };
}

const editConflict = async (store: Store, deps: Deps, plan: Plan, seen: unknown) =>
  new ProblemError(
    409,
    "edit-conflict",
    "Someone else saved a change first",
    `You were editing version ${String(seen)}, but version ${plan.version ?? 1} is now current. ` +
      "Reload it, redo your change on top, and try again.",
    { current: await planView(store, deps, plan) },
  );

/**
 * PUT /plans/:id/stops, for the owner or an invited editor. On a draft the answer previews the
 * violations. On a saved schedule the validator runs before the change is accepted, so what the group
 * sees is never a schedule it rejects.
 */
export function putStopsHandler(store: Store, deps: Deps, userOf: UserOf) {
  return async (req: Request, res: Response): Promise<void> => {
    const userId = userOf(req);
    const plan = visiblePlan(store, String(req.params.id), userId);
    const isCollaborator = plan.ownerId === userId || (plan.editorIds ?? []).includes(userId);
    if (!isCollaborator) {
      throw new ProblemError(
        403,
        "not-plan-owner",
        "Only the plan owner can edit",
        "Only the member who created this plan can edit it.",
      );
    }
    const body = (req.body as Record<string, unknown> | undefined) ?? {};
    // Two people editing at once (PA5 scope item 7): a stale `version` is a conflict, never a
    // silent overwrite. A draft edit without `version` keeps last-write-wins (older clients).
    const seenVersion = body.version;
    const currentVersion = plan.version ?? 1;
    if (plan.status === "saved" && seenVersion === undefined) {
      throw bad("'version' is required to change a saved schedule.");
    }
    if (seenVersion !== undefined && seenVersion !== currentVersion) {
      throw await editConflict(store, deps, plan, seenVersion);
    }
    const parsed = parseStops(body.stops);
    if (!parsed.ok) throw bad(`invalid_schedule: ${parsed.error}`);
    const stops = parsed.stops satisfies Stop[];
    if (plan.status === "saved") {
      const violations = validateSchedule(stops, await validationContext(store, deps, plan));
      logValidator(deps, plan, "edit", violations);
      // Reading the forecast takes a moment: someone else may have saved meanwhile.
      if ((plan.version ?? 1) !== currentVersion) {
        throw await editConflict(store, deps, plan, currentVersion);
      }
      if (violations.length > 0) {
        throw new ProblemError(
          422,
          "plan-violates-constraints",
          "Plan violates constraints",
          "The validator rejected this change; the shared schedule is unchanged.",
          { violations },
        );
      }
    }
    plan.stops = stops;
    plan.version = currentVersion + 1;
    res.json(await planView(store, deps, plan));
  };
}

/** GET /groups/:id/drafts: the drafts of this group the caller created or may edit. */
export function groupDraftsHandler(store: Store, deps: Deps, userOf: UserOf) {
  return async (req: Request, res: Response): Promise<void> => {
    const userId = userOf(req);
    const group = memberGroup(store, String(req.params.id), userId);
    const drafts = [...store.plans.values()].filter(
      (p) =>
        p.groupId === group.id &&
        p.status === "draft" &&
        (p.ownerId === userId || (p.editorIds ?? []).includes(userId)),
    );
    res.json({ plans: await Promise.all(drafts.map((p) => planView(store, deps, p))) });
  };
}

/**
 * POST /plans/:id/editors: the owner invites one more group member to edit this draft together
 * (PA5 scope item 7). The draft still never reaches the rest of the group before Save.
 */
export function addPlanEditorHandler(store: Store, deps: Deps, userOf: UserOf) {
  return async (req: Request, res: Response): Promise<void> => {
    const userId = userOf(req);
    const plan = visiblePlan(store, String(req.params.id), userId);
    if (plan.ownerId !== userId) {
      throw new ProblemError(
        403,
        "not-plan-owner",
        "Only the plan owner can edit",
        "Only the member who created this plan can invite a co-editor.",
      );
    }
    const editorId = (req.body as Record<string, unknown> | undefined)?.userId;
    if (typeof editorId !== "string" || editorId === "") throw bad("'userId' is required.");
    if (!plan.memberIds.includes(editorId)) {
      throw bad("That account is not a member of this plan's group.");
    }
    const editors = new Set(plan.editorIds ?? []);
    editors.add(editorId);
    plan.editorIds = [...editors];
    res.json(await planView(store, deps, plan));
  };
}

/**
 * POST /groups/:id/plans/manual: a person starts an empty draft with no agent call (PA#5 scope
 * item 6; docs/contract/manual-plan.md). Edited with the existing PUT /plans/:id/stops and saved
 * with the existing POST /plans/:planId/save, so V1-V5 and the Save rules apply unchanged.
 */
export function createManualPlanHandler(store: Store, deps: Deps, userOf: UserOf) {
  return (req: Request, res: Response): void => {
    const userId = userOf(req);
    const group = memberGroup(store, String(req.params.id), userId);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const date = body.date;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw bad("'date' must be YYYY-MM-DD.");
    }
    const d = new Date(`${date}T00:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== date) {
      throw bad("'date' is not a real date.");
    }
    const plan: Plan = {
      id: store.nextId("p"),
      ownerId: userId,
      memberIds: [...group.memberIds],
      status: "draft",
      totalCost: 0,
      groupTotal: group.total,
      groupId: group.id,
      date,
      stops: [],
      warning: null,
      mode: "manual",
    };
    store.addPlan(plan);
    logEvent(deps.log, plan.id, "manual.start", { kind: "manual", groupId: group.id });
    res.status(201).json({
      id: plan.id,
      groupId: plan.groupId,
      ownerId: plan.ownerId,
      date: plan.date,
      status: plan.status,
      mode: plan.mode,
      stops: plan.stops,
      spending: { perMember: Object.fromEntries(group.memberIds.map((m) => [m, 0])), total: 0 },
      violations: [],
      warning: null,
    });
  };
}

/** GET /groups/:id/plans: the saved plans of the group. Drafts appear nowhere here. */
export function groupPlansHandler(store: Store, deps: Deps, userOf: UserOf) {
  return async (req: Request, res: Response): Promise<void> => {
    const group = memberGroup(store, String(req.params.id), userOf(req));
    const saved = [...store.plans.values()].filter(
      (p) => p.groupId === group.id && p.status === "saved",
    );
    res.json({ plans: await Promise.all(saved.map((p) => planView(store, deps, p))) });
  };
}
