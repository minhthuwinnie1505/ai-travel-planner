# Contract: the agent command

Status: **v1, formats ASSUMED**. Written after the first version of the command; the shapes below must be
matched to `travel-eval/README.md` and the class brief when they are available (only
`parseRequestLine` and the writers in `src/cli.ts` change). Tests in `test/batch.test.ts`.

```bash
npm run agent -- --data <dir> --requests <requests.jsonl> --out <dir>
```

Settings come from `.env` (`MODEL_PROVIDER`, `MODEL_NAME`, `MODEL_API_KEY`). The key is never printed.

## Input

`<dir>/dataset.json` (`{version, places[]}`), `<dir>/weather.json` (`{hourly:[{time, precipProb}]}`, read from
the file, never live, so a run can be repeated), `<dir>/holidays.json` (optional). One request per line:

```json
{
  "id": "r1",
  "date": "2026-12-10",
  "groupTotal": 1000000,
  "preferences": ["coffee"],
  "members": [{ "id": "u1", "interests": ["coffee"], "cap": 500000 }]
}
```

## Output (`--out`)

- `plans.jsonl`: one line per request: `id, date, stops, spending{perMember,total}, violations, warning, repairRounds, toolCalls, seconds`.
  `spending` is computed by code. `stops` is `null` when the agent gave nothing usable.
- `tool-log.jsonl`: one line per tool call: `requestId, phase (shortlist|schedule), seq, name, args, ok, ms`;
  the arguments are exactly as the model made them.
- `summary.json`: `requests, ok, withWarning, failed, model, datasetVersion, usage{inputTokens,outputTokens}, seconds`.

Each request runs the shortlist step, keeps everything it proposes (no human in a batch), then the schedule
step. The three limits (2 repair rounds, 12 tool calls, 90 seconds) apply to each step. Exit code: 0, 1 when a
request failed, 2 for a missing option or key.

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
