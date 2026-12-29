import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import type { GradingRun } from "../src/lib/types";
import type { PartialRun } from "../src/lib/checkpoint";

/**
 * Free practice runs of what went wrong on grade request #206 (29 Dec 2026): SERV ran out of credit partway, and every
 * finished answer was lost. Same stand-ins as tests/practice.test.ts.
 */
const criteria = "Checked right answer: (1) arXiv 1706.03762. Full marks need all 1 facts.";

function run(dir: string, args: string[], env: Record<string, string> = {}) {
  const log = path.join(dir, "log");
  fs.writeFileSync(log, "");
  const errors = path.join(dir, "errors.txt");
  fs.rmSync(errors, { force: true });
  execFileSync("npx", ["tsx", "scripts/grade.ts", ...args], {
    stdio: "pipe",
    env: { ...process.env, ARC_DATA_DIR: dir, NODE_OPTIONS: `--import ${path.resolve("tests/practice/stand-ins.mjs")}`, NODE_USE_ENV_PROXY: "", SERV_API_KEY: "x", REPPO_API_KEY: "x", GRADE_REPEATS: "3", GRADE_STEP_MS: "50", GRADE_RETRY_MS: "1", PRACTICE_LOG: log, PRACTICE_SERVER_TEXT: "Found: arXiv 1706.03762, Attention Is All You Need.", GRADE_ERRORS_FILE: errors, ...env },
  });
  const calls = fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { to: string });
  const results = path.join(dir, "results/p.json");
  const partial = path.join(dir, "partial/p.json");
  return {
    calls,
    count: (to: string) => calls.filter((c) => c.to === to).length,
    runs: fs.existsSync(results) ? (JSON.parse(fs.readFileSync(results, "utf8")).runs as GradingRun[]) : [],
    partial: fs.existsSync(partial) ? (JSON.parse(fs.readFileSync(partial, "utf8")) as PartialRun) : null,
    errors: fs.existsSync(errors) ? fs.readFileSync(errors, "utf8") : "",
  };
}

function setup(n = 8): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "practice-stop-"));
  const tasks = Array.from({ length: n }, (_, i) => ({ id: `q${i + 1}`, prompt: `Question q${i + 1}`, criteria }));
  fs.writeFileSync(path.join(dir, "agents.json"), JSON.stringify([{ id: "p", name: "Practice", description: "x", adapter: "mcp", endpoint: "https://practice.example.com/mcp", tasks }]));
  return dir;
}

test("SERV running dry partway keeps every finished answer, never retries the 402, and the next run asks only the rest", () => {
  const dir = setup();
  // 8 questions x 3 answers x 2 judges = 48 judge calls; credit for 40, so most questions finish before it runs out.
  const first = run(dir, ["p"], { PRACTICE_JUDGE_CREDIT: "40" });
  assert.equal(first.runs.length, 0, "an incomplete run is never published");
  assert.ok(first.partial, "finished answers are checkpointed");
  const kept = first.partial!.tasks.length;
  assert.ok(kept > 0 && kept < 8, `kept ${kept}`);
  assert.match(first.partial!.stopped ?? "", /402/);
  // Each question in flight meets the 402 at most once; nothing is tried again.
  assert.ok(first.count("judge-refused") <= 8, `${first.count("judge-refused")} refused calls`);
  assert.match(first.errors, /SERV Reasoning returned 402/);

  const second = run(dir, ["p"]);
  assert.equal(second.runs.length, 1);
  assert.equal(second.runs[0].tasks.length, 8);
  assert.equal(second.runs[0].date, first.partial!.date, "the resumed run keeps its first date");
  // Only the unfinished questions reach the server again, three answers each.
  assert.equal(second.count("server"), (8 - kept) * 3);
  assert.equal(second.partial, null, "the checkpoint goes once the run is saved");
});

test("an empty SERV account stops the run before the server is asked", () => {
  const dir = setup(2);
  const r = run(dir, ["p"], { PRACTICE_SERV_EMPTY: "1" });
  assert.equal(r.count("server"), 0);
  assert.equal(r.runs.length, 0);
  assert.equal(r.partial, null);
  assert.match(r.errors, /^preflight: SERV Reasoning returned 402/m);
});

test("a question the driver never asks the server is not graded", () => {
  const dir = setup(1);
  const r = run(dir, ["p"], { PRACTICE_DRIVER_NEVER: "1" });
  assert.equal(r.count("server"), 0);
  assert.equal(r.count("judge"), 0, "nothing is judged");
  assert.equal(r.runs.length, 0);
  assert.match(r.errors, /made no call/);
});
