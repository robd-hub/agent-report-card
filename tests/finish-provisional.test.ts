import assert from "node:assert/strict";
import { test } from "node:test";
import { FINAL_MARK, finalReply, laterGradeReply, PROVISIONAL_MARK, type IssueLite } from "../scripts/finish-provisional";
import type { GradingRun } from "../src/lib/types";

const issue: IssueLite = { number: 93, created_at: "2026-12-07T20:32:59Z", labels: ["grade-request", "free-grade", "needs-attention"] };
const provisional = { body: `Svelte MCP has been graded: **B** (81/100), ${PROVISIONAL_MARK}.`, bot: true };
const run = (over: Partial<GradingRun> = {}) => ({ date: "2026-12-07T20:34:44.778Z", grade: "C", score: 72, provisional: false, tasks: [], ...over }) as unknown as GradingRun;

test("a provisional grade that finished is told, with the change", () => {
  const reply = finalReply(issue, [provisional], "svelte-mcp", run());
  assert.ok(reply);
  assert.match(reply, /final grade is \*\*C\*\* \(72\/100\)/);
  assert.match(reply, /provisional grade was B \(81\/100\)/);
  assert.ok(reply.startsWith(FINAL_MARK));
});

test("an unchanged grade says it matches", () => {
  assert.match(finalReply(issue, [provisional], "svelte-mcp", run({ grade: "B", score: 81 }))!, /matches the provisional grade/);
});

test("left alone while still provisional, or with no run, agent or grade", () => {
  assert.equal(finalReply(issue, [provisional], "svelte-mcp", run({ provisional: true })), null);
  assert.equal(finalReply(issue, [provisional], "svelte-mcp", null), null);
  assert.equal(finalReply(issue, [provisional], undefined, run()), null);
  assert.equal(finalReply(issue, [provisional], "svelte-mcp", run({ grade: undefined })), null);
});

test("left alone when the bot's last reply was not a provisional grade", () => {
  const failed = { body: "We tried to grade Coder, but it didn't answer all of our test tasks.", bot: true };
  assert.equal(finalReply(issue, [failed], "coder", run()), null);
  assert.equal(finalReply(issue, [provisional, failed], "coder", run()), null);
  assert.equal(finalReply(issue, [{ ...provisional, bot: false }], "svelte-mcp", run()), null);
});

test("never told twice, and never from a run older than the request", () => {
  const done = { body: `${FINAL_MARK}\nfinal ${PROVISIONAL_MARK}`, bot: true };
  assert.equal(finalReply(issue, [provisional, done], "svelte-mcp", run()), null);
  assert.equal(finalReply(issue, [provisional], "svelte-mcp", run({ date: "2026-12-01T00:00:00Z" })), null);
});

test("only for open grade requests waiting on the maintainer", () => {
  assert.equal(finalReply({ ...issue, labels: ["grade-request"] }, [provisional], "svelte-mcp", run()), null);
});

const failedOurSide = { body: "We couldn't grade OpenAI Developer Docs MCP because of a problem on our side.", bot: true };
const i206: IssueLite = { number: 206, created_at: "2026-12-28T22:04:00Z", labels: ["grade-request", "free-grade", "needs-attention"] };
const later = run({ date: "2026-12-29T01:37:39Z", grade: "C", score: 76 });

test("a free failed request is closed once a later request graded the agent", () => {
  const reply = laterGradeReply(i206, [failedOurSide], "openai-developer-docs-mcp", later, 207, false);
  assert.ok(reply);
  assert.match(reply, /later request \(#207\).*\*\*C\*\* \(76\/100\)/);
  assert.ok(reply.startsWith(FINAL_MARK));
});

test("a failed request is left alone when paid, with no later request, or no newer final grade", () => {
  assert.equal(laterGradeReply(i206, [failedOurSide], "openai-developer-docs-mcp", later, 207, true), null);
  assert.equal(laterGradeReply(i206, [failedOurSide], "openai-developer-docs-mcp", later, undefined, false), null);
  assert.equal(laterGradeReply(i206, [failedOurSide], "openai-developer-docs-mcp", later, 204, false), null);
  assert.equal(laterGradeReply(i206, [failedOurSide], "openai-developer-docs-mcp", run({ date: "2026-12-28T00:00:00Z" }), 207, false), null);
  assert.equal(laterGradeReply(i206, [failedOurSide], "openai-developer-docs-mcp", { ...later, provisional: true } as GradingRun, 207, false), null);
  assert.equal(laterGradeReply(i206, [provisional], "openai-developer-docs-mcp", later, 207, false), null);
});
