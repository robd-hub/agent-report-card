import fs from "node:fs";
import path from "node:path";

/** Asked every time something of ours breaks (Rob, 30 Dec 2026). The answers go in docs/faults.md. */
export const THREE_QUESTIONS = ["What were the faults?", "What do we learn from this?", "How do we prevent it?"] as const;

export interface FaultEntry {
  date: string;
  title: string;
  /** The questions with no answer under them. */
  unanswered: string[];
}

export function readFaults(text = fs.readFileSync(process.env.ARC_FAULTS_FILE || path.join(process.cwd(), "docs", "faults.md"), "utf8")): FaultEntry[] {
  return text.split(/^## /m).slice(1).map((part) => {
    const [head, ...body] = part.split("\n");
    const [, date = "", title = ""] = head.match(/^(\d{4}-\d\d-\d\d): (.+)$/) ?? [];
    const rest = body.join("\n");
    const unanswered = THREE_QUESTIONS.filter((q) => {
      const at = rest.indexOf(`**${q}**`);
      return at < 0 || !rest.slice(at + q.length + 4).split(/^\*\*/m)[0].trim();
    });
    return { date, title, unanswered };
  });
}

/** Why work may not go on after a fault of ours, or null when it is written up. Two days, so a time zone never matters. */
export function faultNotWritten(faults: FaultEntry[], now = Date.now()): string | null {
  const fresh = faults.filter((f) => Math.abs(now - Date.parse(f.date)) < 2 * 86_400_000);
  const ask = `Answer these three in docs/faults.md first:\n${THREE_QUESTIONS.map((q, i) => `${i + 1}. ${q}`).join("\n")}`;
  if (!fresh.length) return `Our tester was at fault, and docs/faults.md has no entry about it. ${ask}`;
  const open = fresh.find((f) => f.unanswered.length);
  return open ? `The entry "${open.title}" doesn't answer: ${open.unanswered.join(" ")} ${ask}` : null;
}
