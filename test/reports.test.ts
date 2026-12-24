import { describe, expect, it } from "vitest";
import type { LogLine } from "../src/log.js";
import { mkApi, mkGroup } from "./apiHelpers.js";

describe("reporting a stop (PA5 scope item 8)", () => {
  async function manualPlanWithStop(api: ReturnType<typeof mkApi>) {
    const { id: groupId } = await mkGroup(api);
    const created = await api
      .as("linh")
      .post(`/groups/${groupId}/plans/manual`, { date: "2026-12-27" });
    const planId = created.body.id as string;
    await api.as("linh").put(`/plans/${planId}/stops`, {
      stops: [{ placeId: "p1", start: "09:00", end: "10:00", items: [] }],
    });
    return planId;
  }

  it("files a report, linked to the plan's own run id, and lists it", async () => {
    const lines: LogLine[] = [];
    const logged = mkApi({ log: (l) => lines.push(l) });
    const planId = await manualPlanWithStop(logged);

    const filed = await logged.as("linh").post(`/plans/${planId}/reports`, {
      placeId: "p1",
      kind: "closed",
      note: "Gate was locked at 9am.",
    });
    expect(filed.status).toBe(201);
    expect(filed.body).toMatchObject({ planId, placeId: "p1", kind: "closed", runId: planId });

    const listed = await logged.as("linh").get(`/plans/${planId}/reports`);
    expect(listed.status).toBe(200);
    expect(listed.body.reports).toHaveLength(1);

    const reportLine = lines.find((l) => l.event === "report.filed" && l.id === planId);
    expect(reportLine).toBeTruthy();
  });

  it("rejects a place that is not a stop of the plan", async () => {
    const api = mkApi();
    const planId = await manualPlanWithStop(api);
    const res = await api
      .as("linh")
      .post(`/plans/${planId}/reports`, { placeId: "p2", kind: "closed" });
    expect(res.status).toBe(400);
  });

  it("rejects an invalid kind", async () => {
    const api = mkApi();
    const planId = await manualPlanWithStop(api);
    const res = await api
      .as("linh")
      .post(`/plans/${planId}/reports`, { placeId: "p1", kind: "haunted" });
    expect(res.status).toBe(400);
  });

  it("404s for someone who cannot see the plan", async () => {
    const api = mkApi();
    const planId = await manualPlanWithStop(api);
    const res = await api
      .as("stranger")
      .post(`/plans/${planId}/reports`, { placeId: "p1", kind: "closed" });
    expect(res.status).toBe(404);
  });
});
