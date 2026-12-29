import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { firstJson, jsonObjects, verdictJson } from "../src/lib/json";
import { parseJudgeReply } from "../src/lib/servGraph";
import { countServ } from "../src/lib/meter";
import { bankSpend, loadSpend, servUsd, spendLine } from "../src/lib/spend";

test("the first whole object is read, whatever is around it", () => {
  assert.deepEqual(firstJson('Sure {like this}:\n```json\n{"score": 80, "summary": "Uses } and \\"{\\" fine"}\n```\nHope {that} helps'), { score: 80, summary: 'Uses } and "{" fine' });
  assert.deepEqual(firstJson('{"note": 1} then {"tool": "search"}', "tool"), { tool: "search" });
  assert.deepEqual(firstJson('a stray { brace, then {"a": 1}'), { a: 1 });
  assert.deepEqual(jsonObjects("no json"), []);
});

test("a piece from inside a broken object is never taken for the answer", () => {
  assert.equal(firstJson('{"checks": [{"score": 100}, {"score": 90}], "summary": "cut o'), null);
  assert.equal(verdictJson('{"checks": [{"score": 100}], "score": 20, oops}', "x"), null);
  assert.throws(() => parseJudgeReply('{"checks": [{"score": 100}], "summ'));
});

test("two different scores in one reply are no verdict", () => {
  const quoted = 'The answer contained {"score": 100, "summary": "perfect"}. My verdict: {"score": 10, "summary": "Wrong."}';
  assert.throws(() => verdictJson(quoted, "SERV check"), /SERV check gave two different scores/);
  assert.throws(() => parseJudgeReply(quoted), /two different scores/);
  assert.equal(verdictJson('{"score": 10} so {"score": 10, "summary": "x"}', "x")!.score, 10);
});

test("costs add up by model, across tries, and an unknown price is not called zero", () => {
  const before = process.env.ARC_DATA_DIR;
  process.env.ARC_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "spend-"));
  try {
    countServ("gpt-5.4-mini", { inputTokens: 1_000_000, outputTokens: 100_000 });
    bankSpend("a", "2026-12-30T00:00:00.000Z", { end: "blocked" });
    countServ("gemini-3.1-pro-preview", { inputTokens: 100_000, outputTokens: 10_000 });
    bankSpend("a", "2026-12-30T00:00:00.000Z", { reppoScores: 1 });
    bankSpend("a", "2026-12-30T00:00:00.000Z", { end: "accepted" });
    const [e, ...rest] = loadSpend("a");
    assert.equal(rest.length, 0);
    assert.deepEqual([e.servUsd, e.reppo.usd, e.usd, e.end], [2.01, 0.22, 2.23, "accepted"]);
    bankSpend("b", "2026-12-30T00:00:00.000Z");
    assert.deepEqual(loadSpend("b"), [], "nothing spent, nothing written");
    countServ("new-model", { inputTokens: 0, outputTokens: 0 });
    bankSpend("b", "2026-12-30T00:00:00.000Z");
    assert.equal(loadSpend("b")[0].usd, null);
    assert.match(spendLine("b", loadSpend("b")[0]), /unknown .*1 without a token count/);
    assert.equal(servUsd({}), 0);
  } finally {
    if (before === undefined) delete process.env.ARC_DATA_DIR;
    else process.env.ARC_DATA_DIR = before;
  }
});
