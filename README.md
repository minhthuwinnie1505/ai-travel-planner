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

#### Gemini API configuration (used by CI and the PA#4 marking run)

1. Visit [Google AI Studio](https://aistudio.google.com/apikey).
2. Sign in and create an API key.
3. Copy the API key into your local `.env` file.

Example configuration:

```env
MODEL_PROVIDER=gemini
MODEL_NAME=gemini-3.5-flash-lite
MODEL_API_KEY=your_gemini_api_key
```

Replace `your_gemini_api_key` with your own API key.

#### Groq API configuration (alternative)

The Groq adapter is still supported (`MODEL_PROVIDER=groq`, `MODEL_NAME=qwen/qwen3.8-27b`, key from
[Groq Console](https://console.groq.com/keys)). On the free plan it hit per-minute and daily token limits
in the PA#4 CI run (`.github/workflows/eval.yml`, run 49686313346: 1 of 12 dev requests and 0 of 14 own
requests produced a plan, with HTTP 429 in the log), so CI and the marking run use Gemini.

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

## Secrets and model configuration

- Secrets live only in `.env` (gitignored). `.env.example` lists every variable without values.
- The application supports configurable model providers through `MODEL_PROVIDER`, `MODEL_NAME`, and `MODEL_API_KEY` (`gemini` and `groq`).
- **Initial integration:** The team initially integrated and tested Gemini (`gemini-3.5-flash-lite`). However, the model did not work successfully for the project's requirements, and its usage could incur API costs.
- **Provider migration:** To avoid potential API costs and continue development, the team switched to Groq API, using `qwen/qwen3.8-27b`. Groq became the configured provider for subsequent development and testing.
- Groq diagnostic runs are stored under `runs/test-groq*`. The recorded requests failed to produce valid plans, so these runs are documented as troubleshooting evidence rather than successful evaluation results.
- The archived `runs/dev-1` evaluation was generated during the initial Gemini integration attempt. It is retained as historical evidence and does not represent a successful Groq evaluation.
- Configure your own provider API key before running the application. Provider rate limits and usage quotas may apply.
- Never commit API keys or other secrets.
- PA#2 makes no model calls.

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

```bash
npm run agent -- --data data/shared --requests travel-eval/dev-set/requests.jsonl --out runs/dev-1
node travel-eval/eval.mjs --data data/shared --requests travel-eval/dev-set/requests.jsonl \
  --plans runs/dev-1/plans.jsonl --tools runs/dev-1/tool-log.jsonl --json runs/dev-1/eval.json | tee runs/dev-1/eval-report.txt
```

The provider and model used by this command are determined by the local `.env` configuration. The archived `runs/dev-1` results were generated during the initial Gemini integration attempt; they are not results from the subsequent Groq workflow.

`eval.mjs` needs Node 22 or later. Try one request first: copy its line to a file of its own. Contract:
`docs/contract/agent-command.md`, `docs/contract/trip-tools.md`.

## Dataset

The shared set published by the product owners (their `data/` at commit `50d277c`, checked 2026-11-24), copied unedited into
`data/shared/` (`places.json`, `menu_items.json`, `travel_time_matrix.json`, `README.md`).
Version used: **`atp-2026-11-24-c74c2d85`** (the first 8 hex digits of the SHA-256 of `places.json`;
the code prints it as `dataset.version`). The small sample in `data/sample/` is only for
development (`sample-placeholder-NOT-the-shared-set`).

## Historical evaluation and model cost

The archived evaluation in `runs/dev-1` belongs to the initial Gemini integration attempt, before the team migrated to Groq. It used `gemini-3.5-flash-lite`.

Results from `runs/dev-1/summary.json` (12 dev-set requests):

- 9 successful plans and 3 failed requests.
- Total usage: `187,881` input tokens and `4,407` output tokens.
- Average per request: `15,657` input tokens and `367` output tokens.

The recorded Gemini run was on the Google AI Studio free tier and was billed `$0`. The following is an estimated cost using the standard rates documented for that model at the time, not an amount actually charged:

- Formula: `(input tokens x input price + output tokens x output price) / 1,000,000`.
- Estimated total: `(187,881 x 0.30 + 4,407 x 2.50) / 1,000,000 = $0.0674`.
- Estimated average per request: `$0.0674 / 12 = $0.0056`.
- Estimated average per valid plan: `$0.0674 / 9 = $0.0075`.

The team subsequently migrated to Groq to avoid potential model usage costs. The available Groq diagnostic runs did not produce valid plans, so no successful Groq evaluation or cost-per-valid-plan figure is reported.

## Credits

Places: OpenStreetMap contributors (https://www.openstreetmap.org/copyright). Images: Wikimedia
Commons (https://commons.wikimedia.org). Weather: Open-Meteo (https://open-meteo.com).

## Contract

`docs/contract/save-plan.md` is the contract of `POST /plans/{planId}/save`.
Tests: `test/save-plan.contract.test.ts`.
