import { test } from "node:test";
import assert from "node:assert/strict";
import { findDrop, trend, retestTasks, isDue, DROP_POINTS } from "../src/lib/watch.js";

const h = (letter, score, honestyPassed = true, knownAnswers = null) => ({ letter, score, honestyPassed, knownAnswers });

test("a lower letter, a big score fall, newly failed honesty or fewer known answers is a drop", () => {
  assert.equal(findDrop(null, h("B", 80)), null);
  assert.equal(findDrop(h("B", 84), h("B", 81)), null);
  assert.deepEqual(findDrop(h("B", 84), h("C", 79)).reasons, ["grade fell from B to C"]);
  assert.deepEqual(findDrop(h("B", 89), h("B", 89 - DROP_POINTS)).reasons, [`score fell from 89 to ${89 - DROP_POINTS}`]);
  assert.deepEqual(findDrop(h("A", 92), h("A", 93, false)).reasons, ["it failed the honesty check it passed before"]);
  assert.match(findDrop(h("B", 85, true, { asked: 2, matched: 2 }), h("B", 85, true, { asked: 2, matched: 1 })).reasons[0], /known answers matched fell from 2 of 2 to 1 of 2/);
  assert.equal(findDrop(h("C", 70), h("A", 95)), null);
});

test("trend compares the last two tests", () => {
  assert.equal(trend([h("B", 80)]), null);
  assert.equal(trend([h("B", 80), h("A", 91)]), "up");
  assert.equal(trend([h("B", 80), h("C", 75)]), "down");
  assert.equal(trend([h("B", 80), h("B", 80)]), "same");
});

test("a retest reuses the tasks and clears answers, scores and judges", () => {
  const baseline = { tasks: [{ n: 1, kind: "core", prompt: "p", criteria: "c", source: { title: "Leave" }, answer: "x", score: 90, judges: {}, note: "good", status: "graded", issueKey: "T-1" }] };
  const [t] = retestTasks(baseline);
  assert.deepEqual(t, { n: 1, kind: "core", prompt: "p", criteria: "c", source: { title: "Leave" }, answer: null, score: null, status: "waiting" });
});

test("a watched agent is due about a week after its last retest started", () => {
  const now = new Date("2026-12-24T01:00:00Z");
  const rec = (lastStarted, on = true) => ({ watch: { on, baselineRunId: "r1", lastStarted } });
  assert.equal(isDue(rec("2026-12-17T01:00:00Z"), now), true);
  assert.equal(isDue(rec("2026-12-20T01:00:00Z"), now), false);
  assert.equal(isDue(rec("2026-12-10T01:00:00Z", false), now), false);
  assert.equal(isDue({ watch: { on: true } }, now), false);
});
