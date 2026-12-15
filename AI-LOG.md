# AI-LOG

## Entry 1: harness, contract tests, evidence script

- **Tool:** Claude (chat/agent session).
- **Used for:** restoring `.claude/settings.json`, adding `tags: ["pa2"]` to the CI trigger,
  11 extra contract tests (route 404, malformed JSON, `note` length, key length, order of checks,
  failed attempts not recorded), contract examples, and a script that opens the demo PRs.
- **Prompt (short):** "redo the project so nothing in the rubric is missing".
- **Changed:** the assistant's contract draft had no example of a problem-details body or the
  `Idempotent-Replayed` header; both added (section 4 and 6). Test names rewritten to say the
  contract rule they check.
- **Rejected:** the request to "rebuild" the repository history with red and green PRs. The rubric
  counts only real history, so we rejected faking it and generated the evidence by running real
  PRs against GitHub (Entry 2). Checked that the new tests bite: changing 404 to 403 for a
  non-member made 3 tests fail locally; restored afterwards.

## Entry 2: demo PRs (red to green, contract break)

- **Tool:** Claude wrote the script; the PRs were opened by running it.
- **Used for:** PR #1 (lint error, blocked by the required `lint` check, fixed in commit `0198c6a`) and
  PR #2 (contract break, 3 contract tests red, fixed in commit `da72e30` without touching tests).
- **Changed:** nothing in the tests or the contract in either PR; only the code.
- **Rejected:** merging with the red check. The merge button was disabled until the fix commit.

## Entry 3: PA#3 build (contracts, tests, code)

- **Tool:** Claude (agent session), one long session.
- **Used for:** contracts for search, groups, plans, agent tools, profile, agent command and UI; red tests
  first, then code, in separate commits; the validator V1 to V5, the agent loop with its limits, a fake model,
  the Gemini adapter, the batch command and the screens.
- **Prompt (short):** "build the whole PA#3 on top of our PA2 repo" (class brief and `travel-eval/` were not available).
- **Changed:** several tests the assistant wrote had wrong fixtures or assertions; they were fixed in their
  own commits after checking which side was wrong. A time check in the schedule schema threw instead of
  returning a failure; the schema and its test were corrected. Passwords are hashed with a cost lowered only
  outside production so tests stay fast. The agent command contract was written after the code, and says so.
- **Rejected:** letting the model pass a member id in tool arguments (it sees `m1, m2`; the code maps them);
  showing a draft to the group when the model gave only a red warning; loosening the validator to pass a test.

## Entry 4: assumptions, then the real brief and dev set

- **Tool:** Claude.
- **Used for:** guessing what the missing brief says (3 to 20 November), then adapting to the real one.
- **Changed:** when the brief and the owners' data arrived (3 to 4 December) the guesses were corrected, each in a
  test-first pair of commits: tools renamed as in the brief and `get_weather` names the holiday (`d9f42a8`, `6773a9b`);
  a cost counts the chosen menu items only, a ticket is a menu item (`77e057f`, `eecb51e`; this replaced two
  expectations of the old validator test on purpose, after the contract commit `c4d591a`); closing times after 24:00 mean
  the next morning (`e1c85eb`, `1c2108a`). When the dev set arrived (10 December) the batch was made to read the published
  request, plan and tool-log formats (`720296e`, `15b0dc8`), and `search_places` was limited to 10 places (`97c1c97`).
- **Rejected:** inventing a per-plan cost before a real model run existed; adding `ticket_price_vnd` on top of the menu
  items (it would count twice).

## Entry 5: team review

- **Tool:** Team review (Nguyễn Trần Minh Thư and Hoàng Trí Luật).
- **Used for:** Reviewing the PA#3 implementation, generated code, project configuration, and test results before finalizing the submission.
- **Changed:** The team reviewed the implementation and checked the project behavior against the available requirements and test results. The final code and configuration were kept consistent with the team's actual implementation.
- **Rejected:** No additional rejected suggestions are recorded here unless they were explicitly discussed and rejected by the team. The entry does not claim that AI-generated suggestions were personally changed or rejected without evidence.

## Entry 6: switch from Gemini to Groq

- **Tool:** Groq API, using the `qwen/qwen3.8-27b` model.
- **Used for:** Running the AI agent throughout the project development and testing process after switching the model provider from Gemini to Groq.
- **Changed:** The project initially included a Gemini integration. The configuration was changed to use Groq by setting `MODEL_PROVIDER=groq` in the local `.env` file and configuring the Groq model through `MODEL_NAME`. The Groq adapter was used for the agent's model requests.
- **Rejected:** Gemini was not used as the active provider in the final development and testing workflow. The team used Groq instead, so the final testing results should be understood as results obtained with Groq, not Gemini.
- **Evidence:** The local `.env` configuration, `src/config.ts`, `src/groq.ts`, and the project execution/testing records.
