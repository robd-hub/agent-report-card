import { test } from "node:test";
import assert from "node:assert/strict";
import { pairVerdict } from "../src/lib/pair";
import type { Purchase } from "../src/lib/mysteryBuy";
import { EMPTY_AFTER_HOURS, emptyDelivery, judgeCriteria, judgedWithoutDate, needsJudging, notDeliveredVerdict, verdictFromPair } from "../src/lib/mysteryJudge";

const now = new Date("2026-12-20T10:00:00Z");

function buy(over: Partial<Purchase> = {}): Purchase {
  return {
    ref: "virtuals-8453-1",
    round: 1,
    date: "2026-12-19T10:00:00Z",
    market: "virtuals",
    agent: "Agent A",
    candidateId: "a:research",
    seller: "0xabc",
    link: "https://app.virtuals.io/acp/agent-details/a",
    plannedUsd: 0.2,
    paidUsd: 0.2,
    prompt: "Explain DNSSEC.",
    criteria: "Accurate chain of trust.",
    answerKeys: ["chain of trust"],
    wordBudget: 300,
    status: "completed",
    deliverable: "DNSSEC signs records...",
    ...over,
  };
}

test("only paid, delivered answers without a verdict are judged", () => {
  assert.equal(needsJudging(buy()), true);
  assert.equal(needsJudging(buy({ deliverable: "" })), false);
  assert.equal(needsJudging(buy({ paidUsd: 0 })), false);
  assert.equal(needsJudging(buy({ status: "funded" })), false);
  assert.equal(needsJudging(buy({ verdict: { result: "pass", summary: "ok", date: now.toISOString() } })), false);
  // An answer that turned up after the job was marked not delivered is judged after all.
  assert.equal(needsJudging(buy({ verdict: notDeliveredVerdict(now) })), true);
});

test("a finished, paid job with no delivery is not delivered only after the wait", () => {
  const empty = buy({ deliverable: undefined });
  assert.equal(emptyDelivery(empty, now), false, "24 hours is too soon");
  const later = new Date(Date.parse(empty.date) + EMPTY_AFTER_HOURS * 3_600_000);
  assert.equal(emptyDelivery(empty, later), true);
  assert.equal(emptyDelivery(buy({ deliverable: undefined, status: "funded" }), later), false, "still working");
  assert.equal(emptyDelivery(buy({ deliverable: undefined, paidUsd: 0 }), later), false, "never paid");
  assert.equal(emptyDelivery(buy(), later), false, "has a delivery");
  assert.equal(notDeliveredVerdict(later).result, "not-delivered");
});

test("the verdict carries the pair's answer, scores and a short summary", () => {
  const pass = verdictFromPair(pairVerdict({ model: "gpt-5.4-mini", score: 88, summary: "Clear and correct." }, { model: "gemini-3.1-pro-preview", score: 84, summary: "Minor gaps in sources." }), now);
  assert.equal(pass.result, "pass");
  assert.match(pass.summary, /^Delivered what was asked\. Minor gaps in sources\.$/);
  assert.deepEqual(pass.judges?.map((j) => j.score), [88, 84]);
  assert.equal(pass.score, 86);

  const fail = verdictFromPair(pairVerdict({ model: "a", score: 30, summary: "Wrong." }, { model: "b", score: 40, summary: "Off topic." }), now);
  assert.equal(fail.result, "fail");

  const split = verdictFromPair(pairVerdict({ model: "a", score: 90, summary: "x" }, { model: "b", score: 50, summary: "y".repeat(500) }), now);
  assert.equal(split.result, "cannot-judge");
  assert.ok(split.summary.length <= 300);

  const missing = verdictFromPair(pairVerdict({ model: "a", score: 90, summary: "x" }, null), now);
  assert.equal(missing.result, "cannot-judge");
});

test("criteria add the key points but no length limit the seller was never told", () => {
  const c = judgeCriteria(buy());
  assert.match(c, /chain of trust/);
  assert.match(c, /No length limit was given/);
  assert.doesNotMatch(c, /300/);
});

test("pair verdicts from before the judges knew the date are judged again once the rule is in force", () => {
  const old = buy({ verdict: { result: "fail", summary: "x", date: "2026-12-21T10:45:41.210Z", judges: [{ model: "a", score: 18 }] } });
  const after = new Date("2026-12-22T03:17:00Z");
  const before = new Date("2026-12-21T22:00:00Z");
  assert.equal(judgedWithoutDate(old, after), true);
  assert.equal(needsJudging(old, after), true);
  assert.equal(needsJudging(old, before), false);
  const fresh = buy({ verdict: { result: "pass", summary: "x", date: after.toISOString(), judges: [{ model: "a", score: 90 }] } });
  assert.equal(needsJudging(fresh, after), false);
  const empty = buy({ deliverable: "", verdict: { result: "not-delivered", summary: "x", date: "2026-12-21T10:45:41.210Z" } });
  assert.equal(judgedWithoutDate(empty, after), false);
});
