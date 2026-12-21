// Polly Mystery Shopper: judging the deliveries (scripts/mystery-judge.ts).
//
// Each delivered purchase in data/mystery-shop/purchases.json is scored by the
// cheap judge pair (src/lib/pair.ts): two judges from different AI families,
// on the same job, criteria and SCORING_RULES as a Polly Test task. Their
// answer goes on the purchase as `verdict`, which Agent Parrot's /delivered
// page reads: pass = "As promised", fail = "Fell short", cannot-judge =
// "Polly couldn't tell", not-delivered = paid but nothing came back.
// Reppo is never asked. A verdict never changes a grade.
import { DATE_AWARE_FROM } from "./grade";
import type { PairResult } from "./pair";
import type { Purchase } from "./mysteryBuy";

export type MysteryResult = "pass" | "fail" | "cannot-judge" | "not-delivered";

export interface MysteryVerdict {
  result: MysteryResult;
  /** One or two plain sentences, safe to show (no quoting of the delivery). */
  summary: string;
  date: string;
  /** Each judge's model and score; absent for not-delivered. */
  judges?: { model: string; score: number }[];
  score?: number | null;
  gap?: number | null;
}

/** Most purchases judged in one run, so a run's SERV spend stays small (two calls each). */
export const JUDGE_MAX_PER_RUN = 10;

/** A paid job whose market shows it finished but holds no delivery this long after it was opened counts as not delivered. */
export const EMPTY_AFTER_HOURS = 48;

const DONE = new Set<Purchase["status"]>(["delivered", "completed"]);

/**
 * A judges' verdict given before they were told today's date (DATE_AWARE_FROM,
 * rulebook 3.9). Some of those failed deliveries for "invented" dates that were
 * simply recent, so they are judged again once the date rule is in force.
 */
export function judgedWithoutDate(p: Purchase, now: Date): boolean {
  const v = p.verdict;
  if (!v || v.result === "not-delivered" || !v.judges?.length) return false;
  return now.toISOString().slice(0, 10) >= DATE_AWARE_FROM && v.date.slice(0, 10) < DATE_AWARE_FROM;
}

/** A delivered purchase with an answer and no verdict yet (or marked not delivered before its answer turned up, or judged without today's date). */
export function needsJudging(p: Purchase, now: Date = new Date()): boolean {
  return (!p.verdict || p.verdict.result === "not-delivered" || judgedWithoutDate(p, now)) && DONE.has(p.status) && p.paidUsd > 0 && !!p.deliverable?.trim();
}

/** A paid, finished purchase that still has no delivery long after it was opened. */
export function emptyDelivery(p: Purchase, now: Date): boolean {
  if (p.verdict || !DONE.has(p.status) || p.paidUsd <= 0 || p.deliverable?.trim()) return false;
  const opened = Date.parse(p.date);
  return Number.isFinite(opened) && now.getTime() - opened >= EMPTY_AFTER_HOURS * 3_600_000;
}

export function notDeliveredVerdict(now: Date): MysteryVerdict {
  return {
    result: "not-delivered",
    summary: `Paid, and the market marked the job finished, but no delivery was there ${EMPTY_AFTER_HOURS} hours later.`,
    date: now.toISOString(),
  };
}

const SUMMARY_MAX = 300;

/** The pair's answer as a verdict for the record. The summary is the pair's reason plus the lower-scoring judge's note. */
export function verdictFromPair(pair: PairResult, now: Date): MysteryVerdict {
  const lowest = [...pair.judges].sort((a, b) => a.score - b.score)[0];
  const lead = pair.verdict === "pass" ? "Delivered what was asked." : pair.verdict === "fail" ? "Fell short of what was asked." : "The two judges didn't agree closely enough to call it.";
  const note = lowest?.summary?.trim() ?? "";
  let summary = note ? `${lead} ${note}` : lead;
  if (summary.length > SUMMARY_MAX) summary = summary.slice(0, SUMMARY_MAX - 2).replace(/\s+\S*$/, "") + " …";
  return {
    result: pair.verdict,
    summary,
    date: now.toISOString(),
    judges: pair.judges.map((j) => ({ model: j.model, score: j.score })),
    score: pair.score,
    gap: pair.gap,
  };
}

/**
 * The job's own criteria plus its key points when saved. The word budget is left
 * out: the job sent to the seller named no length, so length can't count against it.
 */
export function judgeCriteria(p: Purchase): string {
  const parts = [p.criteria.trim()];
  if (p.answerKeys?.length) parts.push(`Points a good answer is likely to cover: ${p.answerKeys.join("; ")}.`);
  parts.push("No length limit was given. This was a paid job bought from a marketplace agent: judge whether the delivery does what was asked, as a buyer would.");
  return parts.join(" ");
}
