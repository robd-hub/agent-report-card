import fs from "node:fs";
import path from "node:path";
import type { AgentConfig, TaskResult } from "./types";

/**
 * Keeping a run safe when our own accounts run dry (29 Dec 2026, grade request #206): seven of eight questions were
 * answered and judged, then SERV refused the eighth with a 402 ("Insufficient credits") after about 17 retries, and
 * because a run was only saved once every question was done, all seven paid answers were thrown away.
 *
 * - `ownHardStop`: errors from our own SERV or Reppo account that no retry can fix. The run stops at once.
 * - `noRetry`: those, plus an agent's own 401, 402 or 403 (a key, payment or permission wall): the question fails
 *   without the usual second try. A paid x402 call is never paid twice for it either.
 * - The checkpoint, `data/partial/<agent id>.json`: every finished question is written there as soon as it is judged.
 *   The next run of the same agent on the same questions keeps them and asks only the rest. It is removed once the
 *   run is saved, held or found uncheckable.
 */

/** Our own account refused the call: out of credit, a bad key, or a key not allowed to do this. */
const OWN_HARD = /(?:SERV Reasoning|graph) returned 40[123]\b|SERV_API_KEY is not set|out of reppo credits/i;
/** A server we test said it needs a key, a payment or a permission it won't give. Asking again gets the same answer. */
const AGENT_HARD = /\b(?:returned|answered HTTP|HTTP) 40[123]\b/;

export function ownHardStop(message: string): boolean {
  return OWN_HARD.test(message);
}

export function noRetry(message: string): boolean {
  return OWN_HARD.test(message) || AGENT_HARD.test(message);
}

/** Thrown to stop a whole run: our own account can't go on. */
export class HardStop extends Error {}

/** Old checkpoints are not trusted: an agent that changed in the meantime would be graded on stale answers. */
export const PARTIAL_MAX_DAYS = 7;

export interface PartialRun {
  agentId: string;
  /** The run's date. A resumed run keeps it, so every answer is judged under the same rules. */
  date: string;
  /** The grade request issue, when the bot started it. */
  issue?: number;
  /** Why the run stopped, once it has. */
  stopped?: string;
  tasks: TaskResult[];
}

const dir = () => path.resolve(process.cwd(), process.env.ARC_DATA_DIR || "data", "partial");
const file = (agentId: string) => path.join(dir(), `${agentId}.json`);

export function loadPartial(agentId: string): PartialRun | null {
  return fs.existsSync(file(agentId)) ? (JSON.parse(fs.readFileSync(file(agentId), "utf8")) as PartialRun) : null;
}

export function savePartial(p: PartialRun): void {
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(file(p.agentId), JSON.stringify(p, null, 2) + "\n");
}

export function clearPartial(agentId: string): void {
  fs.rmSync(file(agentId), { force: true });
}

/**
 * The finished answers a new run may keep, by question: same agent, under PARTIAL_MAX_DAYS old, and asked and marked
 * with exactly the wording the agent has now. Anything else is asked again.
 */
export function resumable(agent: Pick<AgentConfig, "id" | "tasks">, p: PartialRun | null, now = new Date()): Map<string, TaskResult> {
  const kept = new Map<string, TaskResult>();
  if (!p || p.agentId !== agent.id) return kept;
  if (now.getTime() - new Date(p.date).getTime() > PARTIAL_MAX_DAYS * 86_400_000) return kept;
  for (const task of agent.tasks) {
    const done = p.tasks.find((t) => t.taskId === task.id);
    if (done && done.prompt === task.prompt && done.criteria === task.criteria) kept.set(task.id, done);
  }
  return kept;
}

/** The answer an MCP test saves when the driver called nothing. It must never be graded (src/lib/mcpClient.ts). */
export const NO_CALL = /no tool was called/i;

/** Most of a question's repeat answers must come in for it to count; one answer out of three is not enough. */
export function enoughAnswers(answered: number, asked: number): boolean {
  return answered >= Math.floor(asked / 2) + 1;
}

/**
 * The last check before a run is saved. Every question the agent has must be in the run, each MCP answer must come from
 * a real call to the server, and each answer must have its SERV score when SERV is set up. Returns the problems found;
 * an empty list means the run may be saved.
 */
export function finalGate(agent: Pick<AgentConfig, "tasks" | "adapter">, tasks: (TaskResult | null | undefined)[], servOn: boolean): string[] {
  const problems: string[] = [];
  const have = new Map(tasks.filter((t): t is TaskResult => Boolean(t)).map((t) => [t.taskId, t]));
  for (const task of agent.tasks) {
    const t = have.get(task.id);
    if (!t) {
      problems.push(`${task.id}: no answer`);
      continue;
    }
    if (agent.adapter === "mcp" && NO_CALL.test(t.output) && t.output.length < 200) problems.push(`${task.id}: the server was never called`);
    if (servOn && (!t.serv || !Number.isFinite(t.serv.score))) problems.push(`${task.id}: no score from the SERV check`);
  }
  if (have.size !== agent.tasks.length) problems.push(`the run has ${have.size} answers for ${agent.tasks.length} questions`);
  return problems;
}

/**
 * A model's refusal or apology in place of a report card summary. Stricter than the description check in
 * scripts/auto-grade.ts, because a fair summary can say an agent was "unable to" do something.
 */
export function refusedSummary(text: string): boolean {
  return /^\s*(?:i[’']?m sorry|sorry\b|i apologi[sz]e|i (?:can[’']?t|cannot|am unable to|won[’']?t) (?:help|assist|do|write|provide|comply)|as an ai\b)/i.test(text);
}

/** The stopped run a grade request left behind, if any (the bot resumes it when the request is started again by hand). */
export function partialForIssue(issue: number): PartialRun | null {
  if (!fs.existsSync(dir())) return null;
  for (const f of fs.readdirSync(dir()).filter((x) => x.endsWith(".json"))) {
    const p = JSON.parse(fs.readFileSync(path.join(dir(), f), "utf8")) as PartialRun;
    if (p.issue === issue) return p;
  }
  return null;
}
