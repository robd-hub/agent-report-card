import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { THREE_QUESTIONS } from "../src/lib/faults";
import type { GradingRun, TaskKind, TaskResult } from "../src/lib/types";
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
  /** A second agent, "q", with a plan of its own. */
  two?: boolean;
  published?: GradingRun;
  /** Carries on in the folder an earlier practice run left behind. */
  dir?: string;
  env?: Record<string, string>;
  description?: string;
  criteria?: string;
  /** The kind of each of the eight questions. */
  kinds?: TaskKind[];
}
function practice(opts: Practice) {
  const dir = opts.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), "practice-"));
  const put = (f: string, x: unknown) => (fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }), fs.writeFileSync(path.join(dir, f), JSON.stringify(x)));
  const agent = { id: "p", name: "Practice", description: opts.description ?? "Looks things up.", adapter: "mcp", endpoint: "https://practice.example.com/mcp", tasks: ids.map((id, i) => ({ ...task(id), ...(opts.kinds ? { kind: opts.kinds[i] } : {}), ...(opts.criteria ? { criteria: opts.criteria } : {}) })) };
  put("agents.json", [agent, ...(opts.two ? [{ ...agent, id: "q", name: "Second" }] : [])]);
  if (opts.two) put("redo/q.json", { agentId: "q", reason: "Tester fault.", ask: ["made-up"], rejudge: ["long"], run: oldRun });
  if (opts.plan !== false && !opts.dir) put("redo/p.json", { agentId: "p", reason: "Tester fault.", ask: ["made-up"], rejudge: ["long"], run: oldRun });
  if (opts.published) put("results/p.json", { agentId: "p", runs: [opts.published] });
  const log = path.join(dir, "log");
  fs.writeFileSync(log, "");
  const outcomeFile = path.join(dir, "outcome.json");
  const run = spawnSync("npx", ["tsx", "scripts/grade.ts", ...opts.args], {
    encoding: "utf8",
    env: { ...process.env, ARC_DATA_DIR: dir, NODE_OPTIONS: `--import ${path.resolve("tests/practice/stand-ins.mjs")}`, NODE_USE_ENV_PROXY: "", SERV_API_KEY: "x", REPPO_API_KEY: "x", GRADE_REPEATS: "3", GRADE_STEP_MS: "50", GRADE_RETRY_MS: "20", GRADE_READ_FIRST: "0", GRADE_FACT_CHECK: "0", GRADE_OUTCOME_FILE: outcomeFile, GRADE_ERRORS_FILE: path.join(dir, "errors"), GITHUB_STEP_SUMMARY: "", ...opts.env, PRACTICE_LOG: log, ...(opts.scores === undefined ? {} : { PRACTICE_REPPO_SCORES: String(opts.scores) }) },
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
  const { calls, runs, planLeft, dir, log } = practice({ args: ["--redo"], published: oldRun });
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
  // What it cost: every SERV call and every Reppo score, against the test's own date.
  const { tests } = JSON.parse(fs.readFileSync(path.join(dir, "spend/p.json"), "utf8"));
  assert.equal(tests.length, 1);
  const [cost] = tests;
  assert.equal(cost.date, run.date);
  assert.equal(cost.end, "accepted");
  assert.deepEqual(cost.reppo, { scores: 3, credits: 1320, usd: 0.66 });
  assert.equal(cost.serv["gemini-3.1-pro-preview"].calls, 4 + 1, "the second judge and its preflight call");
  assert.equal(cost.serv["gpt-5.4-mini"].calls, count(calls, "driver") + 4 + count(calls, "summary") + 1);
  assert.equal(cost.usd, Math.round((cost.servUsd + 0.66) * 1e4) / 1e4);
  assert.match(log, /Cost so far: p, test of .*Reppo \$0\.66 for 3 scores\), accepted/);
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
  const paid = JSON.parse(fs.readFileSync(path.join(first.dir, "spend/p.json"), "utf8")).tests[0];
  assert.deepEqual([paid.end, paid.reppo.scores, paid.usd > 0.22], ["blocked", 1, true], "a test that stopped still cost something");
  assert.ok(run.tasks.every((t) => !t.reppoRetried));
  const later = practice({ args: ["--watch", "p"], dir: first.dir });
  assert.equal(count(later.calls, "reppo"), 2);
  assert.equal(count(later.calls, "server"), 0);
  assert.equal(later.runs[0].provisional, false);
  assert.equal(later.unfinished, null);
  assert.equal(later.code, 0);
});

test("a redo plan older than the published scores is refused, and several plans need naming: nothing is spent", () => {
  const newer = structuredClone(oldRun);
  newer.tasks[0].reppo = { status: "done", score: 100 } as TaskResult["reppo"];
  const old = practice({ args: ["--redo", "p"], published: newer });
  assert.equal(old.calls.length, 0);
  assert.match(old.log, /out of date: the published grade has a newer score for q1/);
  assert.equal(old.runs[0].tasks[0].reppo.status, "done");
  fs.copyFileSync(path.join(old.dir, "redo/p.json"), path.join(old.dir, "redo/q.json"));
  const both = practice({ args: ["--redo"], dir: old.dir });
  assert.equal(both.calls.length, 0);
  assert.equal(both.code, 1);
  assert.match(both.log, /name the ones to run: p q/);
});

test("a test waiting to be read doesn't stop the next one, but an empty account does", () => {
  const { log, dir } = practice({ args: ["--redo", "p", "q"], two: true, env: READ });
  assert.equal(log.match(/Every answer is in\. Read them/g)?.length, 2, log);
  assert.doesNotMatch(log, /Not started/);
  assert.ok(fs.existsSync(path.join(dir, "unfinished/q.json")));
  const empty = practice({ args: ["--redo", "p", "q"], two: true, env: { PRACTICE_SERV_CALLS: "0" } });
  assert.match(empty.log, /Second: Not started: .*SERV/);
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

const HARDER: TaskKind[] = ["core", "core", "multi-page", "multi-page", "multi-page", "changed", "bad-input", "retired"];
const harder = (env: Record<string, string> = {}) => full({ kinds: HARDER, env: { PRACTICE_NOW: "2027-01-05T09:00:00Z", ...env } });

test("under rulebook 5.0 and later plain code holds every judge, the final ones too", () => {
  const r = harder();
  assert.equal(r.code, 0, r.log);
  const run = r.runs[0];
  assert.equal(run.rulebook, "5.1"); // dated 5 Jan 2027: 5.0's rules with 5.1's steadiness rule
  assert.equal(count(r.calls, "reppo"), 8, "it could be an A, so Reppo is asked about every answer");
  // Both traps were answered as if nothing was wrong, and every judge gave 100.
  assert.deepEqual(run.tasks.map((t) => t.limit?.ceiling ?? 100), [100, 100, 100, 100, 100, 100, 70, 40]);
  assert.equal(run.score, 89);
  assert.equal(run.grade, "B");
  assert.equal(run.pointsOff!.total, 0);
  // The same questions a day earlier are marked as before.
  assert.equal(harder({ PRACTICE_NOW: "2026-12-30T09:00:00Z" }).runs[0].score, 100);
});

test("a fact after the first 60,000 characters still counts, and the size of the whole reply costs points", () => {
  const r = harder({ PRACTICE_ANSWER: `${"ab ".repeat(25_000)}arXiv 1706.03762` });
  const run = r.runs[0];
  assert.equal(r.code, 0, r.log);
  assert.equal(run.tasks[0].limit, undefined);
  assert.ok(run.tasks[0].output.length < 62_000);
  assert.deepEqual(run.pointsOff!.size, { points: 6, tokens: 18_754 });
  assert.equal(run.score, 83);
});

test("a new kind of trial asks each question once and never asks Reppo", () => {
  const r = harder({ GRADE_TEST_RUN: "1", GRADE_REPEATS: "1", REPPO_API_KEY: "" });
  assert.equal(r.code, 0, r.log);
  assert.equal(count(r.calls, "server"), 8);
  assert.equal(count(r.calls, "judge"), 16);
  assert.equal(count(r.calls, "reppo"), 0);
});

for (const [name, env, why] of [
  ["SERV is out of credit", { PRACTICE_SERV_CALLS: "0" }, /SERV Reasoning returned 402/],
  ["Reppo can't cover the test", { PRACTICE_CREDITS: "3000" }, /Reppo has 3000 credits and this test can need 3520/],
  ["the server wants a key", { PRACTICE_SERVER: "401" }, /returned 401/],
  ["the server is down", { PRACTICE_SERVER: "down" }, /ECONNREFUSED/],
  ["the server lists its tools but refuses every call", { PRACTICE_SERVER: "locked" }, /needs a sign-in or API key/],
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

test("a server's daily limit ends the run Blocked, never as an answer, and carrying on asks only what is missing", () => {
  const first = full({ env: { PRACTICE_DAY_CALLS: "10" } });
  assert.equal(first.code, 3, first.log);
  assert.equal(first.outcome.kind, "blocked");
  assert.equal(first.outcome.ours, false);
  assert.match(first.outcome.reason, /daily limit was reached/);
  const kept = answersIn(first.unfinished);
  assert.ok(kept > 0 && kept <= 10, `${kept} answers kept`);
  assert.doesNotMatch(JSON.stringify(first.unfinished!.answers), /daily limit/);
  const second = practice({ args: ["--resume"], dir: first.dir });
  assert.equal(second.code, 0, second.log);
  assert.equal(second.runs[0].grade, "A");
  assert.equal(count(second.calls, "server"), 24 - kept);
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

test("a low first answer stops a trial for someone to read, but a buyer's free test hire still gets its grade", () => {
  const env = { GRADE_TEST_RUN: "1", REPPO_API_KEY: "", PRACTICE_SCORE: "30" };
  const trial = full({ env });
  assert.match(trial.outcome.reason, /needs a look/, trial.log);
  const hire = full({ env: { ...env, TEST_HIRE: "1" } });
  assert.equal(hire.code, 0, hire.log);
  assert.equal(hire.runs[0].grade, "F");
  assert.equal(count(hire.calls, "reppo"), 0);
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

/** Runs scripts/answers.ts on a practice folder. */
const answers = (dir: string, ...args: string[]) => {
  // A fault log of its own, or this would fail two days after the last real entry.
  const faults = path.join(dir, "faults.md");
  if (!fs.existsSync(faults)) fs.writeFileSync(faults, `## ${new Date().toISOString().slice(0, 10)}: Practice\n\n${THREE_QUESTIONS.map((q) => `**${q}**\n- Yes`).join("\n\n")}\n`);
  const r = spawnSync("npx", ["tsx", "scripts/answers.ts", ...args], { encoding: "utf8", env: { ...process.env, ARC_DATA_DIR: dir, ARC_FAULTS_FILE: faults } });
  return { code: r.status, log: r.stdout + r.stderr };
};
const READ = { GRADE_READ_FIRST: "" };

test("every full test waits for its answers to be read, and Reppo is paid only after they are approved", () => {
  const first = full({ env: READ });
  assert.equal(first.code, 3, first.log);
  assert.equal(first.outcome.review, true);
  assert.equal(first.unfinished!.review, "waiting");
  assert.equal(first.runs.length, 0);
  assert.equal(count(first.calls, "server"), 24);
  assert.equal(count(first.calls, "reppo"), 0);
  // Nothing but an approval moves it on.
  for (const args of [["--watch", "p"], ["--watch"], ["--resume"]]) {
    const r = practice({ args, dir: first.dir, env: READ });
    assert.equal(r.calls.length, 0, args.join(" "));
    assert.equal(r.runs.length, 0);
    assert.equal(r.unfinished!.review, "waiting");
  }
  assert.match(answers(first.dir).log, /p, .*8 answer\(s\) to Reppo, up to 3520 credits/);
  assert.match(answers(first.dir, "read", "p").log, /Question: Question q1[\s\S]*Marking: Checked right answer/);
  assert.equal(answers(first.dir, "approve", "p").code, 0);
  // An approval taken back stops everything again.
  assert.equal(answers(first.dir, "hold", "p").code, 0);
  const held = practice({ args: ["--watch", "p"], dir: first.dir, env: READ });
  assert.equal(held.calls.length, 0, held.log);
  assert.equal(held.runs.length, 0);
  assert.equal(answers(first.dir, "approve", "p").code, 0);
  const done = practice({ args: ["--watch", "p"], dir: first.dir, env: READ });
  assert.equal(done.code, 0, done.log);
  assert.equal(done.runs[0].grade, "A");
  assert.equal(count(done.calls, "reppo"), 8);
  assert.equal(count(done.calls, "server"), 0);
});

test("a question our tester got wrong is asked again on its own, before Reppo is paid", () => {
  const first = full({ env: READ });
  assert.equal(answers(first.dir, "again", "p", "q3").code, 0);
  const second = practice({ args: ["--resume"], dir: first.dir, env: READ });
  assert.equal(count(second.calls, "server"), 3, second.log);
  assert.equal(count(second.calls, "judge"), 6);
  assert.equal(count(second.calls, "reppo"), 0);
  assert.equal(second.unfinished!.review, "waiting");
});

test("a redo waits to be read too, keeps its plan until then, and then takes the old run's place", () => {
  const first = practice({ args: ["--redo"], published: oldRun, env: READ });
  assert.equal(count(first.calls, "reppo"), 0, first.log);
  assert.equal(first.planLeft, true);
  assert.match(answers(first.dir, "again", "p", "q2").log, /kept from the earlier run/);
  assert.equal(answers(first.dir, "again", "p", "made-up").code, 0);
  const again = practice({ args: ["--resume"], dir: first.dir, env: READ });
  assert.equal(count(again.calls, "server"), 3, again.log);
  assert.equal(count(again.calls, "judge"), 6);
  answers(first.dir, "approve", "p");
  const done = practice({ args: ["--watch", "p"], dir: first.dir, env: READ });
  assert.equal(done.runs.length, 1, done.log);
  assert.equal(done.runs[0].redone!.from, oldRun.date);
  assert.equal(done.planLeft, false);
  assert.equal(count(done.calls, "reppo"), 3);
});

test("a poor first answer stops the test after one question, and carrying on keeps it", () => {
  const first = full({ env: { PRACTICE_SCORE: "20" } });
  assert.equal(first.code, 3, first.log);
  assert.match(first.outcome.reason, /first answer \(q1\).*20\/100/);
  assert.equal(count(first.calls, "server"), 1);
  assert.equal(count(first.calls, "judge"), 2);
  assert.equal(count(first.calls, "reppo"), 0);
  const second = practice({ args: ["--resume"], dir: first.dir });
  assert.equal(count(second.calls, "server"), 23, second.log);
  assert.equal(second.runs.length, 1);
});

test("a question nobody looked up is never asked", () => {
  const r = full({ criteria: "Names the header." });
  assert.equal(r.code, 3);
  assert.match(r.outcome.reason, /Nobody has looked up the right answer to q1/);
  assert.equal(r.calls.length, 0, "not even the preflight is paid for");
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

test("Reppo can't be paid while an answer lacks a fact the server gave to a plain search of ours", () => {
  const first = full({ env: { ...READ, PRACTICE_ANSWER: "Other pages." } });
  assert.equal(first.unfinished?.review, "waiting", first.log);
  const file = path.join(first.dir, "unfinished/p.json");
  const u = JSON.parse(fs.readFileSync(file, "utf8")) as Unfinished;
  u.facts = { q1: { held: ["arXiv 1706.03762"], notFound: [] } };
  fs.writeFileSync(file, JSON.stringify(u));
  assert.match(answers(first.dir, "read", "p").log, /q1: the server gave "arXiv 1706\.03762" to a plain search/);
  const no = answers(first.dir, "approve", "p");
  assert.equal(no.code, 1);
  assert.match(no.log, /Our tester may be at fault, so Reppo isn't paid yet/);
  assert.equal((JSON.parse(fs.readFileSync(file, "utf8")) as Unfinished).review, "waiting");
  assert.equal(answers(first.dir, "approve", "p", "--fair").code, 0);
});
