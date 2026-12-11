import { z } from "zod";
import { computeCost, type Cost } from "./cost.js";
import type { Forecast, Place, Weekday } from "./data.js";
import type { Stop } from "./schedule.js";
import { isCandidate, toMin, weekdayOf } from "./search.js";
import { travelMinutes } from "./travel.js";
import { RAIN_LIMIT, type Violation } from "./validator.js";

/**
 * The published request and plan formats (travel-eval/README.md) and the validator for them.
 * docs/contract/trip-tools.md. The web app keeps its own single-day validator (validator.ts); this one
 * works out the rules of eval.mjs for a whole request: several dates, a starting point, hours.
 */

export interface TripMember {
  id: string;
  cap: number | null;
}
export type TripBudget =
  { kind: "individual"; amount: number } | { kind: "group"; total: number; members: TripMember[] };

export interface TripRequest {
  id: string;
  asOf: string;
  dates: string[];
  hours: { from: string; to: string };
  startingPoint: string;
  budget: TripBudget;
  members: TripMember[];
  interests: Record<string, string[]>;
}

export interface TripItem {
  item: string;
  qty?: number;
  for?: string[];
}
export interface TripStop {
  date: string;
  place: string;
  start: string;
  end: string;
  items: TripItem[];
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const isMoney = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const isDate = (v: unknown): v is string =>
  typeof v === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const isTime = (v: unknown): v is string => {
  if (typeof v !== "string" || !/^\d{2}:\d{2}$/.test(v)) return false;
  try {
    toMin(v);
    return true;
  } catch {
    return false;
  }
};

/** Reads one request line. Throws with the line number and the field, so a bad file is easy to fix. */
export function parseTripRequest(line: string, n: number): TripRequest {
  const bad = (m: string): never => {
    throw new Error(`Request line ${n}: ${m}`);
  };
  let r: unknown;
  try {
    r = JSON.parse(line);
  } catch {
    return bad("not valid JSON");
  }
  if (!isObj(r)) return bad("expected a JSON object");
  if (!isStr(r.id)) bad('"id" must be a non-empty string');
  if (!isDate(r.asOf)) bad('"asOf" must be a real YYYY-MM-DD date');
  if (
    !Array.isArray(r.dates) ||
    r.dates.length === 0 ||
    !r.dates.every(isDate) ||
    new Set(r.dates).size !== r.dates.length
  ) {
    bad('"dates" must be a non-empty list of different YYYY-MM-DD dates');
  }
  const hours = r.hours;
  if (
    !isObj(hours) ||
    !isTime(hours.from) ||
    !isTime(hours.to) ||
    toMin(hours.from as string) >= toMin(hours.to as string)
  ) {
    bad('"hours" must be {from, to} as HH:MM with from before to');
  }
  if (!isStr(r.startingPoint)) bad('"startingPoint" must be a place id');
  const b = r.budget;
  if (!isObj(b)) return bad('"budget" must be an object');
  let members: TripMember[];
  let budget: TripBudget;
  if (b.kind === "individual") {
    if (!isMoney(b.amount)) bad('an individual budget needs "amount", whole VND');
    budget = { kind: "individual", amount: b.amount as number };
    members = [{ id: "me", cap: null }];
  } else if (b.kind === "group") {
    if (!isMoney(b.total)) bad('a group budget needs "total", whole VND');
    const list = b.members;
    if (
      !Array.isArray(list) ||
      list.length === 0 ||
      !list.every(
        (m) => isObj(m) && isStr(m.id) && (m.cap === undefined || m.cap === null || isMoney(m.cap)),
      )
    ) {
      bad('a group budget needs "members", each with an "id" and, when set, a whole-VND "cap"');
    }
    members = (list as { id: string; cap?: number | null }[]).map((m) => ({
      id: m.id,
      cap: m.cap ?? null,
    }));
    if (new Set(members.map((m) => m.id)).size !== members.length) bad("member ids must differ");
    budget = { kind: "group", total: b.total as number, members };
  } else {
    return bad('"budget.kind" must be individual or group');
  }
  const interests: Record<string, string[]> = {};
  const given = isObj(r.interests)
    ? r.interests
    : bad('"interests" must map each member to a list');
  for (const m of members) {
    const list = (given as Record<string, unknown>)[m.id];
    if (!Array.isArray(list) || !list.every((x) => typeof x === "string")) {
      bad(`"interests.${m.id}" must be a list of strings`);
    }
    interests[m.id] = list as string[];
  }
  return {
    id: r.id as string,
    asOf: r.asOf as string,
    dates: r.dates as string[],
    hours: { from: (hours as { from: string }).from, to: (hours as { to: string }).to },
    startingPoint: r.startingPoint as string,
    budget,
    members,
    interests,
  };
}

/** The most one member may spend: an individual's amount, else the lowest cap of the group (null: none). */
export function spendLimit(req: TripRequest, memberId: string): number | null {
  if (!req.members.some((m) => m.id === memberId)) return null;
  if (req.budget.kind === "individual") return req.budget.amount;
  const caps = req.members.map((m) => m.cap).filter((c): c is number => c !== null);
  return caps.length > 0 ? Math.min(...caps) : null;
}

/** What the whole group may spend: the group total, or the individual amount. */
export const groupTotalOf = (req: TripRequest): number =>
  req.budget.kind === "individual" ? req.budget.amount : req.budget.total;

// ----------------------------------------------------------------------------------- the stop shape

const time = z.string().refine(isTime, { message: "time must be HH:MM" });
const date = z.string().refine(isDate, { message: "date must be a real YYYY-MM-DD date" });
const itemSchema = z
  .object({
    item: z.string().min(1).max(64),
    qty: z.number().int().min(1).max(50).optional(),
    for: z.array(z.string().min(1).max(64)).min(1).max(20).optional(),
  })
  .strict();
/** Strict on purpose: any other key (a cost, a user) is refused, never ignored. */
export const tripStopSchema = z
  .object({
    date,
    place: z.string().min(1).max(64),
    start: time,
    end: time,
    items: z.array(itemSchema).max(40),
  })
  .strict();
export const tripStopsSchema = z.array(tripStopSchema).max(30);

// ------------------------------------------------------------------------------------------- money

/** The stops of the plan format as the stops of the cost code: one line per member who takes an item. */
export function toStops(stops: TripStop[], memberIds: string[]): Stop[] {
  return stops.map((s) => ({
    placeId: s.place,
    start: s.start,
    end: s.end,
    items: s.items.flatMap((it) =>
      (it.for ?? memberIds).map((memberId) => ({ itemId: it.item, memberId, qty: it.qty ?? 1 })),
    ),
  }));
}

/** Worked out from the menu items by code. Throws on an unknown place, item or member (never guesses). */
export function tripCost(places: Place[], stops: TripStop[], memberIds: string[]): Cost {
  return computeCost(places, toStops(stops, memberIds), memberIds);
}

/** Like `tripCost`, but a part that cannot be priced counts as nothing. For a draft that is already refused. */
export function tripCostLenient(
  places: Place[],
  stops: TripStop[],
  memberIds: string[],
): Record<string, number> {
  const byId = new Map(places.map((p) => [p.id, p]));
  const spent: Record<string, number> = Object.fromEntries(memberIds.map((m) => [m, 0]));
  for (const s of stops) {
    for (const it of s.items) {
      const price = byId.get(s.place)?.menu?.find((x) => x.id === it.item)?.price;
      if (price === undefined) continue;
      for (const m of it.for ?? memberIds) {
        if (m in spent) spent[m] = (spent[m] as number) + price * (it.qty ?? 1);
      }
    }
  }
  return spent;
}

// -------------------------------------------------------------------------------------- the validator

export interface TripContext {
  places: Place[];
  req: TripRequest;
  forecast: Forecast | null;
}

const WEEK: Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const vnd = (n: number) => `${n.toLocaleString("en-US")} VND`;

/** An opening time; the data closes after midnight as 25:00 or 26:00. */
function minutesOfPeriod(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return h * 60 + m;
}

/**
 * Does [a, b] (minutes) fit inside one opening period of that date? A period that closes after 24:00 also
 * covers the early morning of the next weekday, and a stop never crosses midnight.
 */
export function fitsOpening(place: Place, day: string, a: number, b: number): boolean {
  const wd = weekdayOf(day);
  const today = place.hours?.[wd] ?? [];
  if (
    today.some((p) => minutesOfPeriod(p.open) <= a && b <= Math.min(minutesOfPeriod(p.close), 1440))
  ) {
    return true;
  }
  const eve = place.hours?.[WEEK[(WEEK.indexOf(wd) + 6) % 7] as Weekday] ?? [];
  return eve.some((p) => minutesOfPeriod(p.close) > 1440 && b <= minutesOfPeriod(p.close) - 1440);
}

/** The forecast of the brief covers the day of `asOf` and the six after it. */
export function inForecastWindow(req: TripRequest, day: string): boolean {
  const offset =
    (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${req.asOf}T00:00:00Z`)) / 86_400_000;
  return offset >= 0 && offset < 7;
}

function minutesBetween(places: Map<string, Place>, from: string, to: string): number | undefined {
  const a = places.get(from);
  const b = places.get(to);
  if (!a || !b) return undefined;
  if (a.id === b.id) return 0;
  if (a.travelTo && a.travelTo[b.id] === undefined) return undefined;
  return travelMinutes(a, b);
}

/**
 * The rules of eval.mjs, worked out from the data, named as it names them. Returns every violation found;
 * an empty list means the plan passes. Money is recomputed here, nothing the model wrote is believed.
 * `stopIndex` is the position in the list given, from 0.
 */
export function validateTrip(stops: TripStop[], ctx: TripContext): Violation[] {
  const { req, forecast } = ctx;
  const out: Violation[] = [];
  const byId = new Map(ctx.places.map((p) => [p.id, p]));
  const memberIds = req.members.map((m) => m.id);
  const from = toMin(req.hours.from);
  const to = toMin(req.hours.to);
  const rain = new Map((forecast?.hourly ?? []).map((h) => [h.time, h.precipProb]));
  const spent: Record<string, number> = Object.fromEntries(memberIds.map((m) => [m, 0]));
  const timed: { i: number; s: TripStop; a: number; b: number }[] = [];

  stops.forEach((s, i) => {
    const add = (code: string, message: string) =>
      out.push({
        code,
        message: `Stop ${i + 1} (${s.place}, ${s.date} ${s.start}-${s.end}): ${message}`,
        stopIndex: i,
      });
    let a: number;
    let b: number;
    try {
      a = toMin(s.start);
      b = toMin(s.end);
    } catch {
      return add("SCHEMA", "start and end must be HH:MM");
    }
    if (b <= a) return add("SCHEMA", "the stop must end after it starts");
    timed.push({ i, s, a, b });

    if (!req.dates.includes(s.date)) {
      add("OUTSIDE_REQUEST", `${s.date} is not one of the requested dates ${req.dates.join(", ")}`);
    } else if (a < from || b > to) {
      add("OUTSIDE_REQUEST", `the requested hours are ${req.hours.from}-${req.hours.to}`);
    }

    const p = byId.get(s.place);
    if (!p) return add("PLACE_NOT_FOUND", `no place with id ${JSON.stringify(s.place)}`);
    const candidate = isCandidate(p);
    if (!candidate) add("PLACE_NOT_CANDIDATE", "this place has no opening hours or no menu");

    if (p.hours && !fitsOpening(p, s.date, a, b)) {
      const day = weekdayOf(s.date);
      const open = (p.hours[day] ?? []).map((x) => `${x.open}-${x.close}`).join(", ");
      add("CLOSED", open ? `open ${open} on ${day}; the stop does not fit` : `closed on ${day}`);
    }

    if (p.outdoor && inForecastWindow(req, s.date)) {
      const wet: string[] = [];
      for (let h = Math.floor(a / 60); h < Math.ceil(b / 60); h++) {
        const prob = rain.get(`${s.date}T${String(h).padStart(2, "0")}:00`);
        if (prob !== undefined && prob > RAIN_LIMIT) wet.push(`${h}:00 ${prob}%`);
      }
      if (wet.length > 0)
        add("RAIN", `outdoor stop with rain chance above ${RAIN_LIMIT}%: ${wet.join(", ")}`);
    }

    const chose = new Set<string>();
    for (const it of s.items) {
      const who = it.for ?? memberIds;
      const strangers = who.filter((m) => !memberIds.includes(m));
      if (strangers.length > 0)
        add("SCHEMA", `"for" names ${strangers.join(", ")}, not a member of this request`);
      for (const m of who) chose.add(m);
      const item = p.menu?.find((x) => x.id === it.item);
      if (!item) {
        add("ITEM_NOT_FOUND", `no menu item ${JSON.stringify(it.item)} at this place`);
        continue;
      }
      for (const m of who)
        if (m in spent) spent[m] = (spent[m] as number) + item.price * (it.qty ?? 1);
    }
    if (candidate) {
      for (const m of memberIds) {
        if (!chose.has(m))
          add(
            "NO_ITEM",
            `member ${m} chooses no item here, so the plan shows no spending for them`,
          );
      }
    }
  });

  // Travel: each day starts at the starting point when the requested hours begin.
  for (const day of new Set(timed.map((t) => t.s.date))) {
    const todays = timed.filter((t) => t.s.date === day).sort((x, y) => x.a - y.a || x.i - y.i);
    let prevNode: string | null = req.startingPoint;
    let prevEnd = from;
    let prevLabel = `the starting point ${req.startingPoint}`;
    let first = true;
    for (const { i, s, a, b } of todays) {
      if (!byId.has(s.place)) {
        prevNode = null;
        first = false;
        continue;
      }
      if (prevNode !== null && !(first && a < from)) {
        const need = minutesBetween(byId, prevNode, s.place);
        const gap = a - prevEnd;
        const say = (m: string) =>
          out.push({
            code: "TRAVEL_TIME",
            message: `Stop ${i + 1} (${s.place}, ${s.date} ${s.start}-${s.end}): ${m}`,
            stopIndex: i,
          });
        if (need === undefined) say(`there is no travel time from ${prevLabel} to ${s.place}`);
        else if (gap < 0) say(`it starts ${-gap} min before ${prevLabel} ends`);
        else if (need > gap)
          say(`${need} min by motorbike from ${prevLabel}, but the gap is ${gap} min`);
      }
      prevNode = s.place;
      prevEnd = b;
      prevLabel = `stop ${i + 1} (${s.place})`;
      first = false;
    }
  }

  for (const d of req.dates) {
    if (!stops.some((s) => s.date === d)) {
      out.push({
        code: "EMPTY_DAY",
        message: `No stop on ${d}: every requested date needs at least one.`,
      });
    }
  }

  // Money over the whole request, all dates together.
  const detail = memberIds.map((m) => `${m} ${vnd(spent[m] as number)}`).join(", ");
  const limit = spendLimit(req, memberIds[0] as string);
  if (limit !== null) {
    const code = req.budget.kind === "individual" ? "OVER_AMOUNT" : "OVER_CAP";
    const what =
      req.budget.kind === "individual" ? "the individual amount" : "the lowest cap in the group";
    for (const m of memberIds) {
      if ((spent[m] as number) > limit) {
        out.push({
          code,
          message: `Member ${m} spends ${vnd(spent[m] as number)}, over ${what}, ${vnd(limit)}.`,
        });
      }
    }
  }
  if (req.budget.kind === "group") {
    const sum = memberIds.reduce((t, m) => t + (spent[m] as number), 0);
    if (sum > req.budget.total) {
      out.push({
        code: "OVER_TOTAL",
        message: `The group spends ${vnd(sum)}, over the group total ${vnd(req.budget.total)} (${detail}).`,
      });
    }
  }
  return out;
}
