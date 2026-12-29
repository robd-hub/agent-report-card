import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_TOOL_CALLS, REPEATED_CALL_RULE, lockedOut, nextCall, repeatsCall, runMcpTask, type McpConnection, type McpTool } from "../src/lib/mcpClient";
import { needsNewQuestions } from "../src/lib/questionCheck";
import { testerDoubts } from "../src/lib/runGate";
import { Budget, LITE_JUDGE_CHARS, judge } from "../src/lib/lite";
import type { TaskResult, TestTask } from "../src/lib/types";

const search = (q: string, more = {}) => ({ tool: "search", arguments: { search_phrase: q, topics: ["reference_documentation"], limit: 4, ...more } });
const got = (c: ReturnType<typeof search>, text = '{"result":[{"title":"SAP HANA"}]}', isError = false) => ({ ...c, text, isError });

test("the wasted AWS searches of 29 Dec 2026 count as repeats", () => {
  const first = got(search("Amazon EC2 x1e.32xlarge memory GiB default vCPUs"));
  assert.equal(repeatsCall(search("x1e.32xlarge memory vCPUs"), [first]), "close");
  assert.equal(repeatsCall(search("Amazon EC2 x1e.32xlarge memory GiB default vCPUs"), [first]), "same");
  assert.equal(repeatsCall(search("x1e.32xlarge memory vCPUs", { topics: ["general"] }), [first]), null, "another filter is a new search");
  assert.equal(repeatsCall(search("high memory instance specifications"), [first]), null);
  assert.equal(repeatsCall({ tool: "read", arguments: { url: "https://a.example/1" } }, [{ tool: "read", arguments: { url: "https://a.example/2" }, text: "x", isError: false }]), null, "two pages are two calls");
});

test("a search that came back empty or failed may be reworded", () => {
  assert.equal(repeatsCall(search("sick note rules"), [got(search("company sick note rules germany"), "[]")]), null);
  assert.equal(repeatsCall(search("sick note rules"), [got(search("company sick note rules germany"), "bad query", true)]), null);
});

test("the driver is told why it is asked again after a repeat", async () => {
  const tools: McpTool[] = [{ name: "search" }];
  let system = "";
  await nextCall(tools, "Find it", [], async (s) => ((system = s), '{"tool":null}'), false, true);
  assert.ok(system.includes(REPEATED_CALL_RULE));
  assert.equal(MAX_TOOL_CALLS, 5);
});

const conn = (reply: (name: string) => unknown): McpConnection => ({
  info: {},
  close: async () => {},
  request: async (_m, p) => {
    const r = reply((p as { name: string }).name);
    if (r instanceof Error) throw r;
    return r;
  },
});
const text = (t: string, isError = false) => ({ content: [{ type: "text", text: t }], isError });

test("a server that lists its tools but refuses every call is locked", async () => {
  const tools: McpTool[] = [{ name: "list_sites" }, { name: "get_site" }, { name: "delete_site" }];
  const tried: string[] = [];
  assert.equal(await lockedOut(conn((n) => (tried.push(n), new Error("The server returned 401 to tools/call"))), tools), true);
  assert.deepEqual(tried.sort(), ["get_site", "list_sites"], "a tool that changes things is never called");
  assert.equal(await lockedOut(conn(() => text("Unauthorized: API key required", true)), tools), true);
});

test("one open tool, a missing input or a slow reply is not a lock", async () => {
  const tools: McpTool[] = [{ name: "list_sites" }, { name: "get_site" }];
  assert.equal(await lockedOut(conn((n) => (n === "get_site" ? text("3 sites") : new Error("The server returned 401 to tools/call"))), tools), false);
  assert.equal(await lockedOut(conn(() => new Error("The server refused tools/call: missing required argument id")), tools), false);
  assert.equal(await lockedOut(conn(() => new Error("The operation was aborted due to timeout")), tools), false);
  assert.equal(await lockedOut(conn(() => text("How to fix a 401 unauthorized error")), tools), false, "a page about sign-in errors is an answer");
});

test("a retest of a tool server never asks a published question again", () => {
  const q = (prompt: string): TestTask => ({ id: prompt, prompt, criteria: "Checked right answer: (1) x: y. Full marks need this fact." });
  const agent = { adapter: "mcp" as const, tasks: [q("one"), q("two")] };
  assert.equal(needsNewQuestions(agent, []), false, "a checked set nobody has seen is used");
  assert.equal(needsNewQuestions(agent, ["two"]), true);
  assert.equal(needsNewQuestions({ ...agent, tasks: [{ ...q("one"), criteria: "Something remembered" }] }, []), true);
  assert.equal(needsNewQuestions({ ...agent, adapter: "http-json" }, ["one"]), false);
});

test("the reader is pointed at the answers our tester may have spoiled", () => {
  const call = "Tool `search` called with {}:\n\nnothing useful";
  const t = (calls: number, score: number, scores: number[]) => ({ output: Array(calls).fill(call).join("\n\n---\n\n"), serv: { score, summary: "" }, repeats: { scores, kept: 0, spread: 0 } }) as unknown as TaskResult;
  assert.equal(testerDoubts(t(5, 10, [10, 0, 10])).length, 1);
  assert.equal(testerDoubts(t(2, 60, [60, 50, 100])).length, 1);
  assert.deepEqual(testerDoubts(t(5, 100, [100, 100, 95])), []);
});

test("a Peek's judge is told when a long reply was cut", async () => {
  let seen = "";
  const budget = new Budget(async (_s: string, u: string) => ((seen = u), { text: '{"score": 90, "summary": "ok"}', inputTokens: 1, outputTokens: 1 }) as never, null);
  await judge(budget, "Find it", "Holds the fact", `Tool \`get\` called with {}:\n\n${"x".repeat(LITE_JUDGE_CHARS * 2)}`);
  assert.match(seen, /Cut here by the grader/);
  assert.ok(seen.length < LITE_JUDGE_CHARS + 6000);
});

test("a driver that keeps making the same search is told once, and the search then ends", async () => {
  const realFetch = globalThis.fetch;
  let served = 0;
  globalThis.fetch = (async (_url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : null;
    if (!body || body.id === undefined) return new Response(null, { status: 202 });
    const reply = (result: unknown) => new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { headers: { "content-type": "application/json" } });
    if (body.method === "initialize") return reply({ protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "t", version: "1" } });
    if (body.method === "tools/list") return reply({ tools: [{ name: "search", inputSchema: { type: "object", properties: { q: { type: "string" } } } }, { name: "read", inputSchema: { type: "object", properties: { url: { type: "string" } } } }] });
    served++;
    return reply(text(`result ${served}`));
  }) as typeof fetch;
  try {
    const agent = { id: "t", endpoint: "https://8.8.8.8/mcp" };
    let asked = 0;
    const stuck = await runMcpTask(agent, "Find it", AbortSignal.timeout(5000), async () => (asked++, '{"tool":"search","arguments":{"q":"big memory"}}'));
    assert.equal(stuck.match(/^Tool `/gm)?.length, 1);
    assert.equal(asked, 3);
    served = 0;
    const turns = ['{"tool":"search","arguments":{"q":"big memory"}}', '{"tool":"search","arguments":{"q":"big memory"}}', '{"tool":"read","arguments":{"url":"https://a.example/"}}', '{"tool":null}'];
    const better = await runMcpTask(agent, "Find it", AbortSignal.timeout(5000), async () => turns.shift()!);
    assert.match(better, /Tool `read` called/);
    assert.equal(served, 2);
  } finally {
    globalThis.fetch = realFetch;
  }
});
