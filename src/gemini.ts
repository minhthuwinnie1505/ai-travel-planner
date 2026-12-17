import type { Message, Model, ModelReply } from "./agent.js";

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";
const RETRY_DELAYS_MS = [1500, 3000, 5000];
const MAX_429_WAIT_MS = 65_000;

interface GeminiErrorData {
  error?: {
    message?: string;
    status?: string;
    details?: { retryDelay?: unknown }[];
  };
}

interface Content {
  role: "user" | "model";
  parts: { text: string }[];
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("Aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Aborted"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Model provider for Gemini. The reply protocol is plain JSON (one `{"action":"tool"|"final"}` object per
 * turn), so the loop in agent.ts does not depend on a provider's function-calling format.
 * The key goes in a header: it is never part of a URL, a log line or an error message.
 */
export class GeminiModel implements Model {
  readonly name: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly retryDelaysMs: number[];
  private readonly max429WaitMs: number;

  constructor(opts: {
    apiKey: string;
    model?: string;
    fetchImpl?: typeof fetch;
    retryDelaysMs?: number[];
    max429WaitMs?: number;
  }) {
    if (!opts.apiKey) throw new Error("GeminiModel needs an API key.");
    this.apiKey = opts.apiKey;
    this.name = opts.model ?? "gemini-2.5-flash";
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.retryDelaysMs = opts.retryDelaysMs ?? RETRY_DELAYS_MS;
    this.max429WaitMs = opts.max429WaitMs ?? MAX_429_WAIT_MS;
  }

  async next(messages: Message[], signal: AbortSignal): Promise<ModelReply> {
    const system = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n\n");
    const contents: Content[] = [];
    const pushTurn = (role: "user" | "model", text: string) => {
      const last = contents.at(-1);
      if (last && last.role === role) last.parts.push({ text });
      else contents.push({ role, parts: [{ text }] });
    };

    for (const m of messages) {
      if (m.role === "system") continue;
      if (m.role === "tool") {
        const projected = parseProjectedTool(m.content);
        if (projected) {
          for (const turn of projected) {
            pushTurn("model", turn.assistantJson);
            pushTurn("user", `TOOL RESULT: ${turn.result}`);
          }
          continue;
        }
        pushTurn("user", `TOOL RESULT: ${m.content}`);
        continue;
      }
      pushTurn(m.role === "assistant" ? "model" : "user", m.content);
    }

    for (let httpRetries = 0, emptyRetries = 0; ;) {
      const temperature = emptyRetries === 0 ? 0 : Math.min(0.4, emptyRetries * 0.2);
      const body = JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents,
        generationConfig: { responseMimeType: "application/json", temperature },
      });

      const res = await this.fetchImpl(`${ENDPOINT}/${this.name}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": this.apiKey },
        body,
        signal,
      });

      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
          usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
        };
        const text =
          data.candidates?.[0]?.content?.parts
            ?.filter((p) => !p.thought)
            .map((p) => p.text ?? "")
            .join("") ?? "";
        const rawOutputTokens = data.usageMetadata?.candidatesTokenCount;
        const trimmed = text.trim();
        const isEmptyOrGlitch =
          trimmed.length === 0 ||
          (trimmed.length <= 4 && !trimmed.includes("{") && !trimmed.includes("[")) ||
          (rawOutputTokens !== undefined &&
            rawOutputTokens <= 2 &&
            !trimmed.includes("{") &&
            !trimmed.includes("["));
        if (isEmptyOrGlitch && emptyRetries < this.retryDelaysMs.length) {
          const nextTemp = Math.min(0.4, (emptyRetries + 1) * 0.2);
          console.warn(
            `[Gemini] Empty or truncated output (${rawOutputTokens ?? 0} tokens); retrying with temperature ${nextTemp}.`,
          );
          await wait(Math.min(this.retryDelaysMs[emptyRetries]!, 500), signal);
          emptyRetries++;
          continue;
        }
        return {
          step: parseStep(text),
          usage: {
            inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
            outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
          },
        };
      }

      // Log only safe HTTP metadata; never log the response body or API key.
      let errorMessage = "Unknown error";
      let errorData: GeminiErrorData | null = null;

      try {
        errorData = (await res.json()) as GeminiErrorData;

        errorMessage = errorData.error?.message ?? errorMessage;

        console.error(`[Gemini] HTTP ${res.status}: ${errorMessage}`);
      } catch {
        console.error(`[Gemini] HTTP ${res.status} ${res.statusText}`);
      }

      if (res.status === 503 && httpRetries < this.retryDelaysMs.length) {
        await wait(this.retryDelaysMs[httpRetries]!, signal);
        httpRetries++;
        continue;
      }

      if (res.status === 429 && httpRetries < this.retryDelaysMs.length) {
        const isDaily = /per.?day|daily|limit:\s*0\b/i.test(errorMessage);
        if (!isDaily) {
          const delayMs = parseRetryDelayMs(res, errorData);
          if (delayMs !== null && delayMs <= this.max429WaitMs) {
            console.warn(`[Gemini] HTTP 429 (per-minute); retrying in ${delayMs}ms.`);
            await wait(delayMs, signal);
            httpRetries++;
            continue;
          }
        }
      }

      throw new Error(`Gemini request failed with status ${res.status}`);
    }
  }
}

function parseRetryDelayMs(res: Response, errorData: GeminiErrorData | null): number | null {
  const candidates: number[] = [];

  const header = res.headers.get("retry-after");
  if (header && /^\d+(?:\.\d+)?$/.test(header.trim())) {
    candidates.push(Number(header.trim()));
  }

  for (const detail of errorData?.error?.details ?? []) {
    if (typeof detail?.retryDelay === "string") {
      const m = /^(\d+(?:\.\d+)?)s$/i.exec(detail.retryDelay.trim());
      if (m) candidates.push(Number(m[1]!));
    }
  }

  const msg = errorData?.error?.message;
  if (typeof msg === "string") {
    const m = /retry in\s+(\d+(?:\.\d+)?)s/i.exec(msg);
    if (m) candidates.push(Number(m[1]!));
  }

  if (candidates.length === 0) return null;
  const seconds = Math.max(...candidates);
  if (seconds === 0) return 0;
  if (seconds <= 0.05) return Math.ceil(seconds * 1000);
  return Math.ceil(seconds * 1000) + 2000;
}

/** Anything that is not a well-formed tool call is handed on as a final answer; the schema then refuses it. */
function parseStep(text: string): ModelReply["step"] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    const recovered = extractLastAction(text);
    if (recovered) return recovered;
    return { kind: "final", output: text };
  }
  const step = toStep(parsed);
  return step ?? { kind: "final", output: parsed };
}

function toStep(parsed: unknown): ModelReply["step"] | null {
  const o = parsed as { action?: unknown; name?: unknown; args?: unknown; output?: unknown } | null;
  if (o && typeof o === "object" && !Array.isArray(o)) {
    if (o.action === "tool" && typeof o.name === "string") {
      return { kind: "tool", name: o.name, args: o.args ?? {} };
    }
    if (o.action === "final") return { kind: "final", output: o.output };
  }
  return null;
}

/** Recovers the last `{"action":"tool"|"final",...}` object when a thinking model emits stray text or multiple JSON objects. */
function extractLastAction(text: string): ModelReply["step"] | null {
  let last: ModelReply["step"] | null = null;
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== "{") continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let j = i; j < text.length; j++) {
      const ch = text[j]!;
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\" && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) {
          try {
            const candidate = toStep(JSON.parse(text.slice(i, j + 1)));
            if (candidate) last = candidate;
          } catch {
            // ignore non-JSON braces
          }
          i = j;
          break;
        }
      }
    }
  }
  return last;
}

/** Rebuilds alternating model/user turns from projectMessagesForModel entries. */
function parseProjectedTool(content: string): { assistantJson: string; result: string }[] | null {
  const blocks = content.split("\n\n========== NEXT TOOL CALL ==========\n\n");
  const turns: { assistantJson: string; result: string }[] = [];
  for (const block of blocks) {
    const m = /^TOOL CALL: ([^\n]+)\nARGUMENTS: ([^\n]+)\nTOOL RESULT:\n([\s\S]*)$/.exec(block);
    if (!m) return null;
    let args: unknown = {};
    try {
      args = JSON.parse(m[2]!);
    } catch {
      args = {};
    }
    turns.push({
      assistantJson: JSON.stringify({ action: "tool", name: m[1]!, args }),
      result: m[3]!,
    });
  }
  return turns;
}
