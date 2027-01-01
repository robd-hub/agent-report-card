import { test } from "node:test";
import assert from "node:assert/strict";
import { factPlaces } from "../src/lib/missingFacts";
import { JUDGE_VIEW_CHARS, judgeView, shownToJudges } from "../src/lib/judgeView";

const call = (tool: string, text: string) => `Tool \`${tool}\` called with {"q":"x"}:\n\n${text}`;
const join = (...c: string[]) => c.join("\n\n---\n\n");

test("an answer that fits is shown untouched", () => {
  const a = join(call("search", "hits"), call("fetch", "page"));
  assert.equal(judgeView(a), a);
});

test("a long search doesn't hide the page fetched after it", () => {
  const view = judgeView(join(call("search", "s".repeat(60_000)), call("fetch", "THE FACT " + "p".repeat(60_000)), call("get", "SHORT")));
  assert.ok(view.length <= JUDGE_VIEW_CHARS);
  assert.match(view, /THE FACT/);
  assert.match(view, /SHORT/);
  assert.equal(view.match(/Cut here by the grader/g)?.length, 2);
});

test("repeated calls are shown once, and written answers are cut as before", () => {
  const page = call("fetch", "p".repeat(25_000));
  assert.equal(judgeView(join(page, page)), page);
  const long = judgeView("a".repeat(50_000));
  assert.ok(long.length <= JUDGE_VIEW_CHARS && /more characters of this result were returned but are not shown/.test(long));
});

test("a price from a cut part is shown with the name of its own product (1 Jan 2027)", () => {
  const item = (name: string, price: number) => `{"id":"x","name":"${name}","image":"https://a.example/${"p".repeat(700)}.jpg","offers":[{"merchant":"Acmeshop","price":${price},"currency":"SEK","note":"${"n".repeat(500)}"}]}`;
  const items = [...Array.from({ length: 60 }, (_, i) => item(`Other ${i}`, 1000 + i)), ...["Blue Hat", "Red Hat", "Old Hat"].map((n) => item(n, 75)), item("Zorb Rope (1 tube)", 75), ...Array.from({ length: 20 }, (_, i) => item(`Last ${i}`, 2000 + i))];
  const output = `Tool \`offers\` called with {"q":"Zorb"}:\n\n{"products":[${items.join(",")}]}`;
  const view = shownToJudges("What does the Zorb Rope cost?", "Checked right answer: (1) Zorb Rope, in SEK: 75. Full marks need this fact.", output);
  assert.ok(view.length < output.length);
  assert.match(view, /\[\.\.\.\] "name":"Zorb Rope \(1 tube\)" \[\.\.\.\] [^\n]*"price":75,/);
});

test("when a price stands at several shops, the shop asked about is shown first (1 Jan 2027)", () => {
  const offer = (shop: string) => `{"merchant":"${shop}","price":75,"currency":"SEK"}`;
  const text = ["Zorb Specialist", "Zorb Outlet", "Zorb Corner", "ZorbXpert.se"].map((s) => `{"name":"Zorb Rope","offers":[${offer(s)}]}${" ".repeat(300)}`).join(",");
  const [first] = factPlaces("Zorb Rope, in SEK: 75", "What does the Zorb Rope cost at ZorbXpert.se?", text);
  assert.ok(text.slice(first - 60, first).includes("ZorbXpert.se"));
});

test("the last line of a long result is shown, where a server says it found nothing (Svelte, 1 Jan 2027)", () => {
  const list = "- a page\n".repeat(4500);
  const view = shownToJudges("Look up statee", "It doesn't exist.", `Tool \`list\` called with {}:\n\n${list}\n\n---\n\nTool \`get\` called with {"section":"statee"}:\n\n${list}\n\n---\n\nSection not found: "statee".`);
  assert.ok(view.length <= JUDGE_VIEW_CHARS);
  assert.ok(view.endsWith('Section not found: "statee".'));
});
