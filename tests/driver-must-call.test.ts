import { test } from "node:test";
import assert from "node:assert/strict";
import { MUST_CALL_RULE, nextCall } from "../src/lib/mcpClient";

test("the driver is told it must call only when asked to insist", async () => {
  const seen: string[] = [];
  const chat = async (system: string) => {
    seen.push(system);
    return system.includes(MUST_CALL_RULE) ? '{"tool":"search","arguments":{"q":"PEP 99321"}}' : '{"tool":null}';
  };
  const tools = [{ name: "search", inputSchema: { type: "object", properties: { q: { type: "string" } } } }];
  assert.equal(await nextCall(tools, "Look up PEP 99321", [], chat), null);
  assert.deepEqual(await nextCall(tools, "Look up PEP 99321", [], chat, true), { tool: "search", arguments: { q: "PEP 99321" } });
  assert.equal(seen.length, 2);
});
