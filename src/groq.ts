import type { Message, Model, ModelReply } from "./agent.js";

const ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const MAX_RETRIES = 2;
const FALLBACK_RETRY_DELAYS_MS = [2500, 5000];

/**
 * Model provider for Groq.
 * Uses the same JSON reply protocol as Gemini.
 * The API key is sent only in the Authorization header.
 */
export class GroqModel implements Model {
  readonly name: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: { apiKey: string; model?: string; fetchImpl?: typeof fetch }) {
    if (!opts.apiKey) {
      throw new Error("GroqModel needs an API key.");
    }

    this.apiKey = opts.apiKey;
    this.name = opts.model ?? "qwen/qwen3.8-27b";
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async next(messages: Message[], signal: AbortSignal): Promise<ModelReply> {
    const groqMessages = messages.map((m) => ({
      role: m.role === "tool" ? "user" : m.role,
      content: m.role === "tool" ? `TOOL RESULT: ${m.content}` : m.content,
    }));

    for (let attempt = 0; ; attempt++) {
      const res = await this.fetchImpl(ENDPOINT, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.name,
          messages: groqMessages,
          temperature: 0,
          response_format: { type: "json_object" },
          reasoning_format: "hidden",
        }),
        signal,
      });

      if (res.ok) {
        const data = (await res.json()) as {
          choices?: {
            message?: {
              content?: string | null;
            };
          }[];
          usage?: {
            prompt_tokens?: number;
            completion_tokens?: number;
          };
        };

        const text = data.choices?.[0]?.message?.content;

        if (!text) {
          throw new Error("Groq returned an empty response.");
        }

        return {
          step: parseStep(text),
          usage: {
            inputTokens: data.usage?.prompt_tokens ?? 0,
            outputTokens: data.usage?.completion_tokens ?? 0,
          },
        };
      }

      if (res.status === 429 && attempt < MAX_RETRIES) {
        const errorBody = await res.text().catch(() => "");
        const delayMs = getRetryDelay(res, errorBody, attempt);

        console.warn(`[Groq] HTTP 429; retrying in ${delayMs}ms.`);
        await wait(delayMs, signal);
        continue;
      }

      console.error(`[Groq] HTTP ${res.status}`);
      throw new Error(`Groq request failed with status ${res.status}`);
    }
  }
}

function getRetryDelay(res: Response, body: string, attempt: number): number {
  const retryAfter = res.headers.get("retry-after");

  if (retryAfter) {
    const seconds = Number(retryAfter);

    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.ceil(seconds * 1000);
    }

    const date = Date.parse(retryAfter);

    if (Number.isFinite(date)) {
      return Math.max(0, date - Date.now());
    }
  }

  const reset = res.headers.get("x-ratelimit-reset-requests");

  if (reset) {
    const match = reset.match(/^([\d.]+)\s*(ms|s)$/i);

    if (match) {
      return Math.ceil(Number(match[1]) * (match[2]!.toLowerCase() === "s" ? 1000 : 1));
    }
  }

  const messageMatch = body.match(/try again in\s+([\d.]+)\s*(ms|milliseconds?|s|seconds?)/i);

  if (messageMatch) {
    const value = Number(messageMatch[1]);
    const unit = messageMatch[2]!.toLowerCase();
    return Math.ceil(value * (unit.startsWith("m") ? 1 : 1000));
  }

  return FALLBACK_RETRY_DELAYS_MS[attempt]!;
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(createAbortError());
  }

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    };

    const onAbort = () => {
      cleanup();
      reject(createAbortError());
    };

    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);

    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function createAbortError(): Error {
  const error = new Error("Groq request was aborted.");
  error.name = "AbortError";
  return error;
}

/**
 * Parse the same JSON protocol used by GeminiModel.
 */
function parseStep(text: string): ModelReply["step"] {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Groq returned an invalid JSON response.");
  }

  const o = parsed as {
    action?: unknown;
    name?: unknown;
    args?: unknown;
    output?: unknown;
  } | null;

  if (o && typeof o === "object" && !Array.isArray(o)) {
    if (o.action === "tool" && typeof o.name === "string") {
      return {
        kind: "tool",
        name: o.name,
        args: o.args ?? {},
      };
    }

    if (o.action === "final") {
      return {
        kind: "final",
        output: o.output,
      };
    }
  }

  throw new Error("Groq returned JSON that does not match the agent protocol.");
}
