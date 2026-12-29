import { test } from "node:test";
import assert from "node:assert/strict";
import { THREE_QUESTIONS, faultNotWritten, readFaults } from "../src/lib/faults";

test("every fault in the log answers all three questions", () => {
  const all = readFaults();
  assert.ok(all.length);
  for (const f of all) {
    assert.match(f.date, /^\d{4}-\d\d-\d\d$/, "each heading is '## date: title'");
    assert.deepEqual(f.unanswered, [], f.title);
  }
});

test("a fault of ours can't be passed over", () => {
  const now = Date.parse("2026-12-30T10:00:00Z");
  const entry = (date: string, last: string) => readFaults(`# Log\n\n## ${date}: Broke\n\n${THREE_QUESTIONS.map((q, i) => `**${q}**\n${i === 2 ? last : "- Something"}`).join("\n\n")}\n`);
  assert.equal(faultNotWritten(entry("2026-12-30", "- A check"), now), null);
  assert.match(faultNotWritten(entry("2026-12-30", ""), now)!, /doesn't answer: How do we prevent it\?/);
  const old = faultNotWritten(entry("2026-12-20", "- A check"), now)!;
  for (const q of THREE_QUESTIONS) assert.ok(old.includes(q));
});
