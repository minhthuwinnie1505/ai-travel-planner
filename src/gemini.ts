import type { Message, Model, ModelReply } from "./agent.js";

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";
const RETRY_DELAYS_MS = [1500, 3000];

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

  constructor(opts: {
    apiKey: string;
    model?: string;
    fetchImpl?: typeof fetch;
    retryDelaysMs?: number[];
  }) {
    if (!opts.apiKey) throw new Error("GeminiModel needs an API key.");
    this.apiKey = opts.apiKey;
    this.name = opts.model ?? "gemini-2.5-flash";
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.retryDelaysMs = opts.retryDelaysMs ?? RETRY_DELAYS_MS;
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

    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents,
      generationConfig: { responseMimeType: "application/json", temperature: 0 },
    });

    for (let attempt = 0; ; attempt++) {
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

      try {
        const errorData = (await res.json()) as {
          error?: { message?: string; status?: string };
        };

        errorMessage = errorData.error?.message ?? errorMessage;

        console.error(`[Gemini] HTTP ${res.status}: ${errorMessage}`);
      } catch {
        console.error(`[Gemini] HTTP ${res.status} ${res.statusText}`);
      }

      if (res.status === 503 && attempt < this.retryDelaysMs.length) {
        await wait(this.retryDelaysMs[attempt]!, signal);
        continue;
      }

      throw new Error(`Gemini request failed with status ${res.status}`);
    }
  }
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
