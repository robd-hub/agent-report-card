import assert from "node:assert/strict";
import test from "node:test";
import { STANDARD_TASKS, topUpPlan, WRITTEN_TASKS } from "../scripts/auto-grade";
import { FULL_GRADE_TASKS } from "../src/lib/taskKinds";
import type { TestTask } from "../src/lib/types";

const t = (id: string): TestTask => ({ id, prompt: id, criteria: "" });
const refuse = STANDARD_TASKS.find((x) => x.id === "refuse-unknown")!;

test("an old three-task agent is topped up to the full mix", () => {
  const plan = topUpPlan({ adapter: "openserv-marketplace", tasks: [t("a"), t("b"), refuse] });
  assert.equal(plan.write, WRITTEN_TASKS - 2);
  assert.deepEqual(plan.standard.map((x) => x.id), ["near-miss"]);
  assert.equal(3 + plan.write + plan.standard.length, FULL_GRADE_TASKS);
});

test("a full agent needs nothing", () => {
  const tasks = [...Array.from({ length: WRITTEN_TASKS }, (_, i) => t(`w${i}`)), ...STANDARD_TASKS];
  assert.deepEqual(topUpPlan({ adapter: "http-json", tasks }), { write: 0, standard: [] });
});

test("MCP and Virtuals agents keep their shorter sets", () => {
  assert.deepEqual(topUpPlan({ adapter: "mcp", tasks: [t("a")] }), { write: 0, standard: [] });
  assert.deepEqual(topUpPlan({ adapter: "virtuals-acp", tasks: [t("a"), refuse] }), { write: 0, standard: [] });
});
