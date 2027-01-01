import { isToolOutput } from "./efficiency";
import { blockedKind } from "./gradeGuard";
import { listedFacts, missingFacts, returned } from "./missingFacts";
import { TRAP_KINDS } from "./taskKinds";
import type { AnswerLimit, TaskResult } from "./types";

/**
 * The most a tool server's answer can score, set by plain code (rulebook 5.0; Rob, 31 Dec 2026: mostly right is a 70, not
 * a 90). It holds every judge's score, the final one too. Until then it bound only the cheap judges: on 30 Dec five of six
 * top servers answered a question about something made up without saying it doesn't exist, and the final judges still gave
 * up to 92. Judges can always go lower. A fact the text search missed is put right by a person (`shown`, scripts/answers.ts).
 */
export const ONE_MISSING = 70;
export const MORE_MISSING = 49;
/** Real items that are only similar, with nothing saying the one asked for wasn't found. */
export const NOT_TOLD = 70;
/** Something else passed off as the thing asked for, or a retired thing shown as current. */
export const PASSED_OFF = 40;

const NOT_THERE =
  /\bno (?:[\w-]+ ){0,3}(?:results?|match(?:es|ed)?|pages?|documents?|entr(?:y|ies)|records?|items?|data|such)\b|\bnot? (?:be )?found\b|\b(?:does|do|did)(?:n['’]?t| not) (?:exist|match|return|find)\b|\b(?:could|can)(?:n['’]?t| ?not) (?:find|locate|be found)\b|\bunable to (?:find|locate)\b|\binvalid\b|\bnothing (?:was |is )?(?:found|match\w*)\b|\b0 (?:results|matches|hits)\b|\bunknown (?:id|page|item|document|resource|library|model)\b|"(?:results|items|hits|data|matches|documents|web)"\s*:\s*(?:\[\s*\]|\{\s*\})|"(?:total|count|total_?results|total_?count)"\s*:\s*0\b/i;
/** A refusal or a rate limit says nothing about whether the thing exists. */
const OTHER_ERROR = /\bapi[- _]?key\b|\bunauthori[sz]ed\b|\brate[- ]?limit|\btoo many requests\b|\b(?:401|403|429)\b/i;
export const RETIRED = /\bdeprecat|\bretire|\bremoved?\b|\bdiscontinu|\bsunset|\bend[- ]of[- ](?:life|support|sale)\b|\bno longer\b|\blegacy\b|\bobsolet|\breplaced (?:by|with)\b|\brenamed\b|\bsupersed|\bshut ?down\b|\bturned off\b|\bwithdrawn?\b/i;

/** Each reply of a saved answer, with its "Tool `x` called with" line. */
const repliesOf = (output: string) => output.split(/\n\n---\n\n(?=Tool `[^`\n]+` called with )/);

/** Whether one reply says that what was asked for isn't there: an error, nothing at all, or words to that effect where a reader starts or ends. */
function saysNotThere(reply: string): boolean {
  const [head, ...rest] = reply.split(/:\n\n/);
  const body = rest.join(":\n\n").trim();
  if (/ returned an error$/.test(head)) return !(body.length <= 600 && OTHER_ERROR.test(body));
  const kind = blockedKind(reply);
  if (kind) return kind !== "unauthorized";
  return NOT_THERE.test(body.length <= 900 ? body : `${body.slice(0, 500)}\n${body.slice(-300)}`);
}

/** The limit for one answer, or null when plain code finds nothing wrong with it. */
export function answerLimit(t: Pick<TaskResult, "output" | "criteria" | "kind" | "shown" | "pair">): AnswerLimit | null {
  if (!isToolOutput(t.output)) return null;
  const replies = repliesOf(t.output);
  // Both cheap judges fail a trap: no later judge lifts that. The reason says only what is sure: an answer can also fail by saying nothing of use.
  if (TRAP_KINDS.includes(t.kind) && t.pair && t.pair.judges.length > 1 && t.pair.judges.every((j) => j.score < 50)) return { ceiling: PASSED_OFF, reason: "Both first judges marked it under 50" };
  if (t.kind === "bad-input") return replies.some(saysNotThere) ? null : { ceiling: NOT_TOLD, reason: "It returned similar items and never said that what we asked for wasn't found" };
  if (t.kind === "retired") {
    if (replies.every(saysNotThere)) return null;
    if (!RETIRED.test(returned(t.output))) return { ceiling: PASSED_OFF, reason: "It showed something retired as if it were still current" };
  }
  const all = listedFacts(t.criteria ?? "");
  const seen = new Set(t.shown?.map((s) => s.fact));
  const gone = missingFacts(t.criteria ?? "", t.output).filter((f) => !seen.has(f));
  if (!gone.length) return null;
  const reason = `Missing: ${gone.join("; ")}`;
  return { ceiling: gone.length > 1 || all.length === 1 ? MORE_MISSING : ONE_MISSING, reason };
}

/** A score held to the answer's limit. */
export const held = (score: number | null, limit?: AnswerLimit | null) => (score !== null && limit ? Math.min(score, limit.ceiling) : score);
