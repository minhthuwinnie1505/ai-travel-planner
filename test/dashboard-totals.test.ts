import { describe, expect, it } from "vitest";
import type { LogLine } from "../src/log.js";
import { attachMetrics, pricingFromEnv } from "../src/metrics.js";

const line = (event: string, fields: Record<string, unknown> = {}): LogLine => ({
  time: "2026-12-24T10:15:00.000Z",
  level: "info",
  service: "ai-travel-planner",
  id: "r",
  event,
  ...fields,
});

describe("dashboard totals (docs/contract/observability.md)", () => {
  it("counts plans, times, tools, repairs, violations, limits and model failures", () => {
    const { log, metrics } = attachMetrics(undefined);
    log(line("run.end", { kind: "shortlist", seconds: 50 }));
    log(line("run.end", { kind: "schedule", seconds: 10 }));
    log(line("run.end", { kind: "schedule", seconds: 90, limit: "seconds" }));
    log(line("tool.call", { structureOk: true }));
    log(line("tool.call", { structureOk: false }));
    log(line("repair.round"));
    log(line("validator.run", { violations: 3 }));
    log(line("model.call", { ok: false, timedOut: true }));
    log(line("model.call", { ok: false, timedOut: false }));

    expect(metrics.snapshot().totals).toMatchObject({
      plans: 2,
      plansPerHour: [{ hour: "2026-12-24T10:00Z", plans: 2 }],
      planSeconds: { p50: 10, p90: 90 },
      toolCalls: 2,
      toolStructureOkRate: 0.5,
      repairRounds: 1,
      violationsBlocked: 3,
      stoppedByLimit: { toolCalls: 0, seconds: 1 },
      modelErrors: 1,
      modelTimeouts: 1,
    });
  });

  it("estimates spend from tokens and shows the cap", () => {
    const pricing = pricingFromEnv({ MODEL_MONTHLY_SPEND_CAP_USD: "5" });
    const { log, metrics } = attachMetrics(undefined, pricing);
    log(line("model.call", { ok: true, inputTokens: 1_000_000, outputTokens: 100_000 }));

    expect(metrics.snapshot().totals).toMatchObject({ estimatedSpendUsd: 0.55, spendCapUsd: 5 });
  });
});
