import { test } from "node:test";
import assert from "node:assert/strict";
import { hideKeys, keyHeadersFor, parseServerKeys } from "../src/lib/mcpKeys";

const quiet = () => {};

test("a string key is sent as Authorization to its own origin only", () => {
  const env = { MCP_SERVER_KEYS: JSON.stringify({ "https://mcp.example.com": "Bearer secret-123456" }) };
  assert.deepEqual(keyHeadersFor("https://mcp.example.com/mcp", env), { Authorization: "Bearer secret-123456" });
  assert.deepEqual(keyHeadersFor("https://mcp.example.com:8443/mcp", env), {});
  assert.deepEqual(keyHeadersFor("https://other.example.com/mcp", env), {});
  assert.deepEqual(keyHeadersFor("https://evil.com/?https://mcp.example.com", env), {});
});

test("named headers are kept; no keys means no headers", () => {
  const env = { MCP_SERVER_KEYS: JSON.stringify({ "https://a.example.com/mcp": { "X-API-Key": "k-abcdef" } }) };
  assert.deepEqual(keyHeadersFor("https://a.example.com/mcp", env), { "X-API-Key": "k-abcdef" });
  assert.deepEqual(keyHeadersFor("https://a.example.com/mcp", {}), {});
});

test("bad entries are skipped without printing the value", () => {
  const said: string[] = [];
  const keys = parseServerKeys(
    JSON.stringify({
      "http://plain.example.com": "Bearer leaked-1",
      "https://crlf.example.com": "Bearer x\r\nX-Evil: 1",
      "https://reserved.example.com": { "User-Agent": "me" },
      "not a url": "Bearer y",
      "https://good.example.com": "Bearer fine-123456",
    }),
    (m) => said.push(m),
  );
  assert.deepEqual([...keys.keys()], ["https://good.example.com"]);
  assert.equal(said.length, 4);
  assert.ok(said.every((m) => !m.includes("leaked") && !m.includes("Evil")));
  assert.equal(parseServerKeys("{not json", quiet).size, 0);
  assert.equal(parseServerKeys("[1]", quiet).size, 0);
});

test("key values, and a Bearer key's bare token, are hidden from text", () => {
  const env = { MCP_SERVER_KEYS: JSON.stringify({ "https://mcp.example.com": "Bearer tok-abcdef" }) };
  assert.equal(hideKeys("you sent Bearer tok-abcdef and tok-abcdef", env), "you sent [key hidden] and [key hidden]");
  assert.equal(hideKeys("nothing here", env), "nothing here");
});

test("connectMcp sends the key to the listed server", async () => {
  const { connectMcp } = await import("../src/lib/mcpClient");
  const seen: (string | null)[] = [];
  const real = globalThis.fetch;
  const before = process.env.MCP_SERVER_KEYS;
  process.env.MCP_SERVER_KEYS = JSON.stringify({ "https://mcp.example.com": "Bearer tok-abcdef" });
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    seen.push(new Headers(init?.headers).get("authorization"));
    const msg = JSON.parse(String(init?.body ?? "{}"));
    if (msg.method === "initialize") return Response.json({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-03-26", serverInfo: { name: "t" } } });
    return new Response(null, { status: 202 });
  }) as typeof fetch;
  try {
    const conn = await connectMcp("https://mcp.example.com/mcp", AbortSignal.timeout(5000));
    await conn.close();
  } finally {
    globalThis.fetch = real;
    if (before === undefined) delete process.env.MCP_SERVER_KEYS;
    else process.env.MCP_SERVER_KEYS = before;
  }
  assert.ok(seen.length >= 2);
  assert.ok(seen.every((h) => h === "Bearer tok-abcdef"));
});
