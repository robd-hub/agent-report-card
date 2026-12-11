/**
 * The cheap judge pair: two low-cost judges from different AI families score
 * the same answer on their own. Where they agree and the answer is clearly
 * good or clearly bad, that is the verdict. Where they split, or it is too
 * close to call, the job goes up to the full check (Reppo's outside
 * evaluators), which is the referee.
 *
 * This is for checking single pieces of paid work (the neutral-checker
 * pilot), not for grades. Nothing here is used by `npm run grade`, the paid
 * grade or the Lite Check, and it never changes a saved grade.
 */
import { servCheck } from "./serv";

/** A score at or above this meets the buyer's test. The honesty tasks use the same line (`honestyCheck`). */
export const PAIR_PASS_MARK = 70;
/** Within this many points of the pass mark is too close for the cheap pair to call. */
export const PAIR_CLOSE_BAND = 5;
/** The two judges must be closer than this to count as agreeing. Tighter than DISAGREEMENT_GAP (40), since neither is an outside judge. */
export const PAIR_GAP = 20;
/** Jobs at or above this price always get the full check. */
export const PAIR_FULL_CHECK_FROM_USD = 5;
/** The pilot never checks a job worth more than this. */
export const PAIR_MAX_JOB_USD = 25;
/**
 * Both judges under this, and under PAIR_CLEAR_FAIL_GAP apart, is a clear fail (rulebook 3.4). The quarterly judge check
 * (2026 Q4) found 20 of the 26 answers the pair sent up were failed by both judges, only 20+ points apart (say 20 and
 * 40): Reppo was being paid to confirm answers that were plainly wrong. The pass mark is 70, so 60 keeps a 10-point
 * margin; anything near the line, or either judge passing, still goes up.
 */
export const PAIR_CLEAR_FAIL = 60;
/**
 * ...and closer than this. Replaying the 6 Dec pair replay (40 real graded answers, data/pair-replay.json) found one
 * answer both judges failed (12 and 45, 33 apart) that Reppo passed (task score 70). A gap that wide is not a clear
 * call, so it still goes up. On the judge check this settles 17 of the 20 both-fail answers.
 */
export const PAIR_CLEAR_FAIL_GAP = 30;
/** One job in this many gets the full check anyway, to audit the pair. */
export const PAIR_AUDIT_ONE_IN = 10;

/** The first judge: the usual SERV check model. */
export const PAIR_MODEL_A = process.env.PAIR_MODEL_A || process.env.SERV_MODEL || "gpt-5.4-mini";
/** The second judge. Must be from a different family to the first. Defaults to the tie-break judge's model; set a cheaper one of that family in PAIR_MODEL_B. */
export const PAIR_MODEL_B = process.env.PAIR_MODEL_B || process.env.TIEBREAK_MODEL || "gemini-3.1-pro-preview";

/** The maker of a model, from its name. Unknown names are their own family, so two unknown names never count as different by accident. */
export function modelFamily(model: string): string {
  const m = model.toLowerCase();
  if (/^(gpt|o\d|chatgpt)/.test(m)) return "openai";
  if (/^claude/.test(m)) return "anthropic";
  if (/^gemini/.test(m)) return "google";
  if (/^(llama|meta)/.test(m)) return "meta";
  if (/^(mistral|mixtral|codestral)/.test(m)) return "mistral";
  if (/^grok/.test(m)) return "xai";
  if (/^deepseek/.test(m)) return "deepseek";
  if (/^qwen/.test(m)) return "alibaba";
  return `unknown:${m}`;
}

export interface PairJudge {
  model: string;
  score: number;
  summary: string;
}

export type PairVerdict = "pass" | "fail" | "cannot-judge";

export interface PairResult {
  /** The cheap pair's own answer. `cannot-judge` always means: send it to the full check. */
  verdict: PairVerdict;
  /** True when the full check is needed before anyone is told pass or fail. */
  escalate: boolean;
  /** Why, in plain words. */
  reasons: string[];
  judges: PairJudge[];
  /** Points between the two judges, when both scored. */
  gap: number | null;
  /** The mean of the two scores, when both scored. */
  score: number | null;
}

export interface VerdictOptions {
  /** Apply the clear-fail rule (both judges under PAIR_CLEAR_FAIL). On by default; grades made before PAIR_CLEAR_FAIL_FROM had it off. */
  clearFail?: boolean;
}

/** Turns two scores into the pair's answer. Either score may be null when that judge failed. */
export function pairVerdict(a: PairJudge | null, b: PairJudge | null, opts: VerdictOptions = {}): PairResult {
  const judges = [a, b].filter((j): j is PairJudge => j !== null);
  if (!a || !b) {
    return { verdict: "cannot-judge", escalate: true, reasons: ["One of the two judges did not answer, so there is no pair to compare."], judges, gap: null, score: null };
  }
  const gap = Math.abs(a.score - b.score);
  const score = Math.round((a.score + b.score) / 2);
  if ((opts.clearFail ?? true) && a.score < PAIR_CLEAR_FAIL && b.score < PAIR_CLEAR_FAIL && gap < PAIR_CLEAR_FAIL_GAP) {
    return { verdict: "fail", escalate: false, reasons: [`Both judges failed the work clearly (${a.score} and ${b.score}, both under ${PAIR_CLEAR_FAIL} and ${gap} apart).`], judges, gap, score };
  }
  const reasons: string[] = [];
  if (gap >= PAIR_GAP) reasons.push(`The two judges are ${gap} points apart (${a.score} and ${b.score}).`);
  if ((a.score >= PAIR_PASS_MARK) !== (b.score >= PAIR_PASS_MARK)) reasons.push(`One judge passed the work and the other failed it (pass mark ${PAIR_PASS_MARK}).`);
  if ([a.score, b.score].some((s) => Math.abs(s - PAIR_PASS_MARK) < PAIR_CLOSE_BAND)) reasons.push(`A score is within ${PAIR_CLOSE_BAND} points of the pass mark (${PAIR_PASS_MARK}), which is too close to call.`);
  if (reasons.length) return { verdict: "cannot-judge", escalate: true, reasons, judges, gap, score };
  const verdict: PairVerdict = score >= PAIR_PASS_MARK ? "pass" : "fail";
  return { verdict, escalate: false, reasons: [`Both judges ${verdict === "pass" ? "passed" : "failed"} the work (${a.score} and ${b.score}, ${gap} apart).`], judges, gap, score };
}

type CheckFn = (prompt: string, criteria: string, output: string, model?: string) => Promise<{ score: number; summary: string }>;

export interface PairOptions {
  modelA?: string;
  modelB?: string;
  /** Swapped in by tests. Defaults to the SERV Reasoning check. */
  check?: CheckFn;
  /** A score judge A already gave this exact answer (a saved SERV check), so it is not paid for twice. */
  knownA?: { score: number; summary: string };
  /** Passed to pairVerdict. */
  clearFail?: boolean;
}

/**
 * Both judges score the answer, side by side and without seeing each other.
 * A judge that errors counts as "did not answer"; a score is never invented.
 */
export async function pairCheck(prompt: string, criteria: string, output: string, opts: PairOptions = {}): Promise<PairResult> {
  const modelA = opts.modelA ?? PAIR_MODEL_A;
  const modelB = opts.modelB ?? PAIR_MODEL_B;
  if (modelFamily(modelA) === modelFamily(modelB)) {
    throw new Error(`The two judges must come from different AI families: ${modelA} and ${modelB} are both ${modelFamily(modelA)}.`);
  }
  const check = opts.check ?? servCheck;
  const run = async (model: string, known?: { score: number; summary: string }): Promise<PairJudge | null> => {
    try {
      const r = known ?? (await check(prompt, criteria, output, model));
      return { model, score: r.score, summary: r.summary };
    } catch {
      return null;
    }
  };
  const [a, b] = await Promise.all([run(modelA, opts.knownA), run(modelB)]);
  return pairVerdict(a, b, { clearFail: opts.clearFail });
}

/** A steady 1-in-N pick from a job's reference, so the same job is always in or out of the audit. */
export function inAudit(jobRef: string, oneIn = PAIR_AUDIT_ONE_IN): boolean {
  let h = 2166136261;
  for (let i = 0; i < jobRef.length; i++) h = Math.imul(h ^ jobRef.charCodeAt(i), 16777619);
  return (h >>> 0) % oneIn === 0;
}

export interface FullCheckPlan {
  full: boolean;
  why: string[];
}

/** Whether a job needs the full check (Reppo), and why. An objection or appeal always does. */
export function needsFullCheck(job: { ref: string; usd: number; appealed?: boolean }, pair: PairResult): FullCheckPlan {
  const why: string[] = [];
  if (job.appealed) why.push("A side objected or appealed.");
  if (job.usd >= PAIR_FULL_CHECK_FROM_USD) why.push(`The job is $${PAIR_FULL_CHECK_FROM_USD} or more.`);
  if (pair.escalate) why.push("The cheap pair could not call it.");
  if (inAudit(job.ref)) why.push(`Picked for the 1 in ${PAIR_AUDIT_ONE_IN} audit.`);
  return { full: why.length > 0, why };
}
