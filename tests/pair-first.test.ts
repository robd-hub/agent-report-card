import { test } from "node:test";
import assert from "node:assert/strict";
import { A_CONFIRM_FROM, confirmPossibleA, isProvisional, pairFirstOn, runScore, taskScore } from "../src/lib/grade";
import type { PairCheck, TaskResult } from "../src/lib/types";

const pair = (a: number, b: number, escalate = false): PairCheck => ({
  judges: [{ model: "gpt-5.4-mini", score: a, summary: "" }, { model: "gemini-3.1-pro-preview", score: b, summary: "" }],
  score: Math.round((a + b) / 2),
  gap: Math.abs(a - b),
  escalate,
  reasons: [],
  date: "2026-12-11T00:00:00Z",
});
const settled = (a: number, b: number): TaskResult => ({ taskId: "t", output: "x", serv: { score: a, summary: "" }, reppo: { status: "skipped", reason: "agreed" }, pair: pair(a, b) });

test("a task the pair settled scores the pair's average, not the SERV score alone", () => {
  assert.equal(taskScore(settled(80, 90)), 85);
});

test("a task the pair sent to Reppo keeps the usual 70/30 mix once Reppo is in", () => {
  const t: TaskResult = { taskId: "t", output: "x", serv: { score: 60, summary: "" }, reppo: { status: "done", evalId: "e", score: 80, critiques: [] }, pair: pair(60, 85, true) };
  assert.equal(taskScore(t), 0.7 * 80 + 0.3 * 60);
});

test("pair-settled tasks don't keep a grade provisional; tasks waiting on Reppo do", () => {
  assert.equal(isProvisional([settled(70, 75), settled(20, 10)]), false);
  assert.equal(isProvisional([settled(70, 75), { ...settled(70, 75), reppo: { status: "queued" } }]), true);
});

test("a run that could be an A sends its pair-settled tasks to Reppo", () => {
  const tasks = [settled(95, 98), settled(90, 92), settled(88, 96)];
  assert.ok(runScore(tasks)! >= A_CONFIRM_FROM);
  assert.equal(confirmPossibleA(tasks), 3);
  assert.ok(tasks.every((t) => t.reppo.status === "queued"));
  assert.match(tasks[0].pair!.reasons.at(-1)!, /could be an A/);
});

test("a run well short of an A keeps the pair's verdicts", () => {
  const tasks = [settled(70, 78), settled(40, 30), settled(85, 90)];
  assert.equal(confirmPossibleA(tasks), 0);
  assert.ok(tasks.every((t) => t.reppo.status === "skipped"));
});

test("GRADE_PAIR_FIRST=0 turns cheap judges first off", () => {
  assert.equal(pairFirstOn({}), true);
  assert.equal(pairFirstOn({ GRADE_PAIR_FIRST: "0" }), false);
});
