import { z } from "zod";
import type { Forecast, Holiday, Place, Weekday } from "./data.js";
import { sanitizeInterest } from "./privacy.js";
import { isCandidate, searchPlaces, weekdayOf } from "./search.js";
import { defineTool, type ToolSet } from "./tools.js";
import { travelMinutes } from "./travel.js";
import {
  groupTotalOf,
  inForecastWindow,
  spendLimit,
  tripCost,
  tripStopsSchema,
  validateTrip,
  type TripRequest,
  type TripStop,
} from "./trip.js";

/**
 * The seven tools of a batch run, with the argument names that eval.mjs checks (docs/contract/trip-tools.md).
 * Every schema is strict. The model never names a user or a group: the request being planned is the only
 * thing a tool can read, and a place or member that is not in it is an error.
 */
export interface TripToolContext {
  req: TripRequest;
  places: Place[];
  forecast: Forecast | null;
  holidays: Holiday[];
  /** Best valid-shaped stops without budget violations passed to validate_plan, used if a limit hits. */
  bestValidated?: { stops: TripStop[]; violationCount: number };
}

const MAX_RESULTS = 10;
const id = z.string().min(1).max(64);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const time = z.string().regex(/^\d{2}:\d{2}$/);
const WEEK: Weekday[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

const hoursOf = (p: Place, day: Weekday) => (p.hours?.[day] ?? []).map((x) => [x.open, x.close]);
const menuOf = (p: Place) =>
  (p.menu ?? []).map((m) => ({ id: m.id, name: m.name, price: m.price }));
const cheapest = (p: Place, n: number) =>
  [...menuOf(p)].sort((a, b) => a.price - b.price).slice(0, n);

export function createTripTools(ctx: TripToolContext): ToolSet {
  const { req, places } = ctx;
  const byId = new Map(places.map((p) => [p.id, p]));
  const memberIds = req.members.map((m) => m.id);
  const candidate = (placeId: string): Place => {
    const p = byId.get(placeId);
    if (!p || !isCandidate(p)) throw new Error(`No candidate place with id ${placeId}.`);
    return p;
  };
  const rainOf = (day: string) => {
    const hourly = new Map((ctx.forecast?.hourly ?? []).map((h) => [h.time, h.precipProb]));
    return Array.from(
      { length: 24 },
      (_, h) => hourly.get(`${day}T${String(h).padStart(2, "0")}:00`) ?? null,
    );
  };

  return {
    get_profile: defineTool({
      description: "The interests, spending limit and group total of a member of this request.",
      schema: z.object({ member: id }).strict(),
      run: ({ member }) => {
        const m = req.members.find((x) => x.id === member);
        if (!m) throw new Error(`${member} is not a member of this request.`);
        return {
          member: m.id,
          interests: (req.interests[m.id] ?? []).slice(0, 10).map((t) => sanitizeInterest(t, [])),
          ownCap: m.cap,
          limit: spendLimit(req, m.id),
          groupTotal: groupTotalOf(req),
        };
      },
    }),

    search_places: defineTool({
      description: "Candidate places by type, district, setting, opening time and price level.",
      schema: z
        .object({
          type: z.string().min(1).max(40).optional(),
          district: z.string().min(1).max(60).optional(),
          setting: z.enum(["indoor", "outdoor"]).optional(),
          date: date.optional(),
          time: time.optional(),
          priceLevel: z.number().int().min(1).max(4).optional(),
        })
        .strict()
        .refine((a) => (a.date === undefined) === (a.time === undefined), {
          message: "date and time go together",
        }),
      run: (a) => {
        const found = searchPlaces(places, {
          ...(a.type !== undefined ? { type: a.type } : {}),
          ...(a.district !== undefined ? { district: a.district } : {}),
          ...(a.priceLevel !== undefined ? { priceLevel: a.priceLevel } : {}),
          ...(a.date !== undefined && a.time !== undefined
            ? { openDay: weekdayOf(a.date), openTime: a.time }
            : {}),
          candidatesOnly: true,
        }).filter(
          (p) => a.setting === undefined || (p.outdoor ? "outdoor" : "indoor") === a.setting,
        );
        return {
          total: found.length,
          places: found.slice(0, MAX_RESULTS).map((p) => ({
            id: p.id,
            name: p.name,
            type: p.type,
            district: p.district,
            priceLevel: p.priceLevel,
            setting: p.outdoor ? "outdoor" : "indoor",
            ...(a.date !== undefined ? { hours: hoursOf(p, weekdayOf(a.date)) } : {}),
            items: cheapest(p, 3),
          })),
        };
      },
    }),

    get_menu: defineTool({
      description: "The whole menu (a ticket is an item) and the opening hours of one place.",
      schema: z.object({ place: id }).strict(),
      run: ({ place }) => {
        const p = candidate(place);
        const hours: Partial<Record<Weekday, unknown>> = {};
        for (const d of WEEK) hours[d] = hoursOf(p, d);
        return {
          id: p.id,
          name: p.name,
          setting: p.outdoor ? "outdoor" : "indoor",
          hours,
          items: menuOf(p),
        };
      },
    }),

    get_travel_time: defineTool({
      description: "Motorbike minutes from one place to another.",
      schema: z.object({ from: id, to: id }).strict(),
      run: ({ from, to }) => {
        const a = byId.get(from);
        const b = byId.get(to);
        if (!a) throw new Error(`No place with id ${from}.`);
        if (!b) throw new Error(`No place with id ${to}.`);
        return { minutes: travelMinutes(a, b) };
      },
    }),

    get_weather: defineTool({
      description: "The hourly chance of rain for a date, and its holiday.",
      schema: z.object({ date, hour: z.number().int().min(0).max(23).optional() }).strict(),
      run: ({ date: day, hour }) => {
        const rain = rainOf(day);
        if (rain.every((r) => r === null)) return { available: false, date: day };
        const holiday = ctx.holidays.find((h) => h.date === day)?.name ?? null;
        const rainRuleApplies = inForecastWindow(req, day);
        return hour === undefined
          ? { available: true, date: day, holiday, rainRuleApplies, rain }
          : {
              available: true,
              date: day,
              holiday,
              rainRuleApplies,
              hour,
              rain: rain[hour] ?? null,
            };
      },
    }),

    compute_cost: defineTool({
      description:
        "The cost of each member and of the group for a list of stops. The only source of money.",
      schema: z.object({ stops: tripStopsSchema }).strict(),
      run: ({ stops }) => {
        const cost = tripCost(places, stops, memberIds);
        return { perPerson: cost.perMember, total: cost.total };
      },
    }),

    validate_plan: defineTool({
      description: "Checks a list of stops against every rule and changes nothing.",
      schema: z.object({ stops: tripStopsSchema }).strict(),
      run: ({ stops }) => {
        const found = validateTrip(stops, { places, req, forecast: ctx.forecast });
        const hasBudgetViolation = found.some(
          (v) => v.code === "OVER_AMOUNT" || v.code === "OVER_CAP" || v.code === "OVER_TOTAL",
        );
        if (
          stops.length > 0 &&
          !hasBudgetViolation &&
          (!ctx.bestValidated || found.length < ctx.bestValidated.violationCount)
        ) {
          ctx.bestValidated = { stops, violationCount: found.length };
        }
        return {
          ok: found.length === 0,
          violations: found.map((v) => ({
            rule: v.code,
            message: v.message,
            stop: v.stopIndex === undefined ? null : v.stopIndex + 1,
          })),
        };
      },
    }),
  };
}
