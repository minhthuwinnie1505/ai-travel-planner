# Contract: places search and detail

Status: **v1**. Tests in `test/search.test.ts` and `test/places.api.test.ts`.

## Data

Places come from the shared set in `data/shared/` (`places.json`, `menu_items.json`,
`travel_time_matrix.json`, checked 2026-11-24; see its `README.md`). A folder with a `dataset.json`
instead is the small development sample in `data/sample/`. The loading code is the only place that
knows the file formats (`src/data.ts`). The dataset version is `atp-2026-11-24-<first 8 hex of the
SHA-256 of places.json>`.

Mapping of the shared set: `category` is the place `type`; `district` is the old district name as
given; `opening_hours` periods are `[open, close]`; `indoor_outdoor == "outdoor"` is `outdoor`;
`ticket_price_vnd` is the ticket price (`0` is a price); the menu is the items of `menu_items.json`
with that `place_id`.

A place is a **candidate** (may be offered to the agent) only if it has opening hours (at least one
period), a ticket price (`0` is a price; `null` is not) and a menu with at least one item. Money is in VND.

**Closing time after 24:00** (`"26:00"`) means the next morning (02:00), and belongs to the day the
period is listed under. "Open at a time" is therefore also true at 01:00 on Sunday for a Saturday
period that closes at `"26:00"`.

**Money.** A ticket is an item of the menu (`kind: "ticket"`, or `"service"` for the pottery
studios) at the same price as `ticket_price_vnd`. The cost of a stop is the sum of the items chosen,
nothing else: `ticketPrice` is for display and filtering and is never added to a cost. (This replaces
the first assumption "every member pays every ticket", which would count a ticket twice.)

**Travel time.** When the data has a travel matrix, the time from A to B is `minutes[A][B]` (it can
differ from B to A, and is at least 3). Without a matrix (the sample) the estimate in `src/travel.ts` is used.

## `GET /places` (public)

| Query        | Rule                                                           |
| ------------ | -------------------------------------------------------------- |
| `type`       | optional, exact match                                          |
| `district`   | optional, exact match                                          |
| `day`        | optional `mon`..`sun`; **required together with `time`**       |
| `time`       | optional `HH:MM`; open at that time on `day`, **every period** |
| `priceLevel` | optional integer 1..4                                          |

"Open at a time" is true if any opening period of that weekday contains it (`open` inclusive,
`close` exclusive). A midday break therefore closes the place. A place with no hours is never
open. Bad query: `400 validation-error`.

`200 { "places": [ { id, name, type, district, priceLevel, ticketPrice, outdoor } ] }`

## `GET /places/{id}` (public)

`200` with `id, name, type, district, lat, lng, priceLevel, ticketPrice, hours, menu[{id,name,price}], outdoor,
description, images, mapUrl` and `credits` (OpenStreetMap, Wikimedia, Open-Meteo). Unknown id: `404 place-not-found`.

`images` is `[]` when the shared dataset has no licensed photo for this place (most food places —
see `data/shared/README.md`): the client shows a category placeholder instead of an empty section.
When present, each entry is `{ file, author, license, license_url, page }` straight from the shared
dataset's `images[]` — `file` is the shared set's own relative path, not something this service
serves; the client links out to `page` (the Wikimedia Commons page) and shows `author`/`license` as
required credit, rather than hot-linking `file`, because the published set ships the metadata but not
the image bytes themselves, and this deployment never fetches third-party images at request time (see
`docs/contract/observability.md` and the CSP note in `docs/contract/security.md` if present — `img-src`
stays `'self' data:'`).

`mapUrl` is an OpenStreetMap link built from `lat`/`lng` (`https://www.openstreetmap.org/?mlat=...&mlon=...#map=18/.../...`),
for the client to offer as an outbound "view on map" link — not an embedded map, for the same CSP reason.
