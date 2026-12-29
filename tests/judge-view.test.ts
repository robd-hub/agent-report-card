import { test } from "node:test";
import assert from "node:assert/strict";
import { JUDGE_VIEW_CHARS, judgeView } from "../src/lib/judgeView";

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
