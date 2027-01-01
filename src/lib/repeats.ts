/**
 * Repeat runs: answer each task more than once and keep the middle answer.
 *
 * One lucky or unlucky answer shouldn't decide a letter. With REPEAT_RUNS above 1
 * (env GRADE_REPEATS, off by default), scripts/grade.ts asks the agent the same task
 * that many times, the cheap judges (the SERV check, plus the second judge when cheap
 * judges first is on) score every answer, and the answer with the middle score is
 * kept. Only that one is saved as the task's answer and sent on to Reppo, so Reppo
 * spend doesn't change. The spread between answers is saved with the task and shown
 * as a consistency figure. From rulebook 5.1 an uneven run cannot keep an A; the
 * Squawk Score itself is unchanged.
 *
 * Virtuals ACP agents always run once, because each answer there is a paid job.
 */
import type { AgentConfig, Consistency, RepeatRuns, TaskResult } from "./types";
import { paysPerAnswer } from "./paidAgents";

/** The most answers per task we allow, whatever the setting says. */
export const MAX_REPEATS = 5;
/** A task whose answers all score within this many points counts as steady. */
export const STEADY_SPREAD = 15;
/** Answers not kept are saved cut to this length. */
export const REPEAT_KEEP_CHARS = 2_000;

/** How many answers per task: GRADE_REPEATS (1 to MAX_REPEATS), default 1. */
export function repeatRuns(env: Record<string, string | undefined> = process.env): number {
  const n = Number.parseInt(env.GRADE_REPEATS ?? "", 10);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, MAX_REPEATS);
}

/** Answers per task for this agent: always 1 for Virtuals ACP (each answer is a paid job). */
export function repeatsFor(agent: Pick<AgentConfig, "adapter">, env: Record<string, string | undefined> = process.env): number {
  return paysPerAnswer(agent) ? 1 : repeatRuns(env);
}

/**
 * Which answer to keep: the one with the middle score. Unjudged answers (null) are
 * only kept if nothing was judged. With an even count the lower middle is kept, so a
 * tie never rounds an agent up.
 */
export function middleIndex(scores: (number | null)[]): number {
  const judged = scores.map((s, i) => ({ s, i })).filter((x): x is { s: number; i: number } => x.s !== null);
  if (!judged.length) return 0;
  judged.sort((a, b) => a.s - b.s || a.i - b.i);
  return judged[Math.floor((judged.length - 1) / 2)].i;
}

/** Highest judged score minus the lowest. A missing score is left out. */
export function spreadOf(scores: (number | null)[]): number {
  const judged = scores.filter((s): s is number => s !== null);
  return judged.length ? Math.max(...judged) - Math.min(...judged) : 0;
}

/** The repeat record for one task from each answer's cheap score and text. */
export function repeatRecord(answers: { output: string; score: number | null }[]): RepeatRuns {
  const scores = answers.map((a) => a.score);
  const kept = middleIndex(scores);
  const spread = spreadOf(scores);
  const others = answers.filter((_, i) => i !== kept).map((a) => ({ output: a.output.slice(0, REPEAT_KEEP_CHARS), score: a.score }));
  return { scores, kept, spread, ...(others.length ? { others } : {}) };
}

/** Plain words for a run's consistency. */
export function consistencyLabel(steady: number, tasks: number): string {
  if (!tasks) return "";
  if (steady === tasks) return "steady";
  if (steady / tasks >= 0.7) return "mostly steady";
  return "uneven";
}

/** A run's consistency across the tasks answered more than once, or undefined if none were. */
export function consistencyOf(tasks: TaskResult[]): Consistency | undefined {
  const rep = tasks.map((t) => t.repeats).filter((r): r is RepeatRuns => !!r && r.scores.length > 1);
  if (!rep.length) return undefined;
  // Read the spread from the saved scores, not the stored figure: a redo can change the kept score and leave the old spread behind.
  const spreads = rep.map((r) => spreadOf(r.scores));
  const steady = spreads.filter((spread) => spread <= STEADY_SPREAD).length;
  return {
    runs: Math.max(...rep.map((r) => r.scores.length)),
    tasks: rep.length,
    steady,
    avgSpread: Math.round(spreads.reduce((s, spread) => s + spread, 0) / spreads.length),
    label: consistencyLabel(steady, rep.length),
  };
}
