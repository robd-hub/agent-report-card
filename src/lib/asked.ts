import fs from "node:fs";
import path from "node:path";
import { loadReport } from "./data";
import { privateRedo } from "./privateQuestions";
import { loadRedo } from "./redo";
import { pastPrompts } from "./taskBank";
import type { GradingRun } from "./types";

/**
 * Every question an agent was ever asked in a run that was made public: its grades, the ones taken back
 * (data/withdrawn), and the run a redo plan keeps (data/redo, or the private task bank). Exa's and Parallel's first grades were removed on 29 Dec
 * 2026 with their questions left in the plan, so looking at data/results alone called those questions unseen.
 */
export function askedBefore(agentId: string): string[] {
  const file = path.resolve(process.cwd(), process.env.ARC_DATA_DIR || "data", "withdrawn", `${agentId}.json`);
  const withdrawn = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as { runs: { run: GradingRun }[] }).runs.map((r) => r.run) : [];
  const plan = loadRedo(agentId) ?? privateRedo(agentId);
  return pastPrompts([...loadReport(agentId).runs, ...withdrawn, ...(plan ? [plan.run] : [])]);
}
