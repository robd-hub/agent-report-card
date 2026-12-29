import assert from "node:assert/strict";
import test from "node:test";
import { isUnfinishedJudging } from "../scripts/waiting-grades";
import { notPublishedReply } from "../src/lib/gradeGuard";
import { peekOurs } from "../src/lib/ownFault";
import { readBalance } from "../src/lib/reppo";
import { faultOf, onlyQueued } from "../src/lib/runGate";
import type { GradingRun } from "../src/lib/types";

test("errors are sorted into ones no retry can fix and ones that can pass", () => {
  const kind = (m: string, extra = {}) => faultOf(Object.assign(new Error(m), extra)).kind;
  for (const m of ["SERV Reasoning returned 402: no credit", "Agent x returned 401: no", "The server returned 404 to initialize", "SERV_API_KEY is not set"]) assert.equal(kind(m), "hard", m);
  assert.equal(kind("fetch failed", { cause: { code: "ECONNREFUSED" } }), "hard");
  for (const m of ["The operation was aborted due to timeout", "Agent x returned 503", "Agent x returned 429", "fetch failed", "SERV check did not return JSON"]) assert.equal(kind(m), "passing", m);
  for (const m of ["SERV Reasoning returned 503: busy", "SERV Reasoning could not be reached: timeout"]) assert.equal(kind(m), "spent", m);
  assert.equal(faultOf(new Error("SERV Reasoning returned 503")).ours, true);
  assert.equal(faultOf(new Error("Agent x returned 503")).ours, false);
});

test("a queued reply is spotted; a page that talks about queues is not", () => {
  assert.ok(onlyQueued("Job queued successfully."));
  assert.ok(onlyQueued('Tool `run` called with {"a":1}:\n\n{"job_id":"7","status":"processing"}'));
  assert.ok(!onlyQueued('{"title":"Fix login","status":"pending"}'));
  assert.ok(!onlyQueued("SQS keeps a message in the queue for up to 14 days."));
});

test("Reppo's balance is read from JSON, text or an event stream, and never guessed", () => {
  const reply = (text: string) => JSON.stringify({ result: { content: [{ type: "text", text }] } });
  assert.equal(readBalance(reply('{"balance": 9920}')), 9920);
  assert.equal(readBalance(reply("You have 9,920 credits left")), 9920);
  assert.equal(readBalance(`event: message\ndata: ${reply('{"creditBalance":440}')}\n\n`), 440);
  assert.equal(readBalance(reply("Account 12 is active")), null);
  assert.equal(readBalance("<html>"), null);
});

test("a Peek spoiled by us is told apart from one the server failed", () => {
  assert.equal(peekOurs(["The judge couldn't score this one (SERV Reasoning returned 402: no credit)."]), "out-of-credit");
  assert.equal(peekOurs(["The tool call didn't finish: The judge gave no score"]), "backend");
  assert.equal(peekOurs(["We couldn't write the checks: The checks didn't come back as JSON"]), "backend");
  assert.equal(peekOurs(["The tool call didn't finish: The server returned 500 to tools/call"]), null);
  assert.equal(peekOurs(["No call fitted its tools, so this check didn't run."]), null);
});

test("an unpublished test waits for the finisher only while its judges can still finish it", () => {
  const run = (reppo: object, extra = {}) => ({ run: { provisional: true, tasks: [{ reppo, ...extra }] } as unknown as GradingRun });
  assert.ok(isUnfinishedJudging(run({ status: "queued" })));
  assert.ok(isUnfinishedJudging(run({ status: "done", score: 90 })), "only its summary is missing");
  assert.ok(!isUnfinishedJudging(run({ status: "error", message: "x" }, { reppoRetried: true })));
  assert.ok(!isUnfinishedJudging({}), "questions still to ask are never started on a timer");
});

test("the reply never blames an agent for our fault", () => {
  const reply = notPublishedReply("Svelte MCP", { kind: "blocked", agentId: "s", reason: "SERV Reasoning returned 402", ours: true, waiting: false });
  assert.match(reply, /problem on our side/);
  assert.match(reply, /says nothing about Svelte MCP/);
});
