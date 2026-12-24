# Self-assessment: PA#5

Claims are what the repository, the CI runs, and the live deployment show at the commit tagged `pa5`.
Where a claim depends on something still to be done, it says so. The total is the number in the zip
file name.

| #   | Criterion                            | Max | Claimed | Evidence / what is missing                                                                                                                                                                                                                                                                                                                                            |
| --- | ------------------------------------ | --- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Deploy, public URL, roll back        | 10  | 7       | `GET /version` reports the deployed commit; Render deploys from `main`; rollback and configuration locations are documented (`PA5.md` §1); `SEED_ADMIN_IDS` is set. Missing: no business account type, and no rollback has been exercised.                                                                                                                            |
| 2   | Scope: 10 product features           | 25  | 19      | Place detail, interests, visits/check-in/review, groups, weather/holiday, manual mode, concurrent editing, report-a-stop with its list, and posts are built (`PA5.md` §2). Missing: travel companions. No product-owner cut covers it.                                                                                                                                |
| 3   | Observability: dashboard, SLO, alert | 20  | 4       | Structured log lines with a run id, per tool call and repair round; `/ops/dashboard` with plan counts and times, tool structure, repairs, violations, limit stops, model errors and estimated spend (`test/dashboard-totals.test.ts`); SLO and alerts (`test/metrics.test.ts`). Missing: no read-only log access for markers, and no alert has fired on real traffic. |
| 4   | Agent vs. manual comparison          | 15  | 2       | Protocol, ten requests and an agent script are written (`docs/manual-vs-agent.md`, `scripts/manual-vs-agent/`). No run has been performed.                                                                                                                                                                                                                            |
| 5   | Post-mortem                          | 20  | 16      | Real incident from PA#4 with commit and CI run evidence (`docs/postmortem/`). Weaker points: some timeline entries have a date but no time, two follow-ups are still open, and it was a CI incident, not a production one.                                                                                                                                            |
| 6   | `AI-LOG.md`                          | 10  | 7       | PA#5 entries with Changed/Rejected items (`AI-LOG.md`, entries 12–14). Missing: cost per plan is an estimate from CI, not a measurement from production metrics.                                                                                                                                                                                                      |
|     | **Total**                            | 100 | **55**  |                                                                                                                                                                                                                                                                                                                                                                       |

## What we did not manage

- **Travel companions** (scope item 10): not started at all. If anything in this PA had to be cut for
  time, this is what we would nominate — it needs new matching logic on top of everything else here,
  and we would rather say so than ship something shallow under that name.
- **The agent-vs-manual timed runs**: the harness and protocol exist, but have not been executed, so
  criterion 4's actual comparison numbers are missing from this submission. This needs the real model
  (agent side) and a person at a keyboard (manual side), neither of which the environment that prepared
  most of this PA had.
- **Walkthrough recording**: not yet made.
- **A rollback actually exercised** on the live deployment, as opposed to just documented.
- **A real alert firing from production traffic**, as opposed to only from `test/metrics.test.ts`'s
  synthetic data — we have not seen the live deployment breach its own SLO yet.
