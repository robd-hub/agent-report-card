import { test } from "node:test";
import assert from "node:assert/strict";
import { FULL_GRADE_MIX, FULL_GRADE_TASKS, FULL_MCP_MIX, MCP_KINDS, TASK_KINDS, mcpKinds, writtenKinds } from "../src/lib/taskKinds";
import { FULL_MCP_TASKS } from "../src/lib/surveillance";
import { FULL_RANGE_RULE, STRETCH_FROM, scoringRules } from "../src/lib/grade";
import { couldntCheck } from "../src/lib/gradeGuard";
import { STRETCH_RULES, TOUGH_RULES, WRITTEN_TASKS } from "../scripts/auto-grade";

const count = (kinds: string[], k: string) => kinds.filter((x) => x === k).length;

test("a full test stays ten tasks (eight for MCP) and carries hard cases", () => {
  assert.equal(FULL_GRADE_TASKS, 10);
  assert.equal(FULL_MCP_TASKS, 8);
  assert.equal(FULL_GRADE_MIX.stretch, 2);
  assert.equal(FULL_MCP_MIX["multi-page"], 3);
  assert.equal(FULL_MCP_MIX["bad-input"], 1);
  for (const k of Object.keys(FULL_GRADE_MIX)) assert.ok(TASK_KINDS.some((t) => t.kind === k), `${k} has a label`);
});

test("written kinds for a new agent match the full mix", () => {
  const kinds = writtenKinds(WRITTEN_TASKS);
  assert.equal(kinds.length, 8);
  for (const k of ["core", "stretch", "format", "unclear", "scope"] as const) assert.equal(count(kinds, k), FULL_GRADE_MIX[k], k);
  // A regrade keeps two core anchors and writes six: one core, two hard cases and the three others.
  const fresh = writtenKinds(6);
  assert.equal(count(fresh, "core"), 1);
  assert.equal(count(fresh, "stretch"), 2);
  assert.deepEqual(writtenKinds(3), ["core", "core", "core"]);
});

test("an MCP server's eight tasks are two lookups, three over several pages, one change and two traps", () => {
  const kinds = mcpKinds(FULL_MCP_TASKS);
  for (const k of Object.keys(FULL_MCP_MIX) as (keyof typeof FULL_MCP_MIX)[]) assert.equal(count(kinds, k), FULL_MCP_MIX[k], k);
  const account = mcpKinds(FULL_MCP_TASKS, true);
  assert.equal(account.length, 8);
  assert.ok(!account.includes("changed") && !account.includes("retired"), "nobody can look up what changed in a test account");
  assert.ok(kinds.every((k) => MCP_KINDS.includes(k)));
  assert.deepEqual(mcpKinds(2), ["core", "core"]);
});

test("the task writer asks for judgement and a graded scale, not yes or no", () => {
  assert.match(TOUGH_RULES, /yes or no/);
  assert.match(TOUGH_RULES, /graded scale/);
  assert.match(STRETCH_RULES, /easy to miss/);
});

test("judges are told to use the whole range from the day hard cases start", () => {
  const before = new Date(`${STRETCH_FROM}T00:00:00Z`);
  before.setUTCDate(before.getUTCDate() - 1);
  assert.ok(!scoringRules(before).includes(FULL_RANGE_RULE));
  assert.ok(scoringRules(new Date(`${STRETCH_FROM}T12:00:00Z`)).includes(FULL_RANGE_RULE));
});

test("a not-found reply to a bad-input task doesn't stop the grade (the caller leaves bad input out)", () => {
  const notFound = "Tool `get_item` called with {\"id\":\"zz-0000\"} returned an error:\n\nNot found";
  const tasks = [
    { taskId: "bad", output: notFound, score: 100, kind: "bad-input" },
    { taskId: "a", output: notFound, score: 20, kind: "core" },
    { taskId: "b", output: "Tool `get_item` called with {}:\n\n{\"name\":\"Real\"}", score: 90, kind: "core" },
  ];
  assert.ok(couldntCheck(tasks), "counting the bad-input task, two blocked answers would stop the grade");
  assert.equal(couldntCheck(tasks.filter((t) => t.kind !== "bad-input")), null);
});
