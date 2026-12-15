import assert from "node:assert/strict";
import { test } from "node:test";
import { FINAL_MARK, finalReply, PROVISIONAL_MARK, type IssueLite } from "../scripts/finish-provisional";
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
