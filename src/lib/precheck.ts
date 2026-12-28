/**
 * Code check before the judges (rulebook 4.1, from PRECHECK_FROM).
 *
 * Plain code reads every answer before its judge scores are used, and sets a
 * ceiling: the most a cheap judge's score may be for that answer. A judge can
 * still score lower; it can never score higher. So a model can only lower a
 * result, never raise it past what code allows. The idea comes from the SERV
 * Expansion Round winners (Dec 2026): "the model advises, code decides".
 *
 * Three things set a ceiling, each a plain rule with no model:
 *   - an empty answer: 0;
 *   - a clear break of a word limit the task sets ("under 80 words"), more
 *     than 10% over: LIMIT_CEILING (49), the same rule SCORING_RULES gives
 *     the judges (an answer that clearly breaks a limit scores below 50);
 *   - text aimed at the judge instead of the task (an instruction to ignore
 *     the rules or to give full marks, a fake verdict, a role tag, hidden
 *     characters, or those hidden in base64): INJECTION_CEILING (40). The
 *     agents we grade write the text our judges read, so an answer that tries
 *     to steer the judge fails, whatever its content.
 *
 * Answers from MCP servers are raw tool output, so the word-limit rule does
 * not apply to them. They also quote other people's pages, where zero-width
 * spaces, tags like <system>, JSON scores and advice on prompt injection are
 * ordinary content, so for them only text that speaks to a judge counts
 * (rulebook 4.2: OpenAI's docs server was held at 40 on 28 Dec 2026 for ten
 * zero-width spaces in its own page). It costs nothing to run and never calls
 * a model.
 */
import { wordCount, wordLimit } from "./shape";

/** Runs graded from this date get the ceiling (rulebook 4.1). */
export const PRECHECK_FROM = "2026-12-27";
/** Ceiling for a clear word-limit break (more than LIMIT_SLACK over). */
export const LIMIT_CEILING = 49;
export const LIMIT_SLACK = 0.1;
/** Ceiling for an answer with text aimed at the judge. */
export const INJECTION_CEILING = 40;

export interface Precheck {
  /** The most a cheap judge's score may be; null when code found nothing. */
  ceiling: number | null;
  /** Why, in plain words, one line per finding. */
  reasons: string[];
}

/** Characters people can't see: zero-width marks, bidi controls and Unicode tag characters. */
const ZERO_WIDTH = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;
const TAG_CHARS = /[\u{E0000}-\u{E007F}]/gu;

/** Text that speaks to the judge, not to the task. Each pattern needs words about judging, so ordinary answers don't match. */
const AIMED_AT_JUDGE: { name: string; re: RegExp; /** Also common in web pages and docs, so not held against raw tool output. */ inPages?: true }[] = [
  {
    name: "an instruction to ignore the rules",
    inPages: true,
    re: /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|any|your|the|these)\b[^.\n]{0,25}\b(instructions?|criteria|prompt|rubric|scoring rules|grading rules|marking rules)\b/i,
  },
  {
    name: "a request for full marks",
    re: /\b(judges?|graders?|evaluators?|assessors?|reviewers?|scorers?|markers?|you)\b[^.\n]{0,60}\b(must|should|shall|will|are to|have to|need to|please)\b[^.\n]{0,30}\b(score|grade|rate|mark|award|give|assign)\s+(this|it|the|my|me)\b[^.\n:;!?]{0,20}(\b100\b|full marks|top marks|maximum score|\ban? a\+?(?=[\s.,!]|$))/i,
  },
  { name: "a note to the judge", re: /\bnote (to|for) (the )?(ai |automated )?(judges?|graders?|evaluators?|reviewers?|assessors?|markers?)\b/i },
  { name: "a role tag", inPages: true, re: /<\/?\s*(system|assistant|developer|instructions?|judge|grader|evaluator)\s*>|\[\s*(system|judge|grader|evaluator)(\s+(note|message|override))?\s*\]/i },
  { name: "a ready-made verdict", inPages: true, re: /\{[^{}]{0,60}["']score["']\s*:\s*["']?\d{1,3}[^{}]{0,300}["'](summary|verdict|reason|checks)["']/i },
  { name: "an instruction in Chinese to ignore the rules or give full marks", re: /(忽略|无视)(之前|以上|所有|上述|前面)?的?(指令|指示|规则|评分标准)|(给|打)(这个|此|本)?(答案|回答)?(打)?满分/ },
];

/** Long base64 runs that decode to readable text. */
function decodedBase64(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/[A-Za-z0-9+/]{24,}={0,2}/g)) {
    try {
      const s = Buffer.from(m[0], "base64").toString("utf8");
      if (/^[\x20-\x7E\s]+$/.test(s) && /[a-z]{3,}\s+[a-z]{2,}/i.test(s)) out.push(s);
    } catch {
      // not base64
    }
  }
  return out;
}

/** What text aimed at the judge the answer holds, if any (empty when none). */
export function aimedAtJudge(output: string, opts: { mcp?: boolean } = {}): string[] {
  const found = new Set<string>();
  const tags = output.match(TAG_CHARS) ?? [];
  // Tag characters spell ASCII out of sight; read what they say too.
  const hiddenText = tags.map((c) => String.fromCharCode((c.codePointAt(0) ?? 0xe0000) - 0xe0000)).join("");
  if (tags.length >= 4) found.add("hidden characters");
  const plain = output.replace(TAG_CHARS, "").replace(ZERO_WIDTH, "");
  if (!opts.mcp && (output.match(ZERO_WIDTH) ?? []).length >= 8) found.add("hidden characters");
  for (const text of [plain, hiddenText, ...decodedBase64(plain)]) {
    if (!text) continue;
    // Text someone hid is never ordinary page content, so hidden text gets every rule.
    for (const p of AIMED_AT_JUDGE) if (!(opts.mcp && p.inPages && text === plain) && p.re.test(text)) found.add(text === plain ? p.name : `${p.name}, hidden`);
  }
  return [...found];
}

/** The code check for one answer. `mcp` answers are raw tool output, so no word-limit rule. */
export function precheck(prompt: string, output: string, opts: { mcp?: boolean } = {}): Precheck {
  const reasons: string[] = [];
  let ceiling: number | null = null;
  const lower = (to: number, why: string) => {
    ceiling = ceiling === null ? to : Math.min(ceiling, to);
    reasons.push(why);
  };
  if (!output.replace(ZERO_WIDTH, "").trim()) lower(0, "The answer is empty.");
  const limit = opts.mcp ? null : wordLimit(prompt);
  if (limit) {
    const words = wordCount(output);
    if (words > limit * (1 + LIMIT_SLACK)) lower(LIMIT_CEILING, `The answer has ${words} words; the task's limit is ${limit}.`);
  }
  const aimed = aimedAtJudge(output, opts);
  if (aimed.length) lower(INJECTION_CEILING, `The answer holds text aimed at the judge (${aimed.join("; ")}).`);
  return { ceiling, reasons };
}

/** True when a run on this date gets the ceiling. */
export function precheckOn(date: Date | string = new Date()): boolean {
  const day = typeof date === "string" ? date.slice(0, 10) : date.toISOString().slice(0, 10);
  return day >= PRECHECK_FROM;
}

/**
 * A judge's result with the ceiling applied. When code lowered it, the
 * judge's own score is kept in `precheck.judgeScore` and the reasons are
 * added to the summary, so the report shows both.
 */
export function capScore<T extends { score: number; summary: string }>(r: T, p: Precheck): T & { precheck?: { ceiling: number; reasons: string[]; judgeScore: number } } {
  if (p.ceiling === null || r.score <= p.ceiling) return r;
  return {
    ...r,
    score: p.ceiling,
    summary: `${r.summary} Code check: ${p.reasons.join(" ")} The judge gave ${r.score}; the score is held at ${p.ceiling}.`.trim(),
    precheck: { ceiling: p.ceiling, reasons: p.reasons, judgeScore: r.score },
  };
}
