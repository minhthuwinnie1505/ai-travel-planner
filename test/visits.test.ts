import { describe, expect, it } from "vitest";
import { mkApi } from "./apiHelpers.js";

describe("want-to-go, check-ins and reviews (PA5 scope item 3)", () => {
  it("adds and lists a want-to-go place", async () => {
    const api = mkApi();
    const added = await api.as("linh").post("/places/p1/want-to-go");
    expect(added.status).toBe(201);
    expect(added.body.wantToGo).toEqual(["p1"]);

    const listed = await api.as("linh").get("/me/want-to-go");
    expect(listed.body.wantToGo).toEqual(["p1"]);
  });

  it("404s a want-to-go on an unknown place", async () => {
    const api = mkApi();
    const res = await api.as("linh").post("/places/does-not-exist/want-to-go");
    expect(res.status).toBe(404);
  });

  it("refuses a review with no prior check-in, then allows it after one", async () => {
    const api = mkApi();

    const blocked = await api
      .as("linh")
      .post("/places/p1/reviews", { rating: 5, text: "Great spot!" });
    expect(blocked.status).toBe(403);
    expect(blocked.body.type).toContain("review-needs-check-in");

    const checkedIn = await api.as("linh").post("/places/p1/check-in");
    expect(checkedIn.status).toBe(201);
    expect(checkedIn.body.placeId).toBe("p1");

    const allowed = await api
      .as("linh")
      .post("/places/p1/reviews", { rating: 5, text: "Great spot!" });
    expect(allowed.status).toBe(201);
    expect(allowed.body).toMatchObject({ rating: 5, text: "Great spot!" });

    const publicReviews = await api.as(null).get("/places/p1/reviews");
    expect(publicReviews.status).toBe(200);
    expect(publicReviews.body.reviews).toHaveLength(1);
  });

  it("shows checked-in places on the map of visits, with location", async () => {
    const api = mkApi();
    await api.as("linh").post("/places/p1/check-in");
    await api.as("linh").post("/places/p2/check-in");

    const res = await api.as("linh").get("/me/visits");
    expect(res.status).toBe(200);
    expect(res.body.visits).toHaveLength(2);
    expect(res.body.visits[0]).toHaveProperty("lat");
    expect(res.body.visits[0]).toHaveProperty("lng");
    expect(res.body.visits[0]).toHaveProperty("district");
  });

  it("rejects an invalid rating", async () => {
    const api = mkApi();
    await api.as("linh").post("/places/p1/check-in");
    const res = await api.as("linh").post("/places/p1/reviews", { rating: 9, text: "ok" });
    expect(res.status).toBe(400);
  });
});
