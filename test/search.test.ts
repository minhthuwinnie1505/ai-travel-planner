import { describe, expect, it } from "vitest";
import {
  isCandidate,
  isOpenAt,
  isOpenDuring,
  searchPlaces,
  toMin,
  weekdayOf,
} from "../src/search.js";
import { fixturePlaces, mkPlace } from "./fixtures.js";

// These tests encode docs/contract/search.md.
const places = fixturePlaces();
const ids = (ps: { id: string }[]) => ps.map((p) => p.id).sort();

describe("opening hours: every period counts", () => {
  const cafe = places.find((p) => p.id === "cafe")!;

  it("is open inside the morning and the afternoon period", () => {
    expect(isOpenAt(cafe, "mon", "09:00")).toBe(true);
    expect(isOpenAt(cafe, "mon", "15:30")).toBe(true);
  });

  it("is closed during the midday break", () => {
    expect(isOpenAt(cafe, "mon", "12:00")).toBe(false);
  });

  it("open is inclusive and close is exclusive", () => {
    expect(isOpenAt(cafe, "mon", "08:00")).toBe(true);
    expect(isOpenAt(cafe, "mon", "11:00")).toBe(false);
    expect(isOpenAt(cafe, "mon", "22:00")).toBe(false);
  });

  it("is closed on a weekday with no period, and with no hours at all", () => {
    expect(isOpenAt(cafe, "sun", "09:00")).toBe(false);
    expect(
      isOpenAt(
        places.find((p) => p.id === "nohours")!,
        "mon",
        "09:00",
      ),
    ).toBe(false);
  });

  it("understands a close of 24:00", () => {
    const late = mkPlace({ id: "late", hours: { fri: [{ open: "18:00", close: "24:00" }] } });
    expect(isOpenAt(late, "fri", "23:59")).toBe(true);
  });
});

describe("candidates: hours, ticket price and menu are all needed (P4)", () => {
  it("excludes a place with no hours, no ticket price or no menu", () => {
    const candidates = places.filter(isCandidate);
    expect(ids(candidates)).toEqual(["cafe", "far", "museum", "park", "restaurant"]);
  });

  it("treats a free ticket (0) as a price, and an empty period list as no hours", () => {
    expect(isCandidate(mkPlace({ id: "free", ticketPrice: 0 }))).toBe(true);
    expect(isCandidate(mkPlace({ id: "empty", hours: {} }))).toBe(false);
  });

  it("candidatesOnly never returns an incomplete place, whatever the filter", () => {
    const found = searchPlaces(places, { candidatesOnly: true });
    expect(ids(found)).not.toContain("nohours");
    expect(ids(found)).not.toContain("noticket");
    expect(ids(found)).not.toContain("nomenu");
  });
});

describe("filters", () => {
  it("filters by type", () => {
    expect(ids(searchPlaces(places, { type: "museum" }))).toEqual(["museum"]);
  });

  it("filters by district", () => {
    expect(ids(searchPlaces(places, { district: "D3" }))).toEqual(["museum"]);
  });

  it("filters by price level", () => {
    expect(ids(searchPlaces(places, { priceLevel: 3 }))).toEqual(["restaurant"]);
  });

  it("filters by open day and time, with the midday break", () => {
    const at = (day: "mon" | "sun", time: string) =>
      ids(searchPlaces(places, { openDay: day, openTime: time, candidatesOnly: true }));
    expect(at("mon", "12:00")).not.toContain("cafe");
    expect(at("mon", "15:00")).toContain("cafe");
    expect(at("sun", "09:00")).not.toContain("cafe");
    expect(at("sun", "09:00")).toContain("museum");
  });

  it("combines filters", () => {
    expect(ids(searchPlaces(places, { type: "park", district: "D1" }))).toEqual(["far", "park"]);
  });

  it("refuses a time without a day, and a bad time", () => {
    expect(() => searchPlaces(places, { openTime: "09:00" })).toThrow();
    expect(() => searchPlaces(places, { openDay: "mon", openTime: "9am" })).toThrow();
  });
});

describe("weekdayOf", () => {
  it("maps a date to its weekday", () => {
    expect(weekdayOf("2026-12-10")).toBe("thu");
    expect(weekdayOf("2026-12-13")).toBe("sun");
  });
});

describe("closing after 24:00 means the next morning (shared data)", () => {
  const bar = mkPlace({
    id: "bar",
    hours: { sat: [{ open: "19:00", close: "26:00" }], sun: [] },
  });

  it("is open late on the listed day, and until 02:00 the next morning", () => {
    expect(isOpenAt(bar, "sat", "23:30")).toBe(true);
    expect(isOpenAt(bar, "sun", "01:59")).toBe(true); // Saturday's period carries over
    expect(isOpenAt(bar, "sun", "02:00")).toBe(false); // close is exclusive
    expect(isOpenAt(bar, "sun", "19:30")).toBe(false); // Sunday itself is closed
    expect(isOpenAt(bar, "sat", "18:59")).toBe(false);
  });

  it("the carry-over comes from the day before only (Sunday carries into Monday, Saturday into Sunday)", () => {
    const sunBar = mkPlace({ id: "sb", hours: { sun: [{ open: "20:00", close: "25:00" }] } });
    expect(isOpenAt(sunBar, "mon", "00:30")).toBe(true);
    expect(isOpenAt(sunBar, "tue", "00:30")).toBe(false);
  });

  it("a stop that stays before midnight fits a period that closes after 24:00", () => {
    expect(isOpenDuring(bar, "sat", "22:00", "23:30")).toBe(true);
    expect(isOpenDuring(bar, "sat", "18:00", "20:00")).toBe(false);
  });

  it("such a place is still a candidate, and search by time finds it", () => {
    expect(isCandidate(bar)).toBe(true);
    const found = searchPlaces([bar], { openDay: "sun", openTime: "01:00" });
    expect(found.map((p) => p.id)).toEqual(["bar"]);
  });

  it("a time typed by a person is still limited to 24:00", () => {
    expect(() => toMin("25:00")).toThrow();
    expect(toMin("24:00")).toBe(1440);
  });
});
