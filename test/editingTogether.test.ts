import { describe, expect, it } from "vitest";
import { mkApi, mkGroup } from "./apiHelpers.js";

describe("editing a draft together (PA5 scope item 7)", () => {
  it("lets an invited co-editor read and edit the draft, but not an uninvited member", async () => {
    const api = mkApi();
    const { id: groupId } = await mkGroup(api);
    const created = await api.as("linh").post(`/groups/${groupId}/plans/manual`, {
      date: "2026-12-27",
    });
    const planId = created.body.id as string;

    const beforeInvite = await api.as("an").get(`/plans/${planId}`);
    expect(beforeInvite.status).toBe(404); // the draft still never reaches the rest of the group

    const invited = await api.as("linh").post(`/plans/${planId}/editors`, { userId: "an" });
    expect(invited.status).toBe(200);
    expect(invited.body.editorIds).toEqual(["an"]);

    const afterInvite = await api.as("an").get(`/plans/${planId}`);
    expect(afterInvite.status).toBe(200);

    const edited = await api.as("an").put(`/plans/${planId}/stops`, {
      stops: [{ placeId: "p1", start: "09:00", end: "10:00", items: [] }],
      version: 1,
    });
    expect(edited.status).toBe(200);
    expect(edited.body.version).toBe(2);

    // binh is in the group but was never invited to this draft
    const stillBlocked = await api.as("binh").get(`/plans/${planId}`);
    expect(stillBlocked.status).toBe(404);
  });

  it("never silently overwrites: a stale version is a 409, the newer stops survive", async () => {
    const api = mkApi();
    const { id: groupId } = await mkGroup(api);
    const created = await api.as("linh").post(`/groups/${groupId}/plans/manual`, {
      date: "2026-12-27",
    });
    const planId = created.body.id as string;
    await api.as("linh").post(`/plans/${planId}/editors`, { userId: "an" });

    // both read version 1 at the same time
    const linhSave = await api.as("linh").put(`/plans/${planId}/stops`, {
      stops: [{ placeId: "p1", start: "09:00", end: "10:00", items: [] }],
      version: 1,
    });
    expect(linhSave.status).toBe(200);
    expect(linhSave.body.version).toBe(2);

    const anConflict = await api.as("an").put(`/plans/${planId}/stops`, {
      stops: [{ placeId: "p2", start: "11:00", end: "12:00", items: [] }],
      version: 1, // stale: linh already moved it to 2
    });
    expect(anConflict.status).toBe(409);
    expect(anConflict.body.type).toContain("edit-conflict");
    expect(anConflict.body.current.stops[0].placeId).toBe("p1"); // linh's change was not lost

    // an redoes the change on top of the current version
    const anRetry = await api.as("an").put(`/plans/${planId}/stops`, {
      stops: [{ placeId: "p2", start: "11:00", end: "12:00", items: [] }],
      version: 2,
    });
    expect(anRetry.status).toBe(200);
  });

  it("refuses to invite someone outside the group", async () => {
    const api = mkApi();
    const { id: groupId } = await mkGroup(api);
    const created = await api.as("linh").post(`/groups/${groupId}/plans/manual`, {
      date: "2026-12-27",
    });
    const planId = created.body.id as string;
    const res = await api.as("linh").post(`/plans/${planId}/editors`, { userId: "stranger" });
    expect(res.status).toBe(400);
  });
});
