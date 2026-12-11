import { describe, expect, it } from "vitest";
import { loadDataset, loadWeather } from "../src/data.js";
import { callTool, TOOL_NAMES } from "../src/tools.js";
import { createTripTools } from "../src/tripTools.js";
import { parseTripRequest } from "../src/trip.js";

// docs/contract/trip-tools.md: the seven tools with the argument names that eval.mjs checks.
const ds = loadDataset("data/shared");
const forecast = loadWeather("data/shared");
const MON = "2026-12-14";
const req = parseTripRequest(
  JSON.stringify({
    id: "t1",
    asOf: MON,
    dates: [MON],
    hours: { from: "08:00", to: "18:00" },
    startingPoint: "p014",
    budget: { kind: "individual", amount: 300_000 },
    interests: { me: ["history"] },
  }),
  1,
);
const tools = createTripTools({ req, places: ds.places, forecast, holidays: [] });
const call = (name: string, args: unknown) => callTool(tools, name, args);
const ok = async (name: string, args: unknown) => {
  const r = await call(name, args);
  if (!r.ok) throw new Error(`${name} refused: ${r.error}`);
  return r.result as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
};

describe("the seven tools", () => {
  it("are exactly the seven of the brief", () => {
    expect(Object.keys(tools).sort()).toEqual([...TOOL_NAMES].sort());
  });

  it("refuse any argument the eval does not know (strict schemas)", async () => {
    expect((await call("get_menu", { place: "p001", userId: "u1" })).ok).toBe(false);
    expect((await call("get_menu", { placeId: "p001" })).ok).toBe(false); // the web app's name, not this one's
    expect((await call("get_travel_time", { from: "p014", to: "p001", mode: "car" })).ok).toBe(
      false,
    );
    expect((await call("get_profile", {})).ok).toBe(false); // member is required
    expect((await call("search_places", { limit: 3 })).ok).toBe(false);
  });

  it("get_profile answers for a member of this request only", async () => {
    const p = await ok("get_profile", { member: "me" });
    expect(p).toMatchObject({
      member: "me",
      interests: ["history"],
      limit: 300_000,
      groupTotal: 300_000,
    });
    const other = await call("get_profile", { member: "someone-else" });
    expect(other.ok).toBe(false);
  });

  it("search_places gives at most 15 candidates, the cheapest items and the hours of the date", async () => {
    const all = await ok("search_places", {});
    expect(all.places.length).toBeLessThanOrEqual(15);
    const museums = await ok("search_places", { type: "museum", date: MON, time: "09:00" });
    const ids = museums.places.map((p: { id: string }) => p.id);
    expect(ids).toContain("p001");
    expect(ids).not.toContain("p002"); // closed on Monday
    const p001 = museums.places.find((p: { id: string }) => p.id === "p001");
    expect(p001.hours).toEqual([["07:30", "17:30"]]);
    expect(p001.items.map((i: { id: string }) => i.id)).toEqual(["p001-m3", "p001-m2", "p001-m1"]);
  });

  it("search_places filters by setting and wants date and time together", async () => {
    const out = await ok("search_places", { setting: "outdoor" });
    expect(out.places.length).toBeGreaterThan(0);
    expect(out.places.every((p: { setting: string }) => p.setting === "outdoor")).toBe(true);
    expect((await call("search_places", { date: MON })).ok).toBe(false);
    expect((await call("search_places", { time: "09:00" })).ok).toBe(false);
  });

  it("get_menu gives the whole menu and the hours; an unknown place is an error", async () => {
    const m = await ok("get_menu", { place: "p003" });
    expect(m.items.map((i: { id: string }) => i.id)).toEqual([
      "p003-m1",
      "p003-m2",
      "p003-m3",
      "p003-m4",
    ]);
    expect(m.hours.mon).toEqual([["08:00", "17:00"]]);
    expect((await call("get_menu", { place: "p999" })).ok).toBe(false);
  });

  it("get_travel_time reads the published matrix, the starting point included", async () => {
    expect(await ok("get_travel_time", { from: "p014", to: "p001" })).toEqual({ minutes: 7 });
    expect((await call("get_travel_time", { from: "p014", to: "p999" })).ok).toBe(false);
  });

  it("get_weather: a day, one hour, and a date outside the file", async () => {
    const d = await ok("get_weather", { date: MON });
    expect(d).toMatchObject({ available: true, holiday: null });
    expect(d.rain).toHaveLength(24);
    expect(await ok("get_weather", { date: MON, hour: 16 })).toMatchObject({
      available: true,
      hour: 16,
      rain: 59,
    });
    expect(await ok("get_weather", { date: "2026-12-30" })).toMatchObject({ available: false });
  });

  it("compute_cost takes stops in the plan format and works the money out in code", async () => {
    const stops = [
      {
        date: MON,
        place: "p003",
        start: "09:00",
        end: "10:00",
        items: [{ item: "p003-m2", qty: 2 }],
      },
    ];
    expect(await ok("compute_cost", { stops })).toMatchObject({
      perPerson: { me: 60_000 },
      total: 60_000,
    });
    const bad = [{ ...stops[0], items: [{ item: "p001-m1" }] }];
    expect((await call("compute_cost", { stops: bad })).ok).toBe(false); // never guesses a price
    expect((await call("compute_cost", { stops: [{ ...stops[0], start: "9am" }] })).ok).toBe(false);
  });

  it("validate_plan reports the rule names of the validator and changes nothing", async () => {
    const closed = [
      { date: MON, place: "p002", start: "09:00", end: "10:00", items: [{ item: "p002-m3" }] },
    ];
    const bad = await ok("validate_plan", { stops: closed });
    expect(bad.ok).toBe(false);
    expect(bad.violations.map((v: { rule: string }) => v.rule)).toContain("CLOSED");
    const fine = [
      { date: MON, place: "p001", start: "09:00", end: "10:00", items: [{ item: "p001-m3" }] },
    ];
    expect(await ok("validate_plan", { stops: fine })).toEqual({ ok: true, violations: [] });
  });
});
