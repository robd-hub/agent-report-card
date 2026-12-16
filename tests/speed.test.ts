import { test } from "node:test";
import assert from "node:assert/strict";
import { formatAnswerTime, medianAnswerMs } from "../src/lib/speed";

test("formatAnswerTime reads well at every size", () => {
  assert.equal(formatAnswerTime(420), "0.4s");
  assert.equal(formatAnswerTime(2340), "2.3s");
  assert.equal(formatAnswerTime(14_400), "14s");
  assert.equal(formatAnswerTime(65_000), "1m 05s");
  assert.equal(formatAnswerTime(undefined), null);
  assert.equal(formatAnswerTime(-1), null);
});

test("medianAnswerMs skips untimed tasks and says null for old runs", () => {
  assert.equal(medianAnswerMs([{ answerMs: 300 }, {}, { answerMs: 100 }, { answerMs: 200 }]), 200);
  assert.equal(medianAnswerMs([{ answerMs: 100 }, { answerMs: 400 }]), 250);
  assert.equal(medianAnswerMs([{}, {}]), null);
});
