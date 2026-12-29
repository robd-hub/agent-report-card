/**
 * Lists the agents whose latest grade is still provisional and still has
 * answers waiting on Reppo (queued, pending, or one retry left after an error).
 *
 *   npx tsx scripts/waiting-grades.ts        # prints the ids, space separated
 *   npx tsx scripts/waiting-grades.ts <id>   # only these agents, when they are waiting
 *
 * finish-grades.yml uses it to step only those agents through Reppo, so a
 * scheduled run never sends anything else.
 */
import fs from "node:fs";
import path from "node:path";
import type { GradingRun } from "../src/lib/types";

/** A test not published yet (data/unfinished) whose answers are all in: only judge scores, or the summary, are missing. */
export function isUnfinishedJudging(u: { run?: GradingRun; review?: string }): boolean {
  // Answers nobody has read yet never go to Reppo (scripts/answers.ts).
  if (!u.run || u.review === "waiting") return false;
  const failed = u.run.tasks.some((t) => t.reppo.status === "error" && t.reppoRetried);
  return isWaiting(u.run) || !failed;
}

/** True when a run is provisional and has answers Reppo can still score. */
export function isWaiting(run: GradingRun | undefined): boolean {
  if (!run?.provisional) return false;
  return run.tasks.some((t) => {
    const s = t.reppo.status;
    if (s === "queued" || s === "pending") return true;
    if (s !== "error" || t.reppoRetried) return false;
    return !/out of reppo credits/i.test((t.reppo as { message?: string }).message ?? "");
  });
}

/** With `only`, just those: approving one test once finished another that was known to be unfair (docs/faults.md, 30 Dec 2026). */
export function waitingAgents(dataDir: string, only: string[] = []): string[] {
  const all = everyWaiting(dataDir);
  return only.length ? all.filter((id) => only.includes(id)) : all;
}

function everyWaiting(dataDir: string): string[] {
  const dir = path.join(dataDir, "results");
  const unfinished = path.join(dataDir, "unfinished");
  const started = fs.existsSync(unfinished)
    ? fs.readdirSync(unfinished).filter((f) => f.endsWith(".json")).flatMap((f) => {
        const u = JSON.parse(fs.readFileSync(path.join(unfinished, f), "utf8")) as { agentId: string; run?: GradingRun };
        return isUnfinishedJudging(u) ? [u.agentId] : [];
      })
    : [];
  if (!fs.existsSync(dir)) return started.sort();
  const published = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .flatMap((f) => {
      const report = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as { agentId: string; runs: GradingRun[] };
      return isWaiting(report.runs.at(-1)) ? [report.agentId] : [];
    });
  return [...new Set([...started, ...published])].sort();
}

if (process.argv[1]?.endsWith("waiting-grades.ts")) {
  console.log(waitingAgents(process.env.ARC_DATA_DIR ?? path.join(process.cwd(), "data"), process.argv.slice(2).filter((a) => !a.startsWith("--"))).join(" "));
}
