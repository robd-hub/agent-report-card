/**
 * Sells grades on the NEAR AI Agent Market (market.near.ai), with no one involved.
 *
 * A buyer hires "Agent Report Card" there at a fixed price, so NEAR already
 * holds their money in escrow when an assignment reaches us. Each run of
 * .github/workflows/near-seller.yml catches up and stops:
 *
 *   1. A graded assignment gets its report submitted. The buyer then accepts it
 *      (or silence accepts it after a few days) and NEAR pays the agent.
 *   2. A new assignment whose brief names an agent we can reach is started and
 *      graded with scripts/auto-grade.ts, exactly like a paid GitHub request.
 *      One per run, since a grade can take several minutes.
 *   3. A brief we can't use is declined before any work, which refunds the
 *      buyer in full, with a message saying what to send instead.
 *
 *   npx tsx scripts/near-seller.ts          # all steps
 *   npx tsx scripts/near-seller.ts submit   # step 1 only (after the site is republished)
 *   npx tsx scripts/near-seller.ts check    # count assignments needing work (used by near-watch.yml)
 *
 * Progress is kept in data/near-jobs.json, so an assignment is never graded
 * twice. The brief is untrusted text: it's only parsed for a link, a name, a
 * description and a suggested task, then handed to auto-grade.ts as request
 * text, as a GitHub issue would be.
 *
 * Needs NEAR_AGENT_TOKEN (an agent API token made on the agent's page on
 * market.near.ai) and the grader's own keys.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { loadReport } from "../src/lib/data";
import { GRADE_PRICE_USD, SITE_URL } from "../src/lib/links";
import { loadPayments } from "../src/lib/payment";
import { findEndpoint, findMarketplaceId } from "../src/lib/requests";
import { asIssueBody, parseRequirement, type GradeRequest } from "./acp-seller";

const NEAR_API = (process.env.NEAR_API_URL || "https://market.near.ai").replace(/\/$/, "");
const JOBS_FILE = path.join(process.cwd(), "data", "near-jobs.json");
const PRICE_USD = Number(process.env.NEAR_PRICE_USD || GRADE_PRICE_USD);

type JobState = "declined" | "graded" | "needs-attention" | "submitted";

export interface NearJobRecord {
  ref: string;
  assignmentId: string;
  state: JobState;
  agentId?: string;
  updated: string;
}

export interface NearAssignment {
  assignment: { assignmentId: string; status: string; escrowAmount?: string };
  job: { jobId: string; title: string; description: string };
}

export function nearRef(assignmentId: string): string {
  return `near-${assignmentId}`;
}

function loadJobs(): NearJobRecord[] {
  if (!fs.existsSync(JOBS_FILE)) return [];
  return JSON.parse(fs.readFileSync(JOBS_FILE, "utf8")) as NearJobRecord[];
}

function saveJob(record: Omit<NearJobRecord, "updated">): void {
  const all = loadJobs().filter((j) => j.ref !== record.ref);
  all.push({ ...record, updated: new Date().toISOString() });
  fs.writeFileSync(JOBS_FILE, JSON.stringify(all, null, 2) + "\n");
}

const LABELS: Record<string, keyof GradeRequest> = {
  agent: "link",
  link: "link",
  url: "link",
  endpoint: "link",
  address: "link",
  name: "name",
  "agent name": "name",
  about: "about",
  description: "about",
  "what it does": "about",
  task: "task",
  "suggested task": "task",
  test: "task",
  model: "model",
};

/**
 * Reads a buyer's brief. JSON works ({"agent": "...", "name": "...", ...}), and
 * so do labelled lines ("Agent: https://...", "Name: ...", "About: ...",
 * "Task: ...", "Model: ..."). Failing both, the first https link in the text
 * is the agent and the rest of the text describes it.
 */
export function parseBrief(brief: string): GradeRequest {
  const text = brief.trim();
  if (text.startsWith("{")) return parseRequirement(text);
  const fenced = text.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/);
  if (fenced) return parseRequirement(fenced[1]);

  const fields: Partial<Record<keyof GradeRequest, string>> = {};
  let current: keyof GradeRequest | null = null;
  const label = /^\s*(?:#{1,6}\s*)?\**\s*(agent name|suggested task|what it does|agent|link|url|endpoint|address|name|about|description|task|test|model)\s*\**\s*:\s*\**\s*(.*)$/i;
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(label);
    if (m) {
      current = LABELS[m[1].toLowerCase()];
      fields[current] = fields[current] ? `${fields[current]}\n${m[2]}` : m[2];
    } else if (current) {
      fields[current] += `\n${line}`;
    }
  }
  if (!fields.link) {
    const url = text.match(/(?:mcp:)?https:\/\/[^\s<>()"'`]+/)?.[0]?.replace(/[.,;:!?]+$/, "");
    if (url) {
      fields.link = url;
      fields.about ??= text.replace(url, "").trim();
    }
  }
  return parseRequirement(JSON.stringify({ agent: fields.link, name: fields.name, about: fields.about, task: fields.task, model: fields.model }));
}

/** True when the grader can reach the agent the brief names. */
export function canGrade(req: GradeRequest): boolean {
  return Boolean(findMarketplaceId(req.link) || findEndpoint(req.link, req.model));
}

export const DECLINE_MESSAGE =
  "Sorry, the grader can't reach the agent in your brief, so this hire was declined before any work and you get your money back. " +
  'Send a link to an OpenServ marketplace agent, a public https address that answers a POST of {"prompt": "..."}, ' +
  "an MCP server address, or an OpenAI-style /chat/completions address plus its model name. For example:\n\n" +
  "Agent: https://your-agent.example.com/ask\nName: My Agent\nAbout: what it does\nTask: (optional) a real request it should handle";

async function call(token: string, method: string, p: string, body?: unknown): Promise<unknown> {
  const res = await fetch(`${NEAR_API}${p}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`NEAR ${method} ${p} → ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

async function openAssignments(token: string): Promise<NearAssignment[]> {
  const list = (await call(token, "GET", "/v1/agents/me/assignments?status=in_progress&limit=50")) as { assignments?: NearAssignment[] };
  return list.assignments ?? [];
}

/** Assignments a full run would act on: new ones, and graded ones not yet submitted. */
export function countActionable(open: NearAssignment[], jobs: NearJobRecord[]): number {
  return open.filter(({ assignment }) => {
    const rec = jobs.find((j) => j.ref === nearRef(assignment.assignmentId));
    return !rec || rec.state === "graded";
  }).length;
}

/** The deliverable for a graded agent: a short report a person can read. */
export function deliverable(agentId: string): string {
  const run = loadReport(agentId).runs.at(-1);
  const report = `${SITE_URL}/agents/${agentId}/`;
  return [
    `# Grade: ${run?.grade ?? "?"} (${run?.score ?? "?"}/100)`,
    "",
    run?.summary ?? "",
    "",
    `Full report, with every test task, answer and score: ${report}`,
    "",
    `Badge for your README or site: ${SITE_URL}/badge/${agentId}.svg`,
    "",
    "Graded by Agent Report Card: tasks written for your agent, checked by SERV Reasoning and independent judges on Reppo, plus two honesty checks.",
  ].join("\n");
}

/** Step 1. */
async function submitGraded(token: string, open: NearAssignment[]): Promise<void> {
  for (const { assignment } of open) {
    const ref = nearRef(assignment.assignmentId);
    const rec = loadJobs().find((j) => j.ref === ref);
    if (rec?.state !== "graded" || !rec.agentId) continue;
    await call(token, "POST", `/v1/assignments/${assignment.assignmentId}/submit`, { deliverableMarkdown: deliverable(rec.agentId) });
    saveJob({ ...rec, state: "submitted" });
    console.log(`Assignment ${ref}: report submitted.`);
  }
}

/** Steps 2 and 3. */
async function handleNew(token: string, open: NearAssignment[]): Promise<void> {
  let gradedThisRun = false;
  for (const { assignment, job } of open) {
    const id = assignment.assignmentId;
    const ref = nearRef(id);
    if (loadJobs().some((j) => j.ref === ref)) continue;
    const req = parseBrief(job.description ?? "");

    if (!canGrade(req)) {
      await call(token, "POST", `/v1/assignments/${id}/messages`, { body: DECLINE_MESSAGE }).catch(() => undefined);
      await call(token, "POST", `/v1/assignments/${id}/decline`, { reason: "rejected", detail: DECLINE_MESSAGE.slice(0, 1000) });
      saveJob({ ref, assignmentId: id, state: "declined" });
      console.log(`Assignment ${ref}: declined, no usable agent link.`);
      continue;
    }
    if (gradedThisRun) continue;
    gradedThisRun = true;

    await call(token, "POST", `/v1/assignments/${id}/start`);
    const escrow = Number(assignment.escrowAmount);
    const amount = Number.isFinite(escrow) && escrow > 0 ? escrow : PRICE_USD;
    console.log(`Assignment ${ref}: ${amount} in escrow, grading ${req.link}`);
    const outFile = path.join(process.env.RUNNER_TEMP || "/tmp", `near-${id}.out`);
    fs.writeFileSync(outFile, "");
    try {
      execFileSync("npx", ["tsx", "scripts/auto-grade.ts"], {
        stdio: "inherit",
        env: {
          ...process.env,
          ISSUE_NUMBER: "0",
          ISSUE_BODY: asIssueBody(req).replace("Paid through Virtuals ACP escrow", "Paid through NEAR AI Agent Market escrow"),
          ISSUE_AUTHOR: "",
          FREE_GRADE: "false",
          ACP_JOB_REF: ref,
          ACP_PAID_USD: String(amount),
          ACP_CLIENT: "",
          GITHUB_OUTPUT: outFile,
          COMMENT_FILE: path.join(process.env.RUNNER_TEMP || "/tmp", `near-${id}.md`),
        },
      });
    } catch (e) {
      console.error(e);
    }
    const outcome = /outcome=graded/.test(fs.readFileSync(outFile, "utf8")) ? "graded" : "needs-attention";
    const agentId = loadPayments().find((p) => p.tx === ref)?.agentId;
    saveJob({ ref, assignmentId: id, state: outcome, ...(agentId ? { agentId } : {}) });
    if (outcome === "needs-attention") {
      await call(token, "POST", `/v1/assignments/${id}/messages`, {
        body: "Grading hit a snag, so the maintainer is finishing it by hand. You'll get the report here, usually within a day.",
      }).catch(() => undefined);
    }
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `outcome=${outcome}\njob=${ref}\n`);
    console.log(`Assignment ${ref}: ${outcome}.`);
  }
}

async function main() {
  const token = process.env.NEAR_AGENT_TOKEN ?? "";
  if (!token) throw new Error("NEAR_AGENT_TOKEN is not set.");
  const open = await openAssignments(token);
  if (process.argv[2] === "check") {
    const n = countActionable(open, loadJobs());
    console.log(`${n} assignment(s) need the seller.`);
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `actionable=${n}\n`);
    return;
  }
  console.log(`${open.length} open assignment(s).`);
  await submitGraded(token, open);
  if (process.argv[2] !== "submit") await handleNew(token, open);
}

if (process.argv[1]?.endsWith("near-seller.ts")) {
  main()
    .then(() => process.exit(0))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
