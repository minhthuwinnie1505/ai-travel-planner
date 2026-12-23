import { describe, expect, it } from "vitest";
import type { LogLine } from "../src/log.js";
import { attachMetrics } from "../src/metrics.js";

/** A run.end line with the given outcome; everything else is filler the tracker ignores. */
const runEnd = (ok: boolean, seconds = 1): Partial<LogLine> => ({
  event: "run.end",
  id: "r",
  violations: ok ? 0 : 3,
  seconds,
});
const modelCall = (ok: boolean): Partial<LogLine> => ({ event: "model.call", id: "r", ok });

const asLine = (partial: Partial<LogLine>): LogLine => ({
  time: new Date().toISOString(),
  level: "info",
  service: "ai-travel-planner",
  id: "r",
  event: "noop",
  ...partial,
});

describe("observability SLO and alerts (docs/observability/slo.md)", () => {
  it("fires no alert below the minimum sample count, even with every run failing", () => {
    const lines: LogLine[] = [];
    const { log, metrics } = attachMetrics((l) => lines.push(l));
    for (let i = 0; i < 4; i++) log(asLine(runEnd(false)));

    expect(metrics.snapshot().alerts.every((a) => !a.firing)).toBe(true);
    expect(lines.some((l) => l.event === "alert.fired")).toBe(false);
  });

  it("fires run-success-rate-low once the window breaches 80%, and logs it once (not per run)", () => {
    const lines: LogLine[] = [];
    const { log, metrics } = attachMetrics((l) => lines.push(l));
    for (let i = 0; i < 10; i++) log(asLine(runEnd(i < 2))); // 20% success, well under 80%

    const fired = lines.filter(
      (l) => l.event === "alert.fired" && l.alert === "run-success-rate-low",
    );
    expect(fired).toHaveLength(1);
    expect(fired[0]?.level).toBe("error");
    expect(metrics.snapshot().alerts.find((a) => a.name === "run-success-rate-low")?.firing).toBe(
      true,
    );

    // One more failing run while it's already firing: still just the one alert.fired line.
    log(asLine(runEnd(false)));
    expect(
      lines.filter((l) => l.event === "alert.fired" && l.alert === "run-success-rate-low"),
    ).toHaveLength(1);
  });

  it("resolves the alert and logs alert.resolved once the window recovers", () => {
    const lines: LogLine[] = [];
    const { log, metrics } = attachMetrics((l) => lines.push(l));
    for (let i = 0; i < 10; i++) log(asLine(runEnd(false)));
    expect(lines.some((l) => l.event === "alert.fired")).toBe(true);

    for (let i = 0; i < 20; i++) log(asLine(runEnd(true))); // flushes the 10 failures out of the window
    const resolved = lines.filter(
      (l) => l.event === "alert.resolved" && l.alert === "run-success-rate-low",
    );
    expect(resolved).toHaveLength(1);
    expect(resolved[0]?.level).toBe("info");
    expect(metrics.snapshot().alerts.find((a) => a.name === "run-success-rate-low")?.firing).toBe(
      false,
    );
  });

  it("fires run-latency-high on a high p95, independently of the success-rate alert", () => {
    const { log, metrics } = attachMetrics(undefined);
    for (let i = 0; i < 6; i++) log(asLine(runEnd(true, 20)));

    const alerts = metrics.snapshot().alerts;
    expect(alerts.find((a) => a.name === "run-latency-high")?.firing).toBe(true);
    expect(alerts.find((a) => a.name === "run-success-rate-low")?.firing).toBe(false);
  });

  it("fires model-call-failure-rate-high from model.call lines alone", () => {
    const { log, metrics } = attachMetrics(undefined);
    for (let i = 0; i < 10; i++) log(asLine(modelCall(i < 2))); // 20% ok, under the 70% SLO

    expect(
      metrics.snapshot().alerts.find((a) => a.name === "model-call-failure-rate-high")?.firing,
    ).toBe(true);
  });

  it("still calls the original sink for every line (metrics never swallows a log line)", () => {
    const lines: LogLine[] = [];
    const { log } = attachMetrics((l) => lines.push(l));
    log(asLine(runEnd(true)));
    log(asLine({ event: "run.start" }));
    expect(lines.map((l) => l.event)).toEqual(["run.end", "run.start"]);
  });
});
