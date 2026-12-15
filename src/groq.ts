import type { Message, Model, ModelReply } from "./agent.js";

const ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const MAX_RETRIES = 2;
const FALLBACK_RETRY_DELAYS_MS = [2500, 5000];
/** The step has 90 seconds in all; a longer wait is not taken. */
const MAX_WAIT_MS = 30_000;

type LimitKind = "daily" | "per-minute" | "request too large" | "unknown";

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
    const systemPrompt = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n\n");

    // Convert tool messages to user messages without merging message boundaries.
    const normalizedMessages: {
      role: "user" | "assistant";
      content: string;
    }[] = [];

    for (const message of messages) {
      if (message.role === "system") {
        continue;
      }

      normalizedMessages.push({
        role: message.role === "tool" ? "user" : message.role,
        content:
          message.role === "tool"
            ? message.content.startsWith("TOOL CALL:")
              ? message.content
              : `TOOL RESULT: ${message.content}`
            : message.content,
      });
    }

    const instruction =
      "\n\nIMPORTANT OUTPUT RULES:\n" +
      "1. Return exactly ONE JSON object per response.\n" +
      '2. A tool call must use this format: {"action":"tool","name":"<tool>","args":{...}}.\n' +
      '3. A final answer must use this format: {"action":"final","output":{...}}.\n' +
      "4. Never call multiple tools in one response.\n" +
      "5. After requesting one tool, stop and wait for its result in the next message.\n" +
      "6. Never output <tool_call> tags, multiple JSON objects, markdown, or explanations.";

    const requestMessages = [
      ...(systemPrompt ? [{ role: "system", content: systemPrompt + instruction }] : []),
      ...normalizedMessages,
    ];

    const requestBody: Record<string, unknown> = {
      model: this.name,
      messages: requestMessages,
      temperature: 0,
    };

    // GPT-OSS models do not use reasoning_format.
    // Qwen requires an explicit reasoning format for structured/tool workflows.
    if (!this.name.startsWith("openai/gpt-oss-")) {
      requestBody.reasoning_format = "hidden";
    }

    if (this.name === "qwen/qwen3.8-27b") {
      requestBody.reasoning_effort = "none";
    }

    for (let attempt = 0; ; attempt++) {
      const res = await this.fetchImpl(ENDPOINT, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(requestBody),
        signal,
      });

      if (res.ok) {
        const data = (await res.json()) as {
          choices?: {
            finish_reason?: string | null;
            message?: {
              content?: string | null;
            };
          }[];
          usage?: {
            prompt_tokens?: number;
            completion_tokens?: number;
          };
        };

        const choice = data.choices?.[0];
        const text = choice?.message?.content;

        if (!text) {
          const message = choice?.message as Record<string, unknown> | undefined;

          console.error("[Groq] Empty response:", {
            finishReason: choice?.finish_reason,
            usage: data.usage,
            messageKeys: message ? Object.keys(message) : [],
            contentType: typeof message?.content,
            contentLength: typeof message?.content === "string" ? message.content.length : null,
            hasReasoning: message ? "reasoning" in message : false,
            hasReasoningContent: message ? "reasoning_content" in message : false,
            hasRefusal: message ? "refusal" in message : false,
            toolCallsCount: Array.isArray(message?.tool_calls) ? message.tool_calls.length : 0,
          });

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

      // Read the provider error body for accurate diagnosis.
      const errorBody = await res.text().catch(() => "");

      if (res.status === 400) {
        console.error(`[Groq] HTTP 400 details: ${errorBody}`);
      }

      const kind = classifyLimit(res.status, errorBody);

      if (res.status === 429 && (kind === "per-minute" || kind === "unknown")) {
        const delayMs = getRetryDelay(res, errorBody, Math.min(attempt, MAX_RETRIES - 1));

        if (delayMs > MAX_WAIT_MS) {
          console.error(`[Groq] HTTP 429 (${kind}); the provider asks for ${delayMs}ms, too long.`);
          throw new Error(describeFailure(res.status, kind, delayMs));
        }

        if (attempt < MAX_RETRIES) {
          console.warn(`[Groq] HTTP 429; retrying in ${delayMs}ms.`);
          await wait(delayMs, signal);
          continue;
        }
      }

      console.error(`[Groq] HTTP ${res.status}${kind === "unknown" ? "" : ` (${kind})`}`);
      throw new Error(describeFailure(res.status, kind));
    }
  }
}

/**
 * Decide which limit was hit from fixed phrases in the provider's message.
 * Only the result (a fixed word) leaves this function, never the body itself.
 */
function classifyLimit(status: number, body: string): LimitKind {
  if (/per day|\(TPD\)|\(RPD\)|daily limit/i.test(body)) {
    return "daily";
  }

  if (status === 413 || /request too large/i.test(body)) {
    return "request too large";
  }

  if (
    status === 429 &&
    /per minute|\(TPM\)|\(RPM\)|input.*token|output.*token|tokens per minute|requests per minute/i.test(
      body,
    )
  ) {
    return "per-minute";
  }

  return "unknown";
}

function describeFailure(status: number, kind: LimitKind, delayMs?: number): string {
  const base = `Groq request failed with status ${status}`;

  if (kind === "unknown") {
    return base;
  }

  if (kind === "daily") {
    return `${base}: daily limit reached; waiting does not help, try again later or use another model.`;
  }

  if (kind === "request too large") {
    return `${base}: request too large for the model; send fewer or shorter results.`;
  }

  return delayMs === undefined
    ? `${base}: per-minute limit; still limited after the retries.`
    : `${base}: per-minute limit; the provider asks to wait ${Math.ceil(delayMs / 1000)} seconds, too long for this step.`;
}

function getRetryDelay(res: Response, body: string, attempt: number): number {
  // Prefer the provider's explicit retry instruction.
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

  // Only use token reset when the error identifies a token limit.
  if (/tokens per minute|\(TPM\)|input.*token|output.*token/i.test(body)) {
    const resetTokens = res.headers.get("x-ratelimit-reset-tokens");

    if (resetTokens) {
      const match = resetTokens.match(/^([\d.]+)\s*(ms|s)$/i);

      if (match) {
        const value = Number(match[1]);

        if (Number.isFinite(value) && value >= 0) {
          return Math.ceil(value * (match[2]!.toLowerCase() === "s" ? 1000 : 1));
        }
      }
    }
  }

  // Fall back to a delay explicitly stated in the provider message.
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
 * Extract the first complete JSON object from model output.
 * This ignores extra tool calls or text after the first object.
 */
function extractFirstJsonObject(text: string): string {
  const start = text.indexOf("{");

  if (start === -1) {
    throw new Error("Groq returned no JSON object.");
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const char = text[i]!;

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
    } else if (char === "{") {
      depth++;
    } else if (char === "}") {
      depth--;

      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }

  throw new Error("Groq returned an incomplete JSON object.");
}

/**
 * Parse the same JSON protocol used by Gemini.
 */
function parseStep(text: string): ModelReply["step"] {
  let parsed: unknown;

  try {
    parsed = JSON.parse(extractFirstJsonObject(text));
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
