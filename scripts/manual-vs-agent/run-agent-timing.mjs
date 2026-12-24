#!/usr/bin/env node
import { randomUUID } from "node:crypto";
/**
 * Times the agent-mode flow (propose -> confirm -> save) for a fixed set of requests, against a
 * running instance of this app — local dev or the deployed service, your choice via --base-url.
 *
 * This calls the real model through the real app; it is a one-off operational script, not a test
 * (CLAUDE.md's "never call a real model in unit tests" is about the vitest suite, which this is not
 * part of and which never imports it).
 *
 * Usage:
 *   node scripts/manual-vs-agent/run-agent-timing.mjs \
 *     --base-url http://localhost:3000 \
 *     --username u1 --password <see PA3.md> \
 *     --requests scripts/manual-vs-agent/requests.json \
 *     --out scripts/manual-vs-agent/results-agent.csv
 *
 * For each request: creates one fresh group, times from the POST /groups/{id}/proposals call to a
 * successful POST /plans/{id}/save (wall clock, milliseconds, including network and model time — the
 * same kind of time a person waits through, which is what this is being compared against). The
 * confirmation step always pins every proposed place and removes none, so the agent side needs no
 * human judgment call that would make the timing about a person's decision speed instead of the
 * agent's — see docs/manual-vs-agent.md for why that is the fair comparison point.
 */

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
}

const baseUrl = arg("base-url", "http://localhost:3000");
const username = arg("username");
const password = arg("password");
const requestsPath = arg("requests", "scripts/manual-vs-agent/requests.json");
const outPath = arg("out", "scripts/manual-vs-agent/results-agent.csv");

if (!username || !password) {
  console.error(
    "Usage: --username <id> --password <pw> [--base-url ...] [--requests ...] [--out ...]",
  );
  process.exit(1);
}

async function call(method, path, token, body, extraHeaders = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...extraHeaders,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(json)}`);
  }
  return json;
}

async function main() {
  const requests = JSON.parse(
    await (await import("node:fs/promises")).readFile(requestsPath, "utf8"),
  );
  const { token } = await call("POST", "/auth/login", undefined, { username, password });

  const rows = ["id,date,elapsedMs,saved,violations,note"];
  for (const r of requests) {
    const group = await call("POST", "/groups", token, {
      name: `manual-vs-agent ${r.id}`,
      total: 5_000_000,
    });
    const start = Date.now();
    let saved = false;
    let violations = -1;
    let note = "";
    try {
      const proposal = await call("POST", `/groups/${group.id}/proposals`, token, {
        date: r.date,
        preferences: r.preferences,
      });
      const confirmed = await call("POST", `/proposals/${proposal.id}/confirm`, token, {
        pinned: proposal.places.map((p) => p.id),
        removed: [],
      });
      violations = confirmed.violations?.length ?? 0;
      await call(
        "POST",
        `/plans/${confirmed.id}/save`,
        token,
        { confirmed: true },
        { "Idempotency-Key": randomUUID() },
      );
      saved = true;
    } catch (e) {
      note = String(e).replaceAll(",", ";").replaceAll("\n", " ");
    }
    const elapsedMs = Date.now() - start;
    rows.push(`${r.id},${r.date},${elapsedMs},${saved},${violations},"${note}"`);
    console.log(
      `${r.id}: ${elapsedMs}ms, saved=${saved}, violations=${violations}${note ? `, ${note}` : ""}`,
    );
  }

  await (await import("node:fs/promises")).writeFile(outPath, rows.join("\n") + "\n", "utf8");
  console.log(`\nWrote ${outPath}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
