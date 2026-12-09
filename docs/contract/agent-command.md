# Contract: the agent command

Status: **v2, the published format** (`travel-eval/README.md`, 10 December 2026). The older shape from v1
is still read. Tests in `test/batch.test.ts` (older shape) and `test/trip-batch.test.ts` (published format).

```bash
npm run agent -- --data <dir> --requests <requests.jsonl> --out <dir>
```

Settings come from `.env` (`MODEL_PROVIDER`, `MODEL_NAME`, `MODEL_API_KEY`). The key is never printed.

## Input

Two shapes of request line are read. A line with `budget` is the **published format**
(`travel-eval/README.md`, "Requests"); a file where every line has `budget` is run in published mode.
The older shape (`date`, `groupTotal`, `members`) is still read, with the output described under
"Legacy output" below.

### Published format

`--data <dir>` is the product owners' `data/` with the dev set's `weather.json` copied in (`data/shared`):
`places.json`, `menu_items.json`, `travel_time_matrix.json`, `weather.json`. `weather.json` is
`{"days": {"<date>": {"holiday": <name|null>, "rain": [24 percents]}}}`, read from the file and never live,
so a run can be repeated. The holiday of a date comes from the same file. One request per line:

```json
{
  "id": "d03",
  "asOf": "2026-12-14",
  "dates": ["2026-12-15"],
  "hours": { "from": "09:00", "to": "20:00" },
  "startingPoint": "p017",
  "budget": {
    "kind": "group",
    "total": 900000,
    "members": [{ "id": "m1", "cap": 200000 }, { "id": "m2", "cap": 400000 }, { "id": "m3" }]
  },
  "interests": { "m1": ["art"], "m2": ["food"], "m3": ["shopping"] }
}
```

- An individual budget is `{"kind":"individual","amount":N}`; its one member is `me`, and `N` is the most
  `me` may spend.
- The budget covers all dates together. Each day starts at `startingPoint` (a place id) at `hours.from`.
- A member's limit is the lowest cap in the group (an individual's is the amount); a group with no caps has
  only the total. This is the eval's default reading, `--cap-reading lowest`.
- The rain rule applies only to dates inside the forecast window, `asOf` to `asOf` + 6 days.

## Output (`--out`), published format

One agent run per request. A batch has no human, so there is no shortlist confirmation to wait for, and the
three limits (2 repair rounds, 12 tool calls, 90 seconds) apply to the whole request, as `eval.mjs` counts them.

- `plans.jsonl`: one line per request that got a draft:
  `{requestId, stops:[{date, place, start, end, items:[{item, qty?, for?}]}], perPersonCost, toolCalls, seconds}`.
  `perPersonCost` is worked out by code from the menu items; `toolCalls` is the number of lines of this
  request in `tool-log.jsonl` and `seconds` the time of the run, both taken from the run and never written by
  hand. A request with no usable draft has no line (the eval counts it as a missing plan).
- `tool-log.jsonl`: one line per tool call, `{requestId, seq, tool, args}`. `args` is exactly what the model
  made, a string when it was not valid JSON. A call that the provider refused with 429 and was tried again is
  one call.
- `details.jsonl`: one line per request, `{requestId, warning, violations, repairRounds, modelCalls, usage}`,
  for people; the eval does not read it.
- `summary.json`: `requests, ok, withWarning, failed, model, datasetVersion, usage{inputTokens,outputTokens}, seconds`.

Exit code: 0, 1 when a request got no plan, 2 for a missing option or key.
Tools and prompt of this run: `docs/contract/trip-tools.md`.

## Legacy output

For the older request shape: `plans.jsonl` has `id, date, stops, spending{perMember,total}, violations,
warning, repairRounds, toolCalls, seconds`; `tool-log.jsonl` has `requestId, phase (shortlist|schedule), seq,
name, args, ok, ms`. Each request runs the shortlist step, keeps everything it proposes, then the schedule
step; the three limits apply to each step.

## Provider rate limits (Groq, HTTP 429)

A 429 from the provider is handled in `GroqModel`, with the same time limit as the rest of the step. Tests in
`test/providers.test.ts`.

- **Per-minute limit** (tokens or requests per minute): wait the time the provider asks for, then try again,
  at most 2 retries (as before). A wait longer than 30 seconds is not taken: the call fails at once, because
  the step has only 90 seconds.
- **Daily limit** (tokens or requests per day): waiting does not help. No retry; the call fails at once.
- **Request too large** (the one request is above the limit of the model): no retry; the call fails at once.
- The error message always contains `429`, says which case it is in fixed words (`per-minute`, `daily`,
  `request too large`) and, for a wait that was refused, the seconds the provider asked for. It never contains
  the key or any part of the provider's response body.
- A retry is not a tool call and is not written to `tool-log.jsonl`.
