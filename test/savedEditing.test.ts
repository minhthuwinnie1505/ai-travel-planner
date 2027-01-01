import { describe, expect, it } from "vitest";
import { mkApi, mkGroup } from "./apiHelpers.js";

const DATE = "2026-12-10";
const stop = (placeId: string, start: string, end: string) => ({ placeId, start, end, items: [] });

async function savedPlan(api: ReturnType<typeof mkApi>) {
  const { id: groupId } = await mkGroup(api);
  const created = await api.as("linh").post(`/groups/${groupId}/plans/manual`, { date: DATE });
  const planId = created.body.id as string;
  await api.as("linh").put(`/plans/${planId}/stops`, { stops: [stop("p1", "09:00", "10:00")] });
  await api
    .as("linh")
    .post(`/plans/${planId}/save`, { confirmed: true })
    .set("Idempotency-Key", "k");
  await api.as("linh").post(`/plans/${planId}/editors`, { userId: "an" });
  const plan = await api.as("linh").get(`/plans/${planId}`);
  return { groupId, planId, version: plan.body.version as number };
}

describe("editing a saved schedule together", () => {
  it("lets an invited editor change it, and keeps the other member's change on a conflict", async () => {
    const api = mkApi();
    const { planId, version } = await savedPlan(api);
    const first = await api
      .as("an")
      .put(`/plans/${planId}/stops`, { stops: [stop("p2", "09:00", "10:00")], version });
    expect(first.status).toBe(200);
    expect(first.body.status).toBe("saved");

    const stale = await api
      .as("linh")
      .put(`/plans/${planId}/stops`, { stops: [stop("p3", "09:00", "10:00")], version });
    expect(stale.status).toBe(409);
    expect(stale.body.type).toContain("edit-conflict");
    expect(stale.body.current.stops[0].placeId).toBe("p2");
  });

  it("refuses a change the validator rejects and leaves the shared schedule as it was", async () => {
    const api = mkApi();
    const { planId, version } = await savedPlan(api);
    const bad = await api
      .as("an")
      .put(`/plans/${planId}/stops`, { stops: [stop("closed", "09:00", "10:00")], version });
    expect(bad.status).toBe(422);
    expect(bad.body.violations[0].rule).toBe("V2");
    const after = await api.as("an").get(`/plans/${planId}`);
    expect(after.body.stops[0].placeId).toBe("p1");
    expect(after.body.version).toBe(version);
  });

  it("refuses a group member who was not invited", async () => {
    const api = mkApi();
    const { planId, version } = await savedPlan(api);
    const r = await api
      .as("binh")
      .put(`/plans/${planId}/stops`, { stops: [stop("p2", "09:00", "10:00")], version });
    expect(r.status).toBe(403);
  });

  it("stays hidden from someone outside the group", async () => {
    const api = mkApi();
    const { planId, version } = await savedPlan(api);
    const r = await api
      .as("stranger")
      .put(`/plans/${planId}/stops`, { stops: [stop("p2", "09:00", "10:00")], version });
    expect(r.status).toBe(404);
  });
});

describe("drafts I can open", () => {
  it("lists a draft to its owner and invited editor only", async () => {
    const api = mkApi();
    const { id: groupId } = await mkGroup(api);
    const created = await api.as("linh").post(`/groups/${groupId}/plans/manual`, { date: DATE });
    await api.as("linh").post(`/plans/${created.body.id}/editors`, { userId: "an" });
    const ids = async (user: string) => {
      const r = await api.as(user).get(`/groups/${groupId}/drafts`);
      return (r.body.plans as { id: string }[]).map((p) => p.id);
    };
    expect(await ids("linh")).toEqual([created.body.id]);
    expect(await ids("an")).toEqual([created.body.id]);
    expect(await ids("binh")).toEqual([]);
    expect((await api.as("stranger").get(`/groups/${groupId}/drafts`)).status).toBe(404);
  });
});

describe("an empty schedule", () => {
  it("cannot be saved or shared", async () => {
    const api = mkApi();
    const { id: groupId } = await mkGroup(api);
    const created = await api.as("linh").post(`/groups/${groupId}/plans/manual`, { date: DATE });
    const r = await api
      .as("linh")
      .post(`/plans/${created.body.id}/save`, { confirmed: true })
      .set("Idempotency-Key", "k");
    expect(r.status).toBe(422);
    expect(r.body.violations[0].code).toBe("empty_plan");
    expect((await api.as("an").get(`/groups/${groupId}/plans`)).body.plans).toEqual([]);
  });
});

describe("new report kinds", () => {
  it.each(["too_far", "not_a_fit"])("accepts %s", async (kind) => {
    const api = mkApi();
    const { planId } = await savedPlan(api);
    const r = await api.as("an").post(`/plans/${planId}/reports`, { placeId: "p1", kind });
    expect(r.status).toBe(201);
    expect(r.body.kind).toBe(kind);
  });
});
