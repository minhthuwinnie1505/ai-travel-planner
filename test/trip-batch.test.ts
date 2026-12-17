import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { Message, Model, ModelReply } from "../src/agent.js";
import { runBatch, type BatchSummary } from "../src/cli.js";
import { loadDataset, loadWeather } from "../src/data.js";
import {
  parseTripRequest,
  tripCost,
  validateTrip,
  type TripRequest,
  type TripStop,
} from "../src/trip.js";
import { plan } from "./helpers/planner.js";

// The agent command in the published format: docs/contract/agent-command.md. No network: a fake model plays
// the provider, and the plans it hands in are checked by the real eval.mjs (Node 22 or later).
const DEV = "travel-eval/dev-set/requests.jsonl";
const ds = loadDataset("data/shared");
const forecast = loadWeather("data/shared");
const lines = (path: string) =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => l.trim() !== "");
const jsonl = (path: string) => lines(path).map((l) => JSON.parse(l) as Record<string, any>); // eslint-disable-line @typescript-eslint/no-explicit-any
const devRequests = lines(DEV).map((l, i) => parseTripRequest(l, i + 1));
const nodeMajor = Number(process.versions.node.split(".")[0]);

const reqLine = (over: object = {}) =>
  JSON.stringify({
    id: "t1",
    asOf: "2026-12-14",
    dates: ["2026-12-14"],
    hours: { from: "08:00", to: "18:00" },
    startingPoint: "p014",
    budget: { kind: "individual", amount: 300_000 },
    interests: { me: ["history"] },
    ...over,
  });

/** Plays: get_profile, validate_plan with the plan, then the plan. The request id is read from the prompt. */
class ScriptedModel implements Model {
  readonly name = "fake";
  private n = 0;
  private stops: TripStop[] | undefined;
  private member = "me";
  constructor(private plans: (id: string) => TripStop[]) {}
  async next(messages: Message[]): Promise<ModelReply> {
    const id = /^Request (\S+?)\./m.exec(messages[1]?.content ?? "")?.[1] ?? "?";
    this.stops ??= this.plans(id);
    const usage = { inputTokens: 100, outputTokens: 10 };
    this.n++;
    if (this.n === 1)
      return { step: { kind: "tool", name: "get_profile", args: { member: this.member } }, usage };
    if (this.n === 2)
      return { step: { kind: "tool", name: "validate_plan", args: { stops: this.stops } }, usage };
    return { step: { kind: "final", output: { stops: this.stops } }, usage };
  }
}

const setup = (requestLines: string[]) => {
  const dir = mkdtempSync(join(tmpdir(), "trip-"));
  const requestsFile = join(dir, "requests.jsonl");
  writeFileSync(requestsFile, requestLines.join("\n") + "\n");
  return { requestsFile, outDir: join(dir, "out"), dir };
};
const run = (requestsFile: string, outDir: string, modelFactory: () => Model) =>
  runBatch({ dataDir: "data/shared", requestsFile, outDir, modelFactory });

describe("the greedy planner of these tests", () => {
  it("solves every dev request with the validator under test", () => {
    for (const r of devRequests) {
      const stops = plan(r, ds.places, forecast);
      expect(validateTrip(stops, { places: ds.places, req: r, forecast }), r.id).toEqual([]);
    }
  });
});

describe("runBatch, published format", () => {
  let summary: BatchSummary;
  let outDir: string;
  beforeAll(async () => {
    const s = setup(lines(DEV));
    outDir = s.outDir;
    const plans = new Map(devRequests.map((r) => [r.id, plan(r, ds.places, forecast)]));
    summary = await run(
      s.requestsFile,
      s.outDir,
      () => new ScriptedModel((id) => plans.get(id) ?? []),
    );
  });

  it("runs every request once and counts them", () => {
    expect(summary).toMatchObject({
      requests: devRequests.length,
      ok: devRequests.length,
      failed: 0,
    });
    expect(summary.datasetVersion).toMatch(/^atp-2026-11-24-[0-9a-f]{8}$/);
  });

  it("plans.jsonl has exactly the fields of the published plan, and the cost comes from the data", () => {
    const plans = jsonl(join(outDir, "plans.jsonl"));
    expect(plans).toHaveLength(devRequests.length);
    for (const p of plans) {
      expect(Object.keys(p).sort()).toEqual([
        "perPersonCost",
        "requestId",
        "seconds",
        "stops",
        "toolCalls",
      ]);
      const r = devRequests.find((x) => x.id === p.requestId) as TripRequest;
      expect(p.perPersonCost).toEqual(
        tripCost(
          ds.places,
          p.stops,
          r.members.map((m) => m.id),
        ).perMember,
      );
    }
  });

  it("tool-log.jsonl has requestId, seq, tool, args and nothing else; toolCalls equals the log", () => {
    const log = jsonl(join(outDir, "tool-log.jsonl"));
    for (const c of log)
      expect(Object.keys(c).sort()).toEqual(["args", "requestId", "seq", "tool"]);
    for (const p of jsonl(join(outDir, "plans.jsonl"))) {
      const mine = log.filter((c) => c.requestId === p.requestId);
      expect(p.toolCalls).toBe(mine.length);
      expect(mine.map((c) => c.seq)).toEqual(mine.map((_, i) => i + 1));
    }
  });

  it("details.jsonl keeps the warning and the violations for people to read", () => {
    const d = jsonl(join(outDir, "details.jsonl"));
    expect(d).toHaveLength(devRequests.length);
    expect(d[0]).toMatchObject({ warning: null, violations: [] });
  });

  it.skipIf(nodeMajor < 22)(
    "passes the real eval.mjs: no violations, every tool call well formed",
    () => {
      const json = join(outDir, "eval.json");
      const r = spawnSync(
        process.execPath,
        [
          "travel-eval/eval.mjs",
          "--data",
          "data/shared",
          "--requests",
          DEV,
          "--plans",
          join(outDir, "plans.jsonl"),
          "--tools",
          join(outDir, "tool-log.jsonl"),
          "--json",
          json,
        ],
        { encoding: "utf8" },
      );
      const report = JSON.parse(readFileSync(json, "utf8"));
      expect(report.violations, r.stdout).toEqual([]);
      expect(report.metrics.toolStructure.rate).toBe(1);
      expect(report.pass, r.stdout).toBe(true);
      expect(r.status).toBe(0);
    },
  );
});

describe("runBatch, when things go wrong", () => {
  const closedMonday: TripStop[] = [
    {
      date: "2026-12-14",
      place: "p002",
      start: "09:00",
      end: "10:00",
      items: [{ item: "p002-m3" }],
    },
  ];

  it("a draft that still breaks a rule after the repair rounds is written, with the warning in details", async () => {
    const s = setup([reqLine()]);
    const out = await run(s.requestsFile, s.outDir, () => new ScriptedModel(() => closedMonday));
    expect(out).toMatchObject({ requests: 1, withWarning: 1 });
    const [d] = jsonl(join(s.outDir, "details.jsonl"));
    expect(d?.warning?.limit).toBe("repair_rounds");
    expect(d?.violations.map((v: { code: string }) => v.code)).toContain("CLOSED");
    expect(jsonl(join(s.outDir, "plans.jsonl"))).toHaveLength(1);
  });

  it("a model that cannot be reached leaves no plan line, and the run reports it as failed", async () => {
    const s = setup([reqLine()]);
    const out = await run(s.requestsFile, s.outDir, () => ({
      name: "down",
      next: () => Promise.reject(new Error("unreachable")),
    }));
    expect(out.failed).toBe(1);
    expect(readFileSync(join(s.outDir, "plans.jsonl"), "utf8")).toBe("");
  });

  it("stops at 12 tool calls in all: the log has 12 lines and the 13th is refused", async () => {
    const s = setup([reqLine()]);
    const out = await run(s.requestsFile, s.outDir, () => ({
      name: "loop",
      next: async () => ({ step: { kind: "tool", name: "get_profile", args: { member: "me" } } }),
    }));
    expect(out.failed).toBe(1);
    expect(jsonl(join(s.outDir, "tool-log.jsonl"))).toHaveLength(12);
  });

  it("recovers the best validate_plan draft when tool calls run out without a final answer", async () => {
    const s = setup([reqLine()]);
    let turn = 0;
    const out = await run(s.requestsFile, s.outDir, () => ({
      name: "fallback-draft",
      next: async () => {
        turn++;
        if (turn === 1) {
          return { step: { kind: "tool", name: "validate_plan", args: { stops: closedMonday } } };
        }
        return { step: { kind: "tool", name: "get_profile", args: { member: "u1" } } };
      },
    }));
    expect(out).toMatchObject({ requests: 1, failed: 0, withWarning: 1 });
    const plans = jsonl(join(s.outDir, "plans.jsonl"));
    expect(plans).toHaveLength(1);
    expect(plans[0]?.stops).toEqual(closedMonday);
    const [d] = jsonl(join(s.outDir, "details.jsonl"));
    expect(d?.warning?.limit).toBe("tool_calls");
    expect(d?.violations.map((v: { code: string }) => v.code)).toContain("CLOSED");
  });

  it("never recovers a validate_plan draft that violates OVER_CAP", async () => {
    const overBudgetStop: TripStop[] = [
      {
        date: "2026-12-14",
        place: "p065",
        start: "12:00",
        end: "13:30",
        items: [{ item: "p065-m2" }],
      },
    ];
    const s = setup([reqLine()]);
    let turn = 0;
    const out = await run(s.requestsFile, s.outDir, () => ({
      name: "reject-over-cap-fallback",
      next: async () => {
        turn++;
        if (turn === 1) {
          return {
            step: { kind: "tool", name: "validate_plan", args: { stops: overBudgetStop } },
          };
        }
        return { step: { kind: "tool", name: "get_profile", args: { member: "u1" } } };
      },
    }));
    expect(out.failed).toBe(1);
    expect(readFileSync(join(s.outDir, "plans.jsonl"), "utf8")).toBe("");
  });

  it("paces consecutive requests when paceMsPerCall is configured", async () => {
    const validStop: TripStop[] = [
      {
        date: "2026-12-14",
        place: "p001",
        start: "09:00",
        end: "10:00",
        items: [{ item: "p001-m3" }],
      },
    ];
    const s = setup([reqLine({ id: "p1" }), reqLine({ id: "p2" })]);
    const out = await runBatch({
      dataDir: "data/shared",
      requestsFile: s.requestsFile,
      outDir: s.outDir,
      modelFactory: () => new ScriptedModel(() => validStop),
      paceMsPerCall: 20,
    });
    expect(out.ok).toBe(2);
    expect(out.seconds).toBeGreaterThanOrEqual(0.04);
  });

  it("an older request shape is still run by the older path", async () => {
    // the published files have `budget`; a file without it is not run in published mode
    const s = setup([
      JSON.stringify({ id: "x", date: "2026-12-14", groupTotal: 1, preferences: [], members: [] }),
    ]);
    await expect(
      run(s.requestsFile, s.outDir, () => new ScriptedModel(() => [])),
    ).rejects.toThrow();
  });
});

// The validator under test and the real eval must name the same rules on the same plans.
describe.skipIf(nodeMajor < 22)("validateTrip agrees with eval.mjs", () => {
  const MON = "2026-12-14";
  const SAT = "2026-12-19";
  const s = (place: string, start: string, end: string, item: string, date = MON): TripStop => ({
    date,
    place,
    start,
    end,
    items: item ? [{ item }] : [],
  });
  const cases: [string, object, TripStop[]][] = [
    [
      "a good plan",
      {},
      [s("p001", "09:00", "10:00", "p001-m3"), s("p003", "10:30", "11:30", "p003-m2")],
    ],
    ["closed on Monday", {}, [s("p002", "09:00", "10:00", "p002-m3")]],
    [
      "travel too short",
      {},
      [s("p001", "09:00", "10:00", "p001-m3"), s("p003", "10:05", "11:00", "p003-m2")],
    ],
    ["first stop before the trip from the start", {}, [s("p001", "08:03", "09:00", "p001-m3")]],
    [
      "exactly the travel time",
      {},
      [s("p001", "09:00", "10:00", "p001-m3"), s("p003", "10:08", "11:00", "p003-m2")],
    ],
    ["before the requested hours", {}, [s("p001", "07:30", "08:30", "p001-m3")]],
    ["after the requested hours", {}, [s("p001", "17:00", "18:30", "p001-m3")]],
    ["another date", {}, [s("p001", "09:00", "10:00", "p001-m3", "2026-12-15")]],
    ["no item", {}, [s("p001", "09:00", "10:00", "")]],
    ["item of another place", {}, [s("p001", "09:00", "10:00", "p003-m1")]],
    ["unknown place", {}, [s("p999", "09:00", "10:00", "")]],
    ["over the amount", {}, [s("p065", "12:00", "13:30", "p065-m2")]],
    [
      "an empty second day",
      { dates: [MON, "2026-12-15"] },
      [s("p001", "09:00", "10:00", "p001-m3")],
    ],
    [
      "open past midnight (p098 on Friday night)",
      {
        dates: [SAT],
        hours: { from: "00:00", to: "03:00" },
        startingPoint: "p098",
        budget: { kind: "individual", amount: 500_000 },
      },
      [s("p098", "00:30", "01:30", "p098-m6", SAT)],
    ],
    [
      "closed after midnight",
      { dates: [SAT], hours: { from: "00:00", to: "03:00" }, startingPoint: "p098" },
      [s("p001", "00:30", "01:30", "p001-m3", SAT)],
    ],
    [
      "group over the lowest cap and the total",
      {
        hours: { from: "09:00", to: "20:00" },
        budget: {
          kind: "group",
          total: 900_000,
          members: [{ id: "m1", cap: 200_000 }, { id: "m2", cap: 400_000 }, { id: "m3" }],
        },
        interests: { m1: [], m2: [], m3: [] },
      },
      [
        {
          date: MON,
          place: "p098",
          start: "14:00",
          end: "15:00",
          items: [{ item: "p098-m1", qty: 2 }],
        },
      ],
    ],
  ];

  it.each(cases)("%s", (_name, over, stops) => {
    const line = reqLine(over);
    const req = parseTripRequest(line, 1);
    const ours = new Set(
      validateTrip(stops, { places: ds.places, req, forecast }).map((v) => v.code),
    );
    const dir = mkdtempSync(join(tmpdir(), "agree-"));
    const perPersonCost = (() => {
      try {
        return tripCost(
          ds.places,
          stops,
          req.members.map((m) => m.id),
        ).perMember;
      } catch {
        return Object.fromEntries(req.members.map((m) => [m.id, 0]));
      }
    })();
    writeFileSync(join(dir, "r.jsonl"), line + "\n");
    writeFileSync(
      join(dir, "p.jsonl"),
      JSON.stringify({ requestId: "t1", stops, perPersonCost, toolCalls: 0, seconds: 1 }) + "\n",
    );
    spawnSync(
      process.execPath,
      [
        "travel-eval/eval.mjs",
        "--data",
        "data/shared",
        "--requests",
        join(dir, "r.jsonl"),
        "--plans",
        join(dir, "p.jsonl"),
        "--json",
        join(dir, "o.json"),
      ],
      { encoding: "utf8" },
    );
    const theirs = new Set<string>(
      (JSON.parse(readFileSync(join(dir, "o.json"), "utf8")).violations as { rule: string }[]).map(
        (v) => v.rule,
      ),
    );
    theirs.delete("COST_MISMATCH");
    expect([...ours].sort()).toEqual([...theirs].sort());
  });
});
