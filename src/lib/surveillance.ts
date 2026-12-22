/**
 * Surveillance (stage 6 of the rating plan): keeping A and B ratings fresh.
 *
 * An A or B rating is re-rated every SURVEILLANCE_DUE_DAYS (90) on the full test, one agent at a time,
 * paid by us only within a Reppo budget (Rob, 11 Dec 2026: retests are paid; the builder, or anyone, pays the regrade).
 * Any rating older than STALE_DAYS (180) is flagged stale; C, D and F ratings are flagged, never re-rated for free.
 *
 * This file only plans and costs. It never calls an agent, a judge or Reppo. scripts/surveillance.ts uses it
 * for the dry-run report and, once the repository variable SURVEILLANCE is 1, to queue the next re-rating
 * as a free grade request that the usual grading bot runs (cheap judges first, src/lib/grade.ts).
 */
import { A_CONFIRM_FROM } from "./grade";
import { PAIR_AUDIT_ONE_IN } from "./pair";
import { FULL_GRADE_TASKS, FULL_MCP_MIX } from "./taskKinds";
import { looksLikeMcpUrl } from "./requests";
import { REGRADE_PRICE_USD, usd } from "./links";
import { paysPerAnswer } from "./paidAgents";
import type { AgentConfig, AgentReport, Grade, GradingRun } from "./types";

/** Days after its test that an A or B rating is due a re-rating. */
export const SURVEILLANCE_DUE_DAYS = 90;
/** Days after which any rating is flagged stale (matches Agent Parrot's STALE_DAYS). */
export const STALE_DAYS = 180;
/** The ratings we re-rate at our own cost. */
export const WATCHED_GRADES: Grade[] = ["A", "B"];
/** An MCP server's full test (no honesty tasks). */
export const FULL_MCP_TASKS = Object.values(FULL_MCP_MIX).reduce((a, b) => a + b, 0);

/** One Reppo text evaluation (src/lib/reppo.ts): charged only when it completes. */
export const REPPO_CREDITS_PER_EVAL = 440;
/**
 * Share of a non-A test's answers the cheap judge pair sends up to Reppo, on top of the 1 in PAIR_AUDIT_ONE_IN
 * spot check. The quarterly judge check sent 9 of 150 up under rulebook 3.4 (6%); real answers sit nearer the
 * pass line than planted ones, so we plan on 15%. Measure it on the first real re-ratings and update.
 */
export const ESCALATION_SHARE = 0.15;
/** Measured SERV cost of one cheap-judge call (full judge check, 11 Dec 2026: $0.336 for 300 calls). */
export const SERV_USD_PER_JUDGE_CALL = 0.00112;
/** Allowance per test for writing fresh tasks, the summary and the odd third-judge call (estimate). */
export const SERV_USD_PER_TEST_OVERHEAD = 0.05;
/** Days in a quarter, for the quarterly projection (each watched agent is re-rated about once a quarter). */
export const QUARTER_DAYS = 91;

/**
 * Agents never queued, with the reason:
 * - our own agents with a "schedule" already have a monthly self-grade (weekly-grade.yml);
 * - Virtuals ACP agents are graded through paid jobs only;
 * - SERV Baseline is the plain-assistant yardstick, not a rated agent.
 */
export function skipReason(agent: AgentConfig): string | null {
  if (agent.schedule) return "Our own agent: already re-graded monthly by the self-grade.";
  if (agent.adapter === "virtuals-acp") return "Virtuals ACP agents are only graded through paid jobs.";
  if (paysPerAnswer(agent)) return "NEAR and x402 agents are only graded through paid jobs.";
  if (agent.id === "serv-baseline") return "SERV Baseline is the plain-assistant yardstick, not a rated agent.";
  return null;
}

export const fullTasksFor = (agent: Pick<AgentConfig, "adapter">) => (agent.adapter === "mcp" ? FULL_MCP_TASKS : FULL_GRADE_TASKS);

/** The latest run with a final score and letter. */
export function lastFinalRun(report: AgentReport): GradingRun | null {
  return report.runs.filter((r) => !r.provisional && r.score !== null && r.grade).at(-1) ?? null;
}

const DAY = 24 * 60 * 60 * 1000;
export const daysBetween = (from: string, now: Date) => Math.floor((now.getTime() - new Date(from).getTime()) / DAY);
const addDays = (iso: string, days: number) => new Date(new Date(iso).getTime() + days * DAY).toISOString();

export interface CostEstimate {
  tasks: number;
  /** Reppo evaluations we expect. */
  expectedEvals: number;
  expectedReppo: number;
  /** Every task sent to Reppo: the most one re-rating can cost. */
  maxReppo: number;
  /** True when we expect every task to go to Reppo (the run could be an A). */
  possibleA: boolean;
  servUsd: number;
}

/**
 * The cost of one re-rating on the full test, with cheap judges first and repeat runs.
 * A run that could be an A (pair average A_CONFIRM_FROM, 85, or more) sends every task to Reppo, so for an A,
 * or a B scored 85 or more, we expect the maximum. Otherwise the 1 in 10 audit plus ESCALATION_SHARE.
 */
export function estimateCost(agent: Pick<AgentConfig, "adapter">, run: Pick<GradingRun, "grade" | "score">, repeats = 3): CostEstimate {
  const tasks = fullTasksFor(agent);
  const possibleA = run.grade === "A" || (run.score ?? 0) >= A_CONFIRM_FROM;
  const expectedEvals = possibleA ? tasks : Math.min(tasks, Math.ceil(tasks * (1 / PAIR_AUDIT_ONE_IN + ESCALATION_SHARE)));
  const judgeCalls = tasks * Math.max(1, repeats) * 2;
  const servUsd = Math.round((judgeCalls * SERV_USD_PER_JUDGE_CALL + SERV_USD_PER_TEST_OVERHEAD) * 1000) / 1000;
  return {
    tasks,
    expectedEvals,
    expectedReppo: expectedEvals * REPPO_CREDITS_PER_EVAL,
    maxReppo: tasks * REPPO_CREDITS_PER_EVAL,
    possibleA,
    servUsd,
  };
}

export type Status = "due" | "upcoming" | "busy" | "skipped" | "stale-flag" | "not-watched";

export interface PlanRow {
  agentId: string;
  name: string;
  grade: Grade;
  score: number;
  gradedAt: string;
  ageDays: number;
  dueOn: string;
  stale: boolean;
  status: Status;
  reason: string;
  cost: CostEstimate | null;
}

export interface Plan {
  date: string;
  rows: PlanRow[];
  /** Due now, most overdue first (A before B on the same day). The queue takes the first one. */
  due: PlanRow[];
  /** Watched agents falling due within the next QUARTER_DAYS. */
  upcoming: PlanRow[];
  stale: PlanRow[];
  /** One re-rating for every watched agent: what a quarter costs at today's ratings. */
  quarter: { agents: number; expectedReppo: number; maxReppo: number; servUsd: number };
  /** Of that, what the re-ratings falling due in the next QUARTER_DAYS cost. */
  nextQuarter: { agents: number; expectedReppo: number; maxReppo: number; servUsd: number };
}

const sum = (rows: PlanRow[]) => ({
  agents: rows.length,
  expectedReppo: rows.reduce((s, r) => s + (r.cost?.expectedReppo ?? 0), 0),
  maxReppo: rows.reduce((s, r) => s + (r.cost?.maxReppo ?? 0), 0),
  servUsd: Math.round(rows.reduce((s, r) => s + (r.cost?.servUsd ?? 0), 0) * 100) / 100,
});

/**
 * Who is due, who is coming up, who is stale, and what it costs.
 * `busy` holds agents with an open grade request already (a re-rating under way), so none is queued twice.
 */
export function planSurveillance(
  agents: AgentConfig[],
  reports: Map<string, AgentReport>,
  now: Date,
  opts: { busy?: Set<string>; repeats?: number } = {},
): Plan {
  const rows: PlanRow[] = [];
  for (const agent of agents) {
    const run = lastFinalRun(reports.get(agent.id) ?? { agentId: agent.id, runs: [] });
    if (!run || !run.grade || run.score === null) continue;
    const ageDays = daysBetween(run.date, now);
    const stale = ageDays >= STALE_DAYS;
    const watched = WATCHED_GRADES.includes(run.grade);
    const skip = skipReason(agent);
    const base = { agentId: agent.id, name: agent.name, grade: run.grade, score: run.score, gradedAt: run.date, ageDays, dueOn: addDays(run.date, SURVEILLANCE_DUE_DAYS), stale };
    let status: Status;
    let reason: string;
    if (!watched) {
      status = stale ? "stale-flag" : "not-watched";
      reason = stale
        ? `Rated ${run.grade} over ${STALE_DAYS} days ago: flagged stale. Not re-rated for free (the builder pays the regrade).`
        : `Rated ${run.grade}: only A and B ratings are re-rated for free.`;
    } else if (skip) {
      status = "skipped";
      reason = skip;
    } else if (opts.busy?.has(agent.id)) {
      status = "busy";
      reason = "A grade request for this agent is already open.";
    } else if (ageDays >= SURVEILLANCE_DUE_DAYS) {
      status = "due";
      reason = `${ageDays} days since its last test (due after ${SURVEILLANCE_DUE_DAYS}).${stale ? " Also stale." : ""}`;
    } else {
      status = "upcoming";
      reason = `Due in ${SURVEILLANCE_DUE_DAYS - ageDays} days.`;
    }
    const cost = watched && !skip ? estimateCost(agent, run, opts.repeats) : null;
    rows.push({ ...base, status, reason, cost });
  }
  const gradeOrder = (g: Grade) => WATCHED_GRADES.indexOf(g);
  const due = rows.filter((r) => r.status === "due").sort((a, b) => b.ageDays - a.ageDays || gradeOrder(a.grade) - gradeOrder(b.grade) || a.agentId.localeCompare(b.agentId));
  const upcoming = rows.filter((r) => r.status === "upcoming").sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.agentId.localeCompare(b.agentId));
  const watched = rows.filter((r) => r.cost);
  const withinQuarter = watched.filter((r) => r.status === "due" || r.status === "busy" || (r.status === "upcoming" && SURVEILLANCE_DUE_DAYS - r.ageDays <= QUARTER_DAYS));
  return {
    date: now.toISOString(),
    rows,
    due,
    upcoming,
    stale: rows.filter((r) => r.stale),
    quarter: sum(watched),
    nextQuarter: sum(withinQuarter),
  };
}

/** The "Where can we find it?" line of a grade request for an agent we already grade, or null if the bot can't take one. */
export function requestLink(agent: AgentConfig): { link: string; model?: string } | null {
  if (agent.adapter === "openserv-marketplace" && agent.marketplaceId) return { link: `https://platform.openserv.ai/agents/${agent.marketplaceId}` };
  if (!agent.endpoint) return null;
  if (agent.adapter === "mcp") return { link: looksLikeMcpUrl(agent.endpoint) ? agent.endpoint : `mcp:${agent.endpoint}` };
  if (agent.adapter === "openai-compatible") return agent.model ? { link: agent.endpoint, model: agent.model } : null;
  if (agent.adapter === "http-json") return { link: agent.endpoint };
  return null;
}

/** Calendar quarter of a date, like "2026-Q4". */
export const quarterOf = (iso: string) => `${iso.slice(0, 4)}-Q${Math.floor((Number(iso.slice(5, 7)) - 1) / 3) + 1}`;

/**
 * Reppo credits already spent this quarter on surveillance re-ratings: every finished Reppo evaluation in runs
 * stamped `trigger: "surveillance"`, at REPPO_CREDITS_PER_EVAL. Exact, from the saved runs.
 */
export function spentThisQuarter(reports: Iterable<AgentReport>, now: Date): number {
  const q = quarterOf(now.toISOString());
  let evals = 0;
  for (const report of reports) {
    for (const run of report.runs) {
      if (run.trigger !== "surveillance" || quarterOf(run.date) !== q) continue;
      evals += run.tasks.filter((t) => t.reppo.status === "done").length;
    }
  }
  return evals * REPPO_CREDITS_PER_EVAL;
}

/** Quarterly Reppo budget for free re-ratings when SURVEILLANCE_QUARTER_REPPO is not set: none, because retests are paid. */
export const DEFAULT_QUARTER_REPPO = 0;

export function quarterCap(env: Record<string, string | undefined> = process.env): number {
  const raw = env.SURVEILLANCE_QUARTER_REPPO;
  const n = Number(raw);
  return raw !== undefined && raw.trim() !== "" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_QUARTER_REPPO;
}

/** Surveillance only queues re-ratings once the repository variable SURVEILLANCE is 1. Everything else is a dry run. */
export function surveillanceOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.SURVEILLANCE === "1";
}

/** The first due agent the quarter's Reppo cap can still pay for at its maximum, or why none can go. */
export function pickNext(plan: Plan, spent: number, cap: number): { row: PlanRow | null; why: string } {
  if (!plan.due.length) return { row: null, why: "No A or B rating is due a re-rating today." };
  if (cap <= 0) {
    return { row: null, why: `Free re-ratings are off (no Reppo budget set in SURVEILLANCE_QUARTER_REPPO), so ${plan.due.length} due ${plan.due.length === 1 ? "rating waits" : "ratings wait"} for a paid ${usd(REGRADE_PRICE_USD)} retest.` };
  }
  for (const row of plan.due) {
    if (spent + (row.cost?.maxReppo ?? 0) <= cap) return { row, why: `${row.name} is the most overdue (${row.reason})` };
  }
  return { row: null, why: `The quarter's Reppo cap (${cap.toLocaleString("en-GB")}) is reached: ${spent.toLocaleString("en-GB")} spent, and the next re-rating could cost up to ${(plan.due[0].cost?.maxReppo ?? 0).toLocaleString("en-GB")}.` };
}

/** One entry in data/surveillance.json, the public log of what surveillance did. */
export interface SurveillanceAction {
  date: string;
  agentId: string;
  /** review-started: a 90-day re-rating was queued. flagged-stale: a rating passed STALE_DAYS. */
  kind: "review-started" | "flagged-stale";
  grade: Grade;
  score: number;
  gradedAt: string;
  reason: string;
  issue?: number;
  expectedReppo?: number;
  maxReppo?: number;
}

export interface SurveillanceLog {
  /** Set by the last live run; "off" until Rob switches it on. */
  mode: "off" | "on";
  updated: string;
  dueDays: number;
  staleDays: number;
  actions: SurveillanceAction[];
}

export const emptyLog = (): SurveillanceLog => ({ mode: "off", updated: "", dueDays: SURVEILLANCE_DUE_DAYS, staleDays: STALE_DAYS, actions: [] });

/** New stale flags: one per agent per rating (by its test date), never repeated. */
export function newStaleFlags(plan: Plan, log: SurveillanceLog): SurveillanceAction[] {
  const seen = new Set(log.actions.filter((a) => a.kind === "flagged-stale").map((a) => `${a.agentId}@${a.gradedAt}`));
  return plan.stale
    .filter((r) => !seen.has(`${r.agentId}@${r.gradedAt}`))
    .map((r) => ({ date: plan.date, agentId: r.agentId, kind: "flagged-stale" as const, grade: r.grade, score: r.score, gradedAt: r.gradedAt, reason: `Rating is ${r.ageDays} days old (stale after ${STALE_DAYS}).` }));
}
