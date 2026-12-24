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
