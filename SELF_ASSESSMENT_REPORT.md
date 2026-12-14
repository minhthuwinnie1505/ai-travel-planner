# Self-assessment: PA#3

Claims are what the repository shows today. Items needing a deployment, a real run or a video are not claimed.

| #   | Criterion                        | Max | Claimed | Evidence / what is missing                                                                                                                                                   |
| --- | -------------------------------- | --- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Search + groups, deployed        | 20  | TO FILL | Code and tests exist (`src/search.ts`, `src/groups.ts`, `public/`). Deployed live at `https://ai-travel-planner-80ym.onrender.com` with 4 `SEED_USERS` accounts (`u1`–`u4`). |
| 2   | Agent, 7 tools, limits           | 25  | TO FILL | Seven tools (`docs/contract/trip-tools.md`), limits in code, 314 tests + real Gemini run (`runs/dev-1`, cost in README).                                                     |
| 3   | Two confirmations                | 15  | TO FILL | `test/confirmations.test.ts`; nothing reaches the group without Save.                                                                                                        |
| 4   | Validator V1 to V5               | 20  | TO FILL | 26 validator tests, Save-time tests, plus `test/trip-batch.test.ts` verified against `travel-eval/eval.mjs`.                                                                 |
| 5   | Agent command + first eval       | 10  | TO FILL | `npm run agent` + `runs/dev-1/` + `eval.mjs` report (`9/12` plans ok with `0` violations; `3` `MISSING_PLAN` on `d07`–`d09`).                                                |
| 6   | Tests first, one part per commit | 5   | TO FILL | Red `test:` commits before `feat:` commits in `git log`. One exception: the agent-command contract was written after the code.                                               |
| 7   | AI-LOG.md                        | 5   | TO FILL | Entries 1 to 4 complete; the team-review entry (Entry 5) is still empty.                                                                                                     |

## What we did not manage

- No video.
- In `runs/dev-1` (`gemini-3.5-flash-lite`), 3 of 12 requests (`d07`, `d08`, `d09`) failed with `invalid_output` after 2 repair rounds (`eval.mjs` reports `MISSING_PLAN x3`).
- `AI-LOG.md` Entry 5 (team review) and `Claimed` scores above are still to be filled by the team.
- No rate limiting on sign-in.
