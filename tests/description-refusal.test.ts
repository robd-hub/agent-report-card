import { test } from "node:test";
import assert from "node:assert/strict";
import { looksLikeRefusal } from "../scripts/auto-grade";
import agents from "../data/agents.json";

test("a refusal is never kept as an agent description", () => {
  assert.ok(looksLikeRefusal("I’m sorry, but I can’t help with that request"));
  assert.ok(looksLikeRefusal("I cannot help with that"));
  assert.ok(!looksLikeRefusal("Gives AI agents a company's rules, processes and open decisions"));
  assert.ok(!looksLikeRefusal("Searches Microsoft documentation and fetches official pages"));
});

test("no published agent has a refusal as its description", () => {
  const list = (Array.isArray(agents) ? agents : (agents as { agents: { id: string; description?: string }[] }).agents) as { id: string; description?: string }[];
  for (const a of list) assert.ok(!looksLikeRefusal(a.description ?? ""), a.id);
});
