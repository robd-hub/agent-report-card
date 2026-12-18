import { test } from "node:test";
import assert from "node:assert/strict";
import { SAMPLE_MAX_CALLS, sampleAccount, sampleTools, type McpTool } from "../src/lib/mcpClient";

const tool = (name: string, required: string[] = [], readOnly?: boolean): McpTool =>
  ({ name, inputSchema: { type: "object", properties: Object.fromEntries(required.map((r) => [r, { type: "string" }])), required }, ...(readOnly ? { annotations: { readOnlyHint: true } } : {}) }) as McpTool;

test("only read-only tools that need no input are sampled, list-style names first", () => {
  const picked = sampleTools([tool("get_page", ["site"]), tool("delete_site"), tool("firma_get", [], true), tool("heartbeat"), tool("list_sites")]).map((t) => t.name);
  assert.deepEqual(picked, ["firma_get", "list_sites", "heartbeat"]);
  const many = Array.from({ length: 20 }, (_, i) => tool(`list_${i}`));
  assert.equal(sampleTools(many).length, SAMPLE_MAX_CALLS);
});

test("sampleAccount calls each picked tool with {} and keeps short replies", async () => {
  const calls: { name: string; args: unknown }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    const msg = JSON.parse(String(init?.body ?? "{}"));
    if (msg.method === "initialize") return Response.json({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-03-26", serverInfo: { name: "t" } } });
    if (msg.method === "tools/call") {
      calls.push({ name: msg.params.name, args: msg.params.arguments });
      const text = msg.params.name === "list_sites" ? `{"sites":[{"name":"demo-bakery"}]} ${"x".repeat(2000)}` : "";
      return Response.json({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text }] } });
    }
    return new Response(null, { status: 202 });
  }) as typeof fetch;
  try {
    const out = await sampleAccount("https://mcp.example.com/mcp", [tool("list_sites"), tool("get_page", ["site"]), tool("status")], AbortSignal.timeout(5000));
    assert.deepEqual(calls, [
      { name: "list_sites", args: {} },
      { name: "status", args: {} },
    ]);
    assert.match(out, /list_sites: \{"sites":\[\{"name":"demo-bakery"\}\]\}/);
    assert.match(out, /status: \(empty\)/);
    assert.ok(out.split("\n")[0].length < 700);
  } finally {
    globalThis.fetch = real;
  }
});
