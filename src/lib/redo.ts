import fs from "node:fs";
import path from "node:path";
import type { AgentConfig, GradingRun, TaskResult } from "./types";

/**
 * Redoing part of a run (rulebook 4.5). When our own tester got one question wrong, only that question is asked again:
 * every sound answer, and every judge score already paid for, is kept. The plan is data/redo/<agent id>.json, which a
 * person adds with a reason; `scripts/grade.ts --redo` (redo.yml) carries it out and then removes it.
 */
export interface RedoPlan {
  agentId: string;
  /** What our tester got wrong, in plain words. Saved with the run. */
  reason: string;
  /** Questions to ask the agent again. */
  ask: string[];
  /** Questions whose saved answer is judged again, without asking the agent. */
  rejudge: string[];
  /** The run whose other answers and scores are kept. */
  run: GradingRun;
}

const file = (agentId: string) => path.resolve(process.cwd(), process.env.ARC_DATA_DIR || "data", "redo", `${agentId}.json`);

export function loadRedo(agentId: string): RedoPlan | null {
  return fs.existsSync(file(agentId)) ? (JSON.parse(fs.readFileSync(file(agentId), "utf8")) as RedoPlan) : null;
}

/** Agents with a plan waiting. */
export function listRedo(): string[] {
  const dir = path.dirname(file("x"));
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort() : [];
}

export function clearRedo(agentId: string): void {
  fs.rmSync(file(agentId), { force: true });
}

/**
 * The saved answers to keep, by question. Throws when the plan doesn't fit the agent's questions as they are now: a kept
 * answer must have been given and judged on exactly the same wording, and a rejudged one asked exactly the same question.
 */
export function keptAnswers(agent: Pick<AgentConfig, "id" | "tasks">, plan: RedoPlan): Map<string, TaskResult> {
  const again = new Set([...plan.ask, ...plan.rejudge]);
  const ids = new Set(agent.tasks.map((t) => t.id));
  for (const id of again) if (!ids.has(id)) throw new Error(`Redo plan for ${agent.id} names a question it doesn't have: ${id}`);
  const kept = new Map<string, TaskResult>();
  for (const task of agent.tasks) {
    if (plan.ask.includes(task.id)) continue;
    const old = plan.run.tasks.find((t) => t.taskId === task.id);
    if (!old) throw new Error(`Redo plan for ${agent.id} has no saved answer to ${task.id}`);
    if (old.prompt !== task.prompt) throw new Error(`Redo plan for ${agent.id}: the question ${task.id} has changed since it was answered`);
    if (!plan.rejudge.includes(task.id) && old.criteria !== task.criteria) throw new Error(`Redo plan for ${agent.id}: the marking of ${task.id} has changed, so it must be judged again`);
    kept.set(task.id, old);
  }
  return kept;
}

/**
 * Questions the published run has a final score for and the plan's copy doesn't. The plan is then out of date: carrying it
 * out would lose a score already paid for. Firecrawl's last score arrived on 29 Dec 2026 after its plan was written.
 */
export function newerScores(plan: RedoPlan, published: GradingRun[]): string[] {
  const now = published.find((r) => r.date === plan.run.date);
  const done = (r: GradingRun, id: string) => r.tasks.find((t) => t.taskId === id)?.reppo.status === "done";
  return (now?.tasks ?? []).map((t) => t.taskId).filter((id) => done(now!, id) && !done(plan.run, id));
}

/** A kept answer as the new run saves it: finished scores stay, and one Reppo never finished goes back in its queue. */
export function keepAnswer(old: TaskResult): TaskResult {
  const t = structuredClone(old);
  if (t.reppo.status === "error" || t.reppo.status === "pending") t.reppo = { status: "queued" };
  delete t.reppoRetried;
  return t;
}
