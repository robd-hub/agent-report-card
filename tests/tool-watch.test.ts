import assert from "node:assert/strict";
import test from "node:test";
import type { McpTool } from "../src/lib/mcpClient";
import { compareTools, nextState, toolPrints, toolsAtTest } from "../src/lib/toolWatch";
import type { AgentConfig } from "../src/lib/types";

const search: McpTool = { name: "search", description: "Search the docs", inputSchema: { type: "object", properties: { q: { type: "string", description: "Words" } }, required: ["q"] } };
const fetchTool: McpTool = { name: "fetch", description: "Fetch a page", inputSchema: { type: "object", properties: {} } };
const v1 = toolPrints([search, fetchTool]);
const v2 = toolPrints([{ ...search, description: "Search the docs and blog" }, { ...fetchTool, name: "read" }, { ...fetchTool, name: "list" }]);
const DAY = (n: number) => `2026-12-${n}T01:40:00.000Z`;
const run = { date: DAY(20), tools: v1 };

test("tool order, key order and spacing are not a change", () => {
  const same = toolPrints([{ ...fetchTool, description: " Fetch  a page\n" }, { ...search, inputSchema: { required: ["q"], properties: { q: { description: "Words", type: "string" } }, type: "object" } }]);
  assert.deepEqual(same, v1);
  assert.equal(compareTools(v1, same), null);
});

test("tools added, removed and updated are counted, and names are never kept", () => {
  assert.deepEqual(compareTools(v1, v2), { added: 2, removed: 1, updated: 1 });
  assert.ok(!JSON.stringify(v1).includes("search"));
});

test("a change counts once two checks running see the same tools, dated from the first", () => {
  const first = nextState(undefined, run, v2, DAY(21));
  assert.equal(first.baseline, "test");
  assert.equal(first.changed, undefined);
  const second = nextState(first, run, v2, DAY(22));
  assert.deepEqual(second.changed, { since: DAY(21), added: 2, removed: 1, updated: 1 });
  // A later release updates the counts and keeps the first date.
  const v3 = toolPrints([search]);
  const fourth = nextState(nextState(second, run, v3, DAY(23)), run, v3, DAY(24));
  assert.deepEqual(fourth.changed, { since: DAY(21), added: 0, removed: 1, updated: 0 });
});

test("a list that differs on every check is never counted", () => {
  let s = nextState(undefined, run, v1, DAY(21));
  for (let d = 22; d < 28; d++) s = nextState(s, run, toolPrints([{ ...search, description: `Search, as of day ${d}` }, fetchTool]), DAY(d));
  assert.equal(s.changed, undefined);
});

test("going back to the tested tools, or a new test, clears it", () => {
  const changed = nextState(nextState(undefined, run, v2, DAY(21)), run, v2, DAY(22));
  assert.ok(changed.changed);
  assert.equal(nextState(changed, run, v1, DAY(23)).changed, undefined);
  const retested = nextState(changed, { date: DAY(23), tools: v2 }, v2, DAY(24));
  assert.equal(retested.changed, undefined);
  assert.equal(retested.testedAt, DAY(23));
});

test("a test from before tools were noted starts from the first check", () => {
  const s = nextState(undefined, { date: DAY(10) }, v1, DAY(21));
  assert.equal(s.baseline, "first-reading");
  assert.equal(s.changed, undefined);
});

test("a tool list that can't be read never stops a grade", async () => {
  const mcp = { id: "x", adapter: "mcp", endpoint: "https://mcp.example.com/mcp" } as unknown as AgentConfig;
  assert.equal(await toolsAtTest(mcp, async () => { throw new Error("down"); }), undefined);
  assert.deepEqual(await toolsAtTest(mcp, async () => v1), v1);
  assert.equal(await toolsAtTest({ ...mcp, adapter: "http-json" } as AgentConfig, async () => v1), undefined);
});

test("a server tested with its maker's key is left alone", async () => {
  const { readTools } = await import("../src/lib/toolWatch");
  const old = process.env.MCP_SERVER_KEYS;
  process.env.MCP_SERVER_KEYS = JSON.stringify({ "https://mcp.example.com": "Bearer secret" });
  try {
    await assert.rejects(readTools("https://mcp.example.com/mcp"), /maker's key/);
  } finally {
    if (old === undefined) delete process.env.MCP_SERVER_KEYS;
    else process.env.MCP_SERVER_KEYS = old;
  }
});
