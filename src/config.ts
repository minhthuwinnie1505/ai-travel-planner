import type { Model } from "./agent.js";
import type { Deps } from "./app.js";
import { loadDataset, loadHolidays, loadWeather } from "./data.js";
import { GeminiModel } from "./gemini.js";
import { GroqModel } from "./groq.js";
import type { WeatherSource } from "./tools.js";
import { OpenMeteoWeather } from "./weather.js";

type Env = Record<string, string | undefined>;

export interface Config {
  port: number;
  deps: Partial<Deps>;
  seedUsers: { id: string; password: string }[];
  /** Seeded user ids with admin rights (post moderation, PA#5 scope item 9). Server config only — never a client claim. */
  adminIds: string[];
  /** Seeded user ids with business rights (may create promotional posts). Server config only. */
  businessIds: string[];
}

/**
 * Supports Gemini and Groq using MODEL_PROVIDER, MODEL_NAME, MODEL_API_KEY.
 * null means no API key is set.
 */
export function modelFromEnv(env: Env): (() => Model) | null {
  const provider = env.MODEL_PROVIDER || "gemini";
  const apiKey = env.MODEL_API_KEY;

  if (!apiKey) return null;

  const model = env.MODEL_NAME;

  if (provider === "gemini") {
    return () =>
      new GeminiModel({
        apiKey,
        ...(model ? { model } : {}),
      });
  }

  if (provider === "groq") {
    return () =>
      new GroqModel({
        apiKey,
        ...(model ? { model } : {}),
      });
  }

  throw new Error(`MODEL_PROVIDER '${provider}' is not supported (use 'gemini' or 'groq').`);
}

function parseSeedUsers(raw: string | undefined): Config["seedUsers"] {
  if (!raw || raw.trim() === "") return [];

  return raw.split(",").map((pair) => {
    const [id, ...rest] = pair.trim().split(":");
    const password = rest.join(":");

    if (!id || !password) {
      throw new Error("SEED_USERS must look like 'id:password,id:password'.");
    }

    return { id, password };
  });
}

export function loadConfig(env: Env): Config {
  const dir = env.DATA_DIR || "data/sample";

  let dataset;
  let holidays;

  try {
    dataset = loadDataset(dir);

    holidays = (() => {
      try {
        return loadHolidays(dir);
      } catch {
        return [];
      }
    })();
  } catch {
    throw new Error(`Cannot read places.json (or dataset.json) from DATA_DIR '${dir}'.`);
  }

  let weather: WeatherSource = new OpenMeteoWeather();

  if (env.WEATHER_SOURCE === "file") {
    const forecast = loadWeather(dir);
    weather = { getForecast: async () => forecast };
  }

  const production = env.NODE_ENV === "production";

  return {
    port: Number(env.PORT || 3000),
    seedUsers: parseSeedUsers(env.SEED_USERS),
    adminIds: (env.SEED_ADMIN_IDS || "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
    businessIds: (env.SEED_BUSINESS_IDS || "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
    deps: {
      dataset,
      holidays,
      weather,
      model: modelFromEnv(env),
      // The deployment never accepts the development X-User-Id sign-in,
      // whatever DEV_AUTH says.
      devAuth: !production,
      commit: env.GIT_COMMIT || env.RENDER_GIT_COMMIT || "unknown",
      opsReadToken: env.OPS_READ_TOKEN?.trim() || undefined,
    },
  };
}
