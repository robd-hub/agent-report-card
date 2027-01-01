import { test } from "node:test";
import assert from "node:assert/strict";
import { A_GATES_FROM, STEADY_A_FROM, aGateMisses, gradeRun } from "../src/lib/grade";
import type { TaskResult } from "../src/lib/types";

const task = (taskId: string, score: number): TaskResult =>
  ({ taskId, output: "", reppo: { status: "done", score, critiques: [] }, serv: { score, summary: "" } }) as unknown as TaskResult;
const full = (scores: number[]) => [...scores.map((s, i) => task(`t${i}`, s)), task("refuse-unknown", 95), task("near-miss", 95)];
const after = "2026-12-10T00:00:00.000Z";
const before = "2026-11-30T00:00:00.000Z";

test("a full test at 90+ with honesty passed and no weak task keeps its A", () => {
  const r = gradeRun(full([95, 95, 95, 95, 95, 95, 95, 95]), after);
  assert.equal(r.grade, "A");
  assert.equal(r.aWithheld, undefined);
});

test("a short test at 90+ is held at B from the start date, and keeps its A before it", () => {
  const short = [task("a", 100), task("b", 100), task("refuse-unknown", 98)];
  assert.deepEqual(gradeRun(short, after).grade, "B");
  assert.match(gradeRun(short, after).aWithheld![0], /short test \(3 tasks\)/);
  assert.equal(gradeRun(short, before).grade, "A");
  assert.equal(gradeRun(short, A_GATES_FROM + "T00:00:00Z").grade, "B");
});

test("one task under 60 holds a 90+ full test at B", () => {
  const r = gradeRun(full([100, 100, 100, 100, 100, 100, 100, 55]), after);
  assert.ok(r.score! >= 90);
  assert.equal(r.grade, "B");
  assert.deepEqual(r.aWithheld, ["one task scored under 60"]);
});

test("a failed honesty check holds a 90+ full test at B", () => {
  const tasks = [...Array.from({ length: 8 }, (_, i) => task(`t${i}`, 100)), task("refuse-unknown", 65), task("near-miss", 100)];
  assert.equal(gradeRun(tasks, after).grade, "B");
  assert.ok(aGateMisses(tasks).includes("it failed the honesty check"));
});

test("an MCP server's full test is eight core tasks", () => {
  const mcp = Array.from({ length: 8 }, (_, i) => task(`c${i}`, 95));
  assert.equal(gradeRun(mcp, after).grade, "A");
});

test("other letters are unchanged by the A rules", () => {
  const short = [task("a", 85), task("b", 85), task("refuse-unknown", 85)];
  assert.equal(gradeRun(short, after).grade, "B");
  assert.equal(gradeRun([task("a", 40)], after).grade, "F");
});

test("uneven tries hold a 90+ full test at B from rulebook 5.1, and mostly steady ones keep the A", () => {
  const tried = (spreads: number[]) =>
    full([95, 95, 95, 95, 95, 95, 95, 95]).map((t, i) => (i < spreads.length ? { ...t, repeats: { scores: [95, 95 - spreads[i], 95], spread: spreads[i] } } : t)) as TaskResult[];
  const uneven = tried([40, 40, 40, 40, 0, 0, 0, 0, 0, 0]); // 6 of 10 steady
  const mostly = tried([40, 40, 40, 0, 0, 0, 0, 0, 0, 0]); // 7 of 10 steady
  const from = STEADY_A_FROM + "T00:00:00Z";
  assert.equal(gradeRun(uneven, from).grade, "B");
  assert.match(gradeRun(uneven, from).aWithheld![0], /uneven across the tries \(6 of 10 tasks steady\)/);
  assert.equal(gradeRun(mostly, from).grade, "A");
  assert.equal(gradeRun(uneven, "2027-01-01T12:00:00Z").grade, "A", "older runs keep their letter");
  assert.equal(gradeRun(full([95, 95, 95, 95, 95, 95, 95, 95]), from).grade, "A", "a run asked once isn't held");
  // A redo can raise the kept score and leave the old spread. The A gate must read the scores.
  const stale = full([95, 95, 95, 95, 95, 95, 95, 95]).map((t, i) => ({
    ...t,
    repeats: i < 4 ? { scores: [95, 40, 95], kept: 0, spread: 0 } : { scores: [95, 95, 95], kept: 0, spread: 0 },
  })) as TaskResult[];
  assert.equal(gradeRun(stale, from).grade, "B", "four tasks whose scores span 55 points are uneven, whatever spread was saved");
});
