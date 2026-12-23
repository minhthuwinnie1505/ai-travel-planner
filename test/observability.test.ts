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
});
