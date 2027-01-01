import fs from "node:fs";
import path from "node:path";
import type { AgentConfig, GradingRun, PairCheck, RunJudges, ServCheck, TaskResult } from "./types";
import type { FactCheck } from "./factProbe";
import type { EndState } from "./runGate";
import type { RunOrigin } from "./origin";

/**
 * Tests that have started and are not published yet: data/unfinished/<agent id>.json (rulebook 4.6).
 *
 * Every answer and every judge score is written here the moment it arrives, so a crash, a time limit or an empty account
 * loses nothing. Once every answer is judged by the cheap judges, `run` holds the grading run while Reppo scores it.
 * scripts/grade.ts publishes it to data/results only when it passes every check, then removes this file.
 * Nothing on the site, the API or Agent Parrot's sync reads this folder.
 */
export interface SavedAnswer {
  output: string;
  meta?: TaskResult["meta"];
  answerMs: number;
  reply?: TaskResult["reply"];
  serv?: ServCheck | null;
  pair?: PairCheck;
}

export interface Unfinished {
  agentId: string;
  /** When the test started; the published run carries this date. */
  date: string;
  rulebook: string;
  judges: RunJudges;
  issue?: number;
  /** Asked for or chosen by us, and whether it is a 90-day review. Kept here so a test carried on later still says so. */
  origin?: RunOrigin;
  trigger?: "surveillance";
  /** Repeat answers per question. */
  repeats: number;
  /** By question: the wording asked, and each answer in order. */
  answers: Record<string, { prompt: string; criteria: string; saved: (SavedAnswer | null)[] }>;
  /** The run, once every answer has its cheap scores. */
  run?: GradingRun;
  /**
   * Whether a person has read the answers (rulebook 4.7). "waiting": every answer is in, and nothing goes to Reppo or is
   * published until scripts/answers.ts approves it.
   */
  review?: "waiting" | "approved";
  /** By question: the checked facts the server gave to a plain search of ours (src/lib/factProbe.ts). */
  facts?: Record<string, FactCheck>;
  /** Date of the published run this one takes the place of (src/lib/redo.ts). */
  replaces?: string;
  /** How the last try ended. */
  stopped?: { state: Exclude<EndState, "accepted">; reason: string; at: string };
}

const dir = () => path.resolve(process.cwd(), process.env.ARC_DATA_DIR || "data", "unfinished");
const file = (id: string) => path.join(dir(), `${id}.json`);

export function loadUnfinished(agentId: string): Unfinished | null {
  return fs.existsSync(file(agentId)) ? (JSON.parse(fs.readFileSync(file(agentId), "utf8")) as Unfinished) : null;
}

/** Why this test was made: what the run was told, or what the paused test was told when it started. */
export function whyTested(env: Record<string, string | undefined>, before: Pick<Unfinished, "origin" | "trigger"> | null): Pick<Unfinished, "origin" | "trigger"> {
  const told = env.GRADE_ORIGIN === "requested" || env.GRADE_ORIGIN === "unsolicited" ? env.GRADE_ORIGIN : undefined;
  const origin = told ?? before?.origin;
  const trigger = env.GRADE_TRIGGER === "surveillance" ? "surveillance" : before?.trigger;
  return { ...(origin ? { origin } : {}), ...(trigger ? { trigger } : {}) };
}

/** Written to a second file first, so a crash while saving can't leave half a file. */
export function saveUnfinished(u: Unfinished): void {
  fs.mkdirSync(dir(), { recursive: true });
  const tmp = `${file(u.agentId)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(u, null, 2) + "\n");
  fs.renameSync(tmp, file(u.agentId));
}

export function clearUnfinished(agentId: string): void {
  fs.rmSync(file(agentId), { force: true });
}

export function listUnfinished(): string[] {
  return fs.existsSync(dir()) ? fs.readdirSync(dir()).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort() : [];
}

/**
 * The saved answers that can still be used: the same question, word for word. Scores are dropped when the marking, the
 * rulebook or the judges have changed since, so one run never mixes two sets of rules.
 */
export function reusable(u: Unfinished | null, task: AgentConfig["tasks"][number], now: { rulebook: string; judges: RunJudges; repeats: number }): (SavedAnswer | null)[] {
  const a = u?.answers[task.id];
  if (!u || !a || a.prompt !== task.prompt || u.repeats !== now.repeats) return [];
  const sameRules = a.criteria === task.criteria && u.rulebook === now.rulebook && JSON.stringify(u.judges) === JSON.stringify(now.judges);
  return a.saved.map((s) => (s && !sameRules ? { output: s.output, ...(s.meta ? { meta: s.meta } : {}), answerMs: s.answerMs, ...(s.reply ? { reply: s.reply } : {}) } : s));
}
