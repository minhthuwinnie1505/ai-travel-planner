import { describe, expect, it } from "vitest";
import { mkApi } from "./apiHelpers.js";

// docs/contract/posts.md
describe("posts: moments, promotional approval, likes, comments", () => {
  it("a moment is visible the moment it is created", async () => {
    const api = mkApi();
    const created = await api.as("linh").post("/posts", { kind: "moment", text: "Hello!" });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe("visible");

    const list = await api.as(null).get("/posts");
    expect(list.body.posts.map((p: { id: string }) => p.id)).toContain(created.body.id);
  });

  it("a promo post requires a business account, is pending until an admin approves it, and is invisible to a stranger until then", async () => {
    const api = mkApi();
    api.store.users.get("an")!.isAdmin = true;
    api.store.users.get("linh")!.isBusiness = true;

    // A regular member cannot submit a promotional post.
    const refused = await api.as("binh").post("/posts", { kind: "promo", text: "50% off!" });
    expect(refused.status).toBe(403);
    expect(refused.body.type).toContain("not-business");
    expect(api.store.posts).toHaveLength(0);

    const created = await api.as("linh").post("/posts", { kind: "promo", text: "50% off!" });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe("pending_approval");

    // Not in the public list yet.
    const list = await api.as(null).get("/posts");
    expect(list.body.posts.map((p: { id: string }) => p.id)).not.toContain(created.body.id);

    // A stranger can't fetch it directly either.
    expect((await api.as("binh").get(`/posts/${created.body.id}`)).status).toBe(404);
    // The author can still see their own pending post.
    expect((await api.as("linh").get(`/posts/${created.body.id}`)).status).toBe(200);
    // A non-admin (including the business author) can't approve it.
    expect((await api.as("binh").post(`/posts/${created.body.id}/approve`)).status).toBe(403);
    expect((await api.as("linh").post(`/posts/${created.body.id}/approve`)).status).toBe(403);

    const approved = await api.as("an").post(`/posts/${created.body.id}/approve`);
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe("visible");

    const listNow = await api.as(null).get("/posts");
    expect(listNow.body.posts.map((p: { id: string }) => p.id)).toContain(created.body.id);

    // Approving twice: already visible, not pending.
    expect((await api.as("an").post(`/posts/${created.body.id}/approve`)).status).toBe(409);
  });

  it("an admin can reject a promo post instead, and it stays invisible to everyone else", async () => {
    const api = mkApi();
    api.store.users.get("an")!.isAdmin = true;
    api.store.users.get("linh")!.isBusiness = true;
    const created = await api.as("linh").post("/posts", { kind: "promo", text: "Buy now!" });

    const rejected = await api.as("an").post(`/posts/${created.body.id}/reject`);
    expect(rejected.status).toBe(200);
    expect(rejected.body.status).toBe("rejected");
    expect((await api.as("binh").get(`/posts/${created.body.id}`)).status).toBe(404);
    expect((await api.as("linh").get(`/posts/${created.body.id}`)).status).toBe(200);
  });

  it("GET /posts/pending lists the moderation queue, admin only", async () => {
    const api = mkApi();
    api.store.users.get("an")!.isAdmin = true;
    api.store.users.get("linh")!.isBusiness = true;
    await api.as("linh").post("/posts", { kind: "promo", text: "Ad 1" });
    await api.as("linh").post("/posts", { kind: "moment", text: "Not a promo" });

    expect((await api.as("binh").get("/posts/pending")).status).toBe(403);
    const pending = await api.as("an").get("/posts/pending");
    expect(pending.body.posts).toHaveLength(1);
    expect(pending.body.posts[0].text).toBe("Ad 1");
  });

  it("GET /me/posts shows the author's own posts regardless of status", async () => {
    const api = mkApi();
    api.store.users.get("linh")!.isBusiness = true;
    await api.as("linh").post("/posts", { kind: "promo", text: "mine, pending" });
    await api.as("linh").post("/posts", { kind: "moment", text: "mine, visible" });
    await api.as("binh").post("/posts", { kind: "moment", text: "not mine" });

    const mine = await api.as("linh").get("/me/posts");
    expect(mine.body.posts).toHaveLength(2);
  });

  it("liking is idempotent, visible in likeCount and likedByMe, and unlike reverses it", async () => {
    const api = mkApi();
    const created = await api.as("linh").post("/posts", { kind: "moment", text: "Nice trip!" });
    const id = created.body.id;

    await api.as("an").post(`/posts/${id}/like`);
    const likedTwice = await api.as("an").post(`/posts/${id}/like`); // idempotent
    expect(likedTwice.body.likeCount).toBe(1);

    const seenByAn = await api.as("an").get(`/posts/${id}`);
    expect(seenByAn.body.likedByMe).toBe(true);
    const seenByBinh = await api.as("binh").get(`/posts/${id}`);
    expect(seenByBinh.body.likedByMe).toBe(false);
    const seenByStranger = await api.as(null).get(`/posts/${id}`);
    expect(seenByStranger.body.likedByMe).toBeUndefined();

    const unliked = await api.as("an").post(`/posts/${id}/unlike`);
    expect(unliked.body.likeCount).toBe(0);
  });

  it("can't like or comment on a post that isn't visible", async () => {
    const api = mkApi();
    api.store.users.get("linh")!.isBusiness = true;
    const created = await api.as("linh").post("/posts", { kind: "promo", text: "pending ad" });
    expect((await api.as("an").post(`/posts/${created.body.id}/like`)).status).toBe(404);
    expect(
      (await api.as("an").post(`/posts/${created.body.id}/comments`, { text: "hi" })).status,
    ).toBe(404);
  });

  it("adds a comment to a visible post, validates its length", async () => {
    const api = mkApi();
    const created = await api.as("linh").post("/posts", { kind: "moment", text: "At the museum" });
    const id = created.body.id;

    const commented = await api.as("an").post(`/posts/${id}/comments`, { text: "Looks fun!" });
    expect(commented.status).toBe(201);
    expect(commented.body.comments).toHaveLength(1);
    expect(commented.body.comments[0]).toMatchObject({ authorId: "an", text: "Looks fun!" });

    expect((await api.as("linh").post(`/posts/${id}/comments`, { text: "" })).status).toBe(400);
    expect(
      (await api.as("linh").post(`/posts/${id}/comments`, { text: "x".repeat(301) })).status,
    ).toBe(400);
  });

  it("validates kind, text length and an unknown placeId on creation", async () => {
    const api = mkApi();
    expect((await api.as("linh").post("/posts", { kind: "nope", text: "hi" })).status).toBe(400);
    expect((await api.as("linh").post("/posts", { kind: "moment", text: "" })).status).toBe(400);
    expect(
      (await api.as("linh").post("/posts", { kind: "moment", text: "hi", placeId: "nope" })).status,
    ).toBe(400);
    const withPlace = await api
      .as("linh")
      .post("/posts", { kind: "moment", text: "hi", placeId: "p1" });
    expect(withPlace.status).toBe(201);
    expect(withPlace.body.placeId).toBe("p1");
  });

  it("requires sign-in to create a post", async () => {
    expect((await mkApi().as(null).post("/posts", { kind: "moment", text: "hi" })).status).toBe(
      401,
    );
  });
});
