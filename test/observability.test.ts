import { describe, expect, it } from "vitest";
import request from "supertest";
import type { Model } from "../src/agent.js";
import type { LogLine } from "../src/log.js";
import { mkApi, mkGroup } from "./apiHelpers.js";

const scripted = (): Model => {
  let call = 0;
  return {
    name: "fake-model",
    next: async () => {
      call++;
      const step =
        call === 1
          ? { kind: "tool" as const, name: "no_such_tool", args: { secret: "linh@example.com" } }
          : { kind: "final" as const, output: "not the right shape" };
      return { step, usage: { inputTokens: 10, outputTokens: 2 } };
    },
  };
};

describe("observability", () => {
  it("reports the deployed commit without sign-in", async () => {
    const { app } = mkApi({ commit: "abc123" });
    const res = await request(app).get("/version");
    expect(res.body).toEqual({ service: "ai-travel-planner", commit: "abc123" });
  });

  it("exposes an empty, non-firing dashboard before any run has happened", async () => {
    const { app } = mkApi({ commit: "abc123" });
    const dash = await request(app).get("/ops/dashboard");
    expect(dash.body).toMatchObject({
      service: "ai-travel-planner",
      commit: "abc123",
      runs: { windowSize: 0, successRate: null, p95Seconds: null },
      modelCalls: { windowSize: 0, okRate: null },
    });
    expect(dash.body.alerts.every((a: { firing: boolean }) => !a.firing)).toBe(true);

    const alerts = await request(app).get("/ops/alerts");
    expect(alerts.body).toEqual({ alerts: [] });
  });

  it("finds every step of one run by one id, with no personal data", async () => {
    const lines: LogLine[] = [];
    const api = mkApi({ log: (l) => lines.push(l) });
    const { id } = await mkGroup(api);
    api.models.push(scripted());
    await api.as("linh").post(`/groups/${id}/proposals`, { date: "2026-12-24" });

    const runId = api.store.runs[0]?.id;
    expect(lines.every((l) => l.id === runId && l.time && l.level && l.service)).toBe(true);
    expect(lines.map((l) => l.event)).toEqual([
      "run.start",
      "model.call",
      "tool.call",
      "model.call",
      "repair.round",
      "model.call",
      "repair.round",
      "model.call",
      "run.end",
    ]);
    expect(lines[2]).toMatchObject({ tool: "unknown", structureOk: false, ok: false });
    expect(JSON.stringify(lines)).not.toContain("example.com");
  });

  it("exposes read-only /ops/logs and /ops/traces/:id to OPS_READ_TOKEN or admins only", async () => {
    const api = mkApi({ opsReadToken: "read-secret-tok" });
    api.store.users.get("an")!.isAdmin = true;
    const { id: groupId } = await mkGroup(api);
    api.models.push(scripted());
    await api.as("linh").post(`/groups/${groupId}/proposals`, { date: "2026-12-24" });
    const runId = api.store.runs[0]!.id;

    // Unauthenticated or wrong token -> 401
    expect((await request(api.app).get("/ops/logs")).status).toBe(401);
    expect(
      (await request(api.app).get("/ops/logs").set("Authorization", "Bearer wrong-tok")).status,
    ).toBe(401);
    expect((await request(api.app).get(`/ops/traces/${runId}`)).status).toBe(401);

    // Signed-in regular member -> 403
    expect((await api.as("linh").get("/ops/logs")).status).toBe(403);
    expect((await api.as("linh").get(`/ops/traces/${runId}`)).status).toBe(403);

    // Read-only OPS_READ_TOKEN -> 200 and filtered properly
    const byToken = await request(api.app)
      .get(`/ops/logs?event=tool.call&id=${encodeURIComponent(runId)}`)
      .set("Authorization", "Bearer read-secret-tok");
    expect(byToken.status).toBe(200);
    expect(byToken.body.count).toBe(1);
    expect(byToken.body.lines[0]).toMatchObject({
      id: runId,
      event: "tool.call",
      tool: "unknown",
    });
    expect(JSON.stringify(byToken.body)).not.toContain("example.com");
    expect(JSON.stringify(byToken.body)).not.toContain("read-secret-tok");

    // Admin session -> 200 on trace endpoint, chronological order, 404 on unknown id
    const trace = await api.as("an").get(`/ops/traces/${runId}`);
    expect(trace.status).toBe(200);
    expect(trace.body.id).toBe(runId);
    expect(trace.body.lines.map((l: LogLine) => l.event)).toEqual([
      "run.start",
      "model.call",
      "tool.call",
      "model.call",
      "repair.round",
      "model.call",
      "repair.round",
      "model.call",
      "run.end",
    ]);
    expect((await api.as("an").get("/ops/traces/does-not-exist")).status).toBe(404);
  });
});
