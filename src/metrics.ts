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
const PLAN_TIME_WINDOW = 500;
const HOURS_KEPT = 48;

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

/** USD per million tokens, and the monthly cap the estimate is compared with. */
export interface Pricing {
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
  monthlyCapUsd: number | null;
}

/** List prices of gemini-3.5-flash-lite (README.md). Override for another model. */
export function pricingFromEnv(env: Record<string, string | undefined>): Pricing {
  const num = (raw: string | undefined): number | null => {
    const n = Number(raw);
    return raw && Number.isFinite(n) && n >= 0 ? n : null;
  };
  return {
    inputUsdPerMTok: num(env.MODEL_PRICE_INPUT_USD_PER_MTOK) ?? 0.3,
    outputUsdPerMTok: num(env.MODEL_PRICE_OUTPUT_USD_PER_MTOK) ?? 2.5,
    monthlyCapUsd: num(env.MODEL_MONTHLY_SPEND_CAP_USD),
  };
}

/** Counts since this process started. */
export interface Totals {
  since: string;
  plans: number;
  plansPerHour: { hour: string; plans: number }[];
  planSeconds: { p50: number | null; p90: number | null };
  toolCalls: number;
  toolStructureOkRate: number | null;
  repairRounds: number;
  violationsBlocked: number;
  stoppedByLimit: { toolCalls: number; seconds: number };
  modelErrors: number;
  modelTimeouts: number;
  inputTokens: number;
  outputTokens: number;
  estimatedSpendUsd: number;
  spendCapUsd: number | null;
}

export interface DashboardSnapshot {
  totals: Totals;
  runs: { windowSize: number; successRate: number | null; p95Seconds: number | null };
  modelCalls: { windowSize: number; okRate: number | null };
  alerts: AlertState[];
}

export class Metrics {
  private runs: RunSample[] = [];
  private modelCalls: ModelCallSample[] = [];
  private firing = new Map<string, boolean>();

  private readonly since = new Date().toISOString();
  private readonly perHour = new Map<string, number>();
  private readonly planTimes: number[] = [];
  private readonly count = {
    plans: 0,
    toolCalls: 0,
    toolStructureOk: 0,
    repairRounds: 0,
    violationsBlocked: 0,
    stoppedByToolCalls: 0,
    stoppedBySeconds: 0,
    modelErrors: 0,
    modelTimeouts: 0,
    inputTokens: 0,
    outputTokens: 0,
  };

  constructor(
    private readonly alertSink: LogSink | undefined,
    private readonly pricing: Pricing = pricingFromEnv({}),
  ) {}

  private total(line: LogLine): void {
    const c = this.count;
    if (line.event === "run.end") {
      if (line.limit === "tool_calls") c.stoppedByToolCalls++;
      if (line.limit === "seconds") c.stoppedBySeconds++;
      if (line.kind !== "schedule") return;
      c.plans++;
      this.planTimes.push(Number(line.seconds ?? 0));
      if (this.planTimes.length > PLAN_TIME_WINDOW) this.planTimes.shift();
      const hour = `${line.time.slice(0, 13)}:00Z`;
      this.perHour.set(hour, (this.perHour.get(hour) ?? 0) + 1);
      const oldest = this.perHour.keys().next().value;
      if (this.perHour.size > HOURS_KEPT && oldest !== undefined) this.perHour.delete(oldest);
    } else if (line.event === "model.call") {
      if (line.ok !== true) {
        if (line.timedOut === true) c.modelTimeouts++;
        else c.modelErrors++;
      }
      c.inputTokens += Number(line.inputTokens ?? 0);
      c.outputTokens += Number(line.outputTokens ?? 0);
    } else if (line.event === "tool.call") {
      c.toolCalls++;
      if (line.structureOk === true) c.toolStructureOk++;
    } else if (line.event === "repair.round") {
      c.repairRounds++;
    } else if (line.event === "validator.run") {
      c.violationsBlocked += Number(line.violations ?? 0);
    }
  }

  private totals(): Totals {
    const c = this.count;
    const sorted = [...this.planTimes].sort((a, b) => a - b);
    const at = (q: number) => sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)] ?? null;
    const spend =
      (c.inputTokens * this.pricing.inputUsdPerMTok +
        c.outputTokens * this.pricing.outputUsdPerMTok) /
      1_000_000;
    return {
      since: this.since,
      plans: c.plans,
      plansPerHour: [...this.perHour].map(([hour, plans]) => ({ hour, plans })),
      planSeconds: { p50: at(0.5), p90: at(0.9) },
      toolCalls: c.toolCalls,
      toolStructureOkRate: c.toolCalls ? c.toolStructureOk / c.toolCalls : null,
      repairRounds: c.repairRounds,
      violationsBlocked: c.violationsBlocked,
      stoppedByLimit: { toolCalls: c.stoppedByToolCalls, seconds: c.stoppedBySeconds },
      modelErrors: c.modelErrors,
      modelTimeouts: c.modelTimeouts,
      inputTokens: c.inputTokens,
      outputTokens: c.outputTokens,
      estimatedSpendUsd: Number(spend.toFixed(6)),
      spendCapUsd: this.pricing.monthlyCapUsd,
    };
  }

  /** Pass this as one of the sinks `logEvent` fans out to (see `attachMetrics`). */
  readonly record = (line: LogLine): void => {
    this.total(line);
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
      totals: this.totals(),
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
export function attachMetrics(
  base: LogSink | undefined,
  pricing?: Pricing,
): { log: LogSink; metrics: Metrics } {
  const metrics = new Metrics(base, pricing);
  const log: LogSink = (line) => {
    base?.(line);
    metrics.record(line);
  };
  return { log, metrics };
}
