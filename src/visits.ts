import type { Request, Response } from "express";
import type { Dataset } from "./data.js";
import { ProblemError } from "./problem.js";
import type { Store } from "./store.js";

type UserOf = (req: Request) => string;

const bad = (detail: string) =>
  new ProblemError(400, "validation-error", "Request validation failed", detail);

function placeOrThrow(dataset: Dataset, id: string) {
  const p = dataset.places.find((x) => x.id === id);
  if (!p) throw new ProblemError(404, "place-not-found", "Place not found", `No place ${id}.`);
  return p;
}

/** POST /places/:id/want-to-go: add to the caller's own want-to-go list. Idempotent. */
export function addWantToGoHandler(store: Store, dataset: Dataset, userOf: UserOf) {
  return (req: Request, res: Response): void => {
    const userId = userOf(req);
    const placeId = placeOrThrow(dataset, String(req.params.id)).id;
    let set = store.wantToGo.get(userId);
    if (!set) {
      set = new Set();
      store.wantToGo.set(userId, set);
    }
    set.add(placeId);
    res.status(201).json({ wantToGo: [...set] });
  };
}

/** GET /me/want-to-go */
export function getWantToGoHandler(store: Store, userOf: UserOf) {
  return (req: Request, res: Response): void => {
    const userId = userOf(req);
    res.json({ wantToGo: [...(store.wantToGo.get(userId) ?? [])] });
  };
}

/** POST /places/:id/check-in: records a visit. A member can check in more than once. */
export function checkInHandler(store: Store, dataset: Dataset, userOf: UserOf) {
  return (req: Request, res: Response): void => {
    const userId = userOf(req);
    const placeId = placeOrThrow(dataset, String(req.params.id)).id;
    const checkIn = { id: store.nextId("ci"), userId, placeId, at: new Date().toISOString() };
    store.checkIns.push(checkIn);
    res.status(201).json(checkIn);
  };
}

/** GET /me/visits: every place the caller has checked into, with its location ("the map of visits"). */
export function getVisitsHandler(store: Store, dataset: Dataset, userOf: UserOf) {
  return (req: Request, res: Response): void => {
    const userId = userOf(req);
    const byId = new Map(dataset.places.map((p) => [p.id, p]));
    const visits = store.checkIns
      .filter((c) => c.userId === userId)
      .map((c) => {
        const p = byId.get(c.placeId);
        return {
          placeId: c.placeId,
          at: c.at,
          name: p?.name ?? c.placeId,
          district: p?.district ?? null,
          lat: p?.lat ?? null,
          lng: p?.lng ?? null,
        };
      })
      .sort((a, b) => b.at.localeCompare(a.at));
    res.json({ visits });
  };
}

function hasCheckedIn(store: Store, userId: string, placeId: string): boolean {
  return store.checkIns.some((c) => c.userId === userId && c.placeId === placeId);
}

/** POST /places/:id/reviews: refused with no prior check-in at this place (scope item 3). */
export function addReviewHandler(store: Store, dataset: Dataset, userOf: UserOf) {
  return (req: Request, res: Response): void => {
    const userId = userOf(req);
    const placeId = placeOrThrow(dataset, String(req.params.id)).id;
    if (!hasCheckedIn(store, userId, placeId)) {
      throw new ProblemError(
        403,
        "review-needs-check-in",
        "A review needs a check-in first",
        "Check in at this place at least once before you can review it.",
      );
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rating = body.rating;
    if (!Number.isInteger(rating) || (rating as number) < 1 || (rating as number) > 5) {
      throw bad("'rating' must be an integer 1 to 5.");
    }
    const text = body.text;
    if (typeof text !== "string" || text.trim() === "" || text.length > 500) {
      throw bad("'text' must be 1 to 500 characters.");
    }
    const review = {
      id: store.nextId("rv"),
      userId,
      placeId,
      rating: rating as 1 | 2 | 3 | 4 | 5,
      text: text.trim(),
      at: new Date().toISOString(),
    };
    store.reviews.push(review);
    res.status(201).json(review);
  };
}

/** GET /places/:id/reviews: public, read by anyone (even without a check-in). */
export function getReviewsHandler(store: Store, dataset: Dataset) {
  return (req: Request, res: Response): void => {
    const placeId = placeOrThrow(dataset, String(req.params.id)).id;
    const reviews = store.reviews
      .filter((r) => r.placeId === placeId)
      .map((r) => ({ id: r.id, rating: r.rating, text: r.text, at: r.at }));
    res.json({ reviews });
  };
}
