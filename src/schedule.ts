import { z } from "zod";
import { toMin } from "./search.js";

export interface StopItem {
  itemId: string;
  memberId: string;
  qty: number;
}
export interface Stop {
  placeId: string;
  start: string;
  end: string;
  items: StopItem[];
}

// One check that cannot throw: zod 4 still runs later checks after a failed regex.
const time = z.string().refine((t) => /^\d{1,2}:[0-5]\d$/.test(t) && toMin(t) < 24 * 60, {
  message: "time must be HH:MM",
});

/** Strict on purpose: any other key (totalCost, price, userId...) is refused, never ignored. */
const stopSchema = z
  .object({
    placeId: z.string().min(1).max(64),
    start: time,
    end: time,
    items: z
      .array(
        z
          .object({
            itemId: z.string().min(1).max(64),
            memberId: z.string().min(1).max(64),
            qty: z.number().int().min(1).max(20),
          })
          .strict(),
      )
      .max(30),
  })
  .strict()
  .refine(
    (s) => {
      try {
        return toMin(s.end) > toMin(s.start);
      } catch {
        return true; // a malformed time is already reported by the field check
      }
    },
    { message: "end must be after start" },
  );

export const stopsSchema = z.array(stopSchema).min(1).max(20);

export type ParsedStops = { ok: true; stops: Stop[] } | { ok: false; error: string };

export function parseStops(raw: unknown): ParsedStops {
  const r = stopsSchema.safeParse(raw);
  if (r.success) return { ok: true, stops: r.data };
  return {
    ok: false,
    error: r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
  };
}

const hhmm = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/**
 * Makes the model's times feasible: a stop that overlaps the previous one, or leaves too little
 * travel time, starts later and keeps its length. A moved stop that `fits` refuses is dropped,
 * unless `keep` says it must stay (the validator then reports it). Untimed input is left alone.
 */
export function retimeStops(
  stops: Stop[],
  travel: (fromId: string, toId: string) => number,
  fits: (stop: Stop) => boolean,
  keep: (stop: Stop) => boolean,
): Stop[] {
  if (stops.some((s) => !time.safeParse(s.start).success || !time.safeParse(s.end).success))
    return stops;
  const out: Stop[] = [];
  for (const s of [...stops].sort((a, b) => toMin(a.start) - toMin(b.start))) {
    const length = toMin(s.end) - toMin(s.start);
    const prev = out[out.length - 1];
    const earliest = prev ? toMin(prev.end) + travel(prev.placeId, s.placeId) : 0;
    if (length <= 0 || toMin(s.start) >= earliest) {
      out.push(s);
      continue;
    }
    const moved = { ...s, start: hhmm(earliest), end: hhmm(earliest + length) };
    if (earliest + length < 24 * 60 && fits(moved)) out.push(moved);
    else if (keep(s)) out.push(s);
  }
  return out;
}
