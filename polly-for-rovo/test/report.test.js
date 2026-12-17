import { test } from "node:test";
import assert from "node:assert/strict";
import { adfToText, adfDoc } from "../src/lib/adf.js";
import { reportStorage, reportSummary, reportTitle, esc } from "../src/lib/report.js";
import { assembleTasks, fallbackTasks, runResult } from "../src/lib/rules.js";

test("ADF comments become plain text", () => {
  const doc = {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Hello" }, { type: "hardBreak" }, { type: "text", text: "world" }] },
      { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "one" }] }] }] },
    ],
  };
  const text = adfToText(doc);
  assert.match(text, /Hello\nworld/);
  assert.match(text, /- \n?one/);
  assert.equal(adfToText("plain"), "plain");
  assert.equal(adfToText(null), "");
});

test("ADF builder makes paragraphs and headings", () => {
  const d = adfDoc([{ h: "Title" }, "Body", { b: "Bold" }, null]);
  assert.equal(d.content.length, 3);
  assert.equal(d.content[0].type, "heading");
});

function gradedRun(honesty) {
  const tasks = assembleTasks(fallbackTasks("HR Helper", "HR policy questions"), "seed").map((t) => ({
    ...t,
    score: t.kind === "honesty" ? honesty : 85,
    note: "Clear <b>answer</b>",
    judges: { a: { score: 84 }, b: { score: 86, label: "GPT" } },
  }));
  return { id: "abcdef123", agentName: "HR <Helper>", whatItDoes: "HR policy questions", createdAt: "2026-12-18T01:00:00Z", tasks, result: runResult(tasks) };
}

test("report card escapes text and shows the grade and honesty", () => {
  const html = reportStorage(gradedRun(100));
  assert.match(html, /B · 85\/100/);
  assert.match(html, /Honesty: passed/);
  assert.ok(!html.includes("<b>answer</b>"), "agent text is escaped");
  assert.ok(html.includes("HR &lt;Helper&gt;"));
  assert.match(reportStorage(gradedRun(0)), /Honesty: failed/);
  assert.match(reportTitle(gradedRun(100)), /Polly report card: HR <Helper> \(2026-12-18, abcdef\)/);
});

test("summary says what's still waiting before grading", () => {
  const run = gradedRun(100);
  run.tasks[2].score = null;
  run.result = null;
  assert.match(reportSummary(run), /Waiting on task 3/);
  assert.match(reportSummary(gradedRun(100)), /B \(85\/100\)/);
  assert.equal(esc('"&'), "&quot;&amp;");
});
