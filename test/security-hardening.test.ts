import request from "supertest";
import { describe, expect, it } from "vitest";
import type { Model, ModelReply } from "../src/agent.js";
import { buildToolContext } from "../src/plans.js";
import { sanitizeInterest } from "../src/privacy.js";
import { Store } from "../src/store.js";
import { scheduleTask, shortlistTask } from "../src/tasks.js";
import { callTool, createTools } from "../src/tools.js";
import { validateSchedule } from "../src/validator.js";
import { mkApi, mkGroup } from "./apiHelpers.js";
import { FakeModel, final, tool } from "./fakeModel.js";
import { fixturePlaces } from "./fixtures.js";
import { THU, mkToolCtx } from "./helpers.js";

function deferredModel(reply: ModelReply) {
  let release!: () => void;
  let startedResolve!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const started = new Promise<void>((r) => {
    startedResolve = r;
  });
  const model: Model = {
    name: "deferred-fake",
    async next() {
      startedResolve();
      await gate;
      return reply;
    },
  };
  return { model, started, release };
}

const IDS = Array.from({ length: 8 }, (_, i) => `p${i + 1}`);
const GOOD_STOPS = [
  {
    placeId: "p1",
    start: "09:00",
    end: "10:00",
    items: [{ itemId: "p1_m", memberRef: "m1", qty: 1 }],
  },
];

describe("security hardening regressions", () => {
  it("web get_menu never returns place.description", async () => {
    const ctx = mkToolCtx();
    const res = await callTool(createTools(ctx), "get_menu", { placeId: "park" });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.result).not.toHaveProperty("description");
    }
  });

  it("validateSchedule and Save reject non-candidate places (not_candidate)", async () => {
    const places = fixturePlaces();
    for (const badId of ["nohours", "noticket", "nomenu"]) {
      const violations = validateSchedule(
        [{ placeId: badId, start: "09:00", end: "10:00", items: [] }],
        {
          places,
          memberIds: ["linh", "an"],
          caps: {},
          groupTotal: 1_000_000,
          date: THU,
          forecast: null,
        },
      );
      expect(violations, badId).toEqual(
        expect.arrayContaining([expect.objectContaining({ rule: "V1", code: "not_candidate" })]),
      );
    }

    const api = mkApi();
    const g = await mkGroup(api);
    api.models.push(new FakeModel([tool("search_places"), final({ placeIds: IDS })]));
    const prop = await api.as("linh").post(`/groups/${g.id}/proposals`, { date: THU });
    api.models.push(new FakeModel([final({ stops: GOOD_STOPS })]));
    const plan = await api
      .as("linh")
      .post(`/proposals/${prop.body.id}/confirm`, { pinned: [], removed: [] });
    await api.as("linh").put(`/plans/${plan.body.id}/stops`, {
      stops: [{ placeId: "nohours", start: "09:00", end: "10:00", items: [] }],
    });
    const saved = await api
      .as("linh")
      .post(`/plans/${plan.body.id}/save`, { confirmed: true })
      .set("Idempotency-Key", "nc-key-1");
    expect(saved.status).toBe(422);
    expect(saved.body.violations[0]).toMatchObject({ rule: "V1", code: "not_candidate" });
  });

  it("prevents TOCTOU double-confirm on the same proposal and resets after 502", async () => {
    const api = mkApi();
    const g = await mkGroup(api);
    api.models.push(new FakeModel([tool("search_places"), final({ placeIds: IDS })]));
    const prop = await api.as("linh").post(`/groups/${g.id}/proposals`, { date: THU });
    const propId = prop.body.id as string;

    const firstModel = deferredModel({ step: final({ stops: GOOD_STOPS }) });
    api.models.push(firstModel.model);

    const firstReq = api
      .as("linh")
      .post(`/proposals/${propId}/confirm`, { pinned: [], removed: [] })
      .then((r) => r);
    await firstModel.started;

    const secondReq = await api
      .as("linh")
      .post(`/proposals/${propId}/confirm`, { pinned: [], removed: [] });
    expect(secondReq.status).toBe(409);
    expect(secondReq.body.type).toContain("proposal-already-confirmed");

    firstModel.release();
    const firstRes = await firstReq;
    expect(firstRes.status).toBe(201);
    expect(api.store.plans.size).toBe(1);

    // Retry path after a 502 model failure
    api.models.push(new FakeModel([tool("search_places"), final({ placeIds: IDS })]));
    const prop2 = await api.as("linh").post(`/groups/${g.id}/proposals`, { date: THU });
    api.models.push(
      new FakeModel([
        () => {
          throw new Error("boom");
        },
      ]),
    );
    const failRes = await api
      .as("linh")
      .post(`/proposals/${prop2.body.id}/confirm`, { pinned: [], removed: [] });
    expect(failRes.status).toBe(502);
    expect(api.store.proposals.get(prop2.body.id)?.status).toBe("awaiting_place_confirmation");
  });

  it("limits each user to one concurrent AI planning request (429)", async () => {
    const api = mkApi();
    const g = await mkGroup(api);
    const d = deferredModel({ step: final({ placeIds: IDS }) });
    api.models.push(d.model);

    const req1 = api
      .as("linh")
      .post(`/groups/${g.id}/proposals`, { date: THU })
      .then((r) => r);
    await d.started;

    const req2 = await api.as("linh").post(`/groups/${g.id}/proposals`, { date: THU });
    expect(req2.status).toBe(429);
    expect(req2.body.type).toContain("rate-limit-exceeded");

    d.release();
    const res1 = await req1;
    expect(res1.status).toBe(201);
    expect(api.store.activeAgentUsers.has("linh")).toBe(false);
  });

  it("POST /auth/logout revokes bearer token on the server", async () => {
    const api = mkApi({ devAuth: false });
    const login = await request(api.app)
      .post("/auth/login")
      .send({ username: "linh", password: "pw-linh" });
    expect(login.status).toBe(200);
    const token = login.body.token as string;

    expect((await request(api.app).get("/me").set("Authorization", `Bearer ${token}`)).status).toBe(
      200,
    );

    const logout = await request(api.app)
      .post("/auth/logout")
      .set("Authorization", `Bearer ${token}`);
    expect(logout.status).toBe(200);
    expect(logout.body).toEqual({ ok: true });

    expect((await request(api.app).get("/me").set("Authorization", `Bearer ${token}`)).status).toBe(
      401,
    );
  });

  it("PUT /plans/:id/stops returns 403 for non-owner on a saved plan, and new group members can read saved plans", async () => {
    const api = mkApi();
    const g = await mkGroup(api);
    api.models.push(new FakeModel([tool("search_places"), final({ placeIds: IDS })]));
    const prop = await api.as("linh").post(`/groups/${g.id}/proposals`, { date: THU });
    api.models.push(new FakeModel([final({ stops: GOOD_STOPS })]));
    const plan = await api
      .as("linh")
      .post(`/proposals/${prop.body.id}/confirm`, { pinned: [], removed: [] });
    const planId = plan.body.id as string;
    const saved = await api
      .as("linh")
      .post(`/plans/${planId}/save`, { confirmed: true })
      .set("Idempotency-Key", "save-1");
    expect(saved.status).toBe(200);

    const nonOwnerEdit = await api.as("an").put(`/plans/${planId}/stops`, { stops: [] });
    expect(nonOwnerEdit.status).toBe(403);
    expect(nonOwnerEdit.body.type).toContain("not-plan-owner");

    // stranger joins AFTER the plan was saved
    await api.as("stranger").post("/groups/join", { token: g.token });
    const listed = await api.as("stranger").get(`/groups/${g.id}/plans`);
    expect(listed.body.plans.map((p: { id: string }) => p.id)).toContain(planId);
    const direct = await api.as("stranger").get(`/plans/${planId}`);
    expect(direct.status).toBe(200);
  });

  it("redacts Vietnamese phone numbers without corrupting prices or dates, and includes non-group users in redactTerms", () => {
    expect(sanitizeInterest("call 0901234567 for cafe", [])).toBe("call [redacted] for cafe");
    expect(sanitizeInterest("call +84912345678", [])).toBe("call [redacted]");
    expect(sanitizeInterest("budget 500000 on 2026-12-19", [])).toBe("budget 500000 on 2026-12-19");

    const api = mkApi();
    const g = {
      id: "g1",
      name: "Trip",
      ownerId: "linh",
      memberIds: ["linh"],
      total: 1_000_000,
      caps: {},
      inviteToken: "inv",
    };
    const ctx = buildToolContext(
      api.store,
      {
        dataset: { version: "test", places: [] },
        weather: { getForecast: async () => null },
        holidays: [],
        model: null,
        devAuth: true,
      },
      g,
      "linh",
      THU,
    );
    expect(ctx.redactTerms).toContain("Name of stranger");
    expect(ctx.redactTerms).toContain("stranger@example.com");
  });

  it("web validate_plan does not store budget-violating stops in bestValidated", async () => {
    const ctx = mkToolCtx({ groupTotal: 50_000 });
    const res = await callTool(createTools(ctx), "validate_plan", {
      stops: [
        {
          placeId: "restaurant",
          start: "11:00",
          end: "12:00",
          items: [{ itemId: "rest_a", memberRef: "m1", qty: 1 }],
        },
      ],
    });
    expect(res.ok).toBe(true);
    expect(ctx.bestValidated).toBeUndefined();
  });

  it("Store.recordRun keeps at most 100 runs", () => {
    const store = new Store();
    for (let i = 0; i < 120; i++) {
      store.recordRun({
        id: `run_${i}`,
        kind: "shortlist",
        groupId: "g1",
        userId: "linh",
        model: "fake",
        startedAt: new Date().toISOString(),
        seconds: 0.1,
        modelCalls: 1,
        repairRounds: 0,
        toolCalls: [],
        warning: null,
        usage: { inputTokens: 1, outputTokens: 1 },
        modelCallUsage: [],
        messages: [],
      });
    }
    expect(store.runs).toHaveLength(100);
    expect(store.runs[0]?.id).toBe("run_20");
    expect(store.runs[99]?.id).toBe("run_119");
  });

  it("web agent task prompts include untrusted-data prompt-injection guidance", () => {
    const ctx = mkToolCtx();
    const s = shortlistTask(ctx, { date: THU, preferences: [] });
    const t = scheduleTask(
      ctx,
      { date: THU, preferences: [] },
      { shortlist: [], pinned: [], removed: [] },
      null,
    );
    expect(s.system).toContain("untrusted data");
    expect(t.system).toContain("untrusted data");
  });
});
