import type { Place } from "./data.js";

/** Estimate for data without a matrix (the sample): straight-line distance x 1.3 at 25 km/h. */
const ROAD_FACTOR = 1.3;
const SPEED_KMH = 25;

function haversineKm(a: Place, b: Place): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/**
 * Motorbike minutes from a to b. The shared data has a matrix (one-way streets make a to b differ
 * from b to a); without it, the estimate above is used. 0 only for the same place.
 */
export function travelMinutes(a: Place, b: Place): number {
  if (a.id === b.id) return 0;
  const known = a.travelTo?.[b.id];
  if (known !== undefined) return known;
  return Math.max(1, Math.ceil(((haversineKm(a, b) * ROAD_FACTOR) / SPEED_KMH) * 60));
}
