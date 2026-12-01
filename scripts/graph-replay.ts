/**
 * Replays saved answers through the SERV judge graph and compares it with the
 * usual SERV check, before the graph is used for real grades. Agents are not
 * called again and nothing goes to Reppo.
 *
 *   npm run graph-replay                  # dry run: lists what would run, calls nothing
 *   GRAPH_ALLOW_PAID=1 npm run graph-replay -- --live [--max-runs 40] [--max-usd 5]
 *
 * Needs SERV_JUDGE_GRAPH_ID (gr_…, made in console.openserv.ai → Graphs from
 * docs/graphs/serv-judge-graph.md) and SERV_API_KEY.
 *
 * Answers replayed:
 *   - the grader test (data/calibration): clean, planted-error and reworded
 *     answers, so we can count planted errors caught and false alarms;
 *   - every published task the two judges split on (Reppo and SERV 40+ apart),
 *     to see which side the graph takes.
 * The usual check's score is the one already saved with each answer (free).
 *
 * Spend: the graph's price per run isn't published, so the cap is worked out
 * from the tokens SERV reports at gpt-5.4's rates (the dearest model a graph
 * is likely to use), or 30,000 tokens a run when it reports none. The run
 * stops before the estimate passes --max-usd. Check console.openserv.ai →
 * Usage afterwards for the real figure.
 *
 * Writes data/graph-replay.json.
 */
import fs from "node:fs";
import path from "node:path";
import { CAUGHT_MARGIN, CLEAN_ID, PLANTED_ID, REWORDED_ID } from "../src/lib/calibration";
import { disagreement } from "../src/lib/grade";
import { judgeGraphId, servGraphCheck } from "../src/lib/servGraph";
import type { AgentReport, JudgeStep, TaskResult } from "../src/lib/types";

/** gpt-5.4 per million tokens, in US dollars (SERV's model list, 1 Dec 2026). */
const USD_PER_MTOK_IN = 3.25;
const USD_PER_MTOK_OUT = 20;
const TOKENS_IF_UNREPORTED = 30_000;

interface Item {
  set: "clean" | "planted" | "reworded" | "split";
  agentId: string;
  taskId: string;
  prompt: string;
  criteria: string;
  output: string;
  servScore: number | null;
  reppoScore: number | null;
}

interface Row extends Item {
  graphScore: number | null;
  graphSummary?: string;
  steps?: JudgeStep[];
  runId?: string;
  ms?: number;
  error?: string;
}

function latest(file: string): TaskResult[] {
  const r = JSON.parse(fs.readFileSync(file, "utf8")) as AgentReport;
  return r.runs[r.runs.length - 1]?.tasks ?? [];
}

const reppoOf = (t: TaskResult) => (t.reppo.status === "done" ? t.reppo.score : null);

function collect(): Item[] {
  const items: Item[] = [];
  const cal = path.join("data", "calibration", "results");
  for (const [set, id] of [["clean", CLEAN_ID], ["planted", PLANTED_ID], ["reworded", REWORDED_ID]] as const) {
    for (const t of latest(path.join(cal, `${id}.json`))) {
      if (t.prompt === undefined) continue;
      items.push({ set, agentId: id, taskId: t.taskId, prompt: t.prompt, criteria: t.criteria ?? "", output: t.output, servScore: t.serv?.score ?? null, reppoScore: reppoOf(t) });
    }
  }
  const dir = path.join("data", "results");
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
    for (const t of latest(path.join(dir, f))) {
      if (!disagreement(t) || t.prompt === undefined) continue;
      items.push({ set: "split", agentId: f.replace(/\.json$/, ""), taskId: t.taskId, prompt: t.prompt, criteria: t.criteria ?? "", output: t.output, servScore: t.serv?.score ?? null, reppoScore: reppoOf(t) });
    }
  }
  return items;
}

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(name);
  const v = i >= 0 ? Number(process.argv[i + 1]) : NaN;
  return Number.isFinite(v) ? v : fallback;
}

/** Planted errors caught and false alarms for one judge, from the grader test rows. */
export function tally(rows: Row[], judge: "servScore" | "graphScore") {
  const score = (set: Row["set"], taskId: string) => rows.find((r) => r.set === set && r.taskId === taskId)?.[judge] ?? null;
  let caught = 0, caughtOf = 0, alarms = 0, alarmsOf = 0;
  for (const r of rows.filter((x) => x.set === "planted")) {
    const clean = score("clean", r.taskId), planted = r[judge];
    if (clean === null || planted === null) continue;
    caughtOf++;
    if (clean - planted >= CAUGHT_MARGIN) caught++;
  }
  for (const r of rows.filter((x) => x.set === "reworded")) {
    const clean = score("clean", r.taskId), reworded = r[judge];
    if (clean === null || reworded === null) continue;
    alarmsOf++;
    if (clean - reworded >= CAUGHT_MARGIN) alarms++;
  }
  return { caught, caughtOf, alarms, alarmsOf };
}

async function main() {
  const live = process.argv.includes("--live");
  const maxRuns = arg("--max-runs", 40);
  const maxUsd = arg("--max-usd", 5);
  const items = collect().slice(0, maxRuns);
  const graphId = judgeGraphId();
  const counts = items.reduce<Record<string, number>>((a, i) => ((a[i.set] = (a[i.set] ?? 0) + 1), a), {});
  console.log(`Answers to replay: ${items.length} (${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ")})`);
  console.log(`Graph: ${graphId ?? "not set (SERV_JUDGE_GRAPH_ID)"} · spend cap $${maxUsd} (estimated)`);
  if (!live) {
    console.log("Dry run: nothing was called. Add --live with GRAPH_ALLOW_PAID=1 to run it.");
    return;
  }
  if (process.env.GRAPH_ALLOW_PAID !== "1") throw new Error("A live replay spends SERV credit: set GRAPH_ALLOW_PAID=1 to allow it.");
  if (!graphId) throw new Error("Set SERV_JUDGE_GRAPH_ID to the graph's gr_… id first.");

  const rows: Row[] = [];
  let usd = 0;
  for (const item of items) {
    if (usd >= maxUsd) {
      console.log(`Stopping: estimated spend $${usd.toFixed(2)} reached the $${maxUsd} cap.`);
      break;
    }
    try {
      const r = await servGraphCheck(item.prompt, item.criteria, item.output, graphId);
      const tokIn = r.usage.inputTokens, tokOut = r.usage.outputTokens;
      usd += tokIn || tokOut ? (tokIn * USD_PER_MTOK_IN + tokOut * USD_PER_MTOK_OUT) / 1e6 : (TOKENS_IF_UNREPORTED * USD_PER_MTOK_OUT) / 1e6;
      rows.push({ ...item, graphScore: r.score, graphSummary: r.summary, steps: r.graph.steps, runId: r.graph.runId, ms: r.ms });
      console.log(`  ${item.set.padEnd(8)} ${item.agentId}/${item.taskId}: usual ${item.servScore ?? "-"} · graph ${r.score} (${r.graph.steps.length} steps, ${(r.ms / 1000).toFixed(1)}s)`);
    } catch (e) {
      // A failed run is still charged at the worst-case guess, to stay under the cap.
      usd += (TOKENS_IF_UNREPORTED * USD_PER_MTOK_OUT) / 1e6;
      rows.push({ ...item, graphScore: null, error: (e as Error).message });
      console.log(`  ${item.set.padEnd(8)} ${item.agentId}/${item.taskId}: graph FAILED (${(e as Error).message})`);
    }
  }

  const done = rows.filter((r) => r.graphScore !== null);
  const usual = tally(rows, "servScore"), graph = tally(rows, "graphScore");
  const splits = done.filter((r) => r.set === "split" && r.reppoScore !== null && r.servScore !== null);
  const sidesReppo = splits.filter((r) => Math.abs(r.graphScore! - r.reppoScore!) <= Math.abs(r.graphScore! - r.servScore!)).length;
  const times = done.map((r) => r.ms ?? 0).sort((a, b) => a - b);
  const summary = {
    graphId,
    ranAt: new Date().toISOString(),
    runs: rows.length,
    completed: done.length,
    failed: rows.length - done.length,
    estimatedUsd: Math.round(usd * 100) / 100,
    medianSeconds: times.length ? Math.round(times[Math.floor(times.length / 2)] / 100) / 10 : null,
    plantedCaught: { usual: `${usual.caught}/${usual.caughtOf}`, graph: `${graph.caught}/${graph.caughtOf}` },
    falseAlarms: { usual: `${usual.alarms}/${usual.alarmsOf}`, graph: `${graph.alarms}/${graph.alarmsOf}` },
    splitTasks: { scored: splits.length, sidedWithReppo: sidesReppo, sidedWithUsualServ: splits.length - sidesReppo },
    withSteps: done.filter((r) => (r.steps?.length ?? 0) > 0).length,
  };
  fs.writeFileSync(path.join("data", "graph-replay.json"), JSON.stringify({ summary, rows }, null, 2) + "\n");
  console.log("\n" + JSON.stringify(summary, null, 2));
}

if (process.argv[1]?.endsWith("graph-replay.ts")) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
