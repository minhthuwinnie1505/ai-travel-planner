import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadHolidays, loadWeather } from "../src/data.js";

// docs/contract/agent-command.md, "Published format": weather.json is {days:{date:{holiday, rain[24]}}}.
const dirWith = (files: Record<string, unknown>) => {
  const dir = mkdtempSync(join(tmpdir(), "weather-"));
  for (const [name, body] of Object.entries(files))
    writeFileSync(join(dir, name), JSON.stringify(body));
  return dir;
};
const day = (rain: number[], holiday: string | null = null) => ({ holiday, rain });
const hours = (at: Record<number, number>) => Array.from({ length: 24 }, (_, h) => at[h] ?? 0);

describe("weather.json by day", () => {
  it("becomes an hourly forecast, one entry per hour of each day", () => {
    const dir = dirWith({ "weather.json": { days: { "2026-12-25": day(hours({ 14: 80 })) } } });
    const f = loadWeather(dir);
    expect(f.hourly).toHaveLength(24);
    expect(f.hourly).toContainEqual({ time: "2026-12-25T14:00", precipProb: 80 });
    expect(f.hourly).toContainEqual({ time: "2026-12-25T03:00", precipProb: 0 });
  });

  it("reads the real dev-set file: 9 days, Monday 14 December hour 16 is 59", () => {
    const f = loadWeather("data/shared");
    expect(f.hourly).toHaveLength(9 * 24);
    expect(f.hourly).toContainEqual({ time: "2026-12-14T16:00", precipProb: 59 });
  });

  it("a null hour has no entry, so the rain rule cannot guess it", () => {
    const rain = hours({}) as (number | null)[];
    rain[5] = null;
    const f = loadWeather(
      dirWith({ "weather.json": { days: { "2026-12-25": day(rain as number[]) } } }),
    );
    expect(f.hourly).toHaveLength(23);
  });

  it("the holidays come from the same file when there is no holidays.json", () => {
    const dir = dirWith({
      "weather.json": {
        days: { "2026-12-25": day(hours({}), "Noel"), "2026-12-26": day(hours({})) },
      },
    });
    expect(loadHolidays(dir)).toEqual([{ date: "2026-12-25", name: "Noel" }]);
  });

  it("holidays.json still wins when it exists, and the old hourly weather.json is still read", () => {
    const dir = dirWith({
      "weather.json": { hourly: [{ time: "2026-12-25T10:00", precipProb: 7 }] },
      "holidays.json": [{ date: "2026-12-31", name: "Eve" }],
    });
    expect(loadWeather(dir).hourly).toEqual([{ time: "2026-12-25T10:00", precipProb: 7 }]);
    expect(loadHolidays(dir)).toEqual([{ date: "2026-12-31", name: "Eve" }]);
  });
});
