# PA#3: AI Travel Planner

Team: Nguyễn Trần Minh Thư (22127403), Hoàng Trí Luật (22127253)

Items marked **TO DO** need a person (a deployment, a real model run, a video); they were not done here.

| Evidence                         | Where                                                                                            |
| -------------------------------- | ------------------------------------------------------------------------------------------------ |
| Repository, tag `pa3`            | **TO DO** link after pushing the branch and tagging                                              |
| Deployment URL                   | `https://ai-travel-planner-80ym.onrender.com`                                                    |
| 4 test accounts                  | `u1`, `u2`, `u3`, `u4` (configured in `SEED_USERS` on Render; passwords never in git)            |
| Dataset version                  | README "Dataset"                                                                                 |
| Agent command                    | `npm run agent -- --data <dir> --requests <file> --out <dir>` (`docs/contract/agent-command.md`) |
| Committed real run + eval report | `runs/dev-1/` (`plans.jsonl`, `tool-log.jsonl`, `summary.json`, `eval.json`, `eval-report.txt`)  |
| Video (5 min max)                | **TO DO**                                                                                        |

## Criteria and where the work is

| #   | Criterion                | Evidence                                                                                                                                                  |
| --- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Search, groups, deployed | `src/search.ts`, `src/groups.ts`, `public/`; `test/search.test.ts`, `groups.test.ts`, `ui.test.ts`; live at `https://ai-travel-planner-80ym.onrender.com` |
| 2   | Agent, 7 tools, limits   | `src/agent.ts`, `src/tools.ts`, `src/tasks.ts`; README "The agent" & "Cost of one plan" (`gemini-3.5-flash-lite`)                                         |
| 3   | Two confirmations        | `src/plans.ts`, `src/savePlan.ts`; `test/confirmations.test.ts`, `confirm-failures.test.ts`                                                               |
| 4   | Validator V1 to V5       | `src/validator.ts`; `test/validator.test.ts` (26), `save-validator.test.ts`                                                                               |
| 5   | Agent command, eval      | `src/cli.ts`, `test/trip-batch.test.ts`; `runs/dev-1/` (`9/12` plans ok, `0` violations on all 9 plans)                                                   |
| 6   | Tests first              | `git log`: each `test:` commit precedes its `feat:` commit, red then green                                                                                |
| 7   | AI-LOG                   | `AI-LOG.md` entries 3 to 5                                                                                                                                |

## Data

Shared set, version `atp-2026-11-24-c74c2d85`, in `data/shared/`, unedited: the product owners' `data/` at commit `50d277c` (9 December 2026), plus the dev set's `weather.json` copied in as `travel-eval/dev-set/README.md` says (README "Dataset").
The cost of a stop is the menu items chosen: a ticket is a menu item in this set, so `ticket_price_vnd`
is never added (it would count twice). Travel time is `minutes[from][to]` of the published matrix.
Closing times after 24:00 mean the next morning.

## The batch run and its eval

`npm run agent -- --data data/shared --requests travel-eval/dev-set/requests.jsonl --out runs/dev-1`, then
`eval.mjs` on the output (README "Batch run"). One agent run per request, so the 12 tool calls, 2 repair
rounds and 90 seconds are counted for the whole plan, as `eval.mjs` counts them. A batch has no human, so it
does not stop at the shortlist confirmation; the web app keeps both confirmations.

Choices where the brief and `eval.mjs` leave room (`docs/contract/trip-tools.md`):

- A member's limit is the lowest cap in the group (`--cap-reading lowest`, the eval's default).
- `NO_ITEM` is asked of every member at every stop, which is stricter than the eval; a plan that keeps it
  passes both.
- `get_profile` takes a `member` as the eval requires, but only answers for a member of the request being
  planned. The model never names a user or a group.
- The rain rule applies only on dates inside `asOf` to `asOf` + 6, as in the eval.
- The real dev-set run is recorded in `runs/dev-1/` (`9/12` plans ok with `0` violations, `3` failed `invalid_output` on `d07`–`d09`; paced per request to stay within Gemini free-tier 15 RPM).
