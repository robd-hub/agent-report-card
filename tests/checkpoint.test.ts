import { test } from "node:test";
import assert from "node:assert/strict";
import { enoughAnswers, finalGate, noRetry, ownHardStop, refusedSummary, resumable, type PartialRun } from "../src/lib/checkpoint";
import { formatAnswer } from "../src/lib/mcpClient";
import { ownFault } from "../src/lib/ownFault";
import { preflight } from "../scripts/auto-grade";
import type { TaskResult } from "../src/lib/types";

test("our own 401, 402 and 403 stop the run; an agent's are not retried; other errors are", () => {
  assert.ok(ownHardStop("SERV Reasoning returned 402: Insufficient credits"));
  assert.ok(ownHardStop("SERV Reasoning returned 401: bad key"));
  assert.ok(ownHardStop("graph returned 403: no"));
  assert.ok(ownHardStop("Out of Reppo credits (402)."));
  assert.ok(!ownHardStop("SERV Reasoning returned 500: upstream"));
  assert.ok(!ownHardStop("Agent foo returned 402"), "an agent's 402 is not our account");
  assert.ok(noRetry("Agent foo returned 403: forbidden"));
  assert.ok(noRetry("https://x.example answered HTTP 402 after payment: no"));
  assert.ok(!noRetry("The server returned 503 to tools/call"));
  assert.ok(!noRetry("timed out"));
});

test("most repeat answers must come in", () => {
  assert.ok(!enoughAnswers(1, 3));
  assert.ok(enoughAnswers(2, 3));
  assert.ok(enoughAnswers(1, 1));
  assert.ok(!enoughAnswers(1, 2));
  assert.ok(!enoughAnswers(2, 5));
});

const t = (id: string, extra: Partial<TaskResult> = {}): TaskResult => ({ taskId: id, prompt: `Q ${id}`, criteria: "c", output: "Tool `s` called with {}:\n\nfound", serv: { score: 80, summary: "" }, reppo: { status: "queued" }, ...extra }) as TaskResult;
const agent = { adapter: "mcp" as const, tasks: [{ id: "a", prompt: "Q a", criteria: "c" }, { id: "b", prompt: "Q b", criteria: "c" }] };

test("the final check wants every question, a real server call and a score", () => {
  assert.deepEqual(finalGate(agent, [t("a"), t("b")], true), []);
  assert.match(finalGate(agent, [t("a"), null], true).join(), /b: no answer/);
  assert.match(finalGate(agent, [t("a"), t("b", { output: formatAnswer([]) })], true).join(), /b: the server was never called/);
  assert.match(finalGate(agent, [t("a"), t("b", { serv: null })], true).join(), /b: no score/);
  assert.deepEqual(finalGate(agent, [t("a"), t("b", { serv: null })], false), [], "without SERV nothing is scored, as before");
});

test("a checkpoint is kept only for the same, unchanged questions and while fresh", () => {
  const p: PartialRun = { agentId: "x", date: "2026-12-29T09:00:00Z", tasks: [t("a"), t("b", { prompt: "old wording" })] };
  const now = new Date("2026-12-29T12:00:00Z");
  assert.deepEqual([...resumable({ id: "x", tasks: agent.tasks }, p, now).keys()], ["a"]);
  assert.equal(resumable({ id: "y", tasks: agent.tasks }, p, now).size, 0);
  assert.equal(resumable({ id: "x", tasks: agent.tasks }, p, new Date("2027-01-10T00:00:00Z")).size, 0);
});

test("a refused summary is caught, a fair one is not", () => {
  assert.ok(refusedSummary("I'm sorry, but I can't help with that request."));
  assert.ok(refusedSummary("I cannot assist with this."));
  assert.ok(!refusedSummary("Strong on facts, but it was unable to cite sources; adding links would raise the grade."));
});

test("a driver that never calls is our fault, not the agent's", () => {
  assert.equal(ownFault("q1: The test driver made no call, so the server was never asked"), "backend");
});

test("preflight stops on an empty SERV account and on an MCP server that doesn't answer, regrades included", async () => {
  assert.match((await preflight("Foo", undefined, { credit: async () => true }))!, /out of credit/);
  const probe = async () => ({ ok: false as const, reason: "It didn't answer." });
  assert.match((await preflight("Foo", "https://foo.example/mcp", { credit: async () => false, probe }))!, /can't test Foo yet: It didn't answer\./);
  assert.equal(await preflight("Foo", "https://foo.example/mcp", { credit: async () => false, probe: async () => ({ ok: true as const, tools: [], usable: 1 }) }), null);
});
