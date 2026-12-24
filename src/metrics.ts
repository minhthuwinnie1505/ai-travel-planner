import { logEvent, type LogLine, type LogSink } from "./log.js";

/**
 * In-process SLO tracking over the structured log stream (docs/contract/observability.md). This
 * never reads stdout back: it taps the same `LogLine`s as they are emitted (see `attachMetrics`),
 * so it holds only counts and durations, never prompt text, names or tool arguments — the same
 * rule the log lines themselves follow.
 *
 * See docs/observability/slo.md for the SLO this checks and docs/observability/dashboard.md for how
 * GET /ops/dashboard and GET /ops/alerts are meant to be read.
 */

const RUN_WINDOW = 20;
const MODEL_CALL_WINDOW = 50;

/** docs/observability/slo.md: both must hold over the trailing window once it has enough samples. */
const MIN_SAMPLES_BEFORE_ALERTING = 5;
const SLO_MIN_SUCCESS_RATE = 0.8;
const SLO_MAX_P95_SECONDS = 8;
const SLO_MIN_MODEL_CALL_OK_RATE = 0.7;

interface RunSample {
  id: string;
  at: number;
  seconds: number;
  ok: boolean;
}
interface ModelCallSample {
  at: number;
  ok: boolean;
}

export interface AlertState {
  name: string;
  firing: boolean;
  /** Plain-language reason, with the numbers that tripped it — no user data, only counts. */
  detail: string;
}

export interface DashboardSnapshot {
  runs: { windowSize: number; successRate: number | null; p95Seconds: number | null };
  modelCalls: { windowSize: number; okRate: number | null };
  alerts: AlertState[];
}

export class Metrics {
  private runs: RunSample[] = [];
  private modelCalls: ModelCallSample[] = [];
  private firing = new Map<string, boolean>();

  constructor(private readonly alertSink: LogSink | undefined) {}

  /** Pass this as one of the sinks `logEvent` fans out to (see `attachMetrics`). */
  readonly record = (line: LogLine): void => {
    if (line.event === "run.end") {
      const ok = Number(line.violations ?? 0) === 0;
      this.runs.push({ id: line.id, at: Date.now(), seconds: Number(line.seconds ?? 0), ok });
      if (this.runs.length > RUN_WINDOW) this.runs.shift();
      this.evaluate();
    } else if (line.event === "model.call") {
      this.modelCalls.push({ at: Date.now(), ok: line.ok === true });
      if (this.modelCalls.length > MODEL_CALL_WINDOW) this.modelCalls.shift();
      this.evaluate();
    }
  };

  private rate(xs: boolean[]): number | null {
    return xs.length ? xs.filter(Boolean).length / xs.length : null;
  }

  private p95(xs: number[]): number | null {
    if (!xs.length) return null;
    const sorted = [...xs].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(0.95 * (sorted.length - 1)))] ?? null;
  }

  snapshot(): DashboardSnapshot {
    const successRate = this.rate(this.runs.map((r) => r.ok));
    const p95Seconds = this.p95(this.runs.map((r) => r.seconds));
    const okRate = this.rate(this.modelCalls.map((c) => c.ok));
    return {
      runs: { windowSize: this.runs.length, successRate, p95Seconds },
      modelCalls: { windowSize: this.modelCalls.length, okRate },
      alerts: this.alertStates(successRate, p95Seconds, okRate),
    };
  }

  private alertStates(
    successRate: number | null,
    p95Seconds: number | null,
    modelCallOkRate: number | null,
  ): AlertState[] {
    const states: AlertState[] = [];
    if (this.runs.length >= MIN_SAMPLES_BEFORE_ALERTING && successRate !== null) {
      states.push({
        name: "run-success-rate-low",
        firing: successRate < SLO_MIN_SUCCESS_RATE,
        detail: `${this.runs.length} runs in window, ${Math.round(successRate * 100)}% ended with no unresolved violation (SLO: >= ${SLO_MIN_SUCCESS_RATE * 100}%).`,
      });
    }
    if (this.runs.length >= MIN_SAMPLES_BEFORE_ALERTING && p95Seconds !== null) {
      states.push({
        name: "run-latency-high",
        firing: p95Seconds > SLO_MAX_P95_SECONDS,
        detail: `p95 run time ${p95Seconds}s over ${this.runs.length} runs (SLO: <= ${SLO_MAX_P95_SECONDS}s).`,
      });
    }
    if (this.modelCalls.length >= MIN_SAMPLES_BEFORE_ALERTING && modelCallOkRate !== null) {
      states.push({
        name: "model-call-failure-rate-high",
        firing: modelCallOkRate < SLO_MIN_MODEL_CALL_OK_RATE,
        detail: `${this.modelCalls.length} model calls in window, ${Math.round(modelCallOkRate * 100)}% ok (SLO: >= ${SLO_MIN_MODEL_CALL_OK_RATE * 100}%).`,
      });
    }
    return states;
  }

  /** Logs `alert.fired` / `alert.resolved` only on the transition, so a steady outage logs once. */
  private evaluate(): void {
    const { alerts } = this.snapshot();
    for (const a of alerts) {
      const was = this.firing.get(a.name) ?? false;
      if (a.firing !== was) {
        logEvent(
          this.alertSink,
          "ops",
          a.firing ? "alert.fired" : "alert.resolved",
          { alert: a.name, detail: a.detail },
          a.firing ? "error" : "info",
        );
      }
      this.firing.set(a.name, a.firing);
    }
  }
}

/** Fans a Deps.log sink out to both the original sink and a fresh Metrics instance. */
export function attachMetrics(base: LogSink | undefined): { log: LogSink; metrics: Metrics } {
  const metrics = new Metrics(base);
  const log: LogSink = (line) => {
    base?.(line);
    metrics.record(line);
  };
  return { log, metrics };
}
