import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { askedBefore } from "../src/lib/asked";
import { JSON_ONLY_RULE, MAX_TOOL_CALLS, REPEATED_CALL_RULE, lockedOut, nextCall, repeatsCall, withoutStuckFilters, runMcpTask, type McpConnection, type McpTool } from "../src/lib/mcpClient";
import { needsNewQuestions } from "../src/lib/questionCheck";
import { lookupsUnder, testerDoubts } from "../src/lib/runGate";
import { Budget, LITE_JUDGE_CHARS, judge } from "../src/lib/lite";
import type { TaskResult, TestTask } from "../src/lib/types";

const search = (q: string, more = {}) => ({ tool: "search", arguments: { search_phrase: q, topics: ["reference_documentation"], limit: 4, ...more } });
const got = (c: ReturnType<typeof search>, text = '{"result":[{"title":"SAP HANA"}]}', isError = false) => ({ ...c, text, isError });

test("the wasted AWS searches of 29 Dec 2026 count as repeats", () => {
  const first = got(search("Amazon EC2 x1e.32xlarge memory GiB default vCPUs"));
  assert.equal(repeatsCall(search("EC2 x1e.32xlarge memory vCPU"), [first]), "close");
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
  assert.equal(await lockedOut(conn(() => text("Anonymous calls to AnswerQuery are not permitted. Please provide an API key.", true)), tools), true);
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
  const agent = { adapter: "mcp" as const, tasks: [q("one"), { ...q("two"), kind: "multi-page" as const }] };
  assert.equal(needsNewQuestions({ ...agent, tasks: [q("one"), q("two")] }, []), true, "a set from the easier test is written again");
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

const answers = (...picks: object[]) => {
  const seen: string[] = [];
  let i = 0;
  return { seen, chat: async (_s: string, user: string) => (seen.push(user), JSON.stringify(picks[Math.min(i++, picks.length - 1)])) };
};
/** A tool server at a public address, answered by `reply`. */
async function withServer(tools: McpTool[], reply: (name: string, args: Record<string, unknown>) => unknown, work: () => Promise<void>) {
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    if (!init?.body) return new Response(null, { status: 405 });
    const m = JSON.parse(String(init.body));
    if (m.id === undefined) return new Response(null, { status: 202 });
    const result = m.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "t", version: "1" } } : m.method === "tools/list" ? { tools } : reply(m.params.name, m.params.arguments);
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }), { headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    await work();
  } finally {
    globalThis.fetch = real;
  }
}
const lookup = (name: string): McpTool => ({ name, annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: { q: { type: "string" }, n: { type: "number" } }, required: ["q"] } });
const made = (output: string) => [...output.matchAll(/^Tool `([^`]+)`/gm)].map((m) => m[1]);

test("a question gets one search that is nearly a repeat, never a second", async () => {
  await withServer([lookup("search"), lookup("read")], () => text("other pages"), async () => {
    const pick = (q: string) => ({ tool: "search", arguments: { q } });
    const near = pick("Amazon EC2 x1e.32xlarge memory vCPUs");
    const nearer = pick("Amazon EC2 x1e.32xlarge memory GiB vCPUs table");
    const { chat } = answers(pick("Amazon EC2 x1e.32xlarge memory GiB default vCPUs"), near, near, nearer, nearer, pick("never reached"));
    const out = await runMcpTask({ id: "x", endpoint: "https://near.example.com/mcp" }, "How much memory?", AbortSignal.timeout(5000), chat);
    assert.equal(made(out).length, 2);
  });
});

test("a tool that asks for a key is offered once, then left alone, and its refusal stays in the answer", async () => {
  const refusal = "Anonymous calls to AnswerQuery are not permitted. Please provide an API key.";
  await withServer([lookup("answer_query"), lookup("search")], (n) => (n === "answer_query" ? text(refusal, true) : text("31 days")), async () => {
    const agent = { id: "x", endpoint: "https://keys.example.com/mcp" };
    const ask = { tool: "answer_query", arguments: { q: "limits" } };
    const find = { tool: "search", arguments: { q: "limits" } };
    const one = answers(ask, ask, find, { tool: null });
    const first = await runMcpTask(agent, "Which limits?", AbortSignal.timeout(5000), one.chat);
    assert.deepEqual(made(first), ["answer_query", "search"]);
    assert.ok(first.includes(refusal));
    const two = answers(find, { tool: null });
    await runMcpTask(agent, "Another?", AbortSignal.timeout(5000), two.chat);
    assert.ok(!two.seen[0].includes("- answer_query:"), "the next question isn't offered it");
  });
  // A refusal about one record says nothing about the tool.
  await withServer([lookup("get"), lookup("search")], () => text("403 forbidden: record 7 is private", true), async () => {
    const { seen, chat } = answers({ tool: "get", arguments: { q: "7" } }, { tool: null });
    await runMcpTask({ id: "x", endpoint: "https://records.example.com/mcp" }, "Record 7?", AbortSignal.timeout(5000), chat);
    assert.ok(seen[1].includes("- get:"));
  });
});

test("a big server with an open tool far down its list is not locked", async () => {
  const tools: McpTool[] = Array.from({ length: 12 }, (_, i) => ({ name: `get_mine_${i}` })).concat({ name: "search_docs" });
  assert.equal(await lockedOut(conn((n) => (n === "search_docs" ? text("3 pages") : text("Unauthorized: API key required", true))), tools), false);
});

test("questions from a grade that was taken back, or kept in a redo plan, count as asked", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "asked-"));
  const before = process.env.ARC_DATA_DIR;
  process.env.ARC_DATA_DIR = dir;
  try {
    const run = (p: string) => ({ date: "2026-12-29", tasks: [{ taskId: p, prompt: p }] });
    const put = (f: string, x: unknown) => (fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }), fs.writeFileSync(path.join(dir, f), JSON.stringify(x)));
    assert.deepEqual(askedBefore("a"), []);
    put("withdrawn/a.json", { runs: [{ withdrawnAt: "", reason: "", run: run("one") }] });
    put("redo/a.json", { agentId: "a", reason: "", ask: [], rejudge: [], run: run("two") });
    assert.deepEqual(askedBefore("a").sort(), ["one", "two"]);
  } finally {
    if (before === undefined) delete process.env.ARC_DATA_DIR;
    else process.env.ARC_DATA_DIR = before;
    fs.rmSync(dir, { recursive: true });
  }
});

test("an answer kept from before rulebook 4.9 had three lookups", () => {
  assert.deepEqual(["4.3", "4.8", "4.9", "4.10", "5.0", undefined].map((v) => lookupsUnder(v)), [3, 3, 5, 5, 5, 5]);
});

test("the driver may say it is done in its own words, and one unreadable reply is asked for again", async () => {
  const tools: McpTool[] = [{ name: "search" }, { name: "read" }];
  const say = async (...replies: string[]) => {
    const systems: string[] = [];
    const call = await nextCall(tools, "Find it", [], async (s) => (systems.push(s), replies[Math.min(systems.length, replies.length) - 1]));
    return { call, systems };
  };
  for (const done of ['{"tool": "none"}', '{"tool": "null", "arguments": {}}', '{"tool": none}', "none", "```json\nnull\n```", "No further tool call is needed.", '{"tool": null}']) {
    const { call, systems } = await say(done);
    assert.equal(call, null, done);
    assert.equal(systems.length, 1, done);
  }
  const good = '{"tool":"search","arguments":{"q":"x"}}';
  for (const odd of ["The results already hold the answer.", "", '{"tool":"google_it","arguments":{}}', 'search {"q":"none"}']) {
    const { call, systems } = await say(odd, good);
    assert.equal(call?.tool, "search", odd);
    assert.equal(systems.length, 2);
    assert.ok(!systems[0].includes(JSON_ONLY_RULE) && systems[1].includes(JSON_ONLY_RULE));
  }
  await assert.rejects(say("I am thinking."), /didn't choose a tool as JSON: "I am thinking\."/);
  await assert.rejects(say('{"tool":"google_it"}'), /doesn't offer: google_it/);
});

test("a driver that stops with something missing is sent back once, and then our own plain search is made", async () => {
  await withServer([lookup("search"), lookup("read")], (_n, a) => text(String(a.q).includes("firestore") ? "1 MiB" : "31 days"), async () => {
    const agent = { id: "x", endpoint: "https://missing.example.com/mcp" };
    const both = { tool: "search", arguments: { q: "pubsub limits" } };
    const one = { tool: "search", arguments: { q: "firestore size" } };
    const incomplete = (a: string) => (a.includes("1 MiB") ? 0 : 1);
    const go = answers(both, { tool: null }, one, { tool: null });
    const out = await runMcpTask(agent, "Two limits?", AbortSignal.timeout(5000), go.chat, undefined, undefined, incomplete);
    assert.equal(made(out).length, 2);
    assert.equal(go.seen.length, 4);
    const stop = answers(both, { tool: null });
    const ours = await runMcpTask(agent, "Find the Pub/Sub retention limit, and the maximum size of a firestore document", AbortSignal.timeout(5000), stop.chat, undefined, undefined, incomplete);
    assert.equal(made(ours).length, 2);
    assert.ok(ours.includes("1 MiB"));
    // With nothing left to look up in a new way, it ends, and never goes over the limit.
    const never = answers(both, { tool: null });
    assert.ok(made(await runMcpTask(agent, "Two limits?", AbortSignal.timeout(5000), never.chat, undefined, undefined, () => 1)).length <= 3);
    // A driver that spent every lookup still leaves one plain search for each part.
    const spent = ["a b", "c d", "e f", "g h", "i j"].map((q) => ({ tool: "read", arguments: { q } }));
    const all = await runMcpTask(agent, "Find the Pub/Sub retention limit, and the maximum size of a firestore document", AbortSignal.timeout(5000), answers(...spent).chat, undefined, undefined, incomplete);
    assert.ok(all.includes("1 MiB"));
    assert.equal(made(all).filter((n) => n === "read").length, 5);
    // Everything found: no search of ours.
    assert.equal(made(await runMcpTask(agent, "Two limits?", AbortSignal.timeout(5000), answers(both, { tool: null }).chat, undefined, undefined, () => 0)).length, 1);
  });
});

test("a search for one part of the question is not a repeat of the search for all of it", () => {
  const all = got(search("Cloud Run highest maximum concurrent requests per instance allowed default concurrency when deploying from Google Cloud console maximum size of a Cloud Firestore document name"));
  const part = search("Cloud Firestore document name maximum size");
  assert.equal(repeatsCall(part, [all]), null);
  assert.equal(repeatsCall(search("Cloud Firestore maximum size of a document name"), [all, got(part)]), "close", "but only once");
  assert.equal(repeatsCall(all, [got(part)]), "close", "and going back to all of it brings nothing new");
});

test("a filter two searches in a row used without finding the missing fact is left out of the next", async () => {
  const schema = { type: "object", required: ["search_phrase"], properties: { search_phrase: { type: "string" }, topics: { type: "array" }, limit: { type: "integer" } } };
  const tool = { name: "search", inputSchema: schema } as McpTool;
  const [a, b, c] = [search("x1e.32xlarge memory"), search("x1e.32xlarge vcpu count"), search("memory optimized instances")];
  assert.deepEqual(withoutStuckFilters(c, [a, b], tool).arguments, { search_phrase: "memory optimized instances", limit: 4 });
  assert.deepEqual(withoutStuckFilters(c, [b], tool), c, "one search with it is fair");
  assert.deepEqual(withoutStuckFilters(c, [a, search("x", { topics: ["general"] })], tool), c);
  await withServer([{ ...lookup("search"), inputSchema: schema }, lookup("read")], (_n, args) => text(args.topics ? "SAP HANA" : "3,904 GiB"), async () => {
    const go = answers(a, b, c, { tool: null });
    const out = await runMcpTask({ id: "x", endpoint: "https://stuck.example.com/mcp" }, "Memory?", AbortSignal.timeout(5000), go.chat, undefined, undefined, (o) => (o.includes("3,904") ? 0 : 1));
    assert.equal(made(out).length, 3);
    assert.ok(out.includes("3,904 GiB"));
  });
});
