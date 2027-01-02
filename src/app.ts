import { timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import type { Clock, Limits, Model } from "./agent.js";
import { authenticate, loginHandler, logoutHandler } from "./auth.js";
import { EMPTY_DATASET, type Dataset, type Holiday } from "./data.js";
import { LogBuffer, stdoutSink, type LogSink } from "./log.js";
import { attachMetrics, pricingFromEnv } from "./metrics.js";
import {
  createGroupHandler,
  getGroupHandler,
  listGroupsHandler,
  joinGroupHandler,
  setCapHandler,
  setTotalHandler,
} from "./groups.js";
import {
  addPlanEditorHandler,
  confirmProposalHandler,
  createManualPlanHandler,
  createProposalHandler,
  getPlanHandler,
  getProposalHandler,
  groupDraftsHandler,
  groupPlansHandler,
  putStopsHandler,
} from "./plans.js";
import { placeHandler, searchHandler } from "./placesApi.js";
import {
  blockCompanionHandler,
  listCompanionReportsHandler,
  listCompanionsHandler,
  putCompanionOptInHandler,
  reportCompanionHandler,
  unblockCompanionHandler,
} from "./companions.js";
import { getMeHandler, putInterestsHandler } from "./profile.js";
import { ProblemError, sendProblem } from "./problem.js";
import { addReportHandler, getReportsHandler } from "./reports.js";
import {
  addCommentHandler,
  approvePostHandler,
  createPostHandler,
  getPostHandler,
  likePostHandler,
  listPostsHandler,
  myPostsHandler,
  pendingPostsHandler,
  rejectPostHandler,
  unlikePostHandler,
} from "./posts.js";
import { savePlanHandler } from "./savePlan.js";
import type { RunRecord, Store } from "./store.js";
import {
  addReviewHandler,
  addWantToGoHandler,
  checkInHandler,
  getReviewsHandler,
  getVisitsHandler,
  getWantToGoHandler,
} from "./visits.js";
import type { WeatherSource } from "./tools.js";

export interface Deps {
  dataset: Dataset;
  weather: WeatherSource;
  holidays: Holiday[];
  /** Makes the model for one agent run. null: no model is configured (agent routes answer 503). */
  model: (() => Model) | null;
  /** The development X-User-Id sign-in. The deployment sets this to false. */
  devAuth: boolean;
  limits?: Limits;
  clock?: Clock;
  log?: LogSink;
  /** The deployed commit, shown by GET /version. */
  commit?: string;
  /** Optional read-only bearer token for GET /ops/logs and GET /ops/traces/:id. */
  opsReadToken?: string;
}

const DEFAULT_DEPS: Deps = {
  dataset: EMPTY_DATASET,
  weather: { getForecast: async () => null },
  holidays: [],
  model: null,
  devAuth: true,
  log: process.env.NODE_ENV === "test" ? () => {} : stdoutSink,
  commit: "unknown",
};

/** Express 4 does not catch a rejected promise: forward it to the error middleware. */
export const wrap =
  (fn: (req: Request, res: Response) => unknown) =>
  (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve()
      .then(() => fn(req, res))
      .catch(next);
  };

export function createApp(store: Store, overrides: Partial<Deps> = {}) {
  const deps: Deps = { ...DEFAULT_DEPS, ...overrides };
  // Every event any handler logs through deps.log also feeds the in-process SLO/alert tracker
  // (docs/observability/slo.md), without changing what callers pass to logEvent.
  const logBuffer = new LogBuffer();
  const baseLog = deps.log;
  const bufferedLog: LogSink = (line) => {
    logBuffer.push(line);
    baseLog?.(line);
  };
  const { log, metrics } = attachMetrics(bufferedLog, pricingFromEnv(process.env));
  deps.log = log;
  const userOf = (req: Request) => authenticate(req, store, deps.devAuth);
  const requireOpsRead = (req: Request): void => {
    const auth = req.header("Authorization");
    if (auth?.startsWith("Bearer ") && deps.opsReadToken) {
      const provided = Buffer.from(auth.slice(7).trim(), "utf8");
      const expected = Buffer.from(deps.opsReadToken, "utf8");
      if (provided.length === expected.length && timingSafeEqual(provided, expected)) {
        return;
      }
    }
    const callerId = userOf(req);
    if (store.users.get(callerId)?.isAdmin !== true) {
      throw new ProblemError(403, "not-admin", "Admins only", "This action is for admins only.");
    }
  };
  const app = express();
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data: https://commons.wikimedia.org https://upload.wikimedia.org https://thumb.wikimedia.org; frame-src https://www.openstreetmap.org; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });
  app.use(express.json({ limit: "100kb" }));
  // Only the files of public/ are served; nothing else on disk is reachable.
  app.use(
    express.static(fileURLToPath(new URL("../public", import.meta.url)), {
      dotfiles: "ignore",
      index: "index.html",
    }),
  );

  app.get("/version", (_req, res) => {
    res.json({ service: "ai-travel-planner", commit: deps.commit });
  });

  // docs/observability/dashboard.md: counts and rates derived from log lines only, never the lines
  // themselves (those are read from the host's own log search, by `id`, not from this service) —
  // same reason /version needs no sign-in: nothing here is a name, a token or anyone's data.
  app.get("/ops/dashboard", (_req, res) => {
    res.json({ service: "ai-travel-planner", commit: deps.commit, ...metrics.snapshot() });
  });
  app.get("/ops/alerts", (_req, res) => {
    res.json({ alerts: metrics.snapshot().alerts.filter((a) => a.firing) });
  });
  app.get(
    "/ops/logs",
    wrap((req, res) => {
      requireOpsRead(req);
      const limitRaw = typeof req.query.limit === "string" ? Number(req.query.limit) : undefined;
      const id = typeof req.query.id === "string" && req.query.id ? req.query.id : undefined;
      const event =
        typeof req.query.event === "string" && req.query.event ? req.query.event : undefined;
      const lines = logBuffer.query({ limit: limitRaw, id, event });
      res.json({ count: lines.length, lines });
    }),
  );
  app.get(
    "/ops/traces/:id",
    wrap((req, res) => {
      requireOpsRead(req);
      const id = req.params.id ?? "";
      const lines = logBuffer.trace(id);
      if (lines.length === 0) {
        throw new ProblemError(
          404,
          "trace-not-found",
          "Trace not found",
          "No buffered log lines for this id.",
        );
      }
      res.json({ id, lines });
    }),
  );

  app.post("/auth/login", wrap(loginHandler(store)));
  app.post("/auth/logout", wrap(logoutHandler(store, deps.devAuth)));
  // Development-only endpoint for inspecting agent token usage.
  if (process.env.NODE_ENV !== "production") {
    app.get("/dev/runs", (_req, res) => {
      const runs = store.runs.map((run: RunRecord) => ({
        id: run.id,
        kind: run.kind,
        model: run.model,
        startedAt: run.startedAt,
        seconds: run.seconds,
        modelCalls: run.modelCalls,
        toolCalls: run.toolCalls.length,
        usage: run.usage,
        modelCallUsage: run.modelCallUsage,
        warning: run.warning,
      }));

      res.json(runs);
    });
  }

  app.get("/me", wrap(getMeHandler(store, userOf)));
  app.put("/me/interests", wrap(putInterestsHandler(store, userOf)));

  app.get("/places", wrap(searchHandler(deps.dataset)));
  app.get("/places/:id", wrap(placeHandler(deps.dataset)));
  app.post("/places/:id/want-to-go", wrap(addWantToGoHandler(store, deps.dataset, userOf)));
  app.get("/me/want-to-go", wrap(getWantToGoHandler(store, userOf)));
  app.post("/places/:id/check-in", wrap(checkInHandler(store, deps.dataset, userOf)));
  app.get("/me/visits", wrap(getVisitsHandler(store, deps.dataset, userOf)));
  app.post("/places/:id/reviews", wrap(addReviewHandler(store, deps.dataset, userOf)));
  app.get("/places/:id/reviews", wrap(getReviewsHandler(store, deps.dataset)));

  app.get("/groups", wrap(listGroupsHandler(store, userOf)));
  app.post("/groups", wrap(createGroupHandler(store, userOf)));
  app.post("/groups/join", wrap(joinGroupHandler(store, userOf)));
  app.get("/groups/:id", wrap(getGroupHandler(store, userOf)));
  app.put("/groups/:id/total", wrap(setTotalHandler(store, userOf)));
  app.put("/groups/:id/members/:userId/cap", wrap(setCapHandler(store, userOf)));

  app.post("/groups/:id/proposals", wrap(createProposalHandler(store, deps, userOf)));
  app.post("/groups/:id/plans/manual", wrap(createManualPlanHandler(store, deps, userOf)));
  app.get("/groups/:id/plans", wrap(groupPlansHandler(store, deps, userOf)));
  app.get("/groups/:id/drafts", wrap(groupDraftsHandler(store, deps, userOf)));
  app.get("/proposals/:id", wrap(getProposalHandler(store, deps, userOf)));
  app.post("/proposals/:id/confirm", wrap(confirmProposalHandler(store, deps, userOf)));
  app.get("/plans/:id", wrap(getPlanHandler(store, deps, userOf)));
  app.put("/plans/:id/stops", wrap(putStopsHandler(store, deps, userOf)));
  app.post("/plans/:id/editors", wrap(addPlanEditorHandler(store, deps, userOf)));
  app.post("/plans/:planId/save", wrap(savePlanHandler(store, deps, userOf)));
  app.post("/plans/:id/reports", wrap(addReportHandler(store, deps, userOf)));
  app.get("/plans/:id/reports", wrap(getReportsHandler(store, userOf)));

  app.post("/posts", wrap(createPostHandler(store, deps.dataset, userOf)));
  app.get("/posts", wrap(listPostsHandler(store, userOf)));
  app.get("/posts/pending", wrap(pendingPostsHandler(store, userOf)));
  app.get("/me/posts", wrap(myPostsHandler(store, userOf)));
  app.get("/posts/:id", wrap(getPostHandler(store, userOf)));
  app.post("/posts/:id/approve", wrap(approvePostHandler(store, userOf)));
  app.post("/posts/:id/reject", wrap(rejectPostHandler(store, userOf)));
  app.post("/posts/:id/like", wrap(likePostHandler(store, userOf)));
  app.post("/posts/:id/unlike", wrap(unlikePostHandler(store, userOf)));
  app.post("/posts/:id/comments", wrap(addCommentHandler(store, userOf)));

  app.put("/me/companion-opt-in", wrap(putCompanionOptInHandler(store, userOf)));
  app.get("/companions", wrap(listCompanionsHandler(store, deps, userOf)));
  app.get("/companions/reports", wrap(listCompanionReportsHandler(store, userOf)));
  app.post("/companions/:userId/block", wrap(blockCompanionHandler(store, userOf)));
  app.delete("/companions/:userId/block", wrap(unblockCompanionHandler(store, userOf)));
  app.post("/companions/:userId/report", wrap(reportCompanionHandler(store, userOf)));

  app.use((_req, _res, next) => {
    next(new ProblemError(404, "route-not-found", "Route not found", "No such route."));
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    void _next;
    if (err instanceof ProblemError) return sendProblem(res, err);
    if (err instanceof SyntaxError) {
      return sendProblem(
        res,
        new ProblemError(400, "validation-error", "Request validation failed", "Malformed JSON."),
      );
    }
    return sendProblem(
      res,
      new ProblemError(500, "internal-error", "Internal error", "Unexpected error."),
    );
  });

  return app;
}
