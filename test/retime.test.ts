import { describe, expect, it } from "vitest";
import { retimeStops, type Stop } from "../src/schedule.js";

const stop = (placeId: string, start: string, end: string): Stop => ({
  placeId,
  start,
  end,
  items: [],
});

describe("retimeStops", () => {
  const overlapping = [stop("a", "09:00", "10:00"), stop("b", "09:00", "10:00")];

  it("moves an overlapping stop after the previous one plus travel", () => {
    const r = retimeStops(
      overlapping,
      () => 12,
      () => true,
      () => false,
    );
    expect(r[1]).toMatchObject({ start: "10:12", end: "11:12" });
  });

  it("drops a moved stop that no longer fits, unless it is pinned", () => {
    expect(
      retimeStops(
        overlapping,
        () => 12,
        () => false,
        () => false,
      ),
    ).toHaveLength(1);
    expect(
      retimeStops(
        overlapping,
        () => 12,
        () => false,
        () => true,
      ),
    ).toHaveLength(2);
  });
});
