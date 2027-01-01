import { describe, expect, it } from "vitest";
import type { Stop } from "../src/schedule.js";
import { scheduleTask } from "../src/tasks.js";
import { mkApi, mkGroup } from "./apiHelpers.js";
import { flatForecast, mkToolCtx, THU } from "./helpers.js";

const ctx = mkToolCtx();
const [first] = ctx.places;
const far = { ...first!, id: "far", lat: first!.lat + 0.2 };
const codes = (stops: Stop[], extra: object) =>
  scheduleTask(
    { ...ctx, places: [...ctx.places, far] },
    { date: THU, preferences: [], ...extra },
    { shortlist: [first!.id], pinned: [], removed: [] },
    flatForecast(),
  )
    .check(stops)
    .map((v) => v.code);

const at = (start: string, end: string): Stop => ({
  placeId: first!.id,
  start,
  end,
  items: [],
});

describe("starting point and hours", () => {
  it("sends a stop outside the hours back to the agent", () => {
    const hours = { from: "10:00", to: "18:00" };
    expect(codes([at("09:00", "10:00")], { hours })).toContain("outside_trip_hours");
    expect(codes([at("10:00", "11:00")], { hours })).not.toContain("outside_trip_hours");
  });

  it("sends back a first stop that cannot be reached from the starting point", () => {
    const extra = { hours: { from: "10:00", to: "18:00" }, startPlaceId: "far" };
    expect(codes([at("10:00", "11:00")], extra)).toContain("start_too_far");
    expect(codes([at("12:00", "13:00")], extra)).not.toContain("start_too_far");
  });

  it("refuses an unknown starting point or hours that end before they start", async () => {
    const api = mkApi();
    const { id } = await mkGroup(api);
    const post = (body: object) =>
      api.as("linh").post(`/groups/${id}/proposals`, { date: THU, ...body });
    expect((await post({ startPlaceId: "nope" })).status).toBe(400);
    expect((await post({ hours: { from: "18:00", to: "09:00" } })).status).toBe(400);
  });
});
