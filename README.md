# AI Travel Planner

Class project CSC13114 (23KTPM1). Team: Nguyễn Trần Minh Thư (22127403), Hoàng Trí Luật (22127253).

## Setup

### 1. Clone the repository

```bash
git clone https://github.com/minhthuwinnie1505/ai-travel-planner.git
cd ai-travel-planner
npm ci
```

### 2. Configure environment variables

Create your local `.env` file from the example:

```bash
cp .env.example .env
```

Open `.env` and configure the model provider.

#### Groq API configuration (recommended)

1. Visit [Groq Console](https://console.groq.com/keys).
2. Sign in and create an API key.
3. Copy the API key into your local `.env` file.

Example configuration:

```env
MODEL_PROVIDER=groq
MODEL_NAME=qwen/qwen3.8-27b
MODEL_API_KEY=your_groq_api_key
```

Replace `your_groq_api_key` with your own API key.

**Important:**

- Keep your API key private.
- Never commit `.env` to Git.
- Do not expose `MODEL_API_KEY` in frontend code or public repositories.
- Each developer should configure their own API key.

## Checks (one command each; CI runs exactly these)

| Check        | Command                |
| ------------ | ---------------------- |
| Lint         | `npm run lint`         |
| Format check | `npm run format:check` |
| Type check   | `npm run typecheck`    |
| Tests        | `npm test`             |
| All four     | `npm run check`        |

`npm run format` fixes formatting. CI: `.github/workflows/ci.yml`. `main` is protected and all four checks are required.

## Assistant permissions (`.claude/settings.json`)

- **Allowed:** run the four checks, `git status`, `git diff`, `git log`.
- **Ask first:** `git commit`, `git push`, `git checkout`, `npm install`, editing `docs/contract/**`.
- **Never:** read `.env`, force-push, push to `main`, `rm -rf`.

## Secrets and model cost

- Secrets live only in `.env` (gitignored). `.env.example` lists every variable without values.
- The application supports configurable model providers through `MODEL_PROVIDER`, `MODEL_NAME`, and `MODEL_API_KEY` (`gemini` and `groq`).
- The committed batch run (`runs/dev-1`) uses **Gemini** (`MODEL_PROVIDER=gemini`, `MODEL_NAME=gemini-3.5-flash-lite`) via Google AI Studio (free tier, 15 RPM limit; 0 USD billed). Groq (`qwen/qwen3.8-27b`) is also supported in `src/groq.ts`.
- Configure your own provider API key before running the application. Provider rate limits and usage quotas may apply.
- Never commit API keys or other secrets.
- PA#2 makes no model calls; the per-plan cost is measured in PA#3 and written here then.

## Run it

```bash
npm ci
npm start
```

The application serves the page and API on `PORT` (runs with `tsx`, so keep dev dependencies).

Deployment: set `NODE_ENV=production` (turns the `X-User-Id` dev sign-in off), `SEED_USERS` (`id:password,...`, four accounts, passwords never in git), `MODEL_PROVIDER`, `MODEL_NAME`, `MODEL_API_KEY` (backend only), `DATA_DIR`.

The page is `public/`; it holds no key and no provider name.

## The agent

Seven tools (`docs/contract/agent-tools.md`, named as in section 3 of the class brief): `get_profile`,
`search_places`, `get_menu`, `get_travel_time`, `get_weather` (with the holiday of the date), `compute_cost`,
`validate_plan`. Limits, enforced in code (`src/agent.ts`,
`DEFAULT_LIMITS`): 2 repair rounds, 12 tool calls, 90 seconds. The model sees `m1, m2, ...` and
interests, never names or emails. Money is computed by `src/cost.ts`. Flow: ask the agent, confirm the
places, review and edit the schedule, Save (which re-runs the validator).

Validator rules V1 to V5: `src/validator.ts` (tests: `test/validator.test.ts`, `test/save-validator.test.ts`).

Batch run (needs `MODEL_PROVIDER`, `MODEL_NAME` and `MODEL_API_KEY` in `.env`):

```
npm run agent -- --data data/shared --requests travel-eval/dev-set/requests.jsonl --out runs/dev-1
node travel-eval/eval.mjs --data data/shared --requests travel-eval/dev-set/requests.jsonl \
  --plans runs/dev-1/plans.jsonl --tools runs/dev-1/tool-log.jsonl --json runs/dev-1/eval.json | tee runs/dev-1/eval-report.txt
```

`eval.mjs` needs Node 22 or later. Try one request first: copy its line to a file of its own. Contract:
`docs/contract/agent-command.md`, `docs/contract/trip-tools.md`.

## Dataset

The shared set published by the product owners (their `data/` at commit `50d277c`, checked 2026-11-24), copied unedited into
`data/shared/` (`places.json`, `menu_items.json`, `travel_time_matrix.json`, `README.md`).
Version used: **`atp-2026-11-24-c74c2d85`** (the first 8 hex digits of the SHA-256 of `places.json`;
the code prints it as `dataset.version`). The small sample in `data/sample/` is only for
development (`sample-placeholder-NOT-the-shared-set`).

## Cost of one plan

Model: **`gemini-3.5-flash-lite`** (`MODEL_PROVIDER=gemini` in `runs/dev-1/summary.json`).

From `runs/dev-1/summary.json` (12 dev-set requests: 9 ok with 0 violations, 3 failed with `invalid_output`):

- Total usage: `187,881` input tokens, `4,407` output tokens (average `15,657` input tokens and `367` output tokens per request).
- Formula: `(input tokens x input price + output tokens x output price) / 1,000,000`.
- At Google AI Studio standard rates for `gemini-3.5-flash-lite` (\$0.30 / 1M input tokens, \$2.50 / 1M output tokens; actual free-tier run billed \$0):
  - Total 12-request run: `(187,881 x 0.30 + 4,407 x 2.50) / 1,000,000 = $0.0674`
  - Average per request (12 requests): `$0.0674 / 12 = $0.0056` (~0.56 cents)
  - Average per valid plan (9 ok plans): `$0.0674 / 9 = $0.0075` (~0.75 cents)

## Credits

Places: OpenStreetMap contributors (https://www.openstreetmap.org/copyright). Images: Wikimedia
Commons (https://commons.wikimedia.org). Weather: Open-Meteo (https://open-meteo.com).

## Contract

`docs/contract/save-plan.md` is the contract of `POST /plans/{planId}/save`.
Tests: `test/save-plan.contract.test.ts`.
