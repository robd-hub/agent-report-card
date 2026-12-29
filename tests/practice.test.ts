import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import type { GradingRun, TaskResult } from "../src/lib/types";
import type { Unfinished } from "../src/lib/unfinished";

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

interface Practice {
  args: string[];
  scores?: number;
  plan?: boolean;
  published?: GradingRun;
  /** Carries on in the folder an earlier practice run left behind. */
  dir?: string;
  env?: Record<string, string>;
  description?: string;
}
function practice(opts: Practice) {
  const dir = opts.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), "practice-"));
  const put = (f: string, x: unknown) => (fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }), fs.writeFileSync(path.join(dir, f), JSON.stringify(x)));
  put("agents.json", [{ id: "p", name: "Practice", description: opts.description ?? "Looks things up.", adapter: "mcp", endpoint: "https://practice.example.com/mcp", tasks: ids.map(task) }]);
  if (opts.plan !== false && !opts.dir) put("redo/p.json", { agentId: "p", reason: "Tester fault.", ask: ["made-up"], rejudge: ["long"], run: oldRun });
  if (opts.published) put("results/p.json", { agentId: "p", runs: [opts.published] });
  const log = path.join(dir, "log");
  fs.writeFileSync(log, "");
  const outcomeFile = path.join(dir, "outcome.json");
  const run = spawnSync("npx", ["tsx", "scripts/grade.ts", ...opts.args], {
    encoding: "utf8",
    env: { ...process.env, ARC_DATA_DIR: dir, NODE_OPTIONS: `--import ${path.resolve("tests/practice/stand-ins.mjs")}`, NODE_USE_ENV_PROXY: "", SERV_API_KEY: "x", REPPO_API_KEY: "x", GRADE_REPEATS: "3", GRADE_STEP_MS: "50", GRADE_RETRY_MS: "20", GRADE_OUTCOME_FILE: outcomeFile, GRADE_ERRORS_FILE: path.join(dir, "errors"), GITHUB_STEP_SUMMARY: "", ...opts.env, PRACTICE_LOG: log, ...(opts.scores === undefined ? {} : { PRACTICE_REPPO_SCORES: String(opts.scores) }) },
  });
  const calls = fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const file = path.join(dir, "results/p.json");
  const unfinishedFile = path.join(dir, "unfinished/p.json");
  const unfinished = fs.existsSync(unfinishedFile) ? (JSON.parse(fs.readFileSync(unfinishedFile, "utf8")) as Unfinished) : null;
  const outcome = fs.existsSync(outcomeFile) ? JSON.parse(fs.readFileSync(outcomeFile, "utf8")) : null;
  return { calls, dir, code: run.status, log: run.stdout + run.stderr, unfinished, outcome, runs: fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")).runs as GradingRun[]) : [], planLeft: fs.existsSync(path.join(dir, "redo/p.json")) };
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

test("running out of Reppo credit publishes nothing, loses nothing, and picks up later", () => {
  const first = practice({ args: ["--redo"], scores: 1 });
  assert.equal(first.runs.length, 0, "a grade with missing scores is not published");
  assert.equal(first.code, 3);
  assert.equal(first.outcome.kind, "blocked");
  assert.match(first.outcome.reason, /Reppo is out of credit/);
  const run = first.unfinished!.run!;
  assert.equal(run.tasks.filter((t) => t.reppo.status === "queued").length, 2);
  assert.ok(run.tasks.every((t) => !t.reppoRetried));
  const later = practice({ args: ["--watch", "p"], dir: first.dir });
  assert.equal(count(later.calls, "reppo"), 2);
  assert.equal(count(later.calls, "server"), 0);
  assert.equal(later.runs[0].provisional, false);
  assert.equal(later.unfinished, null);
  assert.equal(later.code, 0);
});

test("with no plan, --redo does and spends nothing", () => {
  const { calls, runs } = practice({ args: ["--redo"], plan: false });
  assert.equal(calls.length, 0);
  assert.equal(runs.length, 0);
});

const full = (o: Omit<Practice, "args"> & { args?: string[] } = {}) => practice({ args: ["p"], plan: false, ...o });
const answersIn = (u: Unfinished | null) => Object.values(u?.answers ?? {}).flatMap((a) => a.saved).filter(Boolean).length;

test("a full test ends Accepted: 24 answers, two judges each, Reppo on all 8, one summary", () => {
  const r = full({ env: { PRACTICE_CREDITS: "3520", GRADE_ORIGIN: "requested" } });
  assert.equal(r.code, 0, r.log);
  assert.match(r.log, /ACCEPTED Practice: A 100/);
  assert.equal(r.outcome.kind, "accepted");
  assert.equal(r.runs.length, 1);
  assert.equal(r.runs[0].provisional, false);
  assert.equal(r.runs[0].origin, "requested");
  assert.equal(r.unfinished, null);
  assert.equal(count(r.calls, "server"), 24);
  assert.equal(count(r.calls, "judge"), 48);
  assert.equal(count(r.calls, "reppo"), 8);
  assert.equal(count(r.calls, "summary"), 1);
});

for (const [name, env, why] of [
  ["SERV is out of credit", { PRACTICE_SERV_CALLS: "0" }, /SERV Reasoning returned 402/],
  ["Reppo can't cover the test", { PRACTICE_CREDITS: "3000" }, /Reppo has 3000 credits and this test can need 3520/],
  ["the server wants a key", { PRACTICE_SERVER: "401" }, /returned 401/],
  ["the server is down", { PRACTICE_SERVER: "down" }, /ECONNREFUSED/],
] as [string, Record<string, string>, RegExp][])
  test(`preflight: when ${name}, it ends Blocked before asking anything`, () => {
    const r = full({ env });
    assert.equal(r.code, 3, r.log);
    assert.equal(r.outcome.kind, "blocked");
    assert.match(r.outcome.reason, why);
    for (const to of ["server", "judge", "driver", "reppo"]) assert.equal(count(r.calls, to), 0, to);
    assert.equal(r.runs.length, 0);
  });

test("SERV running dry partway ends Blocked, and carrying on asks and pays for only what is missing", () => {
  const first = full({ env: { PRACTICE_SERV_CALLS: "60" } });
  assert.equal(first.code, 3, first.log);
  assert.equal(first.outcome.kind, "blocked");
  assert.equal(first.outcome.ours, true);
  assert.equal(first.runs.length, 0);
  const kept = answersIn(first.unfinished);
  assert.ok(kept > 0 && kept < 24, `${kept} answers kept`);
  const second = practice({ args: ["--resume"], dir: first.dir });
  assert.equal(second.code, 0, second.log);
  assert.equal(second.runs[0].grade, "A");
  assert.equal(second.unfinished, null);
  assert.equal(count(second.calls, "server"), 24 - kept, "no saved answer is asked again");
  assert.equal(count(first.calls, "judge") + count(second.calls, "judge"), 48, "no saved score is paid for again");
});

test("a run killed halfway keeps every answer it had, and carries on from there", () => {
  const first = full({ env: { PRACTICE_CRASH_AFTER: "70" } });
  assert.equal(first.runs.length, 0);
  const kept = answersIn(first.unfinished);
  assert.ok(kept > 0, "answers were saved before the crash");
  const second = practice({ args: ["--resume"], dir: first.dir });
  assert.equal(second.runs[0].grade, "A", second.log);
  assert.equal(count(second.calls, "server"), 24 - kept);
});

test("a fresh test asks everything again, even when an old try was left behind", () => {
  const first = full({ env: { PRACTICE_SERV_CALLS: "60" } });
  const fresh = full({ dir: first.dir });
  assert.equal(count(fresh.calls, "server"), 24);
  assert.equal(fresh.code, 0);
});

test("a grade published as provisional before rulebook 4.6 is finished in its place", () => {
  const r = practice({ args: ["--watch", "p"], plan: false, published: oldRun });
  assert.equal(r.runs.length, 1);
  assert.equal(r.runs[0].provisional, false, r.log);
  assert.equal(count(r.calls, "reppo"), 1);
});

test("a free marketplace test run is Accepted on the two cheap judges, with no Reppo", () => {
  const r = full({ env: { GRADE_TEST_RUN: "1", REPPO_API_KEY: "" } });
  assert.equal(r.code, 0, r.log);
  assert.equal(count(r.calls, "reppo"), 0);
  assert.equal(r.runs[0].provisional, false);
});

test("a judge that forgets the score is asked again; one that never gives it ends Exhausted", () => {
  assert.equal(full({ env: { PRACTICE_BAD_SCORES: "2" } }).code, 0);
  const r = full({ env: { PRACTICE_BAD_SCORES: "1000" } });
  assert.equal(r.outcome.kind, "exhausted", r.log);
  assert.match(r.outcome.reason, /with a score.*tried 3 times/);
  assert.equal(r.runs.length, 0);
  assert.equal(count(r.calls, "reppo"), 0);
});

test("a lost connection to Reppo never sends, or pays for, the same answer twice", () => {
  const r = full({ env: { PRACTICE_REPPO_LOST: "6" } });
  assert.equal(r.code, 0, r.log);
  assert.equal(count(r.calls, "reppo"), 8);
});

test("the done gate stops queued replies and refusals before any Reppo credit is spent", () => {
  const queued = full({ env: { PRACTICE_ANSWER: "Job queued successfully." } });
  assert.equal(queued.outcome.kind, "blocked", queued.log);
  assert.match(queued.outcome.reason, /only says the job was queued/);
  const refusal = full({ description: "I'm sorry, but I can't help with that request." });
  assert.match(refusal.outcome.reason, /description of Practice is missing or is an error message/);
  for (const r of [queued, refusal]) {
    assert.equal(r.runs.length, 0);
    assert.equal(count(r.calls, "reppo"), 0);
  }
});

test("a refusal in the written summary is caught after judging, with every score kept", () => {
  const r = full({ env: { PRACTICE_SUMMARY: "I'm sorry, I can't help with that." } });
  assert.equal(r.outcome.kind, "blocked", r.log);
  assert.match(r.outcome.reason, /summary/);
  assert.equal(r.runs.length, 0);
  const again = practice({ args: ["--resume"], dir: r.dir });
  assert.equal(again.runs[0].grade, "A");
  assert.deepEqual(again.calls.map((c) => c.to), ["summary"]);
});

/** The Peek script, on three practice servers. */
function peeks(mode: "peek" | "deep", env: Record<string, string> = {}, opts: { dir?: string; extra?: string[] } = {}) {
  const dir = opts.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), "peeks-"));
  fs.mkdirSync(path.join(dir, "data/peek-batch"), { recursive: true });
  const servers = [1, 2, 3].map((n) => ({ name: `s${n}`, endpoint: `https://practice.example.com/mcp/${n}`, whatItDoes: "Looks things up.", open: true }));
  fs.writeFileSync(path.join(dir, "data/peek-batch/probe.json"), JSON.stringify(servers));
  const log = path.join(dir, "log");
  fs.writeFileSync(log, "");
  const r = spawnSync(path.resolve("node_modules/.bin/tsx"), [path.resolve("scripts/peek-batch.ts"), mode, "--max", "3", ...(opts.extra ?? [])], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, NODE_OPTIONS: `--import ${path.resolve("tests/practice/stand-ins.mjs")}`, NODE_USE_ENV_PROXY: "", SERV_API_KEY: "x", GRADE_RETRY_MS: "20", PRACTICE_LOG: log, PEEK_BATCH_SECRET: "x", PARROT_URL: "https://parrot.example.com", GITHUB_STEP_SUMMARY: "", DEEP_SEAL_KEY: "", ...env },
  });
  const out = path.join(dir, `data/peek-batch/${mode === "peek" ? "peeks" : "deep"}.json`);
  const calls = fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return { dir, code: r.status, log: r.stdout + r.stderr, calls, saved: fs.existsSync(out) ? (JSON.parse(fs.readFileSync(out, "utf8")) as { name: string }[]) : [], sent: calls.filter((c) => c.to === "parrot").flatMap((c) => c.names as string[]) };
}

for (const mode of ["peek", "deep"] as const) {
  const what = mode === "peek" ? "Polly Peek" : "Deep Peek";
  test(`${what}: a good batch ends Accepted with every server saved`, () => {
    const r = peeks(mode);
    assert.equal(r.code, 0, r.log);
    assert.match(r.log, new RegExp(`ACCEPTED ${what} batch`));
    assert.equal(r.saved.length, 3);
    if (mode === "peek") assert.deepEqual(r.sent.sort(), ["s1", "s2", "s3"]);
  });

  test(`${what}: no SERV credit ends Blocked before any server is called`, () => {
    const r = peeks(mode, { PRACTICE_SERV_CALLS: "0" });
    assert.equal(r.code, 3, r.log);
    assert.match(r.log, /BLOCKED .*402.*No server was checked/);
    assert.equal(count(r.calls, "server"), 0);
  });

  test(`${what}: SERV running dry partway keeps what is done, and --resume checks only the rest`, () => {
    // The preflight call, one whole check, and the start of the next.
    const first = peeks(mode, { PRACTICE_SERV_CALLS: mode === "peek" ? "6" : "4" });
    assert.equal(first.code, 3, first.log);
    assert.match(first.log, /BLOCKED .*out of credit.*2 server\(s\) got no result/);
    assert.deepEqual(first.saved.map((s) => s.name), ["s1"]);
    if (mode === "peek") assert.deepEqual(first.sent, ["s1"], "a finished Peek is still delivered");
    const second = peeks(mode, {}, { dir: first.dir, extra: ["--resume"] });
    assert.equal(second.code, 0, second.log);
    assert.deepEqual(second.saved.map((s) => s.name), ["s1", "s2", "s3"]);
    assert.ok(!JSON.stringify(second.calls).includes("mcp/1"));
  });

  test(`${what}: a judge that never scores is our fault, so no server gets a result`, () => {
    const r = peeks(mode, { PRACTICE_BAD_SCORES: "1000" });
    assert.equal(r.code, 3, r.log);
    assert.match(r.log, /EXHAUSTED/);
    assert.equal(r.saved.length, 0);
  });
}

test("Polly Peek: results Agent Parrot didn't take are sent again; if it never does, the batch says so", () => {
  assert.equal(peeks("peek", { PRACTICE_PARROT_LOST: "2" }).sent.length, 3);
  const r = peeks("peek", { PRACTICE_PARROT_LOST: "100" });
  assert.equal(r.code, 3);
  assert.match(r.log, /EXHAUSTED .*3 finished Peek\(s\) couldn't be delivered/);
});
