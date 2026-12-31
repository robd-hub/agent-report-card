import type { PointsOff, TaskKind, TaskResult } from "./types";

/**
 * Points off for long and slow replies (rulebook 5.0; Rob, 31 Dec 2026). A tool server's reply is read by an AI that pays
 * for every token of it, so two servers with the same facts aren't equal when one hands back ten times the text.
 * Plain code takes the points from the finished score, MAX_POINTS_OFF at most. Judges never see it.
 *
 * Size is what one typical lookup hands back, in full, before any cut of ours. Speed is the server's own time on a typical
 * question, without our model's thinking or a rate limit's wait. Typical is the middle of the questions, so one long page
 * or one slow moment costs nothing.
 */
export const HARDER_FROM = "2026-12-31";
const HARDER_KINDS: (TaskKind | undefined)[] = ["multi-page", "changed", "retired"];
/** Whether these are questions of the harder test. */
export const harderMix = (tasks: { kind?: TaskKind }[]) => tasks.some((t) => HARDER_KINDS.includes(t.kind));
/**
 * Whether a tool server's run is under rulebook 5.0 or later: its date, and its questions. Redoing part of an earlier test
 * keeps that test's questions, so it keeps its marking too.
 */
export const harderRules = (date: string, tasks: { kind?: TaskKind }[]) => date.slice(0, 10) >= HARDER_FROM && harderMix(tasks);

export const CHARS_PER_TOKEN = 4;
/** Heaviest first. */
export const SIZE_STEPS = [{ tokens: 10_000, points: 6 }, { tokens: 5_000, points: 3 }];
export const SPEED_STEPS = [{ ms: 30_000, points: 4 }, { ms: 10_000, points: 2 }];
export const MAX_POINTS_OFF = SIZE_STEPS[0].points + SPEED_STEPS[0].points;

/** A saved answer that is a tool server's raw output. */
export const isToolOutput = (output: string) => output.startsWith("Tool `");

function middle(values: number[]): number | null {
  if (!values.length) return null;
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return Math.round(v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2);
}

/** Tokens per lookup of one answer. An answer kept from before 5.0 has only its saved text to go by. */
export function tokensPerLookup(t: Pick<TaskResult, "output" | "reply">): number {
  const { chars, calls } = t.reply ?? { chars: t.output.replace(/^Tool `[^`\n]+` called with .*$/gm, "").length, calls: t.output.match(/^Tool `[^`\n]+` called with /gm)?.length ?? 1 };
  return Math.round(chars / CHARS_PER_TOKEN / Math.max(1, calls));
}

/** What a run loses for size and speed. Null for runs before 5.0 and for agents that write their own answers. */
export function pointsOff(tasks: Pick<TaskResult, "output" | "reply" | "answerMs" | "kind">[], date: string): PointsOff | null {
  const tools = harderRules(date, tasks) ? tasks.filter((t) => isToolOutput(t.output)) : [];
  if (!tools.length) return null;
  const tokens = middle(tools.map(tokensPerLookup)) ?? 0;
  const ms = middle(tools.map((t) => t.answerMs).filter((x): x is number => typeof x === "number" && Number.isFinite(x)));
  const size = SIZE_STEPS.find((s) => tokens >= s.tokens)?.points ?? 0;
  const speed = SPEED_STEPS.find((s) => ms !== null && ms >= s.ms)?.points ?? 0;
  return { total: size + speed, size: { points: size, tokens }, speed: { points: speed, ms } };
}
