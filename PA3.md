# PA#3: AI Travel Planner

**Team:** Nguyễn Trần Minh Thư (22127403), Hoàng Trí Luật (22127253)
**Class:** 23KTPM1

| Evidence                           | Where                                                                                                                          |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Repository, tag `pa3`              | https://github.com/minhthuwinnie1505/ai-travel-planner (tag: https://github.com/minhthuwinnie1505/ai-travel-planner/tree/pa3)  |
| Deployment                         | https://ai-travel-planner-80ym.onrender.com (Render free plan; the first request after an idle period may take about a minute) |
| Test accounts                      | One group of four accounts; see [Test accounts](#test-accounts) below                                                          |
| Dataset version                    | `atp-2026-11-24-c74c2d85` (see README, "Dataset")                                                                              |
| Agent command                      | `npm run agent -- --data <dir> --requests <file> --out <dir>` (`docs/contract/agent-command.md`)                               |
| Committed batch run and evaluation | `runs/dev-1/`: `plans.jsonl`, `tool-log.jsonl`, `summary.json`, `eval.json`, and `eval-report.txt`                             |
| Screen recording (4 min 22 s)      | https://youtu.be/KVz1o4sDdSs                                                                                                   |

## Test accounts

These four demo accounts belong to one test group. They contain no real user data. The accounts are public in this repository, so their permissions and spending caps are deliberately limited.

| Account | Password         | Role in the check                                        |
| ------- | ---------------- | -------------------------------------------------------- |
| `u1`    | `TripPlan2026!1` | Creates the group, requests an AI plan, and saves it     |
| `u2`    | `TripPlan2026!2` | Second member; checks that drafts are hidden before Save |
| `u3`    | `TripPlan2026!3` | Group member                                             |
| `u4`    | `TripPlan2026!4` | Group member                                             |

Group and plan data are kept in server memory. If the service restarts, the group and its plans are lost. In that case, sign in as `u1` and create the group again (step 1 below); the other accounts can join using the new invite link or code. The accounts themselves are seeded through `SEED_USERS`.

## How to check, step by step

### Criterion 1: Search and groups

Use the **"Tìm kiếm"** and **"Nhóm"** tabs.

1. Sign in as `u1`. In "Tìm kiếm", try filtering by place type, district (for example, `Quận 1`), price level (1 to 4), weekday, and visiting time.
   - The weekday and time filters work together. A place is included only if one of its opening periods on that weekday contains the selected time. This also accounts for midday closing breaks.
   - Select "Chi tiết" to view a place and its menu.
   - Places without opening hours, ticket prices, or menus are not offered to the agent.
2. Open "Nhóm". Create a group with a total spending limit and copy the invite link. Open the link as `u2`, `u3`, and `u4`, or join using the invite code. Each member sets their own spending cap.
3. To check cap ownership, send `PUT /groups/{id}/members/{other}/cap` using another member's token. The request must return `403 cap-not-yours`, including when the requester is the group owner.
4. The footer credits OpenStreetMap, Wikimedia Commons, and Open-Meteo.

### Criterion 2: AI agent, tools, and limits

Use the **"Lập kế hoạch"** tab and the agent execution records.

1. As `u1`, select a date, optionally enter interests, and request an AI plan.
2. Check that the agent works with the project's tool contracts in `src/tools.ts` and `src/tripTools.ts`, and that its task instructions are defined in `src/tasks.ts`.
3. The agent limits are defined in `DEFAULT_LIMITS` in `src/agent.ts`: at most 2 repair rounds, 12 tool calls, and 90 seconds.
4. The agent should not be allowed to choose arbitrary users or groups through model-supplied IDs. In the web application, user and group context comes from the authenticated session.
5. See the README sections "The agent" and "Cost of one plan" for the provider configuration and model-related discussion.

**Provider history:** Gemini was initially integrated and tested, but it did not work successfully for the project's requirements. The team switched to Groq to continue development and avoid potential Gemini API charges. The subsequent development and diagnostic workflow used Groq with `qwen/qwen3.8-27b`. The committed `runs/dev-1` artifact is an earlier batch run whose metadata identifies `gemini-3.5-flash-lite`; it must not be interpreted as a successful Gemini workflow or as a Groq evaluation.

**Update after PA#3:** the team returned to Gemini in PA#4, and Gemini is the provider the project uses now. The Groq notes in this document describe the PA#3 period only.

### Criterion 3: The two confirmations

Use the **"Lập kế hoạch"** tab.

1. As `u1`, select a date and optionally enter interests. Press "Yêu cầu AI lập kế hoạch". The agent proposes a shortlist.
2. Mark places as "Giữ lại" (pin) or "Loại bỏ" (remove), then press the confirmation button. This is the first confirmation.
3. Before the final Save, sign in as `u2` and check:
   - `GET /proposals/{id}` returns `404`.
   - `GET /plans/{id}` returns `404`.
   - `GET /groups/{id}/plans` does not list the draft.
   - The screen does not show the unshared draft.
4. Return to `u1`. Review the schedule and per-person spending. Change times or menu items if needed, then press "Lưu và chia sẻ".
5. Pressing Save twice must not create duplicate schedules. The operation uses `Idempotency-Key`; saving an already-saved plan returns the same result. After saving, `u2` can see the shared plan.

### Criterion 4: Validator at Save

Endpoint: `POST /plans/{id}/save'
Header: `Idempotency-Key`Body:`{"confirmed":true}`

1. After the first confirmation, modify the draft using `PUT /plans/{id}/stops` to break a constraint. Examples include:
   - A place is closed.
   - A member exceeds the lowest spending cap in the group.
   - The gap between stops is shorter than the required motorbike travel time.
   - The plan contains an invented place or menu item.
2. Save the modified draft. The expected response is `422 plan-violates-constraints`, with the response body identifying the violated rule. Relevant codes include `NOT_FOUND`, `CLOSED`, `TRAVEL`, `OVER_MEMBER_CAP`, `OVER_GROUP_TOTAL`, and `RAIN`. See `src/validator.ts`.
3. The rain rule uses the live Open-Meteo forecast on the deployment. It can be observed only when an hour within the next seven days has a rain probability above 60%. `test/validator.test.ts` tests this rule using a fixed weather file.

### Criterion 5: Agent command and evaluation

The command-line agent can process a batch of requests using the published dev-set format:

```cmd
npm run agent -- --data data/shared --requests travel-eval/dev-set/requests.jsonl --out runs/dev-1
```

The evaluation command used for the committed run was:

```cmd
node travel-eval/eval.mjs --data data/shared --requests travel-eval/dev-set/requests.jsonl --plans runs/dev-1/plans.jsonl --tools runs/dev-1/tool-log.jsonl
```

The committed `runs/dev-1` batch is an archived preliminary run from the initial Gemini integration attempt. Its `summary.json` records the model metadata as `gemini-3.5-flash-lite`. It predates the subsequent Groq-based development and testing workflow. It is not evidence that Gemini worked successfully for the project, and it is not a Groq evaluation result.

The batch command runs one agent execution per request. The CLI batch does not include a human confirmation step; the web application retains both confirmations. For this committed run, weather was read from `data/shared/weather.json` using `WEATHER_SOURCE=file`, rather than from the live forecast.

#### Committed evaluation result

The following figures are from `runs/dev-1/eval-report.txt` and `runs/dev-1/summary.json`.

| Evaluation measure                           | Result                  |
| -------------------------------------------- | ----------------------- |
| Requests                                     | 12                      |
| Plans read                                   | 9                       |
| Requests with `MISSING_PLAN`                 | 3 (`d07`, `d08`, `d09`) |
| Plans over a member cap or group total       | 0                       |
| Existing plans with any constraint violation | 0                       |
| Tool calls with correct structure            | 93.1% (54 of 58)        |
| Time per plan, p90 / slowest                 | 13.43 s / 13.43 s       |
| Maximum tool calls in one plan               | 11                      |
| Overall evaluation                           | **FAIL**                |

The evaluation result is reported as `FAIL`. Three requests (`d07` to `d09`) did not produce a readable plan. The model did not return an answer in the required shape within the two repair rounds; the run records `invalid_output` in `runs/dev-1/details.jsonl`. No plan was invented for those requests.

The nine plans that were produced and read had zero constraint violations. This does not change the overall `FAIL` result, because the three missing plans remain evaluation failures. The team did not establish the cause of those failures.

Groq diagnostic artifacts are stored separately under `runs/test-groq*`. They are troubleshooting records, not successful evaluation results. The one-request diagnostic summaries did not produce valid plans, so they must not be presented as a passing Groq evaluation.

### Criterion 6: Test-first development

The repository history provides evidence of test-first work. Inspect `git log` for the red test commits followed by implementation commits, particularly the work on 20 November.

There are documented exceptions and mixed commits:

- Some commits combine multiple areas of work, including `f3f8758` (search and groups) and `8ecdbb0` (proposals, confirmations, and validator at Save).
- Later commits, including `bac370a`, `9f070ad`, and `d89ad9b`, change code and tests together.

These exceptions are disclosed below rather than being presented as a perfectly separated test-first history.

### Criterion 7: AI-LOG

See `AI-LOG.md` for the development history, AI assistance, team review, changes, rejected suggestions, and the provider switch from Gemini to Groq.

## Criteria and where the work is

| #   | Criterion                      | Evidence                                                                                                                                                                                                             |
| --- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Search, groups, and deployment | `src/search.ts`, `src/placesApi.ts`, `src/groups.ts`, `public/`; `test/search.test.ts`, `places.api.test.ts`, `groups.test.ts`, `ui.test.ts`                                                                         |
| 2   | Agent, seven tools, and limits | `src/agent.ts` (`DEFAULT_LIMITS`: 2 / 12 / 90 s), `src/tools.ts`, `src/tripTools.ts`, `src/tasks.ts`; `test/agent.test.ts`, `tools.test.ts`; README sections "The agent" and "Cost of one plan"; `AI-LOG.md` Entry 6 |
| 3   | Two confirmations              | `src/plans.ts`, `src/savePlan.ts`; `test/confirmations.test.ts`, `confirm-failures.test.ts`                                                                                                                          |
| 4   | Validator V1 to V5             | `src/validator.ts`, `src/trip.ts`; `test/validator.test.ts` (26 tests), `save-validator.test.ts`, `trip.test.ts`                                                                                                     |
| 5   | Agent command and evaluation   | `src/cli.ts`, `test/batch.test.ts`, `test/trip-batch.test.ts`; `runs/dev-1/`                                                                                                                                         |
| 6   | Tests first                    | `git log`; red test commits followed by implementation commits on 20 November, with the exceptions described above                                                                                                   |
| 7   | AI-LOG                         | `AI-LOG.md`                                                                                                                                                                                                          |

## Dataset

The shared dataset version is `atp-2026-11-24-c74c2d85`, stored in `data/shared/`.

It is based on the product owners' `data/` at commit `50d277c` (9 December 2026), with the dev set's `weather.json` copied in as instructed by `travel-eval/dev-set/README.md` (see README, "Dataset").

The team did not edit the published shared data or evaluation files. According to the repository history, `travel-eval/eval.mjs`, `travel-eval/dev-set/`, and `data/shared/` have one commit, `0f2a28d`, with no later changes.

Dataset and rule interpretations:

- The cost of a stop is the sum of the selected menu items. A ticket is represented as a menu item in this dataset, so `ticket_price_vnd` is not added separately; doing so would double-count the ticket.
- Travel time is read from `minutes[from][to]` in the published travel-time matrix.
- Closing times after 24:00 are interpreted as times on the following morning.

## What is weak

The following limitations and exceptions are disclosed so that the submitted evidence is not overstated.

- **The committed batch run does not use exactly the code at the tag.** `runs/dev-1` was committed on 13 December. Afterwards, commit `d89ad9b` ("fix: resolve ESLint errors and format code") also added `projectMessagesForModel` to `src/agent.ts`, changing the messages sent to the model. Therefore, the committed run was not generated from exactly the code at the tag.
- **Not every test-first change is isolated into a separate commit.** The commits on 20 November generally put tests before implementation, but some commits combine areas of work: `f3f8758` covers search and groups, while `8ecdbb0` covers proposals, confirmations, and the validator at Save. Later commits (`bac370a`, `9f070ad`, and `d89ad9b`) change code and tests together.
- **Data is stored in memory.** A service restart clears groups and plans. The demo accounts remain seeded, but users must create a new group after a restart.
- **The recording shows a model connection warning.** During the shortlist step, the recording shows the red "model could not be reached" warning and the shortlist comes from the fallback. The schedule step still ran and Save worked.
- **There is no sign-in rate limit.**
- **The committed evaluation did not pass.** The archived `runs/dev-1` evaluation reports three `MISSING_PLAN` failures. The nine plans that were read had no constraint violations, but the overall evaluation remains `FAIL`.
- **The later Groq diagnostic runs did not establish a passing evaluation.** They are retained as troubleshooting evidence and are not represented as successful batch results.

These limitations are reported as they are; they are not hidden by relabelling failed runs or by treating diagnostic attempts as successful evaluations.
