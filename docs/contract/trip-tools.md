# Contract: the seven tools of a batch run (published format)

Status: **v1**, from `travel-eval/README.md` ("Tool-call log"). Tests in `test/trip-tools.test.ts`,
`test/trip.test.ts`. The web app keeps the tools of `docs/contract/agent-tools.md`; this file is the
set the batch command gives the model, with the argument names the eval checks.

A call has the correct structure when the tool is one of these seven, every required argument is there,
each argument has the right type and there is no other argument. Every schema is strict: any other key
(a user, a group, a total, a price) is refused and the refusal goes back to the model as data.

| Tool              | Required     | Optional                                                                                  | Returns                                                                                                                                               |
| ----------------- | ------------ | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_profile`     | `member`     |                                                                                           | the interests, own cap and spending limit of that member of this request, and the group total                                                         |
| `search_places`   |              | `type`, `district`, `setting` (`indoor`/`outdoor`), `date`, `time`, `priceLevel` (1 to 4) | up to 10 candidate places: id, name, type, district, priceLevel, setting, the opening periods on `date` when given, and the three cheapest menu items |
| `get_menu`        | `place`      |                                                                                           | the whole menu of one candidate place (ids, names, prices) and its opening hours                                                                      |
| `get_travel_time` | `from`, `to` |                                                                                           | motorbike minutes from the first place to the second (the starting point is a place id)                                                               |
| `get_weather`     | `date`       | `hour` (0 to 23)                                                                          | the hourly chance of rain for that date and its holiday; `available: false` outside the file                                                          |
| `compute_cost`    | `stops`      |                                                                                           | cost per member and total of a list of stops; the only way to know a price                                                                            |
| `validate_plan`   | `stops`      |                                                                                           | `{ok, violations:[{rule, message, stop}]}` from the backend validator; changes nothing                                                                |

- `date` and `time` of `search_places` go together. `stops` is a list in the plan format:
  `{date, place, start, end, items:[{item, qty?, for?}]}`; `qty` is 1 and `for` is every member when left out.
- `get_profile` answers only for a member of the request being planned. The model never names a user or a
  group; the code decides what a tool may read.
- Candidate: a place with opening hours and at least one menu item. Nothing else is offered or accepted.

## The validator (`validateTrip`)

It works out the same rules as `eval.mjs`, from the data, and names them the same way: `PLACE_NOT_FOUND`,
`PLACE_NOT_CANDIDATE`, `ITEM_NOT_FOUND`, `NO_ITEM`, `OUTSIDE_REQUEST`, `CLOSED`, `TRAVEL_TIME`, `RAIN`,
`OVER_AMOUNT`, `OVER_CAP`, `OVER_TOTAL`, `EMPTY_DAY`.

- A stop must fit inside one opening period of its weekday; a closing time past midnight is the next
  morning of the next weekday and a stop never crosses midnight. Starting at opening or ending at closing is
  allowed.
- Travel: each day starts at the starting point at `hours.from`; the gap before a stop must be at least the
  matrix time from the previous place (a gap equal to it is enough); overlapping stops fail.
- Rain: an outdoor stop touching an hour above 60% on a date inside `asOf` to `asOf` + 6. Exactly 60% is
  allowed; a stop ending at 13:00 does not touch the 13:00 hour.
- Money: the menu items chosen are the only cost, each member pays what is `for` them, and every member
  chooses at least one item at every stop (`NO_ITEM`; stricter than the eval, which asks it of free places,
  so a plan that keeps it passes both).
- Every requested date needs a stop (`EMPTY_DAY`). A stop outside the requested dates or hours is
  `OUTSIDE_REQUEST`.

## The prompt

The model gets the request in the user message (dates with their weekday, hours, starting point, each member
with interests, cap and limit, the group total) so that the 12 calls go to places and checks, not to
reading the request. It must call `validate_plan` on its draft before it answers, and answers with
`{"stops":[{"date","place","start","end","items":[{"item","qty","for"}]}]}` only. It never gives a cost.
