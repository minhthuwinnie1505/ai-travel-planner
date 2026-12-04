import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadDataset } from "../src/data.js";
import { isCandidate } from "../src/search.js";
import { travelMinutes } from "../src/travel.js";
import { validateSchedule } from "../src/validator.js";

// docs/contract/search.md, "Data": the published set in data/shared/, read as it is (never edited).
const ds = loadDataset("data/shared");
const get = (id: string) => ds.places.find((p) => p.id === id)!;

describe("the shared place set", () => {
  it("loads all 150 places, names its version, and every place may be offered to the agent", () => {
    expect(ds.places).toHaveLength(150);
    expect(ds.version).toMatch(/^atp-2026-11-24-[0-9a-f]{8}$/);
    expect(ds.places.filter((p) => !isCandidate(p))).toEqual([]);
  });

  it("maps a place: category is the type, old district name, hours as periods, menu from menu_items", () => {
    const p = get("p001");
    expect(p).toMatchObject({
      name: "Bảo tàng Chứng tích Chiến tranh",
      type: "museum",
      district: "Quận 3",
      priceLevel: 2,
      ticketPrice: 60_000,
      outdoor: false,
    });
    expect(p.hours?.mon).toEqual([{ open: "07:30", close: "17:30" }]);
    expect(p.menu?.[0]).toEqual({
      id: "p001-m1",
      name: "Vé thông thường (người lớn)",
      price: 60_000,
    });
    expect(ds.places.filter((x) => x.outdoor)).toHaveLength(45);
  });

  it("the menu holds the ticket: every priced place has an item at its ticket price", () => {
    const priced = ds.places.filter((p) => (p.ticketPrice ?? 0) > 0);
    expect(priced).toHaveLength(32);
    for (const p of priced) {
      expect(
        p.menu?.some((m) => m.price === p.ticketPrice),
        p.id,
      ).toBe(true);
    }
  });

  it("keeps the overnight closing times as given", () => {
    expect(get("p098").hours?.mon?.[0]).toEqual({ open: "14:00", close: "26:00" });
  });
});

describe("travel time from the shared matrix", () => {
  const matrix = JSON.parse(readFileSync("data/shared/travel_time_matrix.json", "utf8")) as {
    place_ids: string[];
    minutes: number[][];
  };
  const m = (a: string, b: string) =>
    (matrix.minutes[matrix.place_ids.indexOf(a)] as number[])[
      matrix.place_ids.indexOf(b)
    ] as number;

  it("is the matrix value, looked up by place id, in the direction of travel", () => {
    expect(travelMinutes(get("p001"), get("p002"))).toBe(m("p001", "p002"));
    expect(travelMinutes(get("p002"), get("p001"))).toBe(m("p002", "p001"));
    const ids = matrix.place_ids;
    const asym = ids.flatMap((a) =>
      ids.filter((b) => m(a, b) !== m(b, a)).map((b) => [a, b] as const),
    );
    expect(asym.length).toBeGreaterThan(0); // one-way streets exist, so the direction matters
    const [a, b] = asym[0] as readonly [string, string];
    expect(travelMinutes(get(a), get(b))).toBe(m(a, b));
    expect(travelMinutes(get(b), get(a))).toBe(m(b, a));
  });

  it("is 0 for the same place, and at least 3 for two places in one building", () => {
    expect(travelMinutes(get("p001"), get("p001"))).toBe(0);
    expect(travelMinutes(get("p021"), get("p069"))).toBe(3);
  });

  it("V3 uses it: a gap shorter than the matrix time is refused, an equal gap is accepted", () => {
    const need = m("p001", "p002");
    const at = (mins: number) =>
      `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
    const run = (gap: number) =>
      validateSchedule(
        [
          { placeId: "p001", start: "09:00", end: "10:00", items: [] },
          { placeId: "p002", start: at(600 + gap), end: at(660 + gap), items: [] },
        ],
        {
          places: ds.places,
          memberIds: ["linh"],
          caps: {},
          groupTotal: 1_000_000,
          date: "2026-12-09",
          forecast: null,
        },
      ).map((v) => v.code);
    expect(run(need - 1)).toContain("travel_time_too_short");
    expect(run(need)).not.toContain("travel_time_too_short");
  });
});
