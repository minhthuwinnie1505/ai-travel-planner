import request from "supertest";
import { describe, expect, it } from "vitest";
import type { Message, Model } from "../src/agent.js";
import { mkApi } from "./apiHelpers.js";

// docs/contract/companions.md
describe("travel companions: opt-in, AI match score, block and report", () => {
  it("requires sign-in on every companion endpoint", async () => {
    const api = mkApi();
    expect((await api.as(null).put("/me/companion-opt-in", { optIn: true })).status).toBe(401);
    expect((await api.as(null).get("/companions")).status).toBe(401);
    expect((await api.as(null).post("/companions/an/block")).status).toBe(401);
    expect((await request(api.app).delete("/companions/an/block")).status).toBe(401);
    expect((await api.as(null).post("/companions/an/report", { reason: "spam" })).status).toBe(401);
    expect((await api.as(null).get("/companions/reports")).status).toBe(401);
  });

  it("defaults optIn to false, validates optIn boolean, and returns only opted-in users", async () => {
    const api = mkApi({ model: null });
    const initial = await api.as("linh").get("/companions");
    expect(initial.status).toBe(200);
    expect(initial.body).toEqual({ optIn: false, matches: [] });

    expect((await api.as("linh").put("/me/companion-opt-in", { optIn: "yes" })).status).toBe(400);

    await api.as("linh").put("/me/companion-opt-in", { optIn: true });
    await api.as("an").put("/me/companion-opt-in", { optIn: true });
    await api.as("an").put("/me/interests", { interests: ["coffee", "museum"] });
    await api.as("linh").put("/me/interests", { interests: ["coffee"] });
    await api.as("linh").post("/places/p1/want-to-go");
    await api.as("an").post("/places/p1/check-in");

    const res = await api.as("linh").get("/companions");
    expect(res.status).toBe(200);
    expect(res.body.optIn).toBe(true);
    expect(res.body.matches).toHaveLength(1);
    expect(res.body.matches[0]).toMatchObject({
      userId: "an",
      sharedInterests: ["coffee"],
      sharedPlaces: ["p1"],
      scoredBy: "fallback",
    });
    expect(res.body.matches[0].matchScore).toBeGreaterThanOrEqual(0);
    expect(res.body.matches[0].matchScore).toBeLessThanOrEqual(100);
    expect(typeof res.body.matches[0].reason).toBe("string");
  });

  it("uses the AI model score when valid and sends NO names or emails to the model (R5)", async () => {
    const seenMessages: Message[][] = [];
    const model: Model = {
      name: "fake-companion-model",
      next: async (messages) => {
        seenMessages.push(messages);
        return {
          step: {
            kind: "final",
            output: { score: 88, reason: "Shared love for coffee and p1." },
          },
          usage: { inputTokens: 40, outputTokens: 12 },
        };
      },
    };
    const api = mkApi();
    api.models.push(model);
    await api.as("linh").put("/me/companion-opt-in", { optIn: true });
    await api.as("an").put("/me/companion-opt-in", { optIn: true });
    await api.as("linh").post("/places/p1/want-to-go");
    await api.as("an").post("/places/p1/want-to-go");

    const res = await api.as("linh").get("/companions");
    expect(res.status).toBe(200);
    expect(res.body.matches).toHaveLength(1);
    expect(res.body.matches[0]).toMatchObject({
      userId: "an",
      matchScore: 88,
      reason: "Shared love for coffee and p1.",
      scoredBy: "model",
    });

    const promptText = JSON.stringify(seenMessages);
    expect(promptText).not.toContain("Name of linh");
    expect(promptText).not.toContain("Name of an");
    expect(promptText).not.toContain("linh@example.com");
    expect(promptText).not.toContain("an@example.com");
  });

  it("falls back deterministically when the model throws or returns invalid output", async () => {
    const badModel: Model = {
      name: "bad-companion-model",
      next: async () => ({
        step: { kind: "final", output: { score: 999, reason: 42 } },
      }),
    };
    const api = mkApi();
    api.models.push(badModel);
    await api.as("linh").put("/me/companion-opt-in", { optIn: true });
    await api.as("an").put("/me/companion-opt-in", { optIn: true });

    const invalid = await api.as("linh").get("/companions");
    expect(invalid.status).toBe(200);
    expect(invalid.body.matches[0].scoredBy).toBe("fallback");
    expect(invalid.body.matches[0].matchScore).toBeGreaterThanOrEqual(0);
    expect(invalid.body.matches[0].matchScore).toBeLessThanOrEqual(100);

    const throwing: Model = {
      name: "throwing-model",
      next: async () => {
        throw new Error("provider down");
      },
    };
    api.models.push(throwing);
    const failed = await api.as("linh").get("/companions");
    expect(failed.status).toBe(200);
    expect(failed.body.matches[0].scoredBy).toBe("fallback");
  });

  it("blocks mutually, supports unblock, and validates self/unknown targets", async () => {
    const api = mkApi({ model: null });
    await api.as("linh").put("/me/companion-opt-in", { optIn: true });
    await api.as("an").put("/me/companion-opt-in", { optIn: true });

    expect((await api.as("linh").post("/companions/linh/block")).status).toBe(400);
    expect((await api.as("linh").post("/companions/ghost/block")).status).toBe(404);

    const blocked = await api.as("linh").post("/companions/an/block");
    expect(blocked.status).toBe(200);
    expect(blocked.body).toEqual({ userId: "an", blocked: true });

    // Mutual hiding: neither sees the other.
    expect((await api.as("linh").get("/companions")).body.matches).toHaveLength(0);
    expect((await api.as("an").get("/companions")).body.matches).toHaveLength(0);

    const unblocked = await request(api.app)
      .delete("/companions/an/block")
      .set("X-User-Id", "linh");
    expect(unblocked.status).toBe(200);
    expect(unblocked.body).toEqual({ userId: "an", blocked: false });

    expect((await api.as("linh").get("/companions")).body.matches).toHaveLength(1);
    expect((await api.as("an").get("/companions")).body.matches).toHaveLength(1);
  });

  it("files a companion report and restricts listing reports to admins", async () => {
    const api = mkApi({ model: null });
    api.store.users.get("stranger")!.isAdmin = true;

    expect((await api.as("linh").post("/companions/linh/report", { reason: "me" })).status).toBe(
      400,
    );
    expect((await api.as("linh").post("/companions/ghost/report", { reason: "spam" })).status).toBe(
      404,
    );
    expect((await api.as("linh").post("/companions/an/report", { reason: "  " })).status).toBe(400);
    expect(
      (await api.as("linh").post("/companions/an/report", { reason: "x".repeat(301) })).status,
    ).toBe(400);

    const created = await api
      .as("linh")
      .post("/companions/an/report", { reason: "  Harassing messages  " });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      reporterId: "linh",
      targetUserId: "an",
      reason: "Harassing messages",
    });

    expect((await api.as("linh").get("/companions/reports")).status).toBe(403);
    const list = await api.as("stranger").get("/companions/reports");
    expect(list.status).toBe(200);
    expect(list.body.reports).toHaveLength(1);
    expect(list.body.reports[0].id).toBe(created.body.id);
  });
});
