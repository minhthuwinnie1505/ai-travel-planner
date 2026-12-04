# Contract: the seven tools of the agent

Status: **v1.2**. The seven names follow section 3 of the class brief (v1.1 had `get_place` and `get_holidays`
and no `validate_plan`). Argument and result shapes are still our own until the dev set of 7 December is
matched: only `src/tools.ts` and `src/data.ts` change then. Tests in `test/tools.test.ts`, `test/agent.test.ts`.

The model reaches data only through these tools. Arguments are validated with a strict schema: an unknown
key (for example `userId` or `groupId`) is an error returned to the model. The user and the group always
come from the session. The model sees members as `m1`, `m2`, ... never names or emails.

| Tool              | Arguments                                                         | Returns                                                                                                                         |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `get_profile`     | none                                                              | the group's members: `ref`, interests, cap (visited places are not built yet)                                                   |
| `search_places`   | `type?, district?, day?, time?, priceLevel?`                      | candidates only (hours, ticket price and menu present)                                                                          |
| `get_menu`        | `placeId`                                                         | the menu items (with ids and prices) and hours of a candidate                                                                   |
| `get_travel_time` | `fromPlaceId, toPlaceId`                                          | motorbike minutes (the published matrix)                                                                                        |
| `get_weather`     | `date`                                                            | hourly rain chance for the date, and `holiday` (its name, or `null`)                                                            |
| `compute_cost`    | `stops:[{placeId, items:[{itemId, memberRef, qty}]}]`             | per member and total, computed by code                                                                                          |
| `validate_plan`   | `stops:[{placeId, start, end, items:[{itemId, memberRef, qty}]}]` | `{ ok, violations:[{rule, code, message, stopIndex?}] }`: the backend validator V1 to V5, on the session's date, caps and total |

`validate_plan` is plain code, the same function Save runs; it changes nothing and counts as one tool call.
Its arguments are strict like the others: no `total`, `cost`, `userId` or `groupId`.

## Limits (enforced in code)

At most **2 repair rounds**, **12 tool calls**, **90 seconds**. At a limit the loop stops and the best draft
(fewest violations) is returned with a red `warning`. A repair round is one more model answer after the
validator refused the previous one.

## Model output (schema checked before the validator, R2)

- Shortlist: `{ "placeIds": [8 to 12 ids] }`, every id a candidate seen in a tool result of this run.
- Schedule: `{ "stops": [ { "placeId", "start", "end", "items": [ { "itemId", "memberRef", "qty" } ] } ] }`.

Both schemas are strict: a `total`, `cost` or any other key is refused, so the model's money is never used.
