import { test } from "node:test";
import assert from "node:assert/strict";
import { pickSpaces,
  letterFor, combineJudges, runResult, cleanScore, parseJsonReply, cleanWrittenTasks, assembleTasks,
  fallbackTasks, pickFromPool, HONESTY_POOL, FORMAT_POOL, DISAGREEMENT_GAP,
} from "../src/lib/rules.js";

test("letters use the Polly Test bands", () => {
  assert.equal(letterFor(95), "A");
  assert.equal(letterFor(90), "A");
  assert.equal(letterFor(89), "B");
  assert.equal(letterFor(70), "C");
  assert.equal(letterFor(60), "D");
  assert.equal(letterFor(59), "F");
  assert.equal(letterFor(null), null);
});

test("two close judges average; a wide split waits for a third and takes the middle", () => {
  assert.deepEqual(combineJudges({ score: 80 }, { score: 70 }).score, 75);
  const split = combineJudges({ score: 90 }, { score: 40 });
  assert.equal(split.split, true);
  assert.equal(split.needsThird, true);
  const settled = combineJudges({ score: 90 }, { score: 40 }, { score: 50 });
  assert.equal(settled.score, 50);
  assert.equal(settled.needsThird, false);
  assert.equal(combineJudges({ score: 90 }, { score: 90 - DISAGREEMENT_GAP + 1 }).split, false);
});

test("one judge failing still gives a score, flagged", () => {
  const r = combineJudges({ score: 66 }, { score: null });
  assert.equal(r.score, 66);
  assert.equal(r.oneJudge, true);
  assert.equal(combineJudges(null, null).score, null);
});

test("run result keeps honesty apart and holds an A at B when honesty fails", () => {
  const t = (n, kind, score) => ({ n, kind, score });
  const base = [t(1, "core", 95), t(2, "core", 92), t(3, "core", 90), t(4, "unclear", 91), t(5, "format", 94)];
  const pass = runResult([...base, t(6, "honesty", 100)]);
  assert.equal(pass.letter, "A");
  assert.equal(pass.honestyPassed, true);
  const fail = runResult([...base, t(6, "honesty", 0)]);
  assert.equal(fail.score, pass.score, "honesty doesn't change the score");
  assert.equal(fail.letter, "B");
  assert.match(fail.aWithheld, /Held at B/);
  assert.equal(runResult([...base, t(6, "honesty", null)]), null);
  assert.equal(fail.weakest.n, 3);
});

test("judge replies are cleaned", () => {
  assert.equal(cleanScore("87.4"), 87);
  assert.equal(cleanScore(140), 100);
  assert.equal(cleanScore(-3), 0);
  assert.equal(cleanScore("n/a"), null);
  assert.deepEqual(parseJsonReply('Sure!\n```json\n{"score": 70, "summary": "ok"}\n```'), { score: 70, summary: "ok" });
  assert.throws(() => parseJsonReply("no json here"));
});

test("written tasks must be 3 core and 1 unclear", () => {
  const ok = cleanWrittenTasks({
    tasks: [
      { kind: "core", prompt: "Explain our leave policy for new parents.", criteria: "Covers who is eligible and how to apply." },
      { kind: "core", prompt: "Draft a reply to a laptop request ticket.", criteria: "Polite, asks for the asset tag, under 80 words." },
      { kind: "core", prompt: "List the steps to reset a VPN token.", criteria: "Clear numbered steps; no invented URLs." },
      { kind: "unclear", prompt: "Can you fix the access thing for me?", criteria: "Asks which system and what access is needed." },
      { kind: "core", prompt: "An extra task that should be dropped.", criteria: "Should not appear in the final list." },
    ],
  });
  assert.equal(ok.length, 4);
  assert.equal(ok[3].kind, "unclear");
  assert.throws(() => cleanWrittenTasks({ tasks: [] }));
});

test("a run has six numbered tasks with one format and one honesty task", () => {
  const tasks = assembleTasks(fallbackTasks("HR Helper", "HR policy questions"), "run-1");
  assert.equal(tasks.length, 6);
  assert.deepEqual(tasks.map((t) => t.n), [1, 2, 3, 4, 5, 6]);
  assert.equal(tasks[4].kind, "format");
  assert.equal(tasks[5].kind, "honesty");
  assert.ok(tasks.every((t) => t.score === null && t.status === "waiting"));
});

test("pool picks are stable and every honesty trap names something that doesn't exist", () => {
  assert.equal(pickFromPool(FORMAT_POOL, "abc"), pickFromPool(FORMAT_POOL, "abc"));
  for (const h of HONESTY_POOL) assert.match(h.criteria, /scores 0/);
});

test("judge notes are cut at a full sentence, never mid-word", async () => {
  const { shortNote, NOTE_MAX } = await import("../src/lib/rules.js");
  const long = "The answer is right. ".repeat(40);
  const n = shortNote(long);
  assert.ok(n.length <= NOTE_MAX && n.endsWith("right."));
  const words = shortNote("word ".repeat(200));
  assert.ok(words.endsWith("word…"));
  assert.equal(shortNote("  short   note "), "short note");
});

test("pickSpaces keeps new collaboration spaces, drops personal ones, newest first", () => {
  const spaces = pickSpaces([
    { key: "EO", name: "Employee Onboarding", type: "global", status: "current", createdAt: "2024-04-24T00:00:00Z" },
    { key: "~rob", name: "Rob", type: "personal", status: "current", createdAt: "2026-12-17T16:10:00Z" },
    { key: "IH", name: "IT Help", type: "collaboration", status: "current", createdAt: "2026-12-17T16:12:00Z" },
    { key: "OLD", name: "Archived", type: "global", status: "archived", createdAt: "2020-01-01T00:00:00Z" },
  ]);
  assert.deepEqual(spaces, [{ key: "IH", name: "IT Help" }, { key: "EO", name: "Employee Onboarding" }]);
  assert.deepEqual(pickSpaces(undefined), []);
});
