import { describe, expect, it } from "vitest";
import { mkApi, mkGroup } from "./apiHelpers.js";

describe("manual mode (PA5 scope item 6)", () => {
  it("starts an empty draft with no agent call and lets the owner build and save it", async () => {
    const api = mkApi();
    const { id: groupId } = await mkGroup(api, 1_000_000);

    const created = await api.as("linh").post(`/groups/${groupId}/plans/manual`, {
      date: "2026-12-27",
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ status: "draft", mode: "manual", stops: [] });
    expect(api.models.length).toBe(0); // no model was ever queued or consumed

    const planId = created.body.id as string;

    const edited = await api.as("linh").put(`/plans/${planId}/stops`, {
      stops: [
        {
          placeId: "p1",
          start: "09:00",
          end: "10:00",
          items: [{ itemId: "p1_m", memberId: "linh", qty: 1 }],
        },
      ],
    });
    expect(edited.status).toBe(200);
    expect(edited.body.violations).toEqual([]);

    const saved = await api
      .as("linh")
      .post(`/plans/${planId}/save`, { confirmed: true })
      .set("Idempotency-Key", "manual-save-1");
    expect(saved.status).toBe(200);
    expect(saved.body.status).toBe("saved");

    const seenByOther = await api.as("an").get(`/plans/${planId}`);
    expect(seenByOther.status).toBe(200);
    expect(seenByOther.body.mode).toBe("manual");
  });

  it("rejects a manual draft that breaks a validator rule, same as the agent path", async () => {
    const api = mkApi();
    const { id: groupId } = await mkGroup(api, 1_000_000);
    await api.as("linh").put(`/groups/${groupId}/members/linh/cap`, { cap: 10_000 });

    const created = await api.as("linh").post(`/groups/${groupId}/plans/manual`, {
      date: "2026-12-27",
    });
    const planId = created.body.id as string;

    await api.as("linh").put(`/plans/${planId}/stops`, {
      stops: [
        {
          placeId: "p1",
          start: "09:00",
          end: "10:00",
          items: [{ itemId: "p1_m", memberId: "linh", qty: 1 }],
        },
      ],
    });

    const saved = await api
      .as("linh")
      .post(`/plans/${planId}/save`, { confirmed: true })
      .set("Idempotency-Key", "manual-save-2");
    expect(saved.status).toBe(422);
    expect(saved.body.violations.length).toBeGreaterThan(0);
  });

  it("refuses a non-member", async () => {
    const api = mkApi();
    const { id: groupId } = await mkGroup(api, 1_000_000);
    const res = await api.as("stranger").post(`/groups/${groupId}/plans/manual`, {
      date: "2026-12-27",
    });
    expect(res.status).toBe(404);
  });
});
