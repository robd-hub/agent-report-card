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

export function judgeView(output: string, max = JUDGE_VIEW_CHARS): string {
  if (output.length <= max) return output;
  if (!output.startsWith("Tool `")) return output.slice(0, max);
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
      return take < p.length ? p.slice(0, take) + cutNote(p.length - take) : p;
    })
    .join("\n\n---\n\n");
}
