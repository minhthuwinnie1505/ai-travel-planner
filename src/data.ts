import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export interface Period {
  open: string; // "HH:MM"
  close: string; // "HH:MM", "24:00" allowed
}
export interface MenuItem {
  id: string;
  name: string;
  price: number; // VND
}
export interface PlaceImage {
  file: string;
  author: string;
  license: string;
  license_url: string;
  page: string;
}
export interface Place {
  id: string;
  name: string;
  type: string;
  district: string;
  lat: number;
  lng: number;
  priceLevel: 1 | 2 | 3 | 4;
  ticketPrice: number | null;
  hours: Partial<Record<Weekday, Period[]>> | null;
  menu: MenuItem[] | null;
  outdoor: boolean;
  description: string;
  /** Licensed photos from the shared dataset, `[]` when none exist for this place. */
  images: PlaceImage[];
  /** Motorbike minutes from this place to another, by place id, when the data has a travel matrix. */
  travelTo?: Record<string, number>;
}
export interface Dataset {
  version: string;
  places: Place[];
}
export interface ForecastHour {
  time: string; // "YYYY-MM-DDTHH:00" local time
  precipProb: number; // percent
}
export interface Forecast {
  hourly: ForecastHour[];
}
export interface Holiday {
  date: string; // "YYYY-MM-DD"
  name: string;
}

export const EMPTY_DATASET: Dataset = { version: "none", places: [] };

/**
 * ADAPTER: the one place that knows the file format. The shared set (travel-eval/README.md) was not
 * available when this was written, so this reads the format described in docs/contract/search.md.
 * When the published format differs, change `normalizePlace` and nothing else.
 */
export function normalizePlace(raw: unknown): Place {
  const r = raw as Place;
  return {
    id: String(r.id),
    name: String(r.name),
    type: String(r.type),
    district: String(r.district),
    lat: Number(r.lat),
    lng: Number(r.lng),
    priceLevel: r.priceLevel,
    ticketPrice: r.ticketPrice ?? null,
    hours: r.hours ?? null,
    menu: r.menu ?? null,
    outdoor: Boolean(r.outdoor),
    description: String(r.description ?? ""),
    images: Array.isArray(r.images) ? r.images : [],
  };
}

function readJson(dir: string, file: string): unknown {
  return JSON.parse(readFileSync(join(dir, file), "utf8"));
}

interface SharedPlace {
  id: string;
  name: string;
  category: string;
  district: string;
  lat: number;
  lon: number;
  description?: string;
  indoor_outdoor: "indoor" | "outdoor";
  ticket_price_vnd: number | null;
  price_level: 1 | 2 | 3 | 4;
  opening_hours: Partial<Record<Weekday, [string, string][]>> | null;
  images?: PlaceImage[];
}
interface SharedItem {
  item_id: string;
  place_id: string;
  name: string;
  price_vnd: number;
}
interface SharedMatrix {
  place_ids: string[];
  minutes: number[][];
}

/** The published set: `places.json`, `menu_items.json`, `travel_time_matrix.json` (data/shared/README.md). */
function loadShared(dir: string): Dataset {
  const placesText = readFileSync(join(dir, "places.json"), "utf8");
  const raw = JSON.parse(placesText) as SharedPlace[];
  const items = readJson(dir, "menu_items.json") as SharedItem[];
  const matrix = readJson(dir, "travel_time_matrix.json") as SharedMatrix;
  const menus = new Map<string, MenuItem[]>();
  for (const it of items) {
    const list = menus.get(it.place_id) ?? [];
    list.push({ id: it.item_id, name: it.name, price: it.price_vnd });
    menus.set(it.place_id, list);
  }
  const index = new Map(matrix.place_ids.map((id, i) => [id, i]));
  const places = raw.map((r): Place => {
    const row = matrix.minutes[index.get(r.id) ?? -1];
    const hours: NonNullable<Place["hours"]> = {};
    for (const [day, periods] of Object.entries(r.opening_hours ?? {})) {
      hours[day as Weekday] = periods.map(([open, close]) => ({ open, close }));
    }
    return {
      id: r.id,
      name: r.name,
      type: r.category,
      district: r.district,
      lat: r.lat,
      lng: r.lon,
      priceLevel: r.price_level,
      ticketPrice: r.ticket_price_vnd,
      hours: r.opening_hours ? hours : null,
      menu: menus.get(r.id) ?? null,
      outdoor: r.indoor_outdoor === "outdoor",
      description: r.description ?? "",
      images: r.images ?? [],
      ...(row
        ? { travelTo: Object.fromEntries(matrix.place_ids.map((id, j) => [id, row[j] as number])) }
        : {}),
    };
  });
  const digest = createHash("sha256").update(placesText).digest("hex").slice(0, 8);
  return { version: `atp-2026-11-24-${digest}`, places };
}

/** Reads the shared set when `<dir>/places.json` exists, else `<dir>/dataset.json` (the sample). */
export function loadDataset(dir: string): Dataset {
  if (existsSync(join(dir, "places.json"))) return loadShared(dir);
  const raw = readJson(dir, "dataset.json") as { version?: string; places: unknown[] };
  return { version: String(raw.version ?? "unversioned"), places: raw.places.map(normalizePlace) };
}

interface WeatherDays {
  hourly?: ForecastHour[];
  days?: Record<string, { holiday?: string | null; rain?: (number | null)[] }>;
}

/**
 * Reads `<dir>/weather.json`. The published file is `{ "days": { "<date>": { "holiday", "rain": [24 percents] } } }`;
 * the older `{ "hourly": [{ "time", "precipProb" }] }` is still read. The agent command uses this, never the live
 * forecast. An hour without a number has no entry, so no rule can guess it.
 */
export function loadWeather(dir: string): Forecast {
  const raw = readJson(dir, "weather.json") as WeatherDays;
  if (!raw.days) return raw as Forecast;
  const hourly: ForecastHour[] = [];
  for (const [date, day] of Object.entries(raw.days).sort(([a], [b]) => a.localeCompare(b))) {
    (day.rain ?? []).forEach((p, h) => {
      if (typeof p === "number") {
        hourly.push({ time: `${date}T${String(h).padStart(2, "0")}:00`, precipProb: p });
      }
    });
  }
  return { hourly };
}

/** Reads `<dir>/holidays.json` (`[{ "date", "name" }]`) when there is one, else the holidays of `weather.json`. */
export function loadHolidays(dir: string): Holiday[] {
  if (existsSync(join(dir, "holidays.json"))) return readJson(dir, "holidays.json") as Holiday[];
  const raw = readJson(dir, "weather.json") as WeatherDays;
  return Object.entries(raw.days ?? {})
    .filter(([, d]) => typeof d.holiday === "string" && d.holiday !== "")
    .map(([date, d]) => ({ date, name: d.holiday as string }))
    .sort((a, b) => a.date.localeCompare(b.date));
}
