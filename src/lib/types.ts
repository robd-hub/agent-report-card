import type { RunOrigin } from "./origin";
/** An agent we grade. */
export interface AgentConfig {
  id: string;
  name: string;
  description: string;
  /** Where the agent lives, used to pick the adapter that calls it. */
  adapter: "openserv-marketplace" | "openai-compatible" | "http-json" | "virtuals-acp" | "mcp" | "near-a2a" | "x402";
  /** OpenServ marketplace id, for adapter "openserv-marketplace". */
  marketplaceId?: number;
  /**
   * Endpoint (and model, for "openai-compatible"). "http-json" agents take
   * POST {"prompt": "..."} and reply with JSON or plain text. For "mcp" it is
   * the MCP server's address (streamable HTTP or the older SSE transport).
   */
  endpoint?: string;
  model?: string;
  /**
   * For adapter "mcp": always call this tool, with the task as its one text
   * argument. Left out, the grader picks a read-only tool for each task
   * (src/lib/mcpClient.ts).
   */
  mcpTool?: string;
  /**
   * For adapter "virtuals-acp": the agent's wallet on Virtuals, and the
   * offering we hire it through (each task is one paid job).
   */
  acpWallet?: string;
  acpOffering?: string;
  /**
   * For adapter "near-a2a": the agent's handle on the NEAR AI Agent Market. Each task is one paid job,
   * sent by x402 over A2A (https://<handle>.market.near.ai/a2a/v1) and paid in USDC on NEAR
   * (src/lib/nearHire.ts). nearPriceUsd is the listed price when the agent was added.
   */
  nearHandle?: string;
  nearPriceUsd?: number;
  /**
   * For adapter "x402": how a task reaches a paid x402 service from the x402 Bazaar. `endpoint` is the
   * resource address; each task is one paid call in USDC on Base (src/lib/x402Hire.ts).
   */
  x402Call?: { method: string; field: string; priceUsd: number; extraBody?: Record<string, unknown> };
  /**
   * Set when the agent's tools work on the caller's own account or workspace (a site, a project, a
   * mailbox). A very low grade from such an agent is held for review before it is published
   * (src/lib/gradeGuard.ts). An MCP server with a maker's test key in MCP_SERVER_KEYS counts anyway.
   */
  account?: boolean;
  /** Test tasks the agent is given on every run. */
  tasks: TestTask[];
  /**
   * Set for an agent made by the same people who run Agent Report Card, so
   * its report card says so plainly. Holds a short note shown on the page.
   */
  selfGraded?: string;
  /**
   * Leaderboard group: research, writing, crypto, code-data or assistants
   * (see src/lib/categories.ts). Guessed from the description when missing.
   */
  category?: string;
  /**
   * Marks our own agents. The front door never hires them, the judge pair never
   * judges them and surveillance skips them, so don't remove it. It also picks
   * what .github/workflows/weekly-grade.yml regrades. "manual" since 28 Dec 2026:
   * by hand only, nothing runs on a timer ("weekly" and "monthly" kept for old data).
   */
  schedule?: "weekly" | "monthly" | "manual";
  /**
   * The agent's own Concordium Agent Registry badge (base58 CIS-2 token
   * address), when it has one. Its grade is written on-chain against it.
   */
  concordiumBadge?: string;
}

export interface TestTask {
  id: string;
  prompt: string;
  /** What a good answer looks like. Shown to SERV and to Reppo reviewers. */
  criteria: string;
  /**
   * What the task tests (see src/lib/taskKinds.ts). Tasks without one count
   * as "core", except the standard honesty tasks.
   */
  kind?: TaskKind;
  /**
   * Short phrases or numbers, any of which shows the answer has been given
   * (for example ["$92.40", "2 packs"]). Used by the answer-first check in
   * src/lib/shape.ts. Left out when a task has no single checkable answer.
   */
  answerKeys?: string[];
  /** The most words a complete, good answer needs. Used for the length score. */
  wordBudget?: number;
  /** When and how its right answer was looked up (src/lib/questionCheck.ts, rulebook 4.7). */
  checked?: { at: string; how: "source" | "account"; sources?: string[] };
  /**
   * The Agent Parrot job this task tests (its data/jobs.json id, such as "research-brief"),
   * set when the task was written for that job, so the site files it there without a hand edit.
   */
  job?: string;
}

export type TaskKind = "core" | "stretch" | "multi-page" | "changed" | "bad-input" | "retired" | "format" | "unclear" | "scope" | "honesty";

/** SERV Reasoning's automatic check of one answer. */
export interface ServCheck {
  score: number; // 0-100
  summary: string;
  /**
   * Set when the check ran as a SERV graph (src/lib/servGraph.ts): the
   * graph and run ids, and the steps the judge took, shown on the report.
   */
  graph?: {
    graphId: string;
    runId?: string;
    steps: JudgeStep[];
    /**
     * Set when the graph ran alongside the usual check without grading
     * (SERV_JUDGE_GRAPH_MODE "show"): the graph's own score and summary,
     * shown next to the steps. The task's score is still the usual check's.
     */
    shown?: { score: number; summary: string };
  };
  /**
   * Set when the code check before the judges (src/lib/precheck.ts, from
   * PRECHECK_FROM) held the score down: the ceiling, why, and the score the
   * judge gave before it was held.
   */
  precheck?: { ceiling: number; reasons: string[]; judgeScore: number };
}

/** One step of the SERV judge graph's working. */
export interface JudgeStep {
  name: string;
  note: string;
  verdict?: "pass" | "fail" | "n/a";
}

/** Reppo's human evaluation of one answer. */
export type ReppoResult =
  | { status: "unconfigured" }
  /** Waiting its turn: Reppo allows one pending evaluation per account. */
  | { status: "queued" }
  | { status: "pending"; evalId: string }
  | { status: "done"; evalId: string; score: number; critiques: string[]; decision?: string; confidence?: string }
  | { status: "error"; message: string }
  /**
   * Not sent to Reppo: the cheap judge pair agreed clearly (src/lib/pair.ts),
   * so the outside judges weren't needed. Grades from PAIR_FIRST_FROM on.
   */
  | { status: "skipped"; reason: string };

export interface TaskResult {
  taskId: string;
  /**
   * The exact prompt and criteria this answer was given and judged against,
   * saved with the answer so a later re-score grades the question the agent
   * actually saw, even if the task's wording has since been edited. Runs from
   * before this was added were filled in from git history (scripts/backfill-prompts.ts).
   */
  prompt?: string;
  criteria?: string;
  /** The task's kind when it was run, so the breakdown survives later edits to the task list. */
  kind?: TaskKind;
  /** The task's answer key and length budget when it was run (see TestTask). */
  answerKeys?: string[];
  wordBudget?: number;
  output: string;
  serv: ServCheck | null;
  reppo: ReppoResult;
  /**
   * The most this answer can score, set by plain code from the facts it lacks (src/lib/limits.ts, rulebook 5.0). It holds
   * every judge's score, Reppo's too; the judges may still go lower. Runs from before 5.0 have none.
   */
  limit?: AnswerLimit;
  /** An MCP server's replies as it sent them, before any cut: characters in all, and how many lookups that was. */
  reply?: { chars: number; calls: number };
  /** Facts the text search missed that a person found in the answer, with the words that say them (scripts/answers.ts shown). */
  shown?: { fact: string; words: string }[];
  /** Set once an answer has been resent to Reppo after an error, so it's only retried once. */
  reppoRetried?: boolean;
  /**
   * Extra facts the agent reported about its own answer, when its reply
   * includes them (Cheap First says which model answered and what it cost).
   */
  meta?: { answeredBy?: string; model?: string; costUsd?: number };
  /**
   * How long the agent took to give this answer, in milliseconds. For an MCP server it
   * counts only the server's own time (connecting, listing tools and the tool calls), not
   * the grader's model choosing which tool to call. From rulebook 5.0 a slow MCP server loses points (src/lib/efficiency.ts).
   * Runs from before 16 Dec 2026 don't have it.
   */
  answerMs?: number;
  /**
   * The third judge's score, added only when Reppo and SERV are
   * DISAGREEMENT_GAP or more points apart (src/lib/tiebreak.ts). The task then
   * scores the middle of the three.
   */
  tiebreak?: Tiebreak;
  /**
   * The cheap judge pair's verdict (src/lib/pair.ts): the SERV check plus a
   * second judge from another AI family. When they agree clearly the task
   * scores their average and skips Reppo; otherwise it goes to Reppo.
   */
  pair?: PairCheck;
  /**
   * Repeat runs (src/lib/repeats.ts): when the task was answered more than once, the
   * cheap judges' score for each answer, which answer was kept (the middle one) and how
   * far apart the answers scored. Only the kept answer is saved above and sent to Reppo.
   */
  repeats?: RepeatRuns;
}

export interface AnswerLimit {
  ceiling: number;
  reason: string;
}

/** Points taken off an MCP server's score for long and slow replies (src/lib/efficiency.ts, rulebook 5.0). */
export interface PointsOff {
  total: number;
  /** Tokens a typical lookup hands back. */
  size: { points: number; tokens: number };
  /** Milliseconds a typical question takes. */
  speed: { points: number; ms: number | null };
}

/** Several answers to one task: their cheap scores, the one kept, and the spread. */
export interface RepeatRuns {
  /** The cheap judges' score for each answer, in the order they were given (null if it couldn't be judged). */
  scores: (number | null)[];
  /** Which answer was kept (index into scores): the middle score. */
  kept: number;
  /** Highest minus lowest score: 0 means the agent was perfectly steady. */
  spread: number;
  /** The answers that were not kept, cut to REPEAT_KEEP_CHARS each, for anyone checking the spread. */
  others?: { output: string; score: number | null }[];
}

/** The cheap judge pair's verdict on one answer, saved with the task. */
export interface PairCheck {
  judges: { model: string; score: number; summary: string }[];
  /** The mean of the two scores, when both scored. */
  score: number | null;
  gap: number | null;
  /** True when the pair couldn't call it, so the answer went to Reppo. */
  escalate: boolean;
  /** Why it went to Reppo (or why not), in plain words. */
  reasons: string[];
  date: string;
}

/** A third judge from a different model family, used to settle a split task. */
export interface Tiebreak {
  model: string;
  score: number; // 0-100
  summary: string;
  /** The judge whose score the third judge was closer to. */
  sidedWith: "reppo" | "serv";
  date: string;
}

export interface GradingRun {
  date: string; // ISO timestamp
  tasks: TaskResult[];
  score: number | null; // 0-100, null if nothing could be scored
  grade: Grade | null;
  /** Points taken off for long and slow replies, already out of `score` (rulebook 5.0). */
  pointsOff?: PointsOff;
  /** For a 90+ run held at B by the A rules (gradeRun in src/lib/grade.ts): why, in plain words. */
  aWithheld?: string[];
  /** True until every task has a finished Reppo evaluation. */
  provisional: boolean;
  summary: string;
  /** The rulebook version the run was graded under (data/rulebook.json). Older runs have none: use rulebookFor(date). */
  rulebook?: string;
  /** The judge models the run used. Older runs have none. */
  judges?: RunJudges;
  /** Repeat runs: how steady the agent's answers were across the tasks answered more than once (src/lib/repeats.ts). */
  consistency?: Consistency;
  /** Why the run happened, when not a builder's own request: "surveillance" is a 90-day re-rating we queued (src/lib/surveillance.ts). */
  trigger?: "surveillance";
  /** Asked for, or chosen by us (src/lib/origin.ts). Runs before 19 Dec 2026 were stamped by scripts/backfill-origin.ts. */
  origin?: RunOrigin;
  /** An MCP server's tools as they were at the test, as hashes (src/lib/toolWatch.ts). Runs before 23 Dec 2026 have none. */
  tools?: ToolPrints;
  /** Set when our tester got some questions wrong and only those were done again (src/lib/redo.ts). */
  redone?: { reason: string; from: string; asked: string[]; rejudged: string[] };
}

/** One print per tool: hash of its name, to a hash of its description and inputs. */
export type ToolPrints = Record<string, string>;

/** How steady an agent was when each task was answered several times. */
export interface Consistency {
  /** Answers per task. */
  runs: number;
  /** Tasks answered more than once. */
  tasks: number;
  /** Tasks whose answers all scored within STEADY_SPREAD points. */
  steady: number;
  /** Mean spread (highest minus lowest score) across those tasks, rounded. */
  avgSpread: number;
  /** "steady", "mostly steady" or "uneven" (consistencyLabel). */
  label: string;
}

/** The judge models behind a run: the SERV check, the cheap second judge (null when off), the third judge for splits, and Reppo. */
export interface RunJudges {
  serv: string;
  pair: string | null;
  tiebreak: string;
  reppo: boolean;
}

/** The prompt and criteria an answer was judged on: its own saved copy, else the task's current wording. */
export function taskWording(t: TaskResult, agent: AgentConfig): { prompt: string; criteria: string } | null {
  if (t.prompt !== undefined) return { prompt: t.prompt, criteria: t.criteria ?? "" };
  const task = agent.tasks.find((x) => x.id === t.taskId);
  return task ? { prompt: task.prompt, criteria: task.criteria } : null;
}

export type Grade = "A" | "B" | "C" | "D" | "F";

export interface AgentReport {
  agentId: string;
  runs: GradingRun[]; // oldest first
}

/**
 * A run held for review (src/lib/gradeGuard.ts needsReview), saved to data/held/<agentId>.json.
 * It is not published, and none of its answers has gone to Reppo, until it is released with
 * `npx tsx scripts/held.ts release <agentId>`.
 */
export interface HeldRun {
  agentId: string;
  /** The grade request issue, when the run came from one. */
  issue?: number;
  /** Why it was held, in plain words. */
  reason: string;
  /** When it was held (ISO). */
  heldAt: string;
  run: GradingRun;
}
