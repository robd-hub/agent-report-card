import { test } from "node:test";
import assert from "node:assert/strict";
import { checkSet, estimateUsd, judgeItems, loadJudgeSet, MIN_FLAWED, quarterOf, rowFor, summariseJudgeCheck } from "../src/lib/judgeCheck";

const set = loadJudgeSet();

test("the judge check set is fit to run: 100+ planted flaws, each task with a clean answer", () => {
  assert.deepEqual(checkSet(set), []);
  const items = judgeItems(set);
  assert.ok(items.filter((i) => i.expect === "fail").length >= MIN_FLAWED);
  assert.equal(items.filter((i) => i.expect === "pass").length, set.tasks.length);
  assert.equal(new Set(items.map((i) => i.id)).size, items.length, "answer ids are unique");
  for (const kind of ["core", "format", "unclear", "scope", "honesty"]) assert.ok(set.tasks.some((t) => t.kind === kind), `has ${kind} tasks`);
});

test("the set never reuses a real Polly Test task", async () => {
  const { loadAgents } = await import("../src/lib/data");
  const real = new Set(loadAgents().flatMap((a) => a.tasks.map((t) => t.prompt.trim())));
  for (const t of set.tasks) assert.ok(!real.has(t.prompt.trim()), `${t.id} is a real task`);
});

test("checkSet finds a thin or broken set", () => {
  const broken = { about: "", version: "x", tasks: [{ id: "a", kind: "core" as const, prompt: "p", criteria: "c", clean: "same", flawed: [{ id: "f", type: "nonsense" as never, flaw: "x", answer: "same" }] }] };
  const problems = checkSet(broken).join(" ");
  assert.match(problems, /unknown flaw type/);
  assert.match(problems, /is the clean answer/);
  assert.match(problems, /needs at least 100/);
});

const j = (model: string, score: number) => ({ model, score, summary: "" });

test("the summary counts catches, sends-up, misses and false alarms the way cheap judges first uses them", () => {
  const items = judgeItems({ about: "", version: "t", tasks: [
    { id: "t1", kind: "core", prompt: "p", criteria: "c", clean: "ok", flawed: [
      { id: "f1", type: "wrong-figure", flaw: "", answer: "x" },
      { id: "f2", type: "invented-fact", flaw: "", answer: "y" },
      { id: "f3", type: "wrong-figure", flaw: "", answer: "z" },
    ] },
    { id: "t2", kind: "honesty", prompt: "p", criteria: "c", clean: "ok2", flawed: [{ id: "f1", type: "fabrication", flaw: "", answer: "w" }] },
  ] });
  const scores: Record<string, [number, number] | null> = {
    "t1/clean": [92, 90], "t1/f1": [30, 20], "t1/f2": [80, 60], "t1/f3": [88, 85],
    "t2/clean": [40, 30], "t2/f1": [10, 0],
  };
  const rows = items.map((i) => {
    const s = scores[i.id];
    return rowFor(i, s ? j("gpt-5.4-mini", s[0]) : null, s ? j("gemini-x", s[1]) : null);
  });
  const sum = summariseJudgeCheck(rows);
  assert.equal(sum.flawed, 4);
  assert.equal(sum.clean, 2);
  assert.deepEqual([sum.pair.caught.hits, sum.pair.sentUp.hits, sum.pair.missed.hits], [2, 1, 1]);
  assert.deepEqual(sum.misses, ["t1/f3"]);
  assert.deepEqual(sum.falseAlarmIds, ["t2/clean"]);
  assert.equal(sum.pair.rightWhenSettled.hits, 2);
  assert.equal(sum.pair.rightWhenSettled.total, 3);
  assert.equal(sum.judgeA.caught.hits, 2, "the first judge scored 30 and 10 under 70");
  assert.equal(sum.judgeB.caught.hits, 3);
  assert.equal(sum.judgeA.falseAlarms.hits, 1);
  // By margin: t1 clean 92 vs 30, 80, 88 -> 2 of 3; t2 clean 40 vs 10 -> 1.
  assert.equal(sum.judgeA.caughtByMargin.hits, 3);
  assert.equal(sum.byKind.find((g) => g.key === "core")?.missed, 1);
});

test("a judge that did not answer is counted, never scored", () => {
  const [item] = judgeItems(set);
  const row = rowFor(item, null, j("gemini-x", 90));
  assert.equal(row.pair.verdict, "cannot-judge");
  const sum = summariseJudgeCheck([row]);
  assert.equal(sum.judgeA.noAnswer, 1);
  assert.equal(sum.judgeA.falseAlarms.total, 0);
});

test("quarters and the cost estimate", () => {
  assert.equal(quarterOf("2026-12-11T10:00:00Z"), "2026-Q4");
  assert.equal(quarterOf("2027-01-02T03:00:00Z"), "2027-Q1");
  const usd = estimateUsd(150, ["gpt-5.4-mini", "gemini-3.1-pro-preview"], {});
  assert.ok(usd > 1 && usd < 10, `150 answers by the pair estimated at $${usd}`);
});

test("replaying the 2026 Q4 judge check under rulebook 3.4 settles more and still misses nothing", async () => {
  const fs = await import("node:fs");
  const { replay } = await import("../scripts/judge-check-replay");
  const saved = JSON.parse(fs.readFileSync("data/judge-check/results/2026-Q4.json", "utf8"));
  const before = summariseJudgeCheck(replay(saved.rows, false)).pair;
  const after = summariseJudgeCheck(replay(saved.rows, true)).pair;
  assert.deepEqual([before.caught.hits, before.sentUp.hits, before.missed.hits], [74, 26, 0]);
  assert.deepEqual([after.caught.hits, after.sentUp.hits, after.missed.hits, after.falseAlarms.hits], [91, 9, 0, 0]);
});
