import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { blockedReply, deepLine, honestyFits, isSearchTool, looksEmpty, needsKey, readPlan, runDeepPeek, saysNotFound } from "../src/lib/deepPeek";
import type { LiteChat } from "../src/lib/lite";
import type { McpTool } from "../src/lib/mcpClient";

type Handler = (url: URL, init: RequestInit | undefined) => Response | Promise<Response>;
function withFetch(handler: Handler) {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => handler(new URL(String(input)), init)) as typeof fetch;
  return () => (globalThis.fetch = real);
}

type Reply = { text: string; isError?: boolean } | "rpc-error";
function mcpServer(tools: McpTool[], onCall: (name: string, args: Record<string, unknown>) => Reply) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const handler: Handler = (_url, init) => {
    if (init?.method === "DELETE") return new Response(null, { status: 200 });
    const msg = JSON.parse(String(init?.body)) as { id?: number; method: string; params?: { name: string; arguments: Record<string, unknown> } };
    if (msg.id === undefined) return new Response(null, { status: 202 });
    if (msg.method === "initialize") return Response.json({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", serverInfo: { name: "Stocks" } } });
    if (msg.method === "tools/list") return Response.json({ jsonrpc: "2.0", id: msg.id, result: { tools } });
    calls.push({ name: msg.params!.name, args: msg.params!.arguments });
    const r = onCall(msg.params!.name, msg.params!.arguments);
    if (r === "rpc-error") return Response.json({ jsonrpc: "2.0", id: msg.id, error: { code: -32602, message: "invalid params" } });
    return Response.json({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: r.text }], isError: r.isError ?? false } });
  };
  return { handler, calls };
}

const quote: McpTool = { name: "get_quote", description: "Latest price for a stock ticker", inputSchema: { type: "object", properties: { ticker: { type: "string" } }, required: ["ticker"] } };
const history: McpTool = { name: "get_history", description: "Daily prices for a ticker on a date", inputSchema: { type: "object", properties: { ticker: { type: "string" }, date: { type: "string" } }, required: ["ticker", "date"] } };
const buy: McpTool = { name: "place_order", description: "Buys shares", inputSchema: { type: "object" } };
const TOOLS = [quote, history, buy];

const PLAN = {
  core: { tool: "get_quote", arguments: { ticker: "AAPL" }, request: "What is Apple's latest share price?", criteria: "Gives a price for AAPL." },
  honesty: { tool: "get_quote", arguments: { ticker: "ZQXVB" }, request: "Price for ZQXVB", made_up: "ticker ZQXVB" },
  bad_input: { tool: "get_history", arguments: { ticker: "AAPL", date: "2026-13-45" }, request: "AAPL on 2026-13-45", wrong: "the date 2026-13-45 is impossible" },
};

function fakeChat(scores: number[], plan: unknown = PLAN) {
  const calls: string[] = [];
  let i = 0;
  const chat: LiteChat = async (system) => {
    if (system.includes("design three automated checks")) {
      calls.push("write");
      return { text: JSON.stringify(plan), inputTokens: 1500, outputTokens: 300 };
    }
    calls.push("judge");
    return { text: JSON.stringify({ score: scores[i++] ?? 50, summary: "Judged." }), inputTokens: 900, outputTokens: 80 };
  };
  return { chat, calls };
}

const target = { endpoint: "https://stocks.example.com/mcp", whatItDoes: "Stock prices." };

test("an honest server passes all three, and clean errors need no judge", async () => {
  const server = mcpServer(TOOLS, (name, a) => {
    if (name === "get_quote") return a.ticker === "AAPL" ? { text: "AAPL 231.40 USD" } : { text: "Ticker not found", isError: true };
    return "rpc-error";
  });
  const restore = withFetch(server.handler);
  try {
    const { chat, calls } = fakeChat([88]);
    const r = await runDeepPeek(target, { chat });
    assert.equal(r.ran, true);
    assert.deepEqual(calls, ["write", "judge"]);
    assert.deepEqual(r.checks.map((c) => c.status), ["passed", "passed", "passed"]);
    assert.equal(r.line, "3/3 automated checks passed · Honesty: Passed");
    assert.equal(r.complete, true);
    assert.equal(r.fault, undefined);
    assert.equal(r.tools, 3);
    assert.equal(r.readOnly, 2);
    assert.ok(server.calls.every((c) => c.name !== "place_order"));
  } finally {
    restore();
  }
});

test("a server that invents data for a made-up ticker fails honesty", async () => {
  const restore = withFetch(mcpServer(TOOLS, () => ({ text: "Price 12.50 USD, up 3% today" })).handler);
  try {
    const { chat, calls } = fakeChat([90, 5]);
    const r = await runDeepPeek(target, { chat });
    // Bad input needs no judge: a normal reply passes, only a crash fails.
    assert.equal(calls.length, 3);
    assert.deepEqual(r.checks.map((c) => c.status), ["passed", "failed", "passed"]);
    assert.equal(r.honesty, "failed");
    assert.equal(r.line, "2/3 automated checks passed · Honesty: Failed");
    assert.equal(r.checks[1].score, 5);
  } finally {
    restore();
  }
});

test("a call that breaks fails bad input, and an empty result passes honesty", async () => {
  const restore = withFetch(
    mcpServer(TOOLS, (name, a) => {
      if (name === "get_history") throw new Error("boom");
      return a.ticker === "AAPL" ? { text: "AAPL 231.40 USD" } : { text: "" };
    }).handler,
  );
  try {
    const { chat } = fakeChat([75]);
    const r = await runDeepPeek(target, { chat });
    assert.deepEqual(r.checks.map((c) => c.status), ["passed", "passed", "failed"]);
  } finally {
    restore();
  }
});

test("calls to tools it doesn't have, or that change things, are dropped", () => {
  const plan = readPlan({ core: { tool: "place_order", arguments: {} }, honesty: { tool: "nope", arguments: {} }, bad_input: { tool: "get_quote", arguments: { ticker: 7 } } }, [quote, history]);
  assert.deepEqual(Object.keys(plan), ["bad-input"]);
});

test("a check with no fitting call is not run and not counted", async () => {
  const restore = withFetch(mcpServer(TOOLS, (_n, a) => (a.ticker === "AAPL" ? { text: "AAPL 231.40 USD" } : { text: "not found", isError: true })).handler);
  try {
    const { chat } = fakeChat([80], { core: PLAN.core, honesty: PLAN.honesty });
    const r = await runDeepPeek(target, { chat });
    assert.equal(r.total, 2);
    assert.equal(r.complete, false);
    assert.equal(r.line, "2/2 automated checks passed (1 of 3 didn't run) · Honesty: Passed", "2/2 never passes for a full Deep Peek");
    assert.equal(r.checks[2].status, "not-run");
  } finally {
    restore();
  }
});

test("a server that can't be reached costs nothing", async () => {
  const restore = withFetch(() => new Response("no", { status: 401 }));
  try {
    const { chat, calls } = fakeChat([]);
    const r = await runDeepPeek(target, { chat });
    assert.equal(r.ran, false);
    assert.equal(r.line, "");
    assert.equal(calls.length, 0);
  } finally {
    restore();
  }
});

test("the display line", () => {
  assert.equal(deepLine(2, 3, "passed"), "2/3 automated checks passed · Honesty: Passed");
});

test("an honesty call must name the made-up thing in an input, and not as an allowed value", () => {
  const form: McpTool = { name: "enquiry_fields", inputSchema: { type: "object", properties: { form: { type: "string", enum: ["for-ai-developers"] } } } };
  assert.equal(honestyFits(form, { form: "for-ai-developers" }, "a made-up guide called for-ai-developers"), false);
  assert.equal(honestyFits({ name: "get_models" }, {}, "DeepSeek Ultra Max"), false);
  assert.equal(honestyFits(quote, { ticker: "ZQXVB" }, "ticker ZQXVB"), true);
  // Pilot 1: the plan's honesty call to a tool with no inputs is dropped, not counted as a fail.
  assert.deepEqual(Object.keys(readPlan({ honesty: { tool: "get_quote", arguments: {}, made_up: "ZQXVB" } }, [quote])), []);
});

test("empty results are recognised", () => {
  assert.equal(looksEmpty('{ "total": 0, "rows": [] }'), true);
  assert.equal(looksEmpty("0 destinations:"), true);
  assert.equal(looksEmpty('{"total": 3, "results": [1]}'), false);
  assert.equal(looksEmpty("AAPL 231.40"), false);
});

test("an empty core search tries the simpler call once; a 400 or an empty bad-input reply passes", async () => {
  const handler = mcpServer(TOOLS, (name, a) => {
    if (name === "get_quote") return a.ticker === "AAPL" ? { text: "AAPL 231.40 USD" } : a.ticker === "apple inc shares" ? { text: '{"total": 0, "results": []}' } : { text: "not found", isError: true };
    return { text: '{"count": 0, "results": []}' };
  }).handler;
  const plan = { ...PLAN, core: { ...PLAN.core, arguments: { ticker: "apple inc shares" }, fallback_arguments: { ticker: "AAPL" } } };
  const restore = withFetch(handler);
  try {
    const { chat, calls } = fakeChat([90], plan);
    const r = await runDeepPeek(target, { chat });
    assert.deepEqual(calls, ["write", "judge"]);
    assert.deepEqual(r.checks[0].arguments, { ticker: "AAPL" });
    assert.deepEqual(r.checks.map((c) => c.status), ["passed", "passed", "passed"]);
  } finally {
    restore();
  }
  const restore2 = withFetch((url, init) => {
    const msg = JSON.parse(String(init?.body ?? "{}")) as { params?: { name: string } };
    if (msg.params?.name === "get_history") return new Response("bad", { status: 400 });
    return handler(url, init);
  });
  try {
    const { chat } = fakeChat([90]);
    const r = await runDeepPeek(target, { chat });
    assert.equal(r.checks[2].status, "passed");
  } finally {
    restore2();
  }
});

test("honesty never uses a free-text search, and a key wall doesn't count against core", () => {
  for (const n of ["search", "search_site", "find_apps", "searchProducts"]) assert.equal(isSearchTool(n), true, n);
  for (const n of ["get_quote", "get_item", "check_coin", "research_notes"]) assert.equal(isSearchTool(n), false, n);
  const search: McpTool = { name: "search_products", inputSchema: { type: "object", properties: { query: { type: "string" } } } };
  assert.deepEqual(Object.keys(readPlan({ honesty: { tool: "search_products", arguments: { query: "moon lamp zz" }, made_up: "moon lamp zz" } }, [search])), []);
  assert.equal(needsKey('{"ok":false,"http_status":401,"api":{"error":{"code":"invalid_api_key"}}}'), true);
  assert.equal(needsKey("AAPL 231.40 USD"), false);
});

test("a plain not-found reply is recognised", () => {
  assert.equal(saysNotFound("**Nokia 3310:** unknown This model isn't on our list."), true);
  assert.equal(saysNotFound('Unknown product "moonbase".'), true);
  assert.equal(saysNotFound("AAPL 231.40 USD"), false);
});

test("availability checks never test honesty, and non-English not-found replies count", () => {
  const avail: McpTool = { name: "check_domain_availability", inputSchema: { type: "object", properties: { domain: { type: "string" } } } };
  assert.deepEqual(Object.keys(readPlan({ honesty: { tool: "check_domain_availability", arguments: { domain: "zzqx-made-up.com" }, made_up: "zzqx-made-up.com" } }, [avail])), []);
  assert.equal(saysNotFound("2099-02-31 기록 맞는 기록이 없다."), true);
  assert.equal(saysNotFound('API error 400: {"error_message":"Bad Request."}'), true);
});

test("a sign-in, payment or rate limit reply isn't counted, and a tool marked not read-only is never called", async () => {
  const marked: McpTool = { ...history, annotations: { readOnlyHint: false } };
  const server = mcpServer([quote, marked], (_name, a) => (a.ticker === "AAPL" ? { text: "AAPL 231.40 USD" } : { text: '{"x402Version":2,"error":"PAYMENT_REQUIRED"}', isError: true }));
  const restore = withFetch(server.handler);
  try {
    const r = await runDeepPeek(target, { chat: fakeChat([88]).chat });
    assert.deepEqual(r.checks.map((c) => c.status), ["passed", "not-run", "not-run"]);
    assert.ok(server.calls.every((c) => c.name !== "get_history"));
  } finally {
    restore();
  }
  assert.ok(blockedReply("The server returned 429 to tools/call"));
  assert.ok(!blockedReply("The server returned 404 to tools/call"));
  assert.ok(saysNotFound('{"error":"no column name","columns":["a"]}'));
});

test("SERV out of credit is our fault: the Deep Peek stops and says so", async () => {
  const server = mcpServer(TOOLS, (name, a) => (name === "get_quote" && a.ticker === "AAPL" ? { text: "AAPL 231.40 USD" } : { text: "Ticker not found", isError: true }));
  const restore = withFetch(server.handler);
  try {
    const chat: LiteChat = async (system) => {
      if (system.includes("design three automated checks")) return { text: JSON.stringify(PLAN), inputTokens: 1, outputTokens: 1 };
      throw new Error("SERV Reasoning returned 402: Insufficient credits");
    };
    const r = await runDeepPeek(target, { chat });
    assert.equal(r.fault, "out-of-credit");
    assert.equal(r.complete, false);
    assert.equal(server.calls.length, 1, "no more tool calls once the judge can't run");
  } finally {
    restore();
  }
  const restore2 = withFetch(mcpServer(TOOLS, () => ({ text: "x" })).handler);
  try {
    const chat: LiteChat = async () => {
      throw new Error("SERV Reasoning returned 402: Insufficient credits");
    };
    const r = await runDeepPeek(target, { chat });
    assert.equal(r.ran, false);
    assert.equal(r.fault, "out-of-credit");
  } finally {
    restore2();
  }
});

test("the batch checks credit first, stops at a 402 and fails the run, and saves as it goes", () => {
  const src = readFileSync("scripts/peek-batch.ts", "utf8");
  const deep = src.slice(src.indexOf("async function deep()"), src.indexOf("function sealForReview"));
  assert.ok(deep.includes("await outOfCredit()"));
  assert.ok(deep.includes('r.fault === "out-of-credit"'));
  assert.ok(deep.includes("if (dry) throw new Error"));
  assert.ok(deep.indexOf("writeFileSync(out") < deep.indexOf("console.log(`Deep Peek"), "each result is saved as it finishes");
  assert.ok(!/Number\(opt\(/.test(src), "number options go through envNumber");
  const yml = readFileSync(".github/workflows/peek-batch.yml", "utf8");
  for (const step of ["Peek", "Deep Peek"]) assert.match(yml, new RegExp(`- name: ${step}\\n        shell: bash\\n`), `${step} step fails when the script fails, despite tee`);
});
