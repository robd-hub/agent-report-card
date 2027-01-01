import { MAX_RESULT_CHARS } from "./mcpClient";
import { factPlaces, listedFacts } from "./missingFacts";

/**
 * What the judges read of an answer (rulebook 4.2).
 *
 * A judge gets at most JUDGE_VIEW_CHARS of an answer. Until 28 Dec 2026 that was simply the start, so when an MCP
 * server's search came back long, the page it fetched next was cut off and the judges marked the server down for facts
 * it had returned (OpenAI's docs server, five of eight answers were over the limit). Now every tool call gets a fair
 * share: short results are shown whole, long ones split what is left, exact repeats are dropped, and each cut is
 * marked so a judge doesn't take it for a gap in the answer.
 */
export const JUDGE_VIEW_CHARS = 40_000;

/** Between two tool calls in a saved MCP answer (formatAnswer in src/lib/mcpClient.ts). */
const CALL_BREAK = /\n\n---\n\n(?=Tool `[^`\n]+` called with )/;

const cutNote = (hidden: number) =>
  `\n\n[Cut here by the grader to save space: ${hidden} more characters of this result were returned but are not shown. This is not a fault in the answer.]`;

/** Characters kept from the end of a long result. */
const END_CHARS = 400;

/** Characters shown around a checked fact found in a part that was cut. */
const FACT_WINDOW = 400;
/** Places shown per fact, and in all. */
const FACT_PLACES = 2;
const FACT_PLACES_MAX = 16;

/**
 * The specific words and numbers of a question's looked-up answer ("Checked right answer: ... Full marks"), such as
 * 1706.03762 or Pragyan. Empty for a question marked any other way.
 */
export function checkedFacts(criteria: string): string[] {
  const answer = criteria.match(/Checked right answer:([\s\S]*?)Full marks/)?.[1];
  if (!answer) return [];
  const words = answer.replace(/\(\d\)/g, " ").match(/[\p{L}\d][\p{L}\d.,:/_-]*/gu) ?? [];
  return [...new Set(words.map((w) => w.replace(/[.,:;/-]+$/, "")).filter((w) => w.length >= 4 && (/\d/.test(w) || /^\p{Lu}/u.test(w))))];
}

/** How far back a record's own name is looked for. */
const NAME_BACK = 3000;

/**
 * The name of the record a passage was cut from, as the server wrote it, when the passage itself doesn't show it. On 1 Jan
 * 2027 the judges saw a shop's price of 75 without the product it belonged to, so one of them rightly called it missing.
 */
function recordName(output: string, from: number, at: number): string {
  const line = output.lastIndexOf("\n", at) + 1;
  const start = Math.max(line, at - NAME_BACK);
  const names = [...output.slice(start, at).matchAll(/"(?:name|title)"\s?:\s?"(?:[^"\\]|\\.){1,200}"/g)];
  const last = names.at(-1);
  return last && start + last.index! < from ? `${last[0]} [...] ` : "";
}

/** Passages of an answer holding a checked fact that the cut view leaves out (rulebook 4.5). */
function hiddenFacts(output: string, view: string, facts: string[], places: number[][] = []): string {
  const spots: number[] = [];
  // Whole facts first, then their single words. One already in view needs no passage.
  for (const at of places) {
    const best = at.slice(0, FACT_PLACES);
    for (const i of best) if (!view.includes(output.slice(Math.max(0, i - 40), i + 80)) && !spots.some((s) => Math.abs(s - i) < FACT_WINDOW / 2)) spots.push(i);
  }
  for (const fact of facts) {
    if (view.includes(fact)) continue;
    for (let at = output.indexOf(fact), n = 0; at >= 0 && n < FACT_PLACES; at = output.indexOf(fact, at + FACT_WINDOW), n++) {
      if (!spots.some((s) => Math.abs(s - at) < FACT_WINDOW / 2)) spots.push(at);
    }
  }
  if (!spots.length) return "";
  const passages = spots.slice(0, FACT_PLACES_MAX).sort((a, b) => a - b).map((at) => {
    const from = Math.max(0, at - FACT_WINDOW / 2);
    return `[...] ${recordName(output, from, at)}${output.slice(from, at + FACT_WINDOW / 2)} [...]`;
  });
  return `\n\n[Also returned in the parts cut above, shown by the grader word for word:]\n\n${passages.join("\n\n")}`;
}

/** The answer as judges read it. With `facts` (checkedFacts), a fact that was returned is never lost to the cut. */
export function judgeView(output: string, max = JUDGE_VIEW_CHARS, facts: string[] = [], places: number[][] = []): string {
  if (output.length <= max) return output;
  if (facts.length || places.length) {
    const room = FACT_PLACES_MAX * (FACT_WINDOW + 20) + 200;
    const view = judgeView(output, max - room);
    return view + hiddenFacts(output, view, facts, places);
  }
  if (!output.startsWith("Tool `")) {
    const shown = Math.max(0, max - 250);
    return output.slice(0, shown) + cutNote(output.length - shown);
  }
  const parts = [...new Set(output.split(CALL_BREAK))];
  // Leave room for the cut notes and the breaks between calls.
  let left = max - parts.length * 250;
  const share = new Map<number, number>();
  parts
    .map((p, i) => ({ i, size: p.length }))
    .sort((a, b) => a.size - b.size)
    .forEach(({ i, size }, n) => {
      const take = Math.min(size, Math.floor(left / (parts.length - n)));
      share.set(i, take);
      left -= take;
    });
  return parts
    .map((p, i) => {
      const take = share.get(i)!;
      if (take >= p.length) return p;
      // The end stays too: Svelte's server lists all its pages first and says "Section not found" in its last line (1 Jan 2027).
      const end = Math.min(END_CHARS, Math.floor(take / 4));
      return `${p.slice(0, take - end)}${cutNote(p.length - take)}\n\n${p.slice(-end)}`;
    })
    .join("\n\n---\n\n");
}

/** The answer as every judge is shown it: all looked-up facts it holds are in view, however long it is. */
export function shownToJudges(prompt: string, criteria: string, output: string): string {
  if (output.length <= JUDGE_VIEW_CHARS) return output;
  return judgeView(output, undefined, checkedFacts(criteria), listedFacts(criteria).map((f) => factPlaces(f, prompt, output)));
}

/**
 * One very long reply as it is saved: the start, and the passages that hold a looked-up fact (rulebook 5.0). Until 30 Dec
 * 2026 everything after 60,000 characters was thrown away unseen, 12 of 21 OpenAI answers among them, so a fact there
 * counted as missing.
 */
export function cutReply(prompt: string, criteria: string, text: string): string {
  return judgeView(text, MAX_RESULT_CHARS, checkedFacts(criteria), listedFacts(criteria).map((f) => factPlaces(f, prompt, text)));
}
