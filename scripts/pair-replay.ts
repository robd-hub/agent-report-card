/**
 * Tries the cheap judge pair (src/lib/pair.ts) on answers that already have a
 * full grade, to see how often the pair agrees with the full check.
 *
 * For each saved answer whose Reppo score is final, the saved SERV check is
 * the first judge (not paid for again) and the second judge scores the saved
 * answer. The pair's verdict is then compared with the real task score
 * (pass from PAIR_PASS_MARK).
 *
 *   npm run pair-replay                      # dry: counts only, calls nothing
 *   npm run pair-replay -- --live --max 40   # one second-judge call per answer
 *
 * It never calls Reppo, never changes data/results and never changes a grade.
 * A live run writes data/pair-replay.json.
 */
import fs from "node:fs";
import path from "node:path";
import { loadAgents, loadReport } from "../src/lib/data";
import { taskScore } from "../src/lib/grade";
import { PAIR_MODEL_A, PAIR_MODEL_B, PAIR_PASS_MARK, modelFamily, pairCheck, type PairResult } from "../src/lib/pair";
import { servConfigured } from "../src/lib/serv";
import { taskWording } from "../src/lib/types";

interface Row {
  agentId: string;
  taskId: string;
  real: number;
  realVerdict: "pass" | "fail";
  pair: PairResult;
}

/** Sums up a replay: how much the pair could call, and how often it was right when it did. */
export function summarise(rows: Row[]) {
  const called = rows.filter((r) => !r.pair.escalate);
  const right = called.filter((r) => r.pair.verdict === r.realVerdict);
  const wrongPass = called.filter((r) => r.pair.verdict === "pass" && r.realVerdict === "fail");
  const wrongFail = called.filter((r) => r.pair.verdict === "fail" && r.realVerdict === "pass");
  return {
    answers: rows.length,
    calledByPair: called.length,
    sentToFullCheck: rows.length - called.length,
    agreedWithFullCheck: right.length,
    wrongPass: wrongPass.length,
    wrongFail: wrongFail.length,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const live = args.includes("--live");
  const maxAt = args.indexOf("--max");
  const max = maxAt >= 0 ? Number(args[maxAt + 1]) : 40;
  if (!Number.isInteger(max) || max < 1) throw new Error("--max needs a whole number of answers.");
  if (modelFamily(PAIR_MODEL_A) === modelFamily(PAIR_MODEL_B)) throw new Error(`The two judges must come from different AI families (${PAIR_MODEL_A}, ${PAIR_MODEL_B}).`);

  const todo: { agent: ReturnType<typeof loadAgents>[number]; t: ReturnType<typeof loadReport>["runs"][number]["tasks"][number] }[] = [];
  for (const agent of loadAgents()) {
    const run = loadReport(agent.id).runs.at(-1);
    if (!run) continue;
    for (const t of run.tasks) {
      if (t.reppo.status === "done" && t.serv && t.output) todo.push({ agent, t });
    }
  }
  const batch = todo.slice(0, max);
  console.log(`${todo.length} saved answer(s) have a final Reppo score and a saved first-judge score.`);
  console.log(`Judges: ${PAIR_MODEL_A} (saved, not called again) and ${PAIR_MODEL_B}.`);
  if (!live) {
    console.log(`Dry run: a live run would make ${batch.length} second-judge call(s) (--max ${max}). Add --live to run it.`);
    return;
  }
  if (!servConfigured()) throw new Error("SERV_API_KEY is not set, so the second judge cannot be called.");

  const rows: Row[] = [];
  for (const { agent, t } of batch) {
    const real = taskScore(t);
    if (real === null) continue;
    const w = taskWording(t, agent);
    if (!w) continue;
    const pair = await pairCheck(w.prompt, w.criteria, t.output, { knownA: { score: t.serv!.score, summary: t.serv!.summary } });
    rows.push({ agentId: agent.id, taskId: t.taskId, real: Math.round(real), realVerdict: real >= PAIR_PASS_MARK ? "pass" : "fail", pair });
    console.log(`${agent.id}/${t.taskId}: full check ${Math.round(real)}, pair ${pair.judges.map((j) => j.score).join(" and ") || "no scores"} -> ${pair.verdict}`);
  }
  const summary = summarise(rows);
  const file = path.join(process.env.ARC_DATA_DIR || path.join(process.cwd(), "data"), "pair-replay.json");
  fs.writeFileSync(file, JSON.stringify({ date: new Date().toISOString(), judges: [PAIR_MODEL_A, PAIR_MODEL_B], summary, rows }, null, 2) + "\n");
  console.log(summary);
  console.log(`Saved to ${file}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
