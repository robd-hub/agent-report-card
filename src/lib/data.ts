import fs from "node:fs";
import path from "node:path";
import type { AgentConfig, AgentReport, GradingRun, HeldRun } from "./types";

/**
 * Where agents and results live. ARC_DATA_DIR points the grading scripts at
 * another folder, such as data/calibration for the grader test, so test
 * agents never land on the public leaderboard.
 */
const DATA = path.resolve(process.cwd(), process.env.ARC_DATA_DIR || "data");

export function loadAgents(): AgentConfig[] {
  return JSON.parse(fs.readFileSync(path.join(DATA, "agents.json"), "utf8")) as AgentConfig[];
}

export function loadReport(agentId: string): AgentReport {
  const file = path.join(DATA, "results", `${agentId}.json`);
  if (!fs.existsSync(file)) return { agentId, runs: [] };
  return JSON.parse(fs.readFileSync(file, "utf8")) as AgentReport;
}

export function saveReport(report: AgentReport): void {
  fs.mkdirSync(path.join(DATA, "results"), { recursive: true });
  fs.writeFileSync(path.join(DATA, "results", `${report.agentId}.json`), JSON.stringify(report, null, 2) + "\n");
}

export function latestRun(report: AgentReport): GradingRun | null {
  return report.runs.at(-1) ?? null;
}

/**
 * Runs held for review (src/lib/gradeGuard.ts needsReview) live in data/held/<id>.json, outside
 * data/results, so no page, badge, API or Agent Parrot sync shows them until they are released.
 */
export function loadHeld(agentId: string): HeldRun | null {
  const file = path.join(DATA, "held", `${agentId}.json`);
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as HeldRun) : null;
}

export function saveHeld(held: HeldRun): void {
  fs.mkdirSync(path.join(DATA, "held"), { recursive: true });
  fs.writeFileSync(path.join(DATA, "held", `${held.agentId}.json`), JSON.stringify(held, null, 2) + "\n");
}

export function clearHeld(agentId: string): void {
  fs.rmSync(path.join(DATA, "held", `${agentId}.json`), { force: true });
}

export function listHeld(): HeldRun[] {
  const dir = path.join(DATA, "held");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as HeldRun);
}
