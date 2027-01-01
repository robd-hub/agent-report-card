/**
 * Tells a grade request its final grade once the judges finish.
 *
 * A grade that is still waiting on Reppo is posted as "provisional" and the
 * request is left open with "needs-attention". The scores often finish later,
 * during another request's run (scripts/grade.ts --watch steps the whole
 * queue), and until now nobody told the requester. Svelte MCP (#93) was told
 * B 81 and finished at C 72.
 *
 * For every open grade request labelled "needs-attention", this finds the
 * agent from data/payments.json, and if the bot's last reply was a provisional
 * grade and the agent's latest run (made after the request was opened) is now
 * final, it posts the final grade, closes the request and swaps
 * "needs-attention" for "graded". A free request that failed but whose agent a
 * later request has graded is closed the same way (laterGradeReply). Anything
 * else is left for the maintainer.
 *
 *   GH_TOKEN=... GITHUB_REPOSITORY=owner/repo npx tsx scripts/finish-provisional.ts
 *
 * Without GH_TOKEN, or with DRY_RUN=1, it only prints what it would do. Run by auto-grade.yml
 * after each grade request's results are saved.
 */
import fs from "node:fs";
import path from "node:path";
import { latestRun, loadReport } from "../src/lib/data";
import { WAITING_MARK } from "../src/lib/gradeGuard";
import { SITE_URL } from "../src/lib/links";
import type { GradingRun } from "../src/lib/types";

/** The phrase the bot's grade reply uses while a grade is provisional (scripts/auto-grade.ts). */
export const PROVISIONAL_MARK = WAITING_MARK;
/** Added to the final reply, so a request is never told twice. */
export const FINAL_MARK = "<!-- final-grade -->";

export type IssueLite = { number: number; created_at: string; labels: string[] };
export type CommentLite = { body: string; bot: boolean };
export type Payment = { issue?: number; agentId?: string; amountUsd?: number };

/** The final-grade reply for a request whose provisional grade has finished, or null to leave it alone. */
export function finalReply(issue: IssueLite, comments: CommentLite[], agentId: string | undefined, run: GradingRun | null): string | null {
  if (!agentId || !run || run.provisional || !run.grade) return null;
  if (!issue.labels.includes("grade-request") || !issue.labels.includes("needs-attention")) return null;
  if (Date.parse(run.date) < Date.parse(issue.created_at)) return null;
  const bot = comments.filter((c) => c.bot);
  const last = bot.at(-1);
  if (!last || !last.body.includes(PROVISIONAL_MARK) || last.body.includes(FINAL_MARK)) return null;
  const was = last.body.match(/\*\*([A-F])\*\* \((\d+)\/100\)/);
  const changed = was && (was[1] !== run.grade || Number(was[2]) !== run.score);
  return [
    FINAL_MARK,
    `Every judge score is now in. The final grade is **${run.grade}** (${run.score}/100).` +
      (was ? (changed ? ` The provisional grade was ${was[1]} (${was[2]}/100); the last judge scores moved it.` : " That matches the provisional grade.") : ""),
    "",
    `Full report: ${SITE_URL}/agents/${agentId}/`,
    "",
    "Fix the weak spots and request a regrade to raise your grade.",
    "",
    "---",
    "_This reply was written automatically by the Agent Report Card grading bot._",
  ].join("\n");
}

/**
 * The reply for a free request that failed (for example, our judge ran out of credit) but whose agent was
 * graded since by a later request, or null to leave it alone. OpenAI Developer Docs MCP (#206) failed on
 * our side and was graded in #207, while #206 still said the maintainer would retry. Paid requests are
 * never closed this way: the maintainer still owes them a retry or a refund.
 */
export function laterGradeReply(issue: IssueLite, comments: CommentLite[], agentId: string | undefined, run: GradingRun | null, laterIssue: number | undefined, paid: boolean): string | null {
  if (paid || !agentId || !laterIssue || laterIssue <= issue.number || !run || run.provisional || !run.grade) return null;
  if (!issue.labels.includes("grade-request") || !issue.labels.includes("needs-attention")) return null;
  if (Date.parse(run.date) < Date.parse(issue.created_at)) return null;
  const last = comments.filter((c) => c.bot).at(-1);
  if (!last || last.body.includes(PROVISIONAL_MARK) || last.body.includes(FINAL_MARK)) return null;
  return [
    FINAL_MARK,
    `This agent has been graded since, in a later request (#${laterIssue}). Its grade is **${run.grade}** (${run.score}/100), so this request is closed with nothing more to do.`,
    "",
    `Full report: ${SITE_URL}/agents/${agentId}/`,
    "",
    "---",
    "_This reply was written automatically by the Agent Report Card grading bot._",
  ].join("\n");
}

async function gh(token: string, url: string, init: RequestInit = {}): Promise<unknown> {
  const res = await fetch(`https://api.github.com${url}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "content-type": "application/json", ...(init.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${url}: ${res.status}`);
  return res.status === 204 ? null : res.json();
}

async function main() {
  const token = process.env.GH_TOKEN ?? "";
  const repo = process.env.GITHUB_REPOSITORY ?? "robd-hub/agent-report-card";
  const dataDir = process.env.ARC_DATA_DIR ?? path.join(process.cwd(), "data");
  const payments = JSON.parse(fs.readFileSync(path.join(dataDir, "payments.json"), "utf8")) as Payment[];
  const agentFor = (n: number) => payments.find((p) => p.issue === n)?.agentId;

  const get = (url: string) => (token ? gh(token, url) : fetch(`https://api.github.com${url}`).then((r) => r.json()));
  const raw = (await get(`/repos/${repo}/issues?state=open&labels=grade-request,needs-attention&per_page=100`)) as {
    number: number; created_at: string; labels: { name: string }[]; pull_request?: unknown;
  }[];
  for (const i of raw.filter((x) => !x.pull_request)) {
    const issue: IssueLite = { number: i.number, created_at: i.created_at, labels: i.labels.map((l) => l.name) };
    const agentId = agentFor(i.number);
    if (!agentId || !fs.existsSync(path.join(dataDir, "results", `${agentId}.json`))) continue;
    const comments = ((await get(`/repos/${repo}/issues/${i.number}/comments?per_page=100`)) as { body: string; user: { type: string; login: string } }[])
      .map((c) => ({ body: c.body ?? "", bot: c.user.type === "Bot" || c.user.login === "github-actions[bot]" }));
    const run = latestRun(loadReport(agentId));
    const mine = payments.find((p) => p.issue === i.number);
    const later = payments.filter((p) => p.agentId === agentId && (p.issue ?? 0) > i.number).at(-1)?.issue;
    const reply = finalReply(issue, comments, agentId, run) ?? laterGradeReply(issue, comments, agentId, run, later, (mine?.amountUsd ?? 0) > 0);
    if (!reply) continue;
    if (!token || process.env.DRY_RUN === "1") {
      console.log(`#${i.number} (${agentId}) would get:\n${reply}\n`);
      continue;
    }
    await gh(token, `/repos/${repo}/issues/${i.number}/comments`, { method: "POST", body: JSON.stringify({ body: reply }) });
    // Closed before "needs-attention" comes off: an open request without that label starts a new paid test (auto-grade.yml).
    await gh(token, `/repos/${repo}/issues/${i.number}/labels`, { method: "POST", body: JSON.stringify({ labels: ["graded"] }) });
    await gh(token, `/repos/${repo}/issues/${i.number}`, { method: "PATCH", body: JSON.stringify({ state: "closed" }) });
    await gh(token, `/repos/${repo}/issues/${i.number}/labels/needs-attention`, { method: "DELETE" }).catch(() => null);
    console.log(`#${i.number} (${agentId}): told the grade and closed.`);
  }
}

if (process.argv[1]?.endsWith("finish-provisional.ts")) {
  main().catch((e) => {
    // Never fails the grading run: a request missed now is picked up next time.
    console.error(e);
  });
}
