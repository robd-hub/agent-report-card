/**
 * Surveillance: finds A and B ratings due a 90-day re-rating, flags stale ones, and (only when switched on)
 * queues the next re-rating, one at a time. Rules and cost figures: src/lib/surveillance.ts.
 *
 *   npx tsx scripts/surveillance.ts                     # dry run: the report only, changes nothing
 *   npx tsx scripts/surveillance.ts --live              # with SURVEILLANCE=1: pick the next re-rating
 *   npx tsx scripts/surveillance.ts --record <id> <n>   # log that issue #n started <id>'s review
 *
 * Never calls an agent, a judge or Reppo itself. A live run only writes the grade request for the workflow
 * (.github/workflows/surveillance.yml) to open; the usual grading bot does the test, cheap judges first.
 * Dry run is the default and the only mode while the repository variable SURVEILLANCE is not 1.
 *
 * Writes the report to REPORT_FILE (and GITHUB_STEP_SUMMARY when set). In a live run that picks an agent,
 * writes ISSUE_TITLE_FILE and ISSUE_BODY_FILE and sets the Actions output `pick`.
 */
import fs from "node:fs";
import path from "node:path";
import { loadAgents, loadReport } from "../src/lib/data";
import { REGRADE_PRICE_USD, usd } from "../src/lib/links";
import { issueBody } from "../src/lib/issueBody";
import { findEndpoint, findMarketplaceId } from "../src/lib/requests";
import {
  emptyLog,
  newStaleFlags,
  pickNext,
  planSurveillance,
  quarterCap,
  quarterOf,
  requestLink,
  spentThisQuarter,
  surveillanceOn,
  SURVEILLANCE_DUE_DAYS,
  STALE_DAYS,
  type Plan,
  type PlanRow,
  type SurveillanceLog,
} from "../src/lib/surveillance";
import type { AgentConfig, AgentReport } from "../src/lib/types";

const LOG_FILE = path.resolve(process.cwd(), process.env.ARC_DATA_DIR || "data", "surveillance.json");
const n = (x: number) => x.toLocaleString("en-GB");
const day = (iso: string) => iso.slice(0, 10);

export function loadLog(file = LOG_FILE): SurveillanceLog {
  return fs.existsSync(file) ? { ...emptyLog(), ...(JSON.parse(fs.readFileSync(file, "utf8")) as SurveillanceLog) } : emptyLog();
}
function saveLog(log: SurveillanceLog, file = LOG_FILE) {
  fs.writeFileSync(file, JSON.stringify(log, null, 2) + "\n");
}

interface OpenIssue {
  number: number;
  body: string | null;
  labels: { name: string }[];
}

/** Open grade requests, from the GitHub API (GITHUB_TOKEN and GITHUB_REPOSITORY in Actions). Null when it can't ask. */
async function openGradeRequests(): Promise<OpenIssue[] | null> {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY || "robd-hub/agent-report-card";
  if (!token) return null;
  const res = await fetch(`https://api.github.com/repos/${repo}/issues?state=open&labels=grade-request&per_page=100`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
  });
  if (!res.ok) throw new Error(`GitHub issues: ${res.status}`);
  return (await res.json()) as OpenIssue[];
}

/** Which graded agent an open grade request is for, read the same way the grading bot reads it. */
export function agentOfIssue(body: string, agents: AgentConfig[]): string | null {
  const m = body.match(/### Where can we find it\?\s+([^\n]+)/);
  if (!m) return null;
  const link = m[1].trim();
  const id = findMarketplaceId(link);
  if (id !== null) return agents.find((a) => a.adapter === "openserv-marketplace" && a.marketplaceId === id)?.id ?? null;
  const ep = findEndpoint(link, "x");
  return ep ? (agents.find((a) => a.endpoint === ep.endpoint)?.id ?? null) : null;
}

export function reviewRequest(agent: AgentConfig, row: PlanRow): { title: string; body: string } | null {
  const where = requestLink(agent);
  if (!where) return null;
  const body = issueBody({
    "Agent name": agent.name,
    "Where can we find it?": where.link,
    "Model name (OpenAI-style endpoints only)": where.model ?? "",
    "Payment transaction": `free (90-day review by surveillance: ${row.grade} ${row.score} from ${day(row.gradedAt)}, paid by Agent Parrot)`,
    "What does it do?": (agent.description ?? "").slice(0, 1500),
    "Tasks you'd like it tested on (optional)": "",
    "How should we reach you? (optional)": "",
  });
  return { title: `Grade request: ${agent.name} (90-day review of its ${row.grade})`, body };
}

const costCell = (r: PlanRow) => (r.cost ? `${n(r.cost.expectedReppo)} (max ${n(r.cost.maxReppo)})` : "–");
const servCell = (r: PlanRow) => (r.cost ? `$${r.cost.servUsd.toFixed(2)}` : "–");

export function renderReport(plan: Plan, o: { live: boolean; on: boolean; spent: number; cap: number; busyKnown: boolean; outcome: string }): string {
  const L: string[] = [];
  L.push(`# Surveillance ${o.live ? "run" : "dry run"}, ${day(plan.date)}`);
  L.push("");
  L.push(
    o.on
      ? "Surveillance is **on** (repository variable `SURVEILLANCE` is `1`)."
      : "Surveillance is **off**: this is a dry run. Nothing was queued, nothing was spent, no file was changed. It starts queuing re-ratings only once the repository variable `SURVEILLANCE` is set to `1`.",
  );
  L.push("");
  L.push(`Rules: retests are paid. An A or B rating is due a re-rating ${SURVEILLANCE_DUE_DAYS} days after its test and any rating is stale after ${STALE_DAYS}; the builder, or anyone, pays the ${usd(REGRADE_PRICE_USD)} retest. Surveillance only queues a free re-rating (paid by Agent Parrot, one at a time, cheap judges first) within the quarterly Reppo budget, which is ${o.cap ? n(o.cap) : "none"} (variable \`SURVEILLANCE_QUARTER_REPPO\`).`);
  L.push("");
  L.push(`**Outcome:** ${o.outcome}`);
  L.push("");
  L.push("## What re-rating them would cost us");
  L.push("");
  L.push("| | Agents | Reppo expected | Reppo max | SERV (estimate) |");
  L.push("| --- | --- | --- | --- | --- |");
  L.push(`| Every watched A and B once (a full quarter at today's ratings) | ${plan.quarter.agents} | ${n(plan.quarter.expectedReppo)} | ${n(plan.quarter.maxReppo)} | $${plan.quarter.servUsd.toFixed(2)} |`);
  L.push(`| Falling due in the next 91 days | ${plan.nextQuarter.agents} | ${n(plan.nextQuarter.expectedReppo)} | ${n(plan.nextQuarter.maxReppo)} | $${plan.nextQuarter.servUsd.toFixed(2)} |`);
  L.push("");
  L.push(
    `Reppo: 440 credits per evaluation. "Max" sends every task to Reppo, which is what an A (or any run the cheap judges score 85+) costs. "Expected" for the rest is the 1 in 10 audit plus 15% sent up by the pair. ` +
      `SERV: measured $0.00112 per cheap-judge call (judge check, 11 Dec 2026), 3 answers per task, both judges, plus $0.05 a test for task writing and the summary.`,
  );
  L.push("");
  L.push(`If every owner due in the next 91 days paid for a retest: ${plan.nextQuarter.agents} × ${usd(REGRADE_PRICE_USD)} = ${usd(plan.nextQuarter.agents * REGRADE_PRICE_USD)}, against the Reppo and SERV above.`);
  L.push("");
  L.push(`This quarter (${quarterOf(plan.date)}): ${n(o.spent)} Reppo credits spent on free re-ratings so far, budget ${o.cap ? n(o.cap) : "none"} (variable \`SURVEILLANCE_QUARTER_REPPO\`).`);
  L.push("");
  const table = (rows: PlanRow[], dueCol: boolean) => {
    L.push(`| Agent | Rating | Tested | ${dueCol ? "Due | " : ""}Reppo expected (max) | SERV |`);
    L.push(`| --- | --- | --- | ${dueCol ? "--- | " : ""}--- | --- |`);
    for (const r of rows) L.push(`| ${r.name} | ${r.grade} ${r.score} | ${day(r.gradedAt)} (${r.ageDays} days) | ${dueCol ? `${day(r.dueOn)} | ` : ""}${costCell(r)} | ${servCell(r)} |`);
    L.push("");
  };
  L.push(`## Due now (${plan.due.length})`);
  L.push("");
  if (plan.due.length) table(plan.due, false);
  else L.push("None today.", "");
  const busy = plan.rows.filter((r) => r.status === "busy");
  if (busy.length) {
    L.push(`## Re-rating already under way (${busy.length})`, "");
    table(busy, true);
  }
  L.push(`## Coming up, in due-date order (${plan.upcoming.length})`);
  L.push("");
  if (plan.upcoming.length) table(plan.upcoming, true);
  else L.push("None.", "");
  L.push(`## Stale, over ${STALE_DAYS} days (${plan.stale.length})`);
  L.push("");
  if (plan.stale.length) for (const r of plan.stale) L.push(`- ${r.name}: ${r.grade} ${r.score}, tested ${day(r.gradedAt)} (${r.ageDays} days). ${r.reason}`);
  else L.push("None.");
  L.push("");
  const skipped = plan.rows.filter((r) => r.status === "skipped");
  if (skipped.length) {
    L.push("## Not queued");
    L.push("");
    for (const r of skipped) L.push(`- ${r.name} (${r.grade} ${r.score}): ${r.reason}`);
    L.push("");
  }
  if (!o.busyKnown) L.push("_Open grade requests were not checked (no GitHub token), so an agent already being re-rated may show as due._", "");
  return L.join("\n");
}

async function main() {
  const args = process.argv.slice(2);
  const agents = loadAgents();

  if (args[0] === "--record") {
    const [agentId, issue] = [args[1], Number(args[2])];
    const agent = agents.find((a) => a.id === agentId);
    if (!agent || !Number.isInteger(issue)) throw new Error("Usage: --record <agentId> <issue number>");
    const reports = new Map(agents.map((a) => [a.id, loadReport(a.id)]));
    const row = planSurveillance(agents, reports, new Date()).rows.find((r) => r.agentId === agentId);
    if (!row) throw new Error(`${agentId} has no final rating`);
    const log = loadLog();
    log.actions.push({
      date: new Date().toISOString(),
      agentId,
      kind: "review-started",
      grade: row.grade,
      score: row.score,
      gradedAt: row.gradedAt,
      reason: `90-day review: ${row.reason}`,
      issue,
      ...(row.cost ? { expectedReppo: row.cost.expectedReppo, maxReppo: row.cost.maxReppo } : {}),
    });
    saveLog(log);
    console.log(`Logged the 90-day review of ${agentId} (issue #${issue}).`);
    return;
  }

  const on = surveillanceOn();
  const live = args.includes("--live") && on;
  if (args.includes("--live") && !on) console.log("--live given, but the repository variable SURVEILLANCE is not 1: dry run only.");

  const reports = new Map<string, AgentReport>(agents.map((a) => [a.id, loadReport(a.id)]));
  const open = await openGradeRequests().catch((e) => {
    console.warn(`Couldn't read open grade requests: ${(e as Error).message}`);
    return null;
  });
  const busy = new Set((open ?? []).map((i) => agentOfIssue(i.body ?? "", agents)).filter((x): x is string => Boolean(x)));
  const now = new Date();
  const repeats = Math.max(1, Number(process.env.GRADE_REPEATS) || 3);
  const plan = planSurveillance(agents, reports, now, { busy, repeats });
  const spent = spentThisQuarter(reports.values(), now);
  const cap = quarterCap();

  let outcome: string;
  const pickOut = (id: string) => process.env.GITHUB_OUTPUT && fs.appendFileSync(process.env.GITHUB_OUTPUT, `pick=${id}\n`);
  const surveillanceOpen = (open ?? []).filter((i) => i.labels.some((l) => l.name === "surveillance"));
  const next = pickNext(plan, spent, cap);
  if (!live) {
    outcome = next.row ? `Would queue: ${next.why}` : `Would queue nothing. ${next.why}`;
  } else if (open === null) {
    outcome = "Couldn't read the open grade requests, so nothing was queued (one at a time needs that check).";
  } else if (surveillanceOpen.length) {
    outcome = `A 90-day review is still open (#${surveillanceOpen.map((i) => i.number).join(", #")}), so nothing new was queued. One at a time.`;
  } else if (!next.row) {
    outcome = `Nothing queued. ${next.why}`;
  } else {
    const agent = agents.find((a) => a.id === next.row!.agentId)!;
    const req = reviewRequest(agent, next.row);
    if (!req) {
      outcome = `${agent.name} is due, but the grading bot can't take a request for its adapter (${agent.adapter}).`;
    } else {
      fs.writeFileSync(process.env.ISSUE_TITLE_FILE || "issue-title.txt", req.title);
      fs.writeFileSync(process.env.ISSUE_BODY_FILE || "issue-body.md", req.body);
      pickOut(agent.id);
      outcome = `Queued: ${next.why}`;
    }
  }

  if (live) {
    // Only written when something changed, so a quiet day makes no commit.
    const log = loadLog();
    const flags = newStaleFlags(plan, log);
    if (flags.length || log.mode !== "on") {
      log.mode = "on";
      log.updated = now.toISOString();
      log.actions.push(...flags);
      saveLog(log);
    }
  }

  const report = renderReport(plan, { live, on, spent, cap, busyKnown: open !== null, outcome });
  console.log(report);
  if (process.env.REPORT_FILE) fs.writeFileSync(process.env.REPORT_FILE, report);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + "\n");
}

if (process.argv[1]?.endsWith("surveillance.ts")) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
