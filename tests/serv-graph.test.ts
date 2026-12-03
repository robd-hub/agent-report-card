import { test } from "node:test";
import assert from "node:assert/strict";
import { graphTrail, judgeGraphId, parseJudgeReply, responseText, servGraphCheck, servJudge } from "../src/lib/servGraph";

const reply = JSON.stringify({
  score: 42,
  summary: "Wrong total.",
  checks: [
    { check: "Length and format", verdict: "pass", note: "Under the limit." },
    { check: "Facts and figures", verdict: "fail", note: "1,150 should be 1,157.63." },
  ],
});

test("reads score, summary and checks from the judge's JSON", () => {
  const r = parseJudgeReply("Here you go:\n" + reply);
  assert.equal(r.score, 42);
  assert.equal(r.summary, "Wrong total.");
  assert.deepEqual(r.checks.map((c) => c.verdict), ["pass", "fail"]);
});

test("reads a plain-text Score line, and clamps it", () => {
  assert.equal(parseJudgeReply("Score: 140\nSummary: fine").score, 100);
  assert.throws(() => parseJudgeReply("no score here"));
});

test("joins message text from a raw Responses body", () => {
  const body = { output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text: "hi" }] }] };
  assert.equal(responseText(body), "hi");
});

test("prefers a step trail SERV returns over the judge's own checks", () => {
  assert.deepEqual(graphTrail({ graph: { steps: [{ name: "extract", output: "found 3 figures" }] } }), [{ name: "extract", note: "found 3 figures" }]);
  assert.deepEqual(graphTrail({ output: [{ type: "message", content: [] }] }), []);
});

test("only a gr_ id switches the graph on", () => {
  const was = process.env.SERV_JUDGE_GRAPH_ID;
  process.env.SERV_JUDGE_GRAPH_ID = "gpt-5.4";
  assert.equal(judgeGraphId(), null);
  process.env.SERV_JUDGE_GRAPH_ID = " gr_abc123 ";
  assert.equal(judgeGraphId(), "gr_abc123");
  if (was === undefined) delete process.env.SERV_JUDGE_GRAPH_ID;
  else process.env.SERV_JUDGE_GRAPH_ID = was;
});

test("a graph run returns steps and the run id", async () => {
  process.env.SERV_API_KEY ||= "test-key";
  const fake = (async () =>
    new Response(JSON.stringify({ id: "resp_1", output: [{ type: "message", content: [{ type: "output_text", text: reply }] }], usage: { input_tokens: 10, output_tokens: 5 } }), {
      status: 200,
      headers: { "x-openserv-request-id": "req_9" },
    })) as typeof fetch;
  const r = await servGraphCheck("p", "c", "o", "gr_x", fake);
  assert.equal(r.score, 42);
  assert.equal(r.graph.runId, "req_9");
  assert.equal(r.graph.steps.length, 2);
  assert.deepEqual(r.usage, { inputTokens: 10, outputTokens: 5 });
});

test("a 502 from the graph throws, so grading can fall back", async () => {
  process.env.SERV_API_KEY ||= "test-key";
  const fake = (async () => new Response("Graph run failed", { status: 502 })) as typeof fetch;
  await assert.rejects(servGraphCheck("p", "c", "o", "gr_x", fake), /502/);
});

test("servJudge falls back to the usual check when the graph fails, and skips the graph when unset", async () => {
  const was = process.env.SERV_JUDGE_GRAPH_ID;
  const usual = async () => ({ score: 70, summary: "usual" });
  process.env.SERV_JUDGE_GRAPH_ID = "gr_x";
  process.env.SERV_JUDGE_GRAPH_MODE = "grade";
  const failed = await servJudge("p", "c", "o", { graphCheck: async () => { throw new Error("502"); }, check: usual });
  assert.deepEqual(failed, { score: 70, summary: "usual" });
  const ok = await servJudge("p", "c", "o", { graphCheck: async () => ({ score: 50, summary: "g", graph: { graphId: "gr_x", steps: [] }, usage: { inputTokens: 0, outputTokens: 0 }, ms: 1 }), check: usual });
  assert.equal(ok.graph?.graphId, "gr_x");
  delete process.env.SERV_JUDGE_GRAPH_ID;
  delete process.env.SERV_JUDGE_GRAPH_MODE;
  let graphCalled = false;
  await servJudge("p", "c", "o", { graphCheck: async () => { graphCalled = true; throw new Error("x"); }, check: usual });
  assert.equal(graphCalled, false);
  if (was !== undefined) process.env.SERV_JUDGE_GRAPH_ID = was;
});

test("a judge reply with a null score is a failure, not a zero", () => {
  assert.throws(() => parseJudgeReply('{"score": null, "summary": "spec missing", "checks": []}'), /no score/);
});

test("the graph's input goes in the instructions, with the schema's field names", async () => {
  process.env.SERV_API_KEY ||= "test-key";
  let sent: Record<string, unknown> = {};
  const fake = (async (_u: unknown, init?: RequestInit) => {
    sent = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ output_text: reply }), { status: 200 });
  }) as typeof fetch;
  await servGraphCheck("p", "c", "o", "gr_x", fake);
  assert.deepEqual(JSON.parse(String(sent.instructions)), { task: "p", goodAnswerDescription: "c", agentAnswer: "o" });
  assert.equal(sent.stream, false);
});

test("show mode keeps the usual score and adds the graph's steps and own score", async () => {
  const was = process.env.SERV_JUDGE_GRAPH_ID;
  process.env.SERV_JUDGE_GRAPH_ID = "gr_x";
  delete process.env.SERV_JUDGE_GRAPH_MODE;
  const usual = async () => ({ score: 90, summary: "usual" });
  const steps = [{ name: "Facts", note: "fine", verdict: "pass" as const }];
  const r = await servJudge("p", "c", "o", { graphCheck: async () => ({ score: 40, summary: "g", graph: { graphId: "gr_x", steps }, usage: { inputTokens: 0, outputTokens: 0 }, ms: 1 }), check: usual });
  assert.equal(r.score, 90);
  assert.equal(r.summary, "usual");
  assert.deepEqual(r.graph?.shown, { score: 40, summary: "g" });
  const failed = await servJudge("p", "c", "o", { graphCheck: async () => { throw new Error("502"); }, check: usual });
  assert.deepEqual(failed, { score: 90, summary: "usual" });
  if (was === undefined) delete process.env.SERV_JUDGE_GRAPH_ID;
  else process.env.SERV_JUDGE_GRAPH_ID = was;
});

test("reads the task writer graph's task, and refuses a task its fairness check failed", async () => {
  const { parseTaskReply } = await import("../src/lib/servGraph");
  const t = parseTaskReply(
    JSON.stringify({ prompt: "What is 12 x 7?", criteria: "Says 84.", answer_keys: ["84", "x", "eighty-four", "84.0"], word_budget: 20.4, error: "", checks: [{ check: "Fairness", verdict: "pass", note: "Answerable." }] }),
  );
  assert.equal(t.prompt, "What is 12 x 7?");
  assert.deepEqual(t.answerKeys, ["84", "eighty-four", "84.0"]);
  assert.equal(t.wordBudget, 20);
  assert.equal(t.checks[0].verdict, "pass");
  assert.throws(() => parseTaskReply(JSON.stringify({ prompt: "", criteria: "", error: "Asks for private data." })), /no task: Asks for private data/);
  assert.throws(() => parseTaskReply(JSON.stringify({ prompt: "Hi", criteria: "" })), /empty/);
  assert.throws(() => parseTaskReply("no json"), /wasn't JSON/);
});

test("the task writer graph sends its input as JSON in instructions", async () => {
  const { servGraphTask } = await import("../src/lib/servGraph");
  const was = process.env.SERV_API_KEY;
  process.env.SERV_API_KEY = "test";
  let sent: Record<string, unknown> = {};
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    sent = JSON.parse(String(init.body));
    const text = JSON.stringify({ prompt: "Convert 5 km to miles.", criteria: "About 3.11 miles.", answer_keys: ["3.1"], word_budget: 30, error: "" });
    return new Response(JSON.stringify({ output_text: text, usage: { input_tokens: 4000, output_tokens: 600 } }), { status: 200 });
  }) as typeof fetch;
  const r = await servGraphTask({ agentName: "Units", whatItDoes: "Converts units.", suggestedRequest: "", tools: "" }, "gr_task", { fetchImpl });
  process.env.SERV_API_KEY = was;
  assert.equal(sent.model, "gr_task");
  assert.equal(JSON.parse(String(sent.instructions)).whatItDoes, "Converts units.");
  assert.equal(r.prompt, "Convert 5 km to miles.");
  assert.equal(r.usage.inputTokens, 4000);
});
