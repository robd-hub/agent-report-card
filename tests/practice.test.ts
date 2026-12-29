import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import type { GradingRun, TaskResult } from "../src/lib/types";

/**
 * A free practice run: the real grading script from start to finish, with stand-ins for SERV, Reppo and the server
 * under test (tests/practice/stand-ins.mjs). Run it before any run that costs money.
 */
const HIDDEN = "arXiv:1706.03762";
const criteria = "Checked right answer: (1) arXiv 1706.03762. Full marks need all 1 facts.";
const long = `Tool \`search\` called with {"q":"x"}:\n\n${"a".repeat(60_000)}${HIDDEN}${"b".repeat(60_000)}`;
const ids = ["q1", "q2", "q3", "q4", "q5", "q6", "long", "made-up"];
const task = (id: string) => ({ id, prompt: `Question ${id}`, criteria });
const pair = { judges: [], score: 100, gap: 0, escalate: false, reasons: [], date: "2026-12-29" };
const saved = (id: string): TaskResult =>
  ({ taskId: id, prompt: `Question ${id}`, criteria, output: id === "long" ? long : `Answer ${id}`, serv: { score: 100, summary: "" }, pair, reppo: id === "q1" ? { status: "error", message: "Out of Reppo credits (402)." } : { status: "done", evalId: id, score: 100, critiques: [] } }) as unknown as TaskResult;
const oldRun = { date: "2026-12-29T09:00:00.000Z", tasks: ids.map(saved), score: 98, grade: "A", provisional: true, summary: "", origin: "unsolicited" } as unknown as GradingRun;

function practice(opts: { args: string[]; scores?: number; plan?: boolean; published?: GradingRun }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "practice-"));
  const put = (f: string, x: unknown) => (fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }), fs.writeFileSync(path.join(dir, f), JSON.stringify(x)));
  put("agents.json", [{ id: "p", name: "Practice", description: "x", adapter: "mcp", endpoint: "https://practice.example.com/mcp", tasks: ids.map(task) }]);
  if (opts.plan !== false) put("redo/p.json", { agentId: "p", reason: "Tester fault.", ask: ["made-up"], rejudge: ["long"], run: oldRun });
  if (opts.published) put("results/p.json", { agentId: "p", runs: [opts.published] });
  const log = path.join(dir, "log");
  fs.writeFileSync(log, "");
  execFileSync("npx", ["tsx", "scripts/grade.ts", ...opts.args], {
    stdio: "pipe",
    env: { ...process.env, ARC_DATA_DIR: dir, NODE_OPTIONS: `--import ${path.resolve("tests/practice/stand-ins.mjs")}`, NODE_USE_ENV_PROXY: "", SERV_API_KEY: "x", REPPO_API_KEY: "x", GRADE_REPEATS: "3", GRADE_STEP_MS: "50", PRACTICE_LOG: log, ...(opts.scores === undefined ? {} : { PRACTICE_REPPO_SCORES: String(opts.scores) }) },
  });
  const calls = fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const file = path.join(dir, "results/p.json");
  return { calls, dir, runs: fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")).runs as GradingRun[]) : [], planLeft: fs.existsSync(path.join(dir, "redo/p.json")) };
}
const count = (calls: { to: string }[], to: string) => calls.filter((c) => c.to === to).length;

test("a redo asks only the planned question, judges only what changed, and finishes the grade", () => {
  const { calls, runs, planLeft } = practice({ args: ["--redo"], published: oldRun });
  assert.equal(runs.length, 1, "takes the place of the run it corrects");
  const run = runs[0];
  assert.equal(run.provisional, false);
  assert.equal(run.grade, "A");
  assert.equal(run.origin, "unsolicited");
  assert.deepEqual(run.redone, { reason: "Tester fault.", from: oldRun.date, asked: ["made-up"], rejudged: ["long"] });
  // Three answers to one question, each after the driver was told it must call.
  assert.equal(count(calls, "server"), 3);
  assert.match(run.tasks.at(-1)!.output, /called with .*PEP 99321/);
  // Two judges for those three answers and for the one answer judged again.
  assert.equal(count(calls, "judge"), 8);
  // Reppo: the new answer, the answer judged again, and the one it never scored.
  assert.equal(count(calls, "reppo"), 3);
  assert.equal(run.tasks[1].output, "Answer q2");
  assert.equal(planLeft, false);
});

test("every judge sees a looked-up fact that sat in the part that was cut", () => {
  const { calls } = practice({ args: ["--redo"] });
  const seen = calls.filter((c) => (c.user ?? c.input ?? "").includes("Question long"));
  assert.equal(seen.length, 3);
  for (const c of seen) assert.ok((c.user ?? c.input).includes(HIDDEN));
});

test("running out of Reppo credit stops at once, loses nothing, and picks up later", () => {
  const { runs } = practice({ args: ["--redo"], scores: 1 });
  assert.equal(runs[0].provisional, true);
  assert.equal(runs[0].tasks.filter((t) => t.reppo.status === "queued").length, 2);
  assert.ok(runs[0].tasks.every((t) => !t.reppoRetried));
  const later = practice({ args: ["--watch", "p"], plan: false, published: runs[0] });
  assert.equal(count(later.calls, "reppo"), 2);
  assert.equal(later.runs[0].provisional, false);
});

test("with no plan, --redo does and spends nothing", () => {
  const { calls, runs } = practice({ args: ["--redo"], plan: false });
  assert.equal(calls.length, 0);
  assert.equal(runs.length, 0);
});
