import assert from "node:assert/strict";
import { test } from "node:test";
import { asksFor, asWritten, madeUpName } from "../src/lib/asWritten";
import { runMcpTask, type McpTool } from "../src/lib/mcpClient";
import { netGuard } from "../src/lib/netGuard";

const prompt = 'Look up the Svelte documentation section for the topic "$statx" and report its title.';
const open = (section: unknown) => ({ tool: "get-documentation", arguments: { section } });

test("a made-up name our driver put right is turned back, and everything else is left alone", () => {
  assert.equal(madeUpName(prompt), "$statx");
  assert.equal(madeUpName("Look up Python's PEP 99321, 'Quantum Indentation for Coroutines'."), "Quantum Indentation for Coroutines");
  assert.equal(madeUpName("Find the Bosch KettleMaster 9900X kettle."), null);
  assert.deepEqual(asWritten(open("svelte/$state"), "$statx", prompt), open("svelte/$statx"));
  assert.deepEqual(asWritten(open(["$state", "kit/load"]), "$statx", prompt), open(["$statx", "kit/load"]));
  assert.deepEqual(asWritten(open("svelte/what-are-runes"), "$statx", prompt), open("svelte/what-are-runes"));
  // A word the question itself uses isn't a correction.
  assert.deepEqual(asWritten(open("svelte"), "sveltex", 'In the Svelte docs, find "sveltex".'), open("svelte"));
  assert.ok(asksFor(open(["svelte/$statx"]), "$statx"));
  assert.ok(!asksFor(open("svelte/$state"), "$statx"));
});

/** Runs the question with these choices of our driver and gives back what the server was sent. */
async function sentWith(choices: string[]): Promise<Record<string, unknown>[]> {
  const tools: McpTool[] = [
    { name: "list-sections", inputSchema: { properties: {} } },
    { name: "get-documentation", inputSchema: { properties: { section: { type: "string" } }, required: ["section"] } },
  ];
  const sent: Record<string, unknown>[] = [];
  const realFetch = globalThis.fetch;
  const realLookup = netGuard.lookup;
  netGuard.lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  globalThis.fetch = (async (_url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : null;
    if (!body || body.id === undefined) return new Response(null, { status: 202 });
    const say = (result: unknown) => new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { headers: { "content-type": "application/json" } });
    if (body.method === "initialize") return say({ protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "t", version: "1" } });
    if (body.method === "tools/list") return say({ tools });
    sent.push(body.params.arguments);
    return say({ content: [{ type: "text", text: "page" }] });
  }) as typeof fetch;
  let n = 0;
  try {
    await runMcpTask({ id: "x", endpoint: "https://made-up.example/mcp" }, prompt, AbortSignal.timeout(20_000), async () => choices[n++] ?? '{"tool": null}', undefined, undefined, undefined, { madeUp: "$statx" });
  } finally {
    globalThis.fetch = realFetch;
    netGuard.lookup = realLookup;
  }
  return sent;
}

const list = '{"tool": "list-sections", "arguments": {}}';
const real = '{"tool": "get-documentation", "arguments": {"section": "svelte/$state"}}';

test("the server is asked for the made-up thing once, whether our driver corrects it or stops at the list", async () => {
  assert.deepEqual(await sentWith([list, real, real, real]), [{}, { section: "svelte/$statx" }]);
  assert.deepEqual(await sentWith([list, '{"tool": null}', '{"tool": "get-documentation", "arguments": {"section": "$statx"}}']), [{}, { section: "$statx" }]);
});
