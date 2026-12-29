import fs from "node:fs";
import path from "node:path";
import { hiddenTasksOn } from "./taskBank";
import type { RedoPlan } from "./redo";
import type { AgentConfig, TestTask } from "./types";

/**
 * Questions nobody has asked yet stay in the private repo robd-hub/polly-task-bank, beside the honesty tasks
 * (src/lib/taskBank.ts), and become public with the test, as evidence. On 29 December 2026 the questions and right
 * answers for six servers went into this public repo before their tests, Exa's 14 hours before.
 *
 *   questions/<agent id>.json   a whole agent entry (as in data/agents.json) with questions written by hand
 *   redo/<agent id>.json        a redo plan (src/lib/redo.ts); `tasks` holds the agent's questions when any wording changed
 *
 * scripts/auto-grade.ts and redo.yml take them out when the test starts. A test that stops before anything was asked
 * (no credit, server down) puts its questions back (`putBackUnasked`, scripts/private-questions.ts).
 */
export type PrivateRedo = RedoPlan & { tasks?: TestTask[] };

const ID = /^[a-z0-9][a-z0-9-]{0,80}$/;

/** The checkout of the private repo, only while hidden tasks are on (so never in a free test run). */
export function privateDir(env: Record<string, string | undefined> = process.env): string | null {
  return hiddenTasksOn(env) && env.TASK_BANK_DIR && fs.existsSync(env.TASK_BANK_DIR) ? env.TASK_BANK_DIR : null;
}

const fileIn = (dir: string, kind: "questions" | "redo", id: string) => {
  if (!ID.test(id)) throw new Error(`Not an agent id: ${id}`);
  return path.join(dir, kind, `${id}.json`);
};
const list = (dir: string, kind: "questions" | "redo") => {
  const at = path.join(dir, kind);
  return fs.existsSync(at) ? fs.readdirSync(at).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort() : [];
};
const read = <T>(file: string) => JSON.parse(fs.readFileSync(file, "utf8")) as T;
function write(file: string, x: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(x, null, 2) + "\n");
}

/**
 * The questions waiting for an agent, found by its id or its address. Taken out of the private repo at once, like a
 * hidden task, so they are never used twice. Null when there are none.
 */
export function takeQuestions(who: { id?: string; endpoint?: string }, dir = privateDir()): AgentConfig | null {
  if (!dir) return null;
  for (const id of list(dir, "questions")) {
    const file = fileIn(dir, "questions", id);
    const a = read<AgentConfig>(file);
    if (a.id !== id || !Array.isArray(a.tasks) || !a.tasks.length || a.tasks.some((t) => !t.id || !t.prompt || !t.criteria)) throw new Error(`questions/${id}.json in the task bank is malformed`);
    if (who.id === id || (who.endpoint && a.endpoint === who.endpoint)) {
      fs.rmSync(file);
      return a;
    }
  }
  return null;
}

/** The redo plan waiting in the private repo, left where it is. */
export function privateRedo(id: string, dir = privateDir()): PrivateRedo | null {
  return dir && fs.existsSync(fileIn(dir, "redo", id)) ? read<PrivateRedo>(fileIn(dir, "redo", id)) : null;
}

/**
 * Moves the named redo plans to data/redo for the run, with any new wording. With no names, the only plan waiting.
 * Several and none named: nothing moves, and the names are returned for the message.
 */
export function takeRedo(ids: string[], data: string, dir = privateDir()): { taken: string[]; choose: string[] } {
  if (!dir) return { taken: [], choose: [] };
  const there = list(dir, "redo");
  const publicPlans = list(data, "redo");
  if (!ids.length && new Set([...there, ...publicPlans]).size > 1) return { taken: [], choose: [...new Set([...there, ...publicPlans])].sort() };
  const taken = there.filter((id) => !ids.length || ids.includes(id));
  const agentsFile = path.join(data, "agents.json");
  for (const id of taken) {
    const { tasks, ...plan } = privateRedo(id, dir)!;
    if (plan.agentId !== id) throw new Error(`redo/${id}.json in the task bank names another agent`);
    if (publicPlans.includes(id)) throw new Error(`${id} has a redo plan here and in the task bank: keep one`);
    if (tasks) {
      const agents = read<AgentConfig[]>(agentsFile);
      if (!agents.some((a) => a.id === id)) throw new Error(`redo/${id}.json in the task bank is for an agent that isn't in data/agents.json`);
      write(agentsFile, agents.map((a) => (a.id === id ? { ...a, tasks } : a)));
    }
    write(fileIn(data, "redo", id), plan);
    fs.rmSync(fileIn(dir, "redo", id));
  }
  return { taken, choose: [] };
}

/** Notes that an agent is about to be asked. Only an agent noted here has had its questions used. */
export function noteAsked(id: string, file = process.env.ASKED_FILE): void {
  if (file) fs.appendFileSync(file, `${id}\n`);
}

/**
 * After a run: questions that are new in this checkout and were never asked go to the private repo, and
 * data/agents.json gets its earlier entry back, before anything is saved in public. `before` is agents.json as last
 * committed, `plansBefore` the redo plans committed here. Returns the agents whose questions were put away.
 */
export function putBackUnasked(data: string, dir: string, before: AgentConfig[], plansBefore: string[], asked: Set<string>): string[] {
  const agentsFile = path.join(data, "agents.json");
  const now = read<AgentConfig[]>(agentsFile);
  const put = new Set<string>();
  const next: AgentConfig[] = [];
  const plans = list(data, "redo").filter((id) => !plansBefore.includes(id));
  for (const a of now) {
    const old = before.find((b) => b.id === a.id);
    const known = new Set(old?.tasks.map((t) => t.prompt));
    if (asked.has(a.id) || a.tasks.every((t) => known.has(t.prompt))) {
      next.push(a);
      continue;
    }
    if (!plans.includes(a.id)) write(fileIn(dir, "questions", a.id), a);
    put.add(a.id);
    if (old) next.push({ ...a, tasks: old.tasks });
  }
  for (const id of plans) {
    if (asked.has(id)) continue;
    const file = fileIn(data, "redo", id);
    const mine = now.find((a) => a.id === id)?.tasks;
    write(fileIn(dir, "redo", id), { ...read<RedoPlan>(file), ...(put.has(id) && mine ? { tasks: mine } : {}) });
    fs.rmSync(file);
    put.add(id);
  }
  if (put.size) write(agentsFile, next);
  return [...put].sort();
}
