import { describe, expect, it } from "vitest";
import { GeminiModel } from "../src/gemini.js";
import { GroqModel } from "../src/groq.js";
import { OpenMeteoWeather } from "../src/weather.js";

// No network: a fake fetch plays the provider. The API key must never appear in a URL or an error.
const SECRET = "KEY-123-SECRET";
type FetchArgs = { url: string; init: RequestInit };

function fakeFetch(
  respond: (a: FetchArgs) => {
    status?: number;
    body: unknown;
    headers?: HeadersInit;
  },
) {
  const calls: FetchArgs[] = [];

  const impl = (async (url: string | URL, init?: RequestInit) => {
    const a = { url: String(url), init: init ?? {} };
    calls.push(a);
    const r = respond(a);

    return new Response(JSON.stringify(r.body), {
      status: r.status ?? 200,
      headers: r.headers,
    });
  }) as typeof fetch;

  return { impl, calls };
}

const geminiBody = (text: string) => ({
  candidates: [{ content: { parts: [{ text }] } }],
  usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 15 },
});

const messages = [
  { role: "system" as const, content: "SYS" },
  { role: "user" as const, content: "USER" },
  {
    role: "assistant" as const,
    content: '{"action":"tool","name":"get_profile","args":{}}',
  },
  { role: "tool" as const, content: '{"members":[]}' },
];

describe("GeminiModel", () => {
  it("sends the key in a header, never in the URL, with the system prompt apart and JSON output asked for", async () => {
    const f = fakeFetch(() => ({
      body: geminiBody('{"action":"tool","name":"get_profile","args":{}}'),
    }));
    const model = new GeminiModel({ apiKey: SECRET, fetchImpl: f.impl });
    await model.next(messages, new AbortController().signal);
    const call = f.calls[0]!;
    expect(call.url).toContain("gemini-2.5-flash:generateContent");
    expect(call.url).not.toContain(SECRET);
    expect((call.init.headers as Record<string, string>)["x-goog-api-key"]).toBe(SECRET);
    const sent = JSON.parse(String(call.init.body));
    expect(sent.systemInstruction.parts[0].text).toBe("SYS");
    expect(sent.generationConfig.responseMimeType).toBe("application/json");
    expect(sent.contents.map((c: { role: string }) => c.role)).toEqual(["user", "model", "user"]);
    expect(sent.contents[2].parts[0].text).toContain("TOOL RESULT");
  });

  it("turns a tool action into a tool step and reports the token usage", async () => {
    const f = fakeFetch(() => ({
      body: geminiBody('{"action":"tool","name":"search_places","args":{"type":"cafe"}}'),
    }));
    const r = await new GeminiModel({ apiKey: SECRET, fetchImpl: f.impl }).next(
      messages,
      new AbortController().signal,
    );
    expect(r.step).toEqual({
      kind: "tool",
      name: "search_places",
      args: { type: "cafe" },
    });
    expect(r.usage).toEqual({ inputTokens: 120, outputTokens: 15 });
  });

  it("turns a final action into a final step", async () => {
    const f = fakeFetch(() => ({
      body: geminiBody('{"action":"final","output":{"placeIds":["a"]}}'),
    }));
    const r = await new GeminiModel({ apiKey: SECRET, fetchImpl: f.impl }).next(
      messages,
      new AbortController().signal,
    );
    expect(r.step).toEqual({ kind: "final", output: { placeIds: ["a"] } });
  });

  it("an answer that is not the protocol becomes a final step the schema will refuse (a repair round)", async () => {
    for (const text of ["not json at all", '{"hello":1}', "[]"]) {
      const f = fakeFetch(() => ({ body: geminiBody(text) }));
      const r = await new GeminiModel({ apiKey: SECRET, fetchImpl: f.impl }).next(
        messages,
        new AbortController().signal,
      );
      expect(r.step.kind).toBe("final");
    }
  });

  it("a provider error throws without the key or the response body", async () => {
    const f = fakeFetch(() => ({
      status: 429,
      body: { error: `quota for ${SECRET}` },
    }));
    const model = new GeminiModel({ apiKey: SECRET, fetchImpl: f.impl });
    const err = await model.next(messages, new AbortController().signal).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("429");
    expect((err as Error).message).not.toContain(SECRET);
  });

  it("passes the abort signal on, so the time limit cuts the request", async () => {
    const f = fakeFetch(() => ({
      body: geminiBody('{"action":"final","output":{}}'),
    }));
    const controller = new AbortController();
    await new GeminiModel({ apiKey: SECRET, fetchImpl: f.impl }).next(messages, controller.signal);
    expect(f.calls[0]!.init.signal).toBe(controller.signal);
  });

  it("refuses to start without a key", () => {
    expect(() => new GeminiModel({ apiKey: "" })).toThrow();
  });

  it("reconstructs alternating model and user turns from projected tool messages", async () => {
    const projectedToolMessage = {
      role: "tool" as const,
      content:
        'TOOL CALL: search_places\nARGUMENTS: {"type":"museum"}\nTOOL RESULT:\n{"places":[]}',
    };
    const f = fakeFetch(() => ({
      body: geminiBody('{"action":"final","output":{"placeIds":[]}}'),
    }));
    await new GeminiModel({ apiKey: SECRET, fetchImpl: f.impl }).next(
      [messages[0]!, messages[1]!, projectedToolMessage],
      new AbortController().signal,
    );
    const sent = JSON.parse(String(f.calls[0]!.init.body));
    expect(sent.contents.map((c: { role: string }) => c.role)).toEqual(["user", "model", "user"]);
    expect(sent.contents[1].parts[0].text).toBe(
      '{"action":"tool","name":"search_places","args":{"type":"museum"}}',
    );
    expect(sent.contents[2].parts[0].text).toBe('TOOL RESULT: {"places":[]}');
  });

  it("splits merged consecutive projected tool blocks into alternating turns", async () => {
    const mergedProjected = {
      role: "tool" as const,
      content:
        'TOOL CALL: get_profile\nARGUMENTS: {}\nTOOL RESULT:\n{"members":[]}' +
        "\n\n========== NEXT TOOL CALL ==========\n\n" +
        'TOOL CALL: get_weather\nARGUMENTS: {"date":"2026-12-16"}\nTOOL RESULT:\n{"available":true}',
    };
    const f = fakeFetch(() => ({
      body: geminiBody('{"action":"final","output":{"placeIds":[]}}'),
    }));
    await new GeminiModel({ apiKey: SECRET, fetchImpl: f.impl }).next(
      [messages[0]!, messages[1]!, mergedProjected],
      new AbortController().signal,
    );
    const sent = JSON.parse(String(f.calls[0]!.init.body));
    expect(sent.contents.map((c: { role: string }) => c.role)).toEqual([
      "user",
      "model",
      "user",
      "model",
      "user",
    ]);
    expect(sent.contents[3].parts[0].text).toBe(
      '{"action":"tool","name":"get_weather","args":{"date":"2026-12-16"}}',
    );
  });

  it("skips thinking parts and recovers the final action if extra text is emitted", async () => {
    const f = fakeFetch(() => ({
      body: {
        candidates: [
          {
            content: {
              parts: [
                { thought: true, text: "thinking about places..." },
                { text: 'thought\n{"action":"final","output":{"stops":[]}}' },
              ],
            },
          },
        ],
      },
    }));
    const r = await new GeminiModel({ apiKey: SECRET, fetchImpl: f.impl }).next(
      messages,
      new AbortController().signal,
    );
    expect(r.step).toEqual({ kind: "final", output: { stops: [] } });
  });

  it("retries transient HTTP 503 responses and succeeds on retry", async () => {
    let calls = 0;
    const f = fakeFetch(() => {
      calls++;
      if (calls === 1) return { status: 503, body: { error: { message: "high demand" } } };
      return { body: geminiBody('{"action":"final","output":{"ok":true}}') };
    });
    const r = await new GeminiModel({
      apiKey: SECRET,
      fetchImpl: f.impl,
      retryDelaysMs: [0],
    }).next(messages, new AbortController().signal);
    expect(calls).toBe(2);
    expect(r.step).toEqual({ kind: "final", output: { ok: true } });
  });

  it("retries HTTP 429 responses when a short per-minute retry delay is present", async () => {
    let calls = 0;
    const f = fakeFetch(() => {
      calls++;
      if (calls === 1) {
        return {
          status: 429,
          headers: { "retry-after": "0" },
          body: {
            error: {
              message: "Rate limit exceeded. Please retry in 0.01s.",
              details: [
                {
                  "@type": "type.googleapis.com/google.rpc.RetryInfo",
                  retryDelay: "0.01s",
                },
              ],
            },
          },
        };
      }
      return { body: geminiBody('{"action":"final","output":{"ok":true}}') };
    });
    const r = await new GeminiModel({
      apiKey: SECRET,
      fetchImpl: f.impl,
      max429WaitMs: 5_000,
    }).next(messages, new AbortController().signal);
    expect(calls).toBe(2);
    expect(r.step).toEqual({ kind: "final", output: { ok: true } });
  });

  it("fails immediately on HTTP 429 when daily quota is exhausted or wait exceeds max429WaitMs", async () => {
    let calls = 0;
    const f = fakeFetch(() => {
      calls++;
      return {
        status: 429,
        body: {
          error: {
            message: "Quota exceeded for GenerateRequestsPerDay, limit: 0. Please retry in 1s.",
          },
        },
      };
    });
    await expect(
      new GeminiModel({
        apiKey: SECRET,
        fetchImpl: f.impl,
        max429WaitMs: 5_000,
      }).next(messages, new AbortController().signal),
    ).rejects.toThrow(/429/);
    expect(calls).toBe(1);
  });

  it("retries when Gemini returns empty output and bumps temperature", async () => {
    let calls = 0;
    const f = fakeFetch(() => {
      calls++;
      if (calls === 1) {
        return {
          body: {
            candidates: [{ content: { parts: [] } }],
            usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 0 },
          },
        };
      }
      return { body: geminiBody('{"action":"final","output":{"ok":true}}') };
    });
    const r = await new GeminiModel({
      apiKey: SECRET,
      fetchImpl: f.impl,
      retryDelaysMs: [0],
    }).next(messages, new AbortController().signal);
    expect(calls).toBe(2);
    expect(JSON.parse(String(f.calls[0]!.init.body)).generationConfig.temperature).toBe(0);
    expect(JSON.parse(String(f.calls[1]!.init.body)).generationConfig.temperature).toBe(0.2);
    expect(r.step).toEqual({ kind: "final", output: { ok: true } });
  });

  it("retries when Gemini returns a 1-token non-JSON glitch", async () => {
    let calls = 0;
    const f = fakeFetch(() => {
      calls++;
      if (calls === 1) {
        return {
          body: {
            candidates: [{ content: { parts: [{ text: "è¤¶" }] } }],
            usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 1 },
          },
        };
      }
      return { body: geminiBody('{"action":"final","output":{"ok":true}}') };
    });
    const r = await new GeminiModel({
      apiKey: SECRET,
      fetchImpl: f.impl,
      retryDelaysMs: [0],
    }).next(messages, new AbortController().signal);
    expect(calls).toBe(2);
    expect(r.step).toEqual({ kind: "final", output: { ok: true } });
  });

  it("prefers fractional message delay with a 2s buffer over truncated RetryInfo seconds", async () => {
    let calls = 0;
    const f = fakeFetch(() => {
      calls++;
      return {
        status: 429,
        body: {
          error: {
            message: "Rate limit exceeded on Free Tier. Please retry in 11.8s.",
            details: [
              {
                "@type": "type.googleapis.com/google.rpc.RetryInfo",
                retryDelay: "11s",
              },
            ],
          },
        },
      };
    });
    await expect(
      new GeminiModel({
        apiKey: SECRET,
        fetchImpl: f.impl,
        max429WaitMs: 13_000,
      }).next(messages, new AbortController().signal),
    ).rejects.toThrow(/429/);
    expect(calls).toBe(1);
  });
});

describe("GroqModel", () => {
  it("does not duplicate the tool result prefix for projected messages", async () => {
    const projectedToolMessage = {
      role: "tool" as const,
      content:
        'TOOL CALL: search_places\nARGUMENTS: {"type":"museum"}\nTOOL RESULT:\n{"places":[]}',
    };

    const f = fakeFetch(() => ({
      body: {
        choices: [
          {
            message: {
              content: '{"action":"final","output":{}}',
            },
          },
        ],
      },
    }));

    await new GroqModel({ apiKey: SECRET, fetchImpl: f.impl }).next(
      [messages[0]!, projectedToolMessage],
      new AbortController().signal,
    );

    const sent = JSON.parse(String(f.calls[0]!.init.body));
    const toolContent = sent.messages[1].content;

    expect(toolContent).toBe(projectedToolMessage.content);
    expect(toolContent).not.toContain("TOOL RESULT: TOOL CALL:");
  });

  it("preserves all conversation messages and complete tool results", async () => {
    const largeResult = JSON.stringify({
      places: Array.from({ length: 10 }, (_, i) => ({
        id: `p${i}`,
        name: `Place ${i}`,
        type: "museum",
        district: "District 1",
        priceLevel: 2,
        setting: "indoor",
        items: [{ id: `ticket-${i}`, name: "Ticket", price: 50000 }],
      })),
    });

    const history = [
      ...messages,
      {
        role: "assistant" as const,
        content: '{"action":"tool","name":"search_places","args":{"type":"museum"}}',
      },
      { role: "tool" as const, content: largeResult },
    ];

    const f = fakeFetch(() => ({
      body: {
        choices: [
          {
            message: {
              content: '{"action":"final","output":{}}',
            },
          },
        ],
      },
    }));

    await new GroqModel({ apiKey: SECRET, fetchImpl: f.impl }).next(
      history,
      new AbortController().signal,
    );

    const sent = JSON.parse(String(f.calls[0]!.init.body));

    expect(sent.messages).toHaveLength(history.length);
    expect(sent.messages[0].content).toContain("exactly ONE JSON object");
    expect(sent.messages[1].content).toBe("USER");
    expect(sent.messages.some((m: { content: string }) => m.content.includes('"ticket-9"'))).toBe(
      true,
    );
    expect(sent.messages.some((m: { content: string }) => m.content.includes('"p9"'))).toBe(true);
  });

  it("sends the key in a header, never in the URL, and requests one JSON object", async () => {
    const f = fakeFetch(() => ({
      body: {
        choices: [
          {
            message: {
              content: '{"action":"tool","name":"get_profile","args":{}}',
            },
          },
        ],
        usage: { prompt_tokens: 120, completion_tokens: 15 },
      },
    }));

    const model = new GroqModel({ apiKey: SECRET, fetchImpl: f.impl });
    await model.next(messages, new AbortController().signal);

    const call = f.calls[0]!;
    expect(call.url).toContain("/openai/v1/chat/completions");
    expect(call.url).not.toContain(SECRET);
    expect((call.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${SECRET}`);

    const sent = JSON.parse(String(call.init.body));

    expect(sent.response_format).toBeUndefined();
    expect(sent.messages[0].role).toBe("system");
    expect(sent.messages[0].content).toContain("exactly ONE JSON object");
    expect(sent.messages[0].content).toContain("Never call multiple tools");
    expect(sent.messages[3].role).toBe("user");
    expect(sent.messages[3].content).toContain("TOOL RESULT");
  });

  it("sends hidden reasoning format and disables reasoning for Qwen 3.8 27B", async () => {
    const f = fakeFetch(() => ({
      body: {
        choices: [
          {
            message: {
              content: '{"action":"final","output":{}}',
            },
          },
        ],
      },
    }));

    await new GroqModel({
      apiKey: SECRET,
      model: "qwen/qwen3.8-27b",
      fetchImpl: f.impl,
    }).next(messages, new AbortController().signal);

    const sent = JSON.parse(String(f.calls[0]!.init.body));

    expect(sent.reasoning_format).toBe("hidden");
    expect(sent.reasoning_effort).toBe("none");
  });

  it("does not send reasoning_format for GPT-OSS models", async () => {
    const f = fakeFetch(() => ({
      body: {
        choices: [
          {
            message: {
              content: '{"action":"final","output":{}}',
            },
          },
        ],
      },
    }));

    await new GroqModel({
      apiKey: SECRET,
      model: "openai/gpt-oss-20b",
      fetchImpl: f.impl,
    }).next(messages, new AbortController().signal);

    const sent = JSON.parse(String(f.calls[0]!.init.body));

    expect(sent.reasoning_format).toBeUndefined();
    expect(sent.reasoning_effort).toBeUndefined();
  });

  it("turns a tool action into a tool step and reports token usage", async () => {
    const f = fakeFetch(() => ({
      body: {
        choices: [
          {
            message: {
              content: '{"action":"tool","name":"search_places","args":{"type":"cafe"}}',
            },
          },
        ],
        usage: { prompt_tokens: 120, completion_tokens: 15 },
      },
    }));

    const result = await new GroqModel({
      apiKey: SECRET,
      fetchImpl: f.impl,
    }).next(messages, new AbortController().signal);

    expect(result.step).toEqual({
      kind: "tool",
      name: "search_places",
      args: { type: "cafe" },
    });
    expect(result.usage).toEqual({ inputTokens: 120, outputTokens: 15 });
  });

  it("turns a final action into a final step", async () => {
    const f = fakeFetch(() => ({
      body: {
        choices: [
          {
            message: {
              content: '{"action":"final","output":{"placeIds":["a"]}}',
            },
          },
        ],
      },
    }));

    const result = await new GroqModel({
      apiKey: SECRET,
      fetchImpl: f.impl,
    }).next(messages, new AbortController().signal);

    expect(result.step).toEqual({
      kind: "final",
      output: { placeIds: ["a"] },
    });
  });

  it("throws a safe error when the provider returns 429", async () => {
    const f = fakeFetch(() => ({
      status: 429,
      body: { error: { message: `quota for ${SECRET}` } },
      headers: { "retry-after": "0" },
    }));

    const model = new GroqModel({ apiKey: SECRET, fetchImpl: f.impl });
    const err = await model.next(messages, new AbortController().signal).catch((e: Error) => e);

    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("429");
    expect((err as Error).message).not.toContain(SECRET);
  });

  it("retries after HTTP 429 and succeeds on the next request", async () => {
    let attempts = 0;

    const f = fakeFetch(() => {
      attempts++;

      if (attempts === 1) {
        return {
          status: 429,
          body: { error: { message: "rate limit" } },
          headers: { "retry-after": "0" },
        };
      }

      return {
        body: {
          choices: [
            {
              message: {
                content: '{"action":"final","output":{"placeIds":["a"]}}',
              },
            },
          ],
        },
      };
    });

    const result = await new GroqModel({
      apiKey: SECRET,
      fetchImpl: f.impl,
    }).next(messages, new AbortController().signal);

    expect(result.step).toEqual({
      kind: "final",
      output: { placeIds: ["a"] },
    });
    expect(f.calls).toHaveLength(2);
  });

  it("stops after the maximum number of retries", async () => {
    const f = fakeFetch(() => ({
      status: 429,
      body: { error: { message: "rate limit" } },
      headers: { "retry-after": "0" },
    }));

    const model = new GroqModel({ apiKey: SECRET, fetchImpl: f.impl });
    const err = await model.next(messages, new AbortController().signal).catch((e: Error) => e);

    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("429");
    expect(f.calls).toHaveLength(3);
  });

  it("does not retry a daily token limit and says it is a daily limit", async () => {
    const f = fakeFetch(() => ({
      status: 429,
      body: {
        error: {
          message: `Rate limit reached for model in organization ${SECRET} on tokens per day (TPD): Limit 100000, Used 99900, Requested 500. Please try again in 14m24s.`,
          code: "rate_limit_exceeded",
        },
      },
      headers: { "retry-after": "864" },
    }));

    const model = new GroqModel({ apiKey: SECRET, fetchImpl: f.impl });
    const err = await model.next(messages, new AbortController().signal).catch((e: Error) => e);

    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("429");
    expect((err as Error).message).toContain("daily");
    expect((err as Error).message).not.toContain(SECRET);
    expect(f.calls).toHaveLength(1);
  });

  it("does not retry a daily request limit either", async () => {
    const f = fakeFetch(() => ({
      status: 429,
      body: {
        error: { message: "Limit reached on requests per day (RPD): Limit 1000, Used 1000." },
      },
      headers: { "retry-after": "0" },
    }));

    const err = await new GroqModel({ apiKey: SECRET, fetchImpl: f.impl })
      .next(messages, new AbortController().signal)
      .catch((e: Error) => e);

    expect((err as Error).message).toContain("daily");
    expect(f.calls).toHaveLength(1);
  });

  it("refuses a per-minute wait longer than 30 seconds and names the seconds", async () => {
    const f = fakeFetch(() => ({
      status: 429,
      body: {
        error: {
          message:
            "Limit reached on tokens per minute (TPM): Limit 6000, Used 5900, Requested 400.",
        },
      },
      headers: { "retry-after": "45" },
    }));

    const err = await new GroqModel({ apiKey: SECRET, fetchImpl: f.impl })
      .next(messages, new AbortController().signal)
      .catch((e: Error) => e);

    expect((err as Error).message).toContain("429");
    expect((err as Error).message).toContain("per-minute");
    expect((err as Error).message).toContain("45");
    expect(f.calls).toHaveLength(1);
  });

  it("names a per-minute limit when the retries run out", async () => {
    const f = fakeFetch(() => ({
      status: 429,
      body: {
        error: {
          message:
            "Limit reached on tokens per minute (TPM): Limit 6000, Used 5900, Requested 100.",
        },
      },
      headers: { "retry-after": "0" },
    }));

    const err = await new GroqModel({ apiKey: SECRET, fetchImpl: f.impl })
      .next(messages, new AbortController().signal)
      .catch((e: Error) => e);

    expect((err as Error).message).toContain("per-minute");
    expect(f.calls).toHaveLength(3);
  });

  it("does not retry a request that is larger than the model limit", async () => {
    const f = fakeFetch(() => ({
      status: 413,
      body: {
        error: {
          message:
            "Request too large for model on tokens per minute (TPM): Limit 6000, Requested 9000.",
        },
      },
    }));

    const err = await new GroqModel({ apiKey: SECRET, fetchImpl: f.impl })
      .next(messages, new AbortController().signal)
      .catch((e: Error) => e);

    expect((err as Error).message).toContain("request too large");
    expect(f.calls).toHaveLength(1);
  });

  it("stops retrying when the request is aborted during the wait", async () => {
    const f = fakeFetch(() => ({
      status: 429,
      body: { error: { message: "rate limit" } },
      headers: { "retry-after": "10" },
    }));

    const controller = new AbortController();
    const model = new GroqModel({ apiKey: SECRET, fetchImpl: f.impl });

    const pending = model.next(messages, controller.signal);
    await Promise.resolve();
    await Promise.resolve();

    controller.abort();

    const err = await pending.catch((e: Error) => e);

    expect(err).toBeInstanceOf(Error);
    expect((err as Error).name).toBe("AbortError");
    expect(f.calls).toHaveLength(1);
  });

  it("passes the abort signal to fetch", async () => {
    const f = fakeFetch(() => ({
      body: {
        choices: [
          {
            message: { content: '{"action":"final","output":{}}' },
          },
        ],
      },
    }));

    const controller = new AbortController();
    await new GroqModel({ apiKey: SECRET, fetchImpl: f.impl }).next(messages, controller.signal);

    expect(f.calls[0]!.init.signal).toBe(controller.signal);
  });

  it("refuses to start without an API key", () => {
    expect(() => new GroqModel({ apiKey: "" })).toThrow();
  });
});

describe("OpenMeteoWeather", () => {
  const body = {
    hourly: {
      time: ["2026-12-10T08:00", "2026-12-10T09:00"],
      precipitation_probability: [20, 75],
    },
  };

  it("asks for the hourly rain chance of Ho Chi Minh City and maps it", async () => {
    const f = fakeFetch(() => ({ body }));
    const w = new OpenMeteoWeather({ fetchImpl: f.impl });
    const forecast = await w.getForecast();
    expect(forecast?.hourly).toEqual([
      { time: "2026-12-10T08:00", precipProb: 20 },
      { time: "2026-12-10T09:00", precipProb: 75 },
    ]);
    expect(f.calls[0]!.url).toContain("api.open-meteo.com");
    expect(f.calls[0]!.url).toContain("precipitation_probability");
    expect(f.calls[0]!.url).toContain("Asia%2FHo_Chi_Minh");
  });

  it("keeps the answer for a while instead of asking again", async () => {
    const f = fakeFetch(() => ({ body }));
    let now = 0;
    const w = new OpenMeteoWeather({ fetchImpl: f.impl, ttlMs: 1000, now: () => now });
    await w.getForecast();
    now = 500;
    await w.getForecast();
    expect(f.calls).toHaveLength(1);
    now = 1500;
    await w.getForecast();
    expect(f.calls).toHaveLength(2);
  });

  it("an unreachable or broken service is null (no forecast), never an exception, and is not cached", async () => {
    let fail = true;
    const f = fakeFetch(() => (fail ? { status: 503, body: {} } : { body }));
    const w = new OpenMeteoWeather({ fetchImpl: f.impl });
    expect(await w.getForecast()).toBeNull();
    fail = false;
    expect((await w.getForecast())?.hourly).toHaveLength(2);
    const garbage = new OpenMeteoWeather({
      fetchImpl: fakeFetch(() => ({ body: { nope: 1 } })).impl,
    });
    expect(await garbage.getForecast()).toBeNull();
  });
});
