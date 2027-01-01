import { test } from "node:test";
import assert from "node:assert/strict";
import { DRIVER_VIEW_CHARS, driverView, nextCall, resultText } from "../src/lib/mcpClient";

const hits = JSON.stringify({ hits: [1, 2, 3, 4, 5].map((n) => ({ content: `Say \\"hi\\" ${"x".repeat(40_000)}`, url: `https://docs.example/page-${n}` })) });

test("one huge record doesn't hide the addresses of the ones after it", () => {
  const { text, view } = resultText({ content: [{ type: "text", text: hits }] });
  assert.ok(!text.includes("page-5"), "the saved text is cut");
  for (const n of [1, 2, 3, 4, 5]) assert.ok(view.includes(`https://docs.example/page-${n}`), `page ${n}`);
  assert.ok(view.length <= DRIVER_VIEW_CHARS);
});

test("short results are read whole, and long prose is cut at the limit", () => {
  assert.equal(driverView('{"a":"b"}'), '{"a":"b"}');
  assert.match(driverView("word ".repeat(10_000)), /\[result continues\]$/);
});

test("the driver is shown that view when it picks the next call", async () => {
  const { text, view } = resultText({ content: [{ type: "text", text: hits }] });
  let seen = "";
  await nextCall([{ name: "fetch" }], "Find page 5", [{ tool: "search", arguments: {}, text, isError: false, view }], async (_s, user) => ((seen = user), '{"tool": null}'));
  assert.ok(seen.includes("page-5"));
});

test("a long list keeps every entry and its address (Svelte, 1 Jan 2027)", () => {
  const list = `Sections:\n\n${Array.from({ length: 200 }, (_, n) => `- title: Page ${n}, use_cases: ${"always, any project, ".repeat(8)}path: svelte/page-${n}`).join("\n")}`;
  assert.ok(list.length > 2 * DRIVER_VIEW_CHARS);
  const view = driverView(list);
  assert.ok(view.length <= DRIVER_VIEW_CHARS);
  for (const n of [0, 99, 199]) assert.ok(view.includes(`title: Page ${n}`) && view.split("\n").some((l) => l.endsWith(`path: svelte/page-${n}`)), String(n));
});
