import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { MAX_ANSWERS, waitingTrials } from "../scripts/trial";

const q = (id: string, kind: string) => ({ id, kind, prompt: `Question ${id} SECRET`, criteria: "Checked right answer: (1) arXiv 1706.03762. Full marks need this fact." });
const entry = (n: number) => ({ id: "p", name: "Practice", description: "Looks things up.", adapter: "mcp", endpoint: "https://practice.example.com/mcp", tasks: Array.from({ length: n }, (_, i) => q(`q${i}`, i ? "multi-page" : "changed")) });
const bankWith = (x: unknown) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trial-"));
  fs.mkdirSync(path.join(dir, "trial"));
  fs.writeFileSync(path.join(dir, "trial/p.json"), JSON.stringify(x));
  return dir;
};

test("a trial never asks more than was agreed, or a question nobody looked up", () => {
  assert.throws(() => waitingTrials(path.join(bankWith(entry(MAX_ANSWERS + 1)), "trial")), /12 at most/);
  assert.throws(() => waitingTrials(path.join(bankWith({ ...entry(1), tasks: [{ ...q("a", "core"), criteria: "x" }] }), "trial")), /nobody has looked up/);
  assert.equal(waitingTrials(path.join(bankWith(entry(6)), "trial")).length, 1);
});

test("a trial asks each question once, keeps everything in the private bank and prints no question", () => {
  const dir = bankWith(entry(6));
  const log = path.join(dir, "log");
  fs.writeFileSync(log, "");
  const run = (score: string) =>
    spawnSync("npx", ["tsx", "scripts/trial.ts", "run"], { encoding: "utf8", env: { ...process.env, TASK_BANK_DIR: dir, NODE_OPTIONS: `--import ${path.resolve("tests/practice/stand-ins.mjs")}`, SERV_API_KEY: "x", REPPO_API_KEY: "x", PRACTICE_NOW: "2027-01-05T09:00:00Z", PRACTICE_LOG: log, PRACTICE_SCORE: score, GRADE_STEP_MS: "50", GRADE_RETRY_MS: "20" } });
  // Every answer scores low, so the first one would stop a real test for a look.
  const r = run("20");
  assert.equal(r.status, 0, r.stdout + r.stderr + fs.readFileSync(path.join(dir, "trial/results/p/log.txt"), "utf8"));
  assert.match(r.stdout, /p: 6 answers in, \$0\.\d\d/);
  assert.doesNotMatch(r.stdout + r.stderr, /SECRET|1706/);
  const calls = fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).to);
  assert.equal(calls.filter((c) => c === "server").length, 6);
  assert.equal(calls.filter((c) => c === "reppo").length, 0);
  assert.deepEqual(fs.readdirSync(path.join(dir, "trial")), ["results"], "the questions are used up");
  assert.ok(fs.existsSync(path.join(dir, "trial/results/p/questions.json")));
  assert.match(run("20").stdout, /No trial questions are waiting/);
});
