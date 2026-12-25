# Owners

**Team (23KTPM1):** Nguyễn Trần Minh Thư (22127403), Hoàng Trí Luật (22127253)

"Owner" is the member who is responsible for a part and answers for it. Much of the code was written
with AI assistants; `AI-LOG.md` records which tool was used for what. Commits authored as "Claude"
therefore do not show by themselves which member owns them.

## The eleven features

| Feature                           | Thư                                                             | Luật                                                                                                |
| --------------------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| F1 Places: search and detail      | `src/search.ts`, `src/data.ts`, `src/placesApi.ts`, shared data |                                                                                                     |
| F2 Accounts, profile, your places | `src/auth.ts`, `src/profile.ts`, `src/visits.ts`                |                                                                                                     |
| F3 Groups and caps                | `src/groups.ts`                                                 |                                                                                                     |
| F4 Agent through the seven tools  | shortlist and schedule tasks (`src/tasks.ts`)                   | agent loop and limits (`src/agent.ts`), tools (`src/tools.ts`, `src/tripTools.ts`), `src/gemini.ts` |
| F5 Two confirmations and Save     | `src/plans.ts`, `src/savePlan.ts`                               |                                                                                                     |
| F6 Validator in the backend       |                                                                 | `src/validator.ts`                                                                                  |
| F7 Manual mode                    | manual plan endpoint and screen                                 | place autocomplete                                                                                  |
| F8 Editing together               | co-editors and `409 edit-conflict`                              |                                                                                                     |
| F9 Reports, logs, traces          | problem reports (`src/reports.ts`)                              | `src/log.ts`, `src/metrics.ts`, `/ops/*`, SLO and alerts                                            |
| F10 Posts and companions          | posts and admin approval (`src/posts.ts`)                       | business role, companions (`src/companions.ts`)                                                     |
| F11 Agent command and eval gate   |                                                                 | `src/cli.ts`, `.github/workflows/eval.yml`, own eval requests                                       |

## Other work

| Owner | Part                                                                                                  |
| ----- | ----------------------------------------------------------------------------------------------------- |
| Thư   | PA#2 harness and contract demo, web screens (`public/`), dataset integration, Groq provider (PA#3)    |
| Luật  | cost and travel time, security hardening, PA#4 report, red-team report, post-mortem, manual vs. agent |

## Built beyond the brief

| What                                                                                                                                        | Owner | Test                  |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ----- | --------------------- |
| Overlapping agent stops are moved later before validation; unpinned stops that no longer fit are dropped (`retimeStops`, `src/schedule.ts`) | Thư   | `test/retime.test.ts` |
| Place autocomplete that works without Vietnamese accents (`public/app.js`)                                                                  | Luật  | `test/ui.test.ts`     |
