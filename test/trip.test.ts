import { describe, expect, it } from "vitest";
import { loadDataset, loadWeather, type Forecast } from "../src/data.js";
import {
  parseTripRequest,
  spendLimit,
  tripCost,
  validateTrip,
  type TripRequest,
  type TripStop,
} from "../src/trip.js";

// docs/contract/trip-tools.md, "The validator": the rules of eval.mjs, worked out from data/shared.
const ds = loadDataset("data/shared");
const dev = loadWeather("data/shared");

const MON = "2026-12-14";
const individual = (over: Partial<Record<string, unknown>> = {}): TripRequest =>
  parseTripRequest(
    JSON.stringify({
      id: "t1",
      asOf: MON,
      dates: [MON],
      hours: { from: "08:00", to: "18:00" },
      startingPoint: "p014",
      budget: { kind: "individual", amount: 300_000 },
      interests: { me: ["history"] },
      ...over,
    }),
    1,
  );
const group = (over: Partial<Record<string, unknown>> = {}): TripRequest =>
  individual({
    hours: { from: "09:00", to: "20:00" },
    budget: {
      kind: "group",
      total: 900_000,
      members: [{ id: "m1", cap: 200_000 }, { id: "m2", cap: 400_000 }, { id: "m3" }],
    },
    interests: { m1: ["art"], m2: ["food"], m3: ["shopping"] },
    ...over,
  });

const stop = (place: string, start: string, end: string, items: TripStop["items"], date = MON) => ({
  date,
  place,
  start,
  end,
  items,
});
const codes = (stops: TripStop[], req = individual(), forecast: Forecast | null = dev) =>
  validateTrip(stops, { places: ds.places, req, forecast }).map((v) => v.code);

// p001 museum 07:30-17:30 (free item p001-m3); p003 museum 08:00-17:00 (p003-m2 costs 30,000).
// p014 to p001 is 7 min, p001 to p003 is 8 min.
const good: TripStop[] = [
  stop("p001", "09:00", "10:00", [{ item: "p001-m3" }]),
  stop("p003", "10:30", "11:30", [{ item: "p003-m2" }]),
];

describe("parseTripRequest", () => {
  it("reads an individual budget: one member, me, with the amount as the limit", () => {
    const r = individual();
    expect(r).toMatchObject({
      id: "t1",
      asOf: MON,
      dates: [MON],
      hours: { from: "08:00", to: "18:00" },
      startingPoint: "p014",
      members: [{ id: "me", cap: null }],
    });
    expect(spendLimit(r, "me")).toBe(300_000);
  });

  it("reads a group: a missing cap is null, and the lowest cap is every member's limit", () => {
    const r = group();
    expect(r.members).toEqual([
      { id: "m1", cap: 200_000 },
      { id: "m2", cap: 400_000 },
      { id: "m3", cap: null },
    ]);
    expect(["m1", "m2", "m3"].map((m) => spendLimit(r, m))).toEqual([200_000, 200_000, 200_000]);
  });

  it("a group with no caps has no member limit, only the total", () => {
    const r = group({
      budget: { kind: "group", total: 1_600_000, members: [{ id: "m1" }, { id: "m2" }] },
      interests: { m1: [], m2: [] },
    });
    expect(spendLimit(r, "m1")).toBeNull();
  });

  it("refuses a bad line and says which line and which field", () => {
    const bad =
      (o: object, n = 3) =>
      () =>
        parseTripRequest(JSON.stringify(o), n);
    const ok = {
      id: "x",
      asOf: MON,
      dates: [MON],
      hours: { from: "08:00", to: "18:00" },
      startingPoint: "p014",
      budget: { kind: "individual", amount: 1 },
      interests: { me: [] },
    };
    expect(bad({ ...ok, dates: [] })).toThrow(/line 3.*dates/);
    expect(bad({ ...ok, startingPoint: undefined })).toThrow(/startingPoint/);
    expect(bad({ ...ok, budget: { kind: "other" } })).toThrow(/budget/);
    expect(bad({ ...ok, hours: { from: "18:00", to: "08:00" } })).toThrow(/hours/);
    expect(() => parseTripRequest("{not json", 7)).toThrow(/line 7.*JSON/);
  });
});

describe("tripCost", () => {
  it("each member pays the items that are for them; qty and for have defaults", () => {
    const stops: TripStop[] = [
      stop("p013", "09:00", "10:00", [
        { item: "p013-m3", qty: 2, for: ["m1", "m2"] },
        { item: "p013-m4" },
      ]),
    ];
    // p013-m3 is 20,000 and p013-m4 is 50,000, the second for everyone.
    expect(tripCost(ds.places, stops, ["m1", "m2", "m3"]).perMember).toEqual({
      m1: 90_000,
      m2: 90_000,
      m3: 50_000,
    });
  });

  it("throws on an unknown item rather than guess a price", () => {
    expect(() =>
      tripCost(ds.places, [stop("p001", "09:00", "10:00", [{ item: "p003-m1" }])], ["me"]),
    ).toThrow(/p003-m1/);
  });
});

describe("validateTrip", () => {
  it("accepts a plan that follows every rule", () => {
    expect(codes(good)).toEqual([]);
  });

  it("PLACE_NOT_FOUND, ITEM_NOT_FOUND (unknown, or another place's) and PLACE_NOT_CANDIDATE", () => {
    expect(codes([stop("p999", "09:00", "10:00", [])])).toContain("PLACE_NOT_FOUND");
    expect(codes([stop("p001", "09:00", "10:00", [{ item: "nope" }])])).toContain("ITEM_NOT_FOUND");
    expect(codes([stop("p001", "09:00", "10:00", [{ item: "p003-m1" }])])).toContain(
      "ITEM_NOT_FOUND",
    );
    const places = [...ds.places, { ...ds.places[0]!, id: "px", hours: null }];
    const v = validateTrip([stop("px", "09:00", "10:00", [])], {
      places,
      req: individual(),
      forecast: dev,
    });
    expect(v.map((x) => x.code)).toContain("PLACE_NOT_CANDIDATE");
  });

  it("NO_ITEM: every member chooses something at every stop, a free entry included", () => {
    expect(codes([stop("p001", "09:00", "10:00", [])])).toContain("NO_ITEM");
    const partial = stop("p013", "09:00", "10:00", [{ item: "p013-m3", for: ["m1"] }]);
    const v = validateTrip([partial], { places: ds.places, req: group(), forecast: dev });
    expect(v.filter((x) => x.code === "NO_ITEM")).toHaveLength(2); // m2 and m3
  });

  it("OUTSIDE_REQUEST: another date, before the first hour, after the last hour", () => {
    expect(codes([stop("p001", "09:00", "10:00", [{ item: "p001-m3" }], "2026-12-15")])).toContain(
      "OUTSIDE_REQUEST",
    );
    expect(codes([stop("p001", "07:30", "08:30", [{ item: "p001-m3" }])])).toContain(
      "OUTSIDE_REQUEST",
    );
    expect(codes([stop("p001", "17:00", "18:30", [{ item: "p001-m3" }])])).toContain(
      "OUTSIDE_REQUEST",
    );
  });

  it("CLOSED: a museum closed on Monday, and a stop that runs past closing", () => {
    expect(codes([stop("p002", "09:00", "10:00", [{ item: "p002-m3" }])])).toContain("CLOSED");
    const late = individual({ hours: { from: "08:00", to: "18:00" } });
    expect(codes([stop("p001", "16:30", "17:45", [{ item: "p001-m3" }])], late)).toContain(
      "CLOSED",
    );
  });

  it("opening exactly at opening and ending exactly at closing are allowed", () => {
    const req = individual({ hours: { from: "07:00", to: "18:00" } });
    expect(codes([stop("p001", "07:30", "17:30", [{ item: "p001-m3" }])], req)).toEqual([]);
  });

  it("a closing time after midnight is open the next morning (p098 closes at 26:00 on Friday)", () => {
    const sat = "2026-12-19";
    const req = individual({
      asOf: "2026-12-14",
      dates: [sat],
      hours: { from: "00:00", to: "03:00" },
      startingPoint: "p098",
    });
    expect(
      codes(
        [stop("p098", "00:30", "01:30", [{ item: "p098-m6" }], sat)],
        individual({ ...req, budget: { kind: "individual", amount: 500_000 } }),
      ),
    ).toEqual([]);
    expect(codes([stop("p001", "00:30", "01:30", [{ item: "p001-m3" }], sat)], req)).toContain(
      "CLOSED",
    );
  });

  it("TRAVEL_TIME: too short between stops, overlap, and the first stop from the starting point", () => {
    const tight = [good[0]!, stop("p003", "10:05", "11:00", [{ item: "p003-m2" }])]; // 8 min needed, 5 given
    expect(codes(tight)).toContain("TRAVEL_TIME");
    const overlap = [good[0]!, stop("p003", "09:30", "10:30", [{ item: "p003-m2" }])];
    expect(codes(overlap)).toContain("TRAVEL_TIME");
    const early = [stop("p001", "08:03", "09:00", [{ item: "p001-m3" }])]; // p014 to p001 is 7 min
    expect(codes(early)).toContain("TRAVEL_TIME");
    // a gap equal to the travel time is enough
    const exact = [good[0]!, stop("p003", "10:08", "11:00", [{ item: "p003-m2" }])];
    expect(codes(exact)).toEqual([]);
  });

  it("RAIN: outdoor, above 60 and inside asOf..asOf+6; 60 is allowed, ending at the hour is not touching it", () => {
    const wet = (p: number): Forecast => ({ hourly: [{ time: `${MON}T10:00`, precipProb: p }] });
    const walk = (s: string, e: string) => [stop("p017", s, e, [{ item: "p017-m1" }])];
    expect(codes(walk("10:00", "11:00"), individual(), wet(90))).toContain("RAIN");
    expect(codes(walk("10:00", "11:00"), individual(), wet(60))).toEqual([]);
    expect(codes(walk("09:00", "10:00"), individual(), wet(90))).toEqual([]);
    const far = individual({ asOf: "2026-12-01" }); // Dec 14 is 13 days away: no forecast window
    expect(codes(walk("10:00", "11:00"), far, wet(90))).toEqual([]);
    // an indoor place is never refused for rain
    expect(
      codes([stop("p001", "10:00", "11:00", [{ item: "p001-m3" }])], individual(), wet(90)),
    ).toEqual([]);
  });

  it("OVER_AMOUNT on an individual budget", () => {
    const show = stop("p065", "12:00", "13:30", [{ item: "p065-m2" }]); // 1,800,000
    expect(codes([show])).toContain("OVER_AMOUNT");
  });

  it("OVER_CAP uses the lowest cap for everyone, and OVER_TOTAL the group total", () => {
    const eat = stop("p098", "14:00", "15:00", [{ item: "p098-m1", qty: 2 }]); // 400,000 each
    const c = codes([eat], group());
    expect(c.filter((x) => x === "OVER_CAP")).toHaveLength(3);
    expect(c).toContain("OVER_TOTAL"); // 1,200,000 above 900,000
    const fine = stop("p098", "14:00", "15:00", [{ item: "p098-m1" }]); // 200,000 each, 600,000 in all
    expect(codes([fine], group())).toEqual([]);
  });

  it("EMPTY_DAY: every requested date needs a stop", () => {
    const two = individual({ dates: [MON, "2026-12-15"] });
    expect(codes(good, two)).toContain("EMPTY_DAY");
  });

  it("the money rules add up the whole request, all dates together", () => {
    const two = individual({
      dates: [MON, "2026-12-15"],
      budget: { kind: "individual", amount: 50_000 },
    });
    const days = [
      stop("p003", "09:00", "10:00", [{ item: "p003-m2" }]), // 30,000 on Monday
      stop("p003", "09:00", "10:00", [{ item: "p003-m2" }], "2026-12-15"), // 30,000 on Tuesday
    ];
    expect(codes(days, two)).toContain("OVER_AMOUNT");
  });
});
