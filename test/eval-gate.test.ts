import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * PA#4 criterion 1: the eval is a gate. These tests read the workflow as text, so removing a part of the
 * gate (a flag that lets it pass, the real agent run, the exit code) turns one of them red.
 */
const WORKFLOW = ".github/workflows/eval.yml";
const text = () => readFileSync(WORKFLOW, "utf8");
const code = () =>
  text()
    .split("\n")
    .filter((l) => !l.trim().startsWith("#"))
    .join("\n");

describe("the eval gate workflow", () => {
  it("exists and has a job named eval", () => {
    expect(existsSync(WORKFLOW)).toBe(true);
    expect(code()).toMatch(/^ {2}eval:\s*$/m);
  });

  it("runs on pull requests and on the pa4 tag", () => {
    expect(code()).toMatch(/pull_request/);
    expect(code()).toMatch(/tags:\s*\[[^\]]*"pa4"/);
  });

  it("cannot pass when eval.mjs fails: no continue-on-error, no `|| true`, no `exit 0`", () => {
    expect(code()).not.toMatch(/continue-on-error/);
    expect(code()).not.toMatch(/\|\|\s*true/);
    expect(code()).not.toMatch(/\bexit\s+0\b/);
    expect(code()).not.toMatch(/set \+e/);
  });

  it("runs the real agent in the job, then eval.mjs on its own output", () => {
    expect(code()).toMatch(/npm run agent --/);
    expect(code()).toMatch(/node travel-eval\/eval\.mjs/);
    expect(code()).toMatch(/--plans \$\{?\{?\s*[^ ]*\/plans\.jsonl/);
    expect(code()).toMatch(/--tools \$\{?\{?\s*[^ ]*\/tool-log\.jsonl/);
  });

  it("never scores a plans file that is committed in the repository", () => {
    expect(code()).not.toMatch(/--plans\s+runs\//);
    expect(code()).not.toMatch(/--plans\s+\S*dev-1/);
  });

  it("scores the dev set and our own requests", () => {
    expect(code()).toMatch(/travel-eval\/dev-set\/requests\.jsonl/);
    expect(code()).toMatch(/travel-eval\/own\/requests\.jsonl/);
  });

  it("uses the model key from a secret and never prints it", () => {
    expect(code()).toMatch(/MODEL_API_KEY:\s*\$\{\{\s*secrets\.MODEL_API_KEY\s*\}\}/);
    expect(code()).not.toMatch(/echo[^\n]*MODEL_API_KEY/);
    expect(code()).not.toMatch(/set -x/);
  });

  it("runs eval.mjs on Node 22 or later (it needs it)", () => {
    expect(code()).toMatch(/node-version:\s*22/);
  });

  it("does not change the published files: it checks them against their hashes first", () => {
    expect(code()).toMatch(/sha256sum -c travel-eval\/PUBLISHED\.sha256/);
  });
});

describe("the published files", () => {
  it("match their recorded hashes (eval.mjs, dev set, shared data)", () => {
    const manifest = readFileSync("travel-eval/PUBLISHED.sha256", "utf8")
      .split(/\r?\n/)
      .filter((l) => l.trim() !== "");
    expect(manifest.length).toBeGreaterThan(0);
    for (const line of manifest) {
      const m = /^([0-9a-f]{64})\s+(.+)$/.exec(line.trim());
      expect(m, `bad sha256 line: ${line}`).not.toBeNull();
      const [, expected, filePath] = m!;
      const actual = createHash("sha256").update(readFileSync(filePath!)).digest("hex");
      expect(actual, filePath).toBe(expected);
    }
  });
});
