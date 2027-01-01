import { test } from "node:test";
import assert from "node:assert/strict";
import { ourGaps, probeFacts } from "../src/lib/factProbe";
import { openParts, partSearches, searchCalls, shortCalls, shortSearches } from "../src/lib/partSearch";
import { runMcpTask, type McpTool } from "../src/lib/mcpClient";
import { answerLimit } from "../src/lib/limits";
import { missingFacts } from "../src/lib/missingFacts";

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

const shop: McpTool = { name: "search_offers", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: { q: { type: "string" }, country: { type: "string", enum: ["NO", "SE"] }, topics: { type: "array" } } } };
const basket = "What does Acmeshop.no in Norway charge for each of these: the Zorb Red Ball, the Zorb Mega Rope 2.0, and the Zorb Pro+ in size L?";
const prices = "Checked right answer: (1) Red Ball, in NOK: 129; (2) Mega Rope, in NOK: 309; (3) Pro+, in NOK: 89. Full marks need all 3 facts.";

test("each thing a question names is searched for on its own (1 Jan 2027)", () => {
  assert.deepEqual(shortSearches(basket), ["Zorb Red Ball", "Zorb Mega Rope 2.0", "Zorb Pro+"]);
  assert.deepEqual(shortSearches("What is the size limit in Firestore?"), [], "one word is too wide to look up");
  assert.deepEqual(shortSearches("Look up the Zorb Pro Max. What does it cost?"), ["Zorb Pro Max"], "a name ends with its sentence");
  const done = [{ tool: "search_offers", arguments: { q: "all of them", country: "NO", topics: ["toys"] } }];
  const calls = shortCalls([shop], basket, done).map((c) => c.arguments);
  assert.deepEqual(calls.slice(0, 3).map((a) => a.country), ["NO", "NO", "NO"], "the driver's own country, never its free choice of topics");
  assert.deepEqual(calls[3], { q: "Zorb Red Ball" }, "then once more without it");
  const long = { ...shop, inputSchema: { ...shop.inputSchema, properties: { ...shop.inputSchema!.properties, limit: { type: "integer", maximum: 50 } } } } as McpTool;
  assert.deepEqual(shortCalls([long], basket, done)[3].arguments, { q: "Zorb Red Ball", country: "NO", limit: 20 }, "a server that shows its first five is asked for more");
  const both = shortCalls([shop], "Compare the Norwegian and Swedish price of the Zorb Red Ball", [{ tool: "search_offers", arguments: { q: "zorb" } }]);
  assert.deepEqual(both.map((c) => c.arguments.country), ["NO", "SE", undefined], "each country the question names");
  assert.ok(!JSON.stringify(calls).includes("toys"));
});

test("a server that times out on one long search still gives every price to short ones (1 Jan 2027)", async () => {
  const stock: Record<string, string> = { "Zorb Red Ball": "Red Ball 129.00 delivery 89", "Zorb Mega Rope 2.0": "Mega Rope 309.00", "Zorb Pro+": "Pro+ 89.00" };
  const reply = (a: Record<string, unknown>) => (stock[String(a.q)] ? { text: a.country === "NO" ? stock[String(a.q)] : "Danish offers" } : { text: "Could not answer within its time limit of ten seconds", isError: true });
  await live([shop, { ...shop, name: "get_thing" }], reply, async () => {
    let turn = 0;
    const chat = async () => (turn++ ? '{"tool": null}' : JSON.stringify({ tool: "search_offers", arguments: { q: "Acmeshop.no Zorb Red Ball Zorb Mega Rope 2.0 Zorb Pro+", country: "NO" } }));
    const answer = await runMcpTask({ id: "x", endpoint: "https://shop.example.com/mcp" }, basket, AbortSignal.timeout(20_000), chat, undefined, undefined, (o) => missingFacts(prices, o).length);
    for (const name of Object.keys(stock)) assert.ok(answer.includes(`"q":"${name}","country":"NO"`), name);
    const found = await probeFacts({ id: "x", endpoint: "https://shop.example.com/mcp" }, [{ id: "q", prompt: basket, criteria: prices }]);
    assert.ok(found.has("q"), "a time-out doesn't end the free check");
  });
});

test("\"No product matched\" says that nothing was found (1 Jan 2027)", () => {
  const said = (text: string) => answerLimit({ kind: "bad-input", criteria: "It doesn't exist", output: `Tool \`search_offers\` called with {"q":"x"}:\n\n${text}` } as Parameters<typeof answerLimit>[0]);
  assert.equal(said("No product matched enough of the search words, so the answer is empty."), null);
  assert.equal(said("Zorb Red Ball, 129 NOK")?.ceiling, 70);
});
