export interface LogLine {
  time: string;
  level: "info" | "warn" | "error";
  service: "ai-travel-planner";
  /** The run id: one search finds every line of a run. */
  id: string;
  event: string;
  [field: string]: unknown;
}

export type LogSink = (line: LogLine) => void;

/** Callers pass ids, counts, durations and rule codes only: never text typed by a person or a model. */
export function logEvent(
  sink: LogSink | undefined,
  id: string,
  event: string,
  fields: Record<string, unknown> = {},
  level: LogLine["level"] = "info",
): void {
  sink?.({
    ...fields,
    time: new Date().toISOString(),
    level,
    service: "ai-travel-planner",
    id,
    event,
  });
}

export const stdoutSink: LogSink = (line) => console.log(JSON.stringify(line));

const DEFAULT_MAX_LOG_LINES = 2000;

/** Bounded in-process ring of structured log lines for read-only /ops/logs and /ops/traces/:id. */
export class LogBuffer {
  private readonly lines: LogLine[] = [];

  constructor(private readonly maxLines = DEFAULT_MAX_LOG_LINES) {}

  push(line: LogLine): void {
    this.lines.push(line);
    while (this.lines.length > this.maxLines) {
      this.lines.shift();
    }
  }

  query(opts: { limit?: number; id?: string; event?: string } = {}): LogLine[] {
    const rawLimit = opts.limit ?? 100;
    const limit = Math.max(
      1,
      Math.min(500, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 100),
    );
    const filtered = this.lines.filter((l) => {
      if (opts.id && l.id !== opts.id) return false;
      if (opts.event && l.event !== opts.event) return false;
      return true;
    });
    return filtered.slice(-limit);
  }

  trace(id: string): LogLine[] {
    return this.lines.filter((l) => l.id === id);
  }
}
