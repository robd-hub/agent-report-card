import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_RETRY_RULE, nextCall } from "../src/lib/mcpClient";

test("the test driver is told to retry an empty search with fewer words", async () => {
  let seen = "";
  const chat = async (system: string) => {
    seen = system;
    return '{"tool": null}';
  };
  const tools = [{ name: "search", description: "Search records", inputSchema: { type: "object", properties: { q: { type: "string" } } } }];
  const done = [{ tool: "search", arguments: { q: "refund EUR 89 order 1042" }, text: '{"result": []}', isError: false }];
  assert.equal(await nextCall(tools, "Find the refund for order 1042", done, chat), null);
  assert.ok(seen.includes(EMPTY_RETRY_RULE));
  assert.match(EMPTY_RETRY_RULE, /empty result/);
});
