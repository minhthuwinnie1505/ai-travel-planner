import type { Forecast, Place } from "../../src/data.js";
import { toMin } from "../../src/search.js";
import { validateTrip, type TripRequest, type TripStop } from "../../src/trip.js";

const hhmm = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/**
 * A plain greedy planner for the tests: no model. It takes places in id order and keeps a stop only when
 * the validator under test finds nothing wrong, up to `perDay` stops a day. EMPTY_DAY is ignored while
 * a later date is still empty.
 */
export function plan(
  req: TripRequest,
  places: Place[],
  forecast: Forecast | null,
  perDay = 2,
): TripStop[] {
  const byId = new Map(places.map((p) => [p.id, p]));
  const stops: TripStop[] = [];
  for (const date of req.dates) {
    let here = req.startingPoint;
    let t = toMin(req.hours.from);
    let n = 0;
    for (const p of places) {
      if (n >= perDay) break;
      if (!p.menu?.length) continue;
      const cheapest = [...p.menu].sort((a, b) => a.price - b.price)[0]!;
      const travel = here === p.id ? 0 : (byId.get(here)?.travelTo?.[p.id] ?? 0);
      const start = Math.ceil((t + travel) / 5) * 5;
      const end = start + 60;
      if (end > toMin(req.hours.to)) continue;
      const stop: TripStop = {
        date,
        place: p.id,
        start: hhmm(start),
        end: hhmm(end),
        items: [{ item: cheapest.id }],
      };
      const found = validateTrip([...stops, stop], { places, req, forecast }).filter(
        (v) => v.code !== "EMPTY_DAY",
      );
      if (found.length > 0) continue;
      stops.push(stop);
      here = p.id;
      t = end;
      n++;
    }
  }
  return stops;
}
