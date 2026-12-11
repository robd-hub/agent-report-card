import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_REPEATS, REPEAT_KEEP_CHARS, consistencyOf, middleIndex, repeatRecord, repeatRuns, repeatsFor } from "../src/lib/repeats";
import type { TaskResult } from "../src/lib/types";

test("repeat runs are off unless GRADE_REPEATS asks, and capped", () => {
  assert.equal(repeatRuns({}), 1);
  assert.equal(repeatRuns({ GRADE_REPEATS: "" }), 1);
  assert.equal(repeatRuns({ GRADE_REPEATS: "0" }), 1);
  assert.equal(repeatRuns({ GRADE_REPEATS: "abc" }), 1);
  assert.equal(repeatRuns({ GRADE_REPEATS: "3" }), 3);
  assert.equal(repeatRuns({ GRADE_REPEATS: "50" }), MAX_REPEATS);
});

test("Virtuals ACP agents always answer once, because each answer is a paid job", () => {
  assert.equal(repeatsFor({ adapter: "virtuals-acp" }, { GRADE_REPEATS: "3" }), 1);
  assert.equal(repeatsFor({ adapter: "mcp" }, { GRADE_REPEATS: "3" }), 3);
  assert.equal(repeatsFor({ adapter: "openserv-marketplace" }, { GRADE_REPEATS: "3" }), 3);
});

test("the middle answer is kept; a tie on an even count keeps the lower one; unjudged answers are skipped", () => {
  assert.equal(middleIndex([90, 40, 70]), 2);
  assert.equal(middleIndex([70, 70, 70]), 1);
  assert.equal(middleIndex([80, 60]), 1);
  assert.equal(middleIndex([null, 85, 55]), 2);
  assert.equal(middleIndex([null, null]), 0);
});

test("the repeat record keeps the middle answer, the spread and the other answers cut short", () => {
  const long = "x".repeat(REPEAT_KEEP_CHARS + 50);
  const r = repeatRecord([{ output: long, score: 95 }, { output: "mid", score: 75 }, { output: "low", score: 40 }]);
  assert.deepEqual(r.scores, [95, 75, 40]);
  assert.equal(r.kept, 1);
  assert.equal(r.spread, 55);
  assert.equal(r.others!.length, 2);
  assert.equal(r.others![0].output.length, REPEAT_KEEP_CHARS);
  assert.equal(r.others![1].output, "low");
});

test("a failed answer counts in the record but never as a score", () => {
  const r = repeatRecord([{ output: "a", score: 80 }, { output: "b", score: 90 }, { output: "(no answer: timeout)", score: null }]);
  assert.equal(r.kept, 0);
  assert.equal(r.spread, 10);
});

test("consistency sums up the tasks answered more than once", () => {
  const t = (scores: number[]): TaskResult => ({ taskId: "x", output: "", serv: null, reppo: { status: "skipped", reason: "" }, repeats: repeatRecord(scores.map((s) => ({ output: "", score: s }))) });
  assert.equal(consistencyOf([{ taskId: "a", output: "", serv: null, reppo: { status: "unconfigured" } }]), undefined);
  const c = consistencyOf([t([80, 85, 90]), t([70, 72, 75]), t([20, 90, 60])])!;
  assert.deepEqual(c, { runs: 3, tasks: 3, steady: 2, avgSpread: Math.round((10 + 5 + 70) / 3), label: "uneven" });
  assert.equal(consistencyOf([t([80, 85, 90]), t([70, 72, 75])])!.label, "steady");
});
