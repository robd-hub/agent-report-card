import { test } from "node:test";
import assert from "node:assert/strict";
import { summarise } from "../scripts/pair-replay";
import { inAudit, modelFamily, needsFullCheck, pairCheck, pairVerdict, PAIR_AUDIT_ONE_IN } from "../src/lib/pair";

const j = (model: string, score: number) => ({ model, score, summary: "" });
const fixed = (scores: Record<string, number | Error>) => async (_p: string, _c: string, _o: string, model?: string) => {
  const s = scores[model!];
  if (s instanceof Error) throw s;
  return { score: s, summary: `${model} says ${s}` };
};

test("two judges that agree on clearly good or clearly bad work give the verdict", () => {
  const pass = pairVerdict(j("gpt-5.4-mini", 88), j("gemini-x", 92));
  assert.equal(pass.verdict, "pass");
  assert.equal(pass.escalate, false);
  assert.equal(pass.score, 90);
  const fail = pairVerdict(j("gpt-5.4-mini", 30), j("gemini-x", 42));
  assert.equal(fail.verdict, "fail");
  assert.equal(fail.escalate, false);
});

test("a split, a pass/fail disagreement or a close call goes to the full check", () => {
  const split = pairVerdict(j("a", 95), j("b", 76));
  assert.equal(split.gap, 19);
  assert.equal(split.verdict, "pass", "19 apart still agrees");
  assert.equal(pairVerdict(j("a", 96), j("b", 76)).verdict, "cannot-judge", "20 apart is a split");
  const cross = pairVerdict(j("a", 78), j("b", 62));
  assert.equal(cross.verdict, "cannot-judge");
  assert.match(cross.reasons.join(" "), /One judge passed the work and the other failed it/);
  const close = pairVerdict(j("a", 72), j("b", 80));
  assert.equal(close.escalate, true);
  assert.match(close.reasons.join(" "), /too close to call/);
  assert.equal(pairVerdict(j("a", 75), j("b", 80)).verdict, "pass", "5 clear of the mark is enough");
});

test("a judge that fails is never replaced with a made-up score", async () => {
  const r = await pairCheck("p", "c", "o", { modelA: "gpt-5.4-mini", modelB: "gemini-x", check: fixed({ "gpt-5.4-mini": 90, "gemini-x": new Error("down") }) });
  assert.equal(r.verdict, "cannot-judge");
  assert.equal(r.escalate, true);
  assert.equal(r.score, null);
  assert.equal(r.judges.length, 1);
});

test("the two judges must come from different AI families", async () => {
  assert.equal(modelFamily("gpt-5.4-mini"), "openai");
  assert.equal(modelFamily("gemini-3.1-pro-preview"), "google");
  assert.equal(modelFamily("claude-haiku-5-5"), "anthropic");
  assert.notEqual(modelFamily("mystery-1"), modelFamily("mystery-2"));
  await assert.rejects(pairCheck("p", "c", "o", { modelA: "gpt-5.4-mini", modelB: "gpt-5.4", check: fixed({}) }), /different AI families/);
});

test("a saved first-judge score is reused, so only the second judge is called", async () => {
  const called: string[] = [];
  const check = async (_p: string, _c: string, _o: string, model?: string) => {
    called.push(model!);
    return { score: 85, summary: "" };
  };
  const r = await pairCheck("p", "c", "o", { modelA: "gpt-5.4-mini", modelB: "gemini-x", check, knownA: { score: 90, summary: "saved" } });
  assert.deepEqual(called, ["gemini-x"]);
  assert.equal(r.verdict, "pass");
  assert.equal(r.judges[0].summary, "saved");
});

test("the full check is used for bigger jobs, appeals, doubts and a steady 1 in 10 audit", () => {
  const sure = pairVerdict(j("a", 90), j("b", 92));
  const unsure = pairVerdict(j("a", 90), j("b", 50));
  const quiet = Array.from({ length: 200 }, (_, i) => `job-${i}`).find((ref) => !inAudit(ref))!;
  const picked = Array.from({ length: 200 }, (_, i) => `job-${i}`).find((ref) => inAudit(ref))!;
  assert.equal(needsFullCheck({ ref: quiet, usd: 1 }, sure).full, false);
  assert.equal(needsFullCheck({ ref: quiet, usd: 5 }, sure).full, true);
  assert.equal(needsFullCheck({ ref: quiet, usd: 1, appealed: true }, sure).full, true);
  assert.equal(needsFullCheck({ ref: quiet, usd: 1 }, unsure).full, true);
  assert.match(needsFullCheck({ ref: picked, usd: 1 }, sure).why.join(" "), /audit/);
  assert.equal(inAudit(picked), inAudit(picked), "the same job is always in or out");
  const share = Array.from({ length: 5000 }, (_, i) => `ref-${i}`).filter((r) => inAudit(r)).length / 5000;
  assert.ok(Math.abs(share - 1 / PAIR_AUDIT_ONE_IN) < 0.03, `about 1 in ${PAIR_AUDIT_ONE_IN}, got ${share}`);
});

test("the replay counts wrong passes and wrong fails apart from jobs sent up", () => {
  const row = (real: number, a: number, b: number) => ({ agentId: "x", taskId: "t", real, realVerdict: real >= 70 ? ("pass" as const) : ("fail" as const), pair: pairVerdict(j("a", a), j("b", b)) });
  const s = summarise([row(90, 88, 92), row(40, 85, 90), row(85, 30, 35), row(80, 95, 50)]);
  assert.deepEqual(s, { answers: 4, calledByPair: 3, sentToFullCheck: 1, agreedWithFullCheck: 1, wrongPass: 1, wrongFail: 1 });
});

test("both judges under 60 and under 30 apart is a clear fail (rulebook 3.4)", () => {
  const r = pairVerdict(j("a", 20), j("b", 40));
  assert.equal(r.verdict, "fail");
  assert.equal(r.escalate, false);
  assert.equal(r.score, 30);
  assert.match(r.reasons[0], /both under 60/);
  assert.equal(pairVerdict(j("a", 31), j("b", 59)).verdict, "fail");
  assert.equal(pairVerdict(j("a", 12), j("b", 45)).verdict, "cannot-judge", "33 apart: Reppo passed this real answer, so it goes up");
  assert.equal(pairVerdict(j("a", 0), j("b", 30)).verdict, "cannot-judge", "30 apart is not a clear call");
  assert.equal(pairVerdict(j("a", 20), j("b", 60)).verdict, "cannot-judge", "60 is not under 60, and 40 apart");
  assert.equal(pairVerdict(j("a", 20), j("b", 85)).verdict, "cannot-judge", "one judge passing always goes up");
  assert.equal(pairVerdict(j("a", 20), j("b", 40), { clearFail: false }).verdict, "cannot-judge", "older grades had it off");
});

test("the rule never sends a passed answer down: a close call still goes up", () => {
  for (const [x, y] of [[66, 74], [55, 72], [59, 90]]) assert.equal(pairVerdict(j("a", x), j("b", y)).escalate, true, `${x}/${y}`);
});
