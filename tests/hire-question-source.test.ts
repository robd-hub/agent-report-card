import assert from "node:assert/strict";
import { test } from "node:test";
import { subjectOf } from "../scripts/auto-grade";
import type { McpTool } from "../src/lib/mcpClient";
import { listedPath } from "../src/lib/partSearch";
import { withoutCode } from "../src/lib/questionCheck";

test("a value that stands only in a code sample is not what the page says", () => {
  assert.equal(withoutCode("<p>Use <code>$bindable()</code> for shared props.</p><pre class='x'><code>optional = 42</code></pre><p>End</p>", true), "Use $bindable() for shared props. End");
  assert.equal(withoutCode("The default is `8080`.\n\n```js\nport: 42\n```\nEnd", false), "The default is `8080`. End");
});

test("a colon that is part of a name stays in the subject", () => {
  const page = "use: actions. The use: directive. Add use: to an element. Timeouts: there are four.";
  assert.equal(subjectOf("Svelte use:", page), "Svelte use:");
  assert.equal(subjectOf("Timeouts in HTTPX:", page), "Timeouts in HTTPX");
  assert.equal(subjectOf("The $state rune.", page), "The $state rune");
});

test("the page named in a list of paths is opened, and no near one", () => {
  const tools: McpTool[] = [
    { name: "list-sections", inputSchema: { properties: {} } },
    { name: "get-documentation", inputSchema: { properties: { section: {} }, required: ["section"] } },
  ];
  const text = ["- title: use:, use_cases: custom directives, path: svelte/use", "- title: svelte/action, use_cases: use directive, path: svelte/svelte-action", "- title: $state, use_cases: always, path: svelte/$state"].join("\n");
  const list = { arguments: {}, text };
  const open = (section: string) => ({ tool: "get-documentation", arguments: { section } });
  assert.deepEqual(listedPath(tools, "About Svelte use: When were actions deprecated?", [list]), open("svelte/use"));
  assert.deepEqual(listedPath(tools, "About Svelte use:: When were actions deprecated?", [list]), open("svelte/use"));
  assert.deepEqual(listedPath(tools, "About the $state rune in Svelte: What is it?", [list]), open("svelte/$state"));
  assert.equal(listedPath(tools, "About Svelte use: When?", [list, { arguments: { section: ["svelte/use"] }, text: "" }]), null);
  assert.equal(listedPath(tools, "About Svelte stores: When?", [list]), null);
  assert.equal(listedPath(tools, "When were actions deprecated, and what do you use now?", [list]), null);
});
