import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("the review log only adds entries, and blanks anything that looks like a key", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "review-log-"));
  process.env.ARC_DATA_DIR = dir;
  const { loadReviewLog, logReview } = await import("../src/lib/reviewLog");
  assert.deepEqual(loadReviewLog().entries, []);
  logReview({ agentId: "a", action: "held", issue: 7, score: 95, reason: "Held   high" });
  logReview({ agentId: "a", action: "dropped", reason: `Unfair test, key sk_${"x".repeat(40)}` });
  const log = loadReviewLog();
  assert.equal(log.entries.length, 2);
  assert.equal(log.entries[0].reason, "Held high");
  assert.equal(log.entries[0].issue, 7);
  assert.match(log.entries[1].reason, /\[hidden\]/);
  assert.doesNotMatch(log.entries[1].reason, /xxxxxxxx/);
  assert.ok(log.entries.every((e) => !Number.isNaN(Date.parse(e.at))));
  delete process.env.ARC_DATA_DIR;
});
