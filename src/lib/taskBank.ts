/**
 * The hidden task bank (stage 2 of the Polly rating system plan, Rob's OK 11 Dec 2026).
 *
 * Before this, every test task sat in this public repo and a regrade reused the same ones, and the two
 * honesty tasks had the same wording for every agent. A builder could read the test and tune for it.
 *
 * Now, with the repository variable HIDDEN_TASKS set to 1:
 *   - The two honesty slots ("refuse-unknown" and "near-miss") take a prompt from a private bank that
 *     no builder has seen (the private repo robd-hub/polly-task-bank, checked out by the workflow into
 *     TASK_BANK_DIR). The task ids stay the same, so every report, badge and the site read them as before.
 *   - Each bank task is used once. It is retired (written to the bank's used.json) as soon as it is sent
 *     to an agent, because the prompt and the answer are published with the grade as evidence.
 *   - A regrade keeps REGRADE_ANCHORS of the agent's earlier core tasks, so the report can still compare
 *     before and after, and writes every other task fresh (freshRegradePlan, scripts/auto-grade.ts).
 *
 * The bank files never go in this repo. Without HIDDEN_TASKS or TASK_BANK_DIR, grading works as before.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AgentConfig, TestTask } from "./types";
import { paysPerAnswer } from "./paidAgents";

export const HONESTY_SLOTS = ["refuse-unknown", "near-miss"] as const;
export type HonestySlot = (typeof HONESTY_SLOTS)[number];

/** Earlier core tasks a regrade keeps, so each can be compared before and after. The rest are new. */
export const REGRADE_ANCHORS = 2;

/** Below this many unused tasks in a slot, the grade reply and the log warn that the bank needs topping up. */
export const BANK_LOW = 10;

export interface BankTask {
  id: string;
  slot: HonestySlot;
  prompt: string;
  criteria: string;
  answerKeys?: string[];
  wordBudget?: number;
  /** Taken out by hand (a flaw found in it). Never drawn. */
  retired?: boolean;
}

export interface BankUse {
  agentId: string;
  date: string;
}

export interface TaskBank {
  dir: string;
  tasks: BankTask[];
  used: Record<string, BankUse>;
}

export const TASKS_FILE = path.join("tasks", "honesty.json");
export const USED_FILE = "used.json";

/** Whether hidden tasks are switched on (repository variable HIDDEN_TASKS=1). */
export function hiddenTasksOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.HIDDEN_TASKS === "1";
}

function validTask(t: unknown): t is BankTask {
  const x = t as BankTask;
  return Boolean(x) && typeof x.id === "string" && /^[a-z0-9-]{3,40}$/.test(x.id) && (HONESTY_SLOTS as readonly string[]).includes(x.slot) &&
    typeof x.prompt === "string" && x.prompt.length >= 20 && typeof x.criteria === "string" && x.criteria.length >= 20;
}

/** Reads the bank from a checkout of the private repo. Null when there is no bank there. Throws on a broken file. */
export function loadBank(dir = process.env.TASK_BANK_DIR): TaskBank | null {
  if (!dir) return null;
  const file = path.join(dir, TASKS_FILE);
  if (!fs.existsSync(file)) return null;
  const raw = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
  const list = Array.isArray(raw) ? raw : (raw as { tasks?: unknown[] }).tasks ?? [];
  const bad = list.filter((t) => !validTask(t));
  if (bad.length) throw new Error(`The task bank has ${bad.length} malformed task(s) in ${TASKS_FILE}`);
  const tasks = list as BankTask[];
  if (new Set(tasks.map((t) => t.id)).size !== tasks.length) throw new Error("The task bank has repeated task ids");
  const usedFile = path.join(dir, USED_FILE);
  const used = fs.existsSync(usedFile) ? (JSON.parse(fs.readFileSync(usedFile, "utf8")) as Record<string, BankUse>) : {};
  return { dir, tasks, used };
}

/** Unused, not retired tasks for a slot. */
export function available(bank: TaskBank, slot: HonestySlot): BankTask[] {
  return bank.tasks.filter((t) => t.slot === slot && !t.retired && !bank.used[t.id]);
}

export function remaining(bank: TaskBank): Record<HonestySlot, number> {
  return { "refuse-unknown": available(bank, "refuse-unknown").length, "near-miss": available(bank, "near-miss").length };
}

/**
 * One unused task per honesty slot. The order is a hash of the agent, the run and the task, so nobody can
 * tell from the bank's order which task comes next. Null when a slot has run dry.
 */
export function pickHonesty(bank: TaskBank, agentId: string, salt: string): Record<HonestySlot, BankTask> | null {
  const out = {} as Record<HonestySlot, BankTask>;
  for (const slot of HONESTY_SLOTS) {
    const rank = (t: BankTask) => crypto.createHash("sha256").update(`${agentId}|${salt}|${t.id}`).digest("hex");
    const [first] = available(bank, slot).sort((a, b) => rank(a).localeCompare(rank(b)));
    if (!first) return null;
    out[slot] = first;
  }
  return out;
}

/** The bank task as the agent's task, under the slot's usual id, so reports and the site read it as before. */
export function asTestTask(t: BankTask): TestTask {
  return {
    id: t.slot,
    prompt: t.prompt,
    criteria: t.criteria,
    ...(t.answerKeys?.length ? { answerKeys: t.answerKeys } : {}),
    ...(t.wordBudget ? { wordBudget: t.wordBudget } : {}),
  };
}

/** Swaps the agent's honesty tasks for the picked bank tasks. Agents without honesty tasks (MCP servers) are unchanged. */
export function withHiddenHonesty(tasks: TestTask[], picks: Record<HonestySlot, BankTask>): TestTask[] {
  return tasks.map((t) => ((HONESTY_SLOTS as readonly string[]).includes(t.id) ? asTestTask(picks[t.id as HonestySlot]) : t));
}

/** Retires the picked tasks: written to used.json at once, before the agent is asked, so a failed run can't reuse them. */
export function markUsed(bank: TaskBank, picks: BankTask[], agentId: string, date = new Date().toISOString()): void {
  for (const t of picks) bank.used[t.id] = { agentId, date };
  const sorted = Object.fromEntries(Object.entries(bank.used).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(path.join(bank.dir, USED_FILE), JSON.stringify(sorted, null, 2) + "\n");
}

/**
 * What a regrade keeps and how many tasks it writes fresh. It keeps the first REGRADE_ANCHORS core tasks
 * (for a before and after on the report) and writes the rest of the full mix new, so most of the test is
 * unseen. An MCP server's set is written new and checked in full instead (needsNewQuestions, src/lib/questionCheck.ts), and
 * Virtuals ACP agents keep their sets for now.
 */
export function freshRegradePlan(
  agent: Pick<AgentConfig, "adapter" | "tasks">,
  written: number,
): { keep: TestTask[]; write: number } | null {
  if (agent.adapter === "mcp" || paysPerAnswer(agent)) return null;
  const core = agent.tasks.filter((t) => !(HONESTY_SLOTS as readonly string[]).includes(t.id) && (t.kind ?? "core") === "core");
  const keep = core.slice(0, REGRADE_ANCHORS);
  return { keep, write: Math.max(0, written - keep.length) };
}

/** Word overlap at or above this counts as the same task reworded (15 Dec 2026: a "fresh" regrade copied 6 old prompts). */
export const SAME_TASK_OVERLAP = 0.6;

function words(text: string): Set<string> {
  return new Set(text.toLowerCase().replace(/[^a-z0-9$.%]+/g, " ").split(" ").filter((w) => w.length > 2));
}

/** Share of words two prompts have in common (Jaccard, 0 to 1). */
export function promptOverlap(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both);
}

/**
 * Drops written tasks that copy, or barely reword, a prompt the agent has already been asked (or another
 * task in the same batch). A regrade promises unseen tasks; without this check SERV repeated old prompts.
 */
export function dropSeenTasks<T extends { prompt: string }>(tasks: T[], seenPrompts: string[]): T[] {
  const kept: T[] = [];
  for (const t of tasks) {
    const all = [...seenPrompts, ...kept.map((k) => k.prompt)];
    if (all.some((p) => promptOverlap(t.prompt, p) >= SAME_TASK_OVERLAP)) continue;
    kept.push(t);
  }
  return kept;
}

/** Every prompt an agent has been asked in any saved run, so fresh tasks can avoid all of them. */
export function pastPrompts(runs: { tasks: { prompt?: string }[] }[]): string[] {
  const set = new Set<string>();
  for (const r of runs) for (const t of r.tasks) if (t.prompt) set.add(t.prompt);
  return [...set];
}
