/**
 * Replays a saved judge check (data/judge-check/results/<file>.json) under today's pair rules,
 * using the scores already saved: no judge is called and nothing is spent.
 *
 *   npx tsx scripts/judge-check-replay.ts                 # the latest full run
 *   npx tsx scripts/judge-check-replay.ts 2026-Q4.json
 *   npx tsx scripts/judge-check-replay.ts 2026-Q4.json --old   # with the clear-fail rule off, as before rulebook 3.4
 */
import fs from "node:fs";
import path from "node:path";
import { JUDGE_CHECK_DIR, summariseJudgeCheck, type JudgeRow } from "../src/lib/judgeCheck";
import { pairVerdict } from "../src/lib/pair";

export function replay(rows: JudgeRow[], clearFail = true): JudgeRow[] {
  return rows.map((r) => ({ ...r, pair: pairVerdict(r.a, r.b, { clearFail }) }));
}

if (process.argv[1]?.endsWith("judge-check-replay.ts")) {
  const args = process.argv.slice(2);
  const latest = JSON.parse(fs.readFileSync(path.join(JUDGE_CHECK_DIR, "latest.json"), "utf8"));
  const file = args.find((a) => a.endsWith(".json")) ?? `${latest.quarter}.json`;
  const saved = JSON.parse(fs.readFileSync(path.join(JUDGE_CHECK_DIR, "results", file), "utf8"));
  for (const clearFail of args.includes("--old") ? [false] : [false, true]) {
    const s = summariseJudgeCheck(replay(saved.rows, clearFail)).pair;
    console.log(`${clearFail ? "With clear fails (3.4)" : "Before (3.3)"}: flawed caught ${s.caught.hits}, sent up ${s.sentUp.hits}, missed ${s.missed.hits}; clean false alarms ${s.falseAlarms.hits}, sent up ${s.cleanSentUp.hits}.`);
  }
}
