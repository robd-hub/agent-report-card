/**
 * The quarterly judge check (src/lib/judgeCheck.ts): the two cheap judges score
 * every answer in data/judge-check/set.json blind, and we count how many
 * planted flaws they catch and how many clean answers they wrongly fail.
 *
 *   npm run judge-check                          # dry: checks the set, prints counts and a cost estimate, calls nothing
 *   npm run judge-check -- --live                # both judges score every answer (SERV only), stops at --max-usd
 *   npm run judge-check -- --live --limit 12     # a small trial on the first 12 answers
 *   npm run judge-check -- --live --max-usd 3    # a lower spend cap (estimated US dollars, default 6)
 *
 * A finished live run writes data/judge-check/results/<quarter>.json (every
 * score) and data/judge-check/latest.json (the summary Agent Parrot shows).
 * A run stopped by the cap is saved as not complete and never becomes latest.
 * It never calls Reppo, never touches data/results and never changes a grade.
 */
import fs from "node:fs";
import path from "node:path";
import {
  checkSet,
  estimateUsd,
  JUDGE_CHECK_DIR,
  judgeItems,
  loadJudgeSet,
  pricePerMtok,
  quarterOf,
  rowFor,
  summariseJudgeCheck,
  type JudgeItem,
  type JudgeRow,
} from "../src/lib/judgeCheck";
import { modelFamily, PAIR_MODEL_A, PAIR_MODEL_B, type PairJudge } from "../src/lib/pair";
import { servCheck, servConfigured, type ServUsage } from "../src/lib/serv";

const CONCURRENCY = 4;

function arg(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main() {
  const args = process.argv.slice(2);
  const live = args.includes("--live");
  const maxUsd = Number(arg(args, "--max-usd") ?? 6);
  const limit = arg(args, "--limit") ? Number(arg(args, "--limit")) : null;
  if (!(maxUsd > 0)) throw new Error("--max-usd needs a positive number of US dollars.");
  if (limit !== null && !(Number.isInteger(limit) && limit > 0)) throw new Error("--limit needs a whole number of answers.");

  const set = loadJudgeSet();
  const problems = checkSet(set);
  if (problems.length) throw new Error(`The judge check set has problems:\n- ${problems.join("\n- ")}`);
  const all = judgeItems(set);
  const items = limit ? all.slice(0, limit) : all;
  const models = [PAIR_MODEL_A, PAIR_MODEL_B];
  if (modelFamily(PAIR_MODEL_A) === modelFamily(PAIR_MODEL_B)) throw new Error(`The two judges must come from different AI families (${PAIR_MODEL_A}, ${PAIR_MODEL_B}).`);

  const flawed = items.filter((i) => i.expect === "fail").length;
  const estimate = estimateUsd(items.length, models);
  console.log(`Judge check set ${set.version}: ${set.tasks.length} tasks, ${all.length} answers (${all.filter((i) => i.expect === "fail").length} with a planted flaw).`);
  console.log(`This run: ${items.length} answers (${flawed} flawed, ${items.length - flawed} clean), judged by ${PAIR_MODEL_A} and ${PAIR_MODEL_B}: ${items.length * 2} SERV calls, no Reppo.`);
  console.log(`Estimated cost: about $${estimate.toFixed(2)} (our estimate, not SERV's price list). Spend cap: $${maxUsd.toFixed(2)}.`);
  if (!live) {
    console.log("Dry run: nothing was called. Add --live to run it.");
    return;
  }
  if (!servConfigured()) throw new Error("SERV_API_KEY is not set, so the judges cannot be called.");

  let usd = 0;
  const usage: Record<string, ServUsage & { calls: number }> = Object.fromEntries(models.map((m) => [m, { inputTokens: 0, outputTokens: 0, calls: 0 }]));
  const judge = async (item: JudgeItem, model: string): Promise<PairJudge | null> => {
    try {
      const r = await servCheck(item.prompt, item.criteria, item.answer, model, {
        maxTokens: 4000,
        onUsage: (u) => {
          const p = pricePerMtok(model);
          usd += (u.inputTokens * p.input + u.outputTokens * p.output) / 1_000_000;
          usage[model].inputTokens += u.inputTokens;
          usage[model].outputTokens += u.outputTokens;
          usage[model].calls++;
        },
      });
      return { model, score: r.score, summary: r.summary.slice(0, 300) };
    } catch (e) {
      console.warn(`  ${item.id} ${model}: no score (${(e as Error).message.slice(0, 120)})`);
      return null;
    }
  };

  const rows: JudgeRow[] = [];
  let next = 0;
  let stopped = false;
  const worker = async () => {
    while (next < items.length) {
      if (usd >= maxUsd) {
        stopped = true;
        return;
      }
      const item = items[next++];
      const [a, b] = await Promise.all([judge(item, PAIR_MODEL_A), judge(item, PAIR_MODEL_B)]);
      const row = rowFor(item, a, b);
      rows.push(row);
      console.log(`${item.id.padEnd(42)} ${item.expect === "fail" ? "flawed" : "clean "}  ${String(a?.score ?? "-").padStart(3)} ${String(b?.score ?? "-").padStart(3)}  pair ${row.pair.verdict}`);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const order = new Map(items.map((i, n) => [i.id, n]));
  rows.sort((x, y) => order.get(x.id)! - order.get(y.id)!);
  const summary = summariseJudgeCheck(rows);
  const date = new Date().toISOString();
  const complete = !stopped && limit === null && rows.length === all.length;
  const result = {
    date,
    quarter: quarterOf(date),
    setVersion: set.version,
    judges: { a: PAIR_MODEL_A, b: PAIR_MODEL_B },
    reppoSample: null,
    complete,
    ...(stopped ? { stoppedAtCap: maxUsd } : {}),
    estimatedUsd: Math.round(usd * 1000) / 1000,
    usage,
    summary,
    rows,
  };

  const p = summary.pair;
  console.log(`\nPair, on ${summary.flawed} flawed answers: caught ${p.caught.hits}, sent up to Reppo ${p.sentUp.hits}, MISSED ${p.missed.hits}.`);
  console.log(`Pair, on ${summary.clean} clean answers: false alarms ${p.falseAlarms.hits}, sent up ${p.cleanSentUp.hits}.`);
  for (const j of [summary.judgeA, summary.judgeB]) console.log(`${j.model}: caught ${j.caught.hits}/${j.caught.total}, false alarms ${j.falseAlarms.hits}/${j.falseAlarms.total}, no answer ${j.noAnswer}.`);
  if (summary.misses.length) console.log(`Missed: ${summary.misses.join(", ")}`);
  if (summary.falseAlarmIds.length) console.log(`False alarms: ${summary.falseAlarmIds.join(", ")}`);
  console.log(`Spent: about $${result.estimatedUsd.toFixed(3)} (estimate from SERV's reported tokens).`);

  const resultsDir = path.join(JUDGE_CHECK_DIR, "results");
  fs.mkdirSync(resultsDir, { recursive: true });
  const name = complete ? `${result.quarter}.json` : `${result.quarter}-trial.json`;
  fs.writeFileSync(path.join(resultsDir, name), JSON.stringify(result, null, 1) + "\n");
  console.log(`Wrote data/judge-check/results/${name}`);
  if (complete) {
    const { rows: _rows, ...latest } = result;
    fs.writeFileSync(path.join(JUDGE_CHECK_DIR, "latest.json"), JSON.stringify(latest, null, 1) + "\n");
    console.log("Wrote data/judge-check/latest.json");
  } else {
    console.log("Not a full run, so data/judge-check/latest.json was left alone.");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
