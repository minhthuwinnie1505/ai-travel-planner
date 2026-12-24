# Contract: want-to-go, check-ins and reviews (PA#5 scope item 3)

## POST /places/:id/want-to-go

Adds the place to the caller's own want-to-go list. Idempotent (checking it again is a no-op).
`404 place-not-found` for an unknown id. `201 {"wantToGo": ["p1", ...]}`.

## GET /me/want-to-go

`200 {"wantToGo": [...]}` for the caller.

## POST /places/:id/check-in

Records one visit by the caller, now. A member may check in more than once (a repeat visit).
`404 place-not-found` for an unknown id. `201`, the check-in record (`id`, `userId`, `placeId`, `at`).

## GET /me/visits

"The map of visits": every check-in by the caller, newest first, with the place's name, district
and coordinates so a map can plot them. `200 {"visits": [{"placeId", "at", "name", "district",
"lat", "lng"}, ...]}`.

## POST /places/:id/reviews

Refused with `403 review-needs-check-in` unless the caller has at least one check-in at this
place (`GET /places/:id/check-in` is not required to be the most recent action; any prior visit
counts). Body `{"rating": 1-5, "text": "1 to 500 characters"}`. `201`, the review.

## GET /places/:id/reviews

Public: `200 {"reviews": [{"id", "rating", "text", "at"}, ...]}`, readable without a check-in.
