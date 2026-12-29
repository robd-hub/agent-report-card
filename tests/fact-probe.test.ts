import { test } from "node:test";
import assert from "node:assert/strict";
import { ourGaps, probeFacts } from "../src/lib/factProbe";
import { openParts, partSearches, searchCalls } from "../src/lib/partSearch";
import type { McpTool } from "../src/lib/mcpClient";

const sqs = "In the Amazon SQS message quotas documentation, find the maximum message size, the default and maximum message retention periods, and the maximum visibility timeout.";
const two = "Find in Google's documentation the default concurrency when deploying from the Google Cloud console, and the maximum size of a Cloud Firestore document name.";
const marking = "Checked right answer: (1) maximum message size 1,048,576 bytes (1 MiB); (2) maximum visibility timeout 12 hours. Full marks need all 2 facts.";
const search: McpTool = { name: "search_docs", annotations: { readOnlyHint: true }, inputSchema: { type: "object", required: ["phrase"], properties: { phrase: { type: "string" }, topics: { type: "array" }, limit: { type: "integer" } } } };

async function live(tools: McpTool[], reply: (args: Record<string, unknown>) => { text: string; isError?: boolean }, work: () => Promise<void>) {
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    if (!init?.body) return new Response(null, { status: 405 });
    const m = JSON.parse(String(init.body));
    if (m.id === undefined) return new Response(null, { status: 202 });
    const said = m.method === "tools/call" ? reply(m.params.arguments) : null;
    const result = said ? { content: [{ type: "text", text: said.text }], isError: said.isError } : m.method === "tools/list" ? { tools } : { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "t", version: "1" } };
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }), { headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    await work();
  } finally {
    globalThis.fetch = real;
  }
}

test("a question is split into one search per part, and a part with its own subject stays alone", () => {
  assert.ok(partSearches(sqs).includes("Amazon SQS maximum message size"));
  const name = partSearches(two).find((p) => p.includes("Firestore"))!;
  assert.ok(!name.includes("concurrency"));
  assert.equal(openParts(two, "Cloud Run default concurrency when deploying from the Google Cloud console is 80")[0], name, "the part nothing was said about comes first");
});

test("a search of ours sends only what the tool requires, so no filter can hide a fact", () => {
  assert.deepEqual(searchCalls([search], "x"), [{ tool: "search_docs", arguments: { phrase: "x" } }]);
  assert.deepEqual(searchCalls([{ ...search, name: "read_page" }], "x"), []);
  assert.deepEqual(searchCalls([{ name: "search_in", inputSchema: { type: "object", required: ["query", "site_id"], properties: { query: { type: "string" }, site_id: { type: "string" } } } }], "x"), []);
});

test("the server's own facts are told apart from the ones a plain search doesn't find", async () => {
  const asked: string[] = [];
  await live([search], (a) => (asked.push(String(a.phrase)), { text: String(a.phrase).includes("size") ? "The limit is 1,048,576 bytes" : "other pages" }), async () => {
    const found = await probeFacts({ id: "x", endpoint: "https://probe.example.com/mcp" }, [{ id: "q", prompt: sqs, criteria: marking }, { id: "none", prompt: "Made up", criteria: "Says it isn't there" }]);
    assert.deepEqual([...found.keys()], ["q"]);
    assert.deepEqual(found.get("q"), { held: ["maximum message size 1,048,576 bytes (1 MiB)"], notFound: ["maximum visibility timeout 12 hours"] });
    const lacks = 'Tool `search_docs` called with {"phrase":"x"}:\n\nnothing';
    assert.deepEqual(ourGaps(marking, lacks, found.get("q")), ["maximum message size 1,048,576 bytes (1 MiB)"], "only what the server gave us counts as our fault");
    assert.deepEqual(ourGaps(marking, `${lacks} 1,048,576 bytes`, found.get("q")), []);
    assert.deepEqual(ourGaps(marking, lacks), []);
  });
});

test("before a test, the first sign of a rate limit ends the check at once", async () => {
  let calls = 0;
  await live([search], () => (calls++, { text: "Rate limit exceeded, retry after 60s", isError: true }), async () => {
    const start = Date.now();
    const found = await probeFacts({ id: "x", endpoint: "https://limited.example.com/mcp" }, [{ id: "q", prompt: sqs, criteria: marking }], { light: true });
    assert.equal(found.size, 0);
    assert.equal(calls, 1);
    assert.ok(Date.now() - start < 2000);
  });
});

test("a fact the question spells out proves nothing about the server", async () => {
  await live([search], (a) => ({ text: String(a.phrase) }), async () => {
    const found = await probeFacts({ id: "x", endpoint: "https://echo.example.com/mcp" }, [{ id: "q", prompt: "Find the regions, and whether it runs in ap-southeast-7", criteria: "Checked right answer: (1) available in ap-southeast-7; (2) 33 regions. Full marks need all 2 facts." }]);
    assert.deepEqual(found.get("q"), { held: [], notFound: ["33 regions"] });
  });
});
