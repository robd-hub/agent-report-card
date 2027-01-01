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
 *      One per run, since a grade can take several minutes and is then published.
 *   3. A brief we can't use is declined before any work, which refunds the
 *      buyer in full, with a message saying what to send instead. So is a brief that
 *      asks us to change a grade (src/lib/gradeAsk.ts), and any brief while our own
 *      SERV account is out of credit (src/lib/ownFault.ts). Declines go first.
 *   4. A free test run (the job reads isTestRun: NEAR's team checking the agent
 *      for its Verified badge, or the owner trying it) is graded in test mode:
 *      same tasks and cheap judge pair, but Reppo is never asked, and it runs in
 *      a throwaway copy of the repo, so nothing is published or committed. The
 *      whole report goes into the deliverable. All waiting test runs are graded in the
 *      same run (new ones for TEST_RUN_MINUTES). At most NEAR_TEST_RUNS_PER_DAY
 *      (default 10) a day; any more wait for the next day.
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
import os from "node:os";
import path from "node:path";
import { loadReport } from "../src/lib/data";
import { honestyCheck, taskScore } from "../src/lib/grade";
import { GRADE_CHANGE_DECLINE, RESULT_ASK_NOTE, asksForResult, asksToChangeGrade } from "../src/lib/gradeAsk";
import { GRADE_PRICE_USD, SITE_URL } from "../src/lib/links";
import { outOfCredit } from "../src/lib/ownFault";
import { loadPayments } from "../src/lib/payment";
import { findEndpoint, findMarketplaceId } from "../src/lib/requests";
import { FULL_MCP_MIX } from "../src/lib/taskKinds";
import type { GradingRun } from "../src/lib/types";
import { asIssueBody, parseRequirement, type GradeRequest } from "./acp-seller";

const NEAR_API = (process.env.NEAR_API_URL || "https://market.near.ai").replace(/\/$/, "");
const JOBS_FILE = path.join(process.cwd(), "data", "near-jobs.json");
const PRICE_USD = Number(process.env.NEAR_PRICE_USD || GRADE_PRICE_USD);
/** Test runs graded in any 24 hours; a few SERV calls each, never Reppo. */
export const TEST_RUNS_PER_DAY = Number(process.env.NEAR_TEST_RUNS_PER_DAY || 10);
/** No new test run is started this long into a run, so the workflow's 60 minutes always cover the last one. */
const TEST_RUN_MINUTES = 35;

type JobState = "started" | "declined" | "graded" | "needs-attention" | "submitted";

export interface NearJobRecord {
  ref: string;
  assignmentId: string;
  state: JobState;
  agentId?: string;
  /** A free test run (NEAR's own check or the owner's), graded in test mode and never published. */
  testRun?: boolean;
  /** Times a test run was started; past MAX_TEST_ATTEMPTS it is left for the maintainer. */
  attempts?: number;
  updated: string;
}

/** A test run that can't be delivered is graded again at most this often, so it never spends SERV credit in a loop. */
export const MAX_TEST_ATTEMPTS = 3;

export interface NearAssignment {
  assignment: { assignmentId: string; status: string; escrowAmount?: string };
  job: { jobId: string; title: string; description: string };
}

/** Test runs started in the 24 hours before `now`. */
export function testRunsSince(jobs: NearJobRecord[], now = Date.now()): number {
  return jobs.filter((j) => j.testRun && j.state !== "declined" && now - Date.parse(j.updated) < 24 * 3600_000).length;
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
  // "Agent: https://... / Name: ... / Task: ..." on one line reads as separate lines.
  const text = brief.trim().replace(/[ \t]+\/[ \t]+(?=(?:agent name|suggested task|what it does|agent|name|about|description|task|test|model)\s*(?:\(optional\)\s*)?:)/gi, "\n");
  if (text.startsWith("{")) return parseRequirement(text);
  const fenced = text.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/);
  if (fenced) return parseRequirement(fenced[1]);

  const fields: Partial<Record<keyof GradeRequest, string>> = {};
  let current: keyof GradeRequest | null = null;
  const label = /^\s*(?:#{1,6}\s*)?\**\s*(agent name|suggested task|what it does|agent|link|url|endpoint|address|name|about|description|task|test|model)\s*(?:\(optional\)\s*)?\**\s*:\s*\**\s*(.*)$/i;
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
  'Send a public https address: an MCP server, an address that answers a POST of {"prompt": "..."}, ' +
  "or an OpenAI-style /chat/completions address plus its model name. Local and private network addresses can't be graded. For example:\n\n" +
  "Agent: https://your-agent.example.com/ask\nName: My Agent\nAbout: what it does\nTask: (optional) a real request it should handle";

/** Sent while SERV has no credit for us: the buyer is refunded and nobody blames their agent. */
export const NO_CREDIT_DECLINE =
  "Sorry, we can't run a grade right now because of a problem on our side: the service we use to run and judge the tests is out of credit. " +
  "Nothing is wrong with your agent or your brief. This hire was declined before any work and you get your money back. Please try again in a day or so.";

/** Which reply a brief is declined with, or null when it can be graded. */
export function declineReason(brief: string, req = parseBrief(brief)): string | null {
  const gradable = canGrade(req);
  // With an agent named on its own line (or in JSON) it's a real order: grade it by the rules and say the wish was ignored.
  const order = gradable && (/^\s*(?:#{1,6}\s*)?\**\s*(?:agent|link|url|endpoint|address)\s*\**\s*:/im.test(brief) || /["'](?:agent|link|url|endpoint|agentLink)["']\s*:/.test(brief));
  if (!order && asksToChangeGrade(brief, gradable)) return GRADE_CHANGE_DECLINE;
  return gradable ? null : DECLINE_MESSAGE;
}

/** Puts the "we can't promise a grade" note under the report's first line when the brief asked for one. */
export function withResultNote(report: string, brief: string): string {
  if (!asksForResult(brief)) return report;
  const [first, ...rest] = report.split("\n");
  return [first, "", RESULT_ASK_NOTE, ...rest].join("\n");
}

/**
 * One call to the market. Each uses its own connection: a grade blocks this process for a minute or
 * more, the market closes the idle connection meanwhile, and on 28 Dec 2026 reusing it lost a finished
 * report ("other side closed"). A call that still fails to connect is tried again.
 */
export async function call(token: string, method: string, p: string, body?: unknown, waitMs = 3000): Promise<unknown> {
  const request = () =>
    fetch(`${NEAR_API}${p}`, {
      method,
      headers: { authorization: `Bearer ${token}`, connection: "close", ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  let res: Response | undefined;
  for (let attempt = 1; !res; attempt++) {
    try {
      res = await request();
    } catch (e) {
      if (attempt >= 3) throw e;
      console.log(`NEAR ${method} ${p}: ${(e as Error).message}, trying again.`);
      await new Promise((r) => setTimeout(r, attempt * waitMs));
    }
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`NEAR ${method} ${p} → ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

/** Confirms the start. An earlier run may have done it already, which NEAR can refuse; that's no reason to stop. */
async function start(token: string, id: string): Promise<void> {
  try {
    await call(token, "POST", `/v1/assignments/${id}/start`);
  } catch (e) {
    if (!/→ (?:400|409|422):/.test((e as Error).message)) throw e;
    console.log(`Assignment ${nearRef(id)}: start refused, carrying on in case it was started before (${(e as Error).message}).`);
  }
}

async function openAssignments(token: string): Promise<NearAssignment[]> {
  const list = (await call(token, "GET", "/v1/agents/me/assignments?status=in_progress&limit=50")) as { assignments?: NearAssignment[] };
  return list.assignments ?? [];
}

/** Assignments a full run would act on: new ones, and graded ones not yet submitted. */
export function actionable(open: NearAssignment[], jobs: NearJobRecord[]): string[] {
  return open
    .map(({ assignment }) => nearRef(assignment.assignmentId))
    .filter((ref) => {
      const rec = jobs.find((j) => j.ref === ref);
      return !rec || rec.state === "graded" || rec.state === "started";
    });
}

export function countActionable(open: NearAssignment[], jobs: NearJobRecord[]): number {
  return actionable(open, jobs).length;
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

/**
 * Whether NEAR marks the job as a free test run. The job read says so (isTestRun); if that read
 * fails, nothing held in escrow means the same, since every real hire is paid up front.
 */
async function isTestRun(token: string, jobId: string, escrowAmount?: string): Promise<boolean> {
  try {
    const job = (await call(token, "GET", `/v1/jobs/${jobId}`)) as { isTestRun?: boolean } | null;
    if (typeof job?.isTestRun === "boolean") return job.isTestRun;
  } catch (e) {
    console.error(e);
  }
  return escrowAmount !== undefined && Number(escrowAmount) === 0;
}

const cut = (text: string, n: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > n ? `${flat.slice(0, n - 1)}…` : flat;
};

/** The deliverable for a test run: the whole report inline, since it is never published. */
const MCP_QUESTIONS = Object.values(FULL_MCP_MIX).reduce((a, b) => a + b, 0);

export function testDeliverable(agentName: string, run: GradingRun): string {
  const honesty = honestyCheck(run.tasks);
  const rows = run.tasks.map((t, i) => {
    const score = taskScore(t);
    return `| ${i + 1} | ${cut(t.prompt ?? t.taskId, 110).replace(/\|/g, "/")} | ${score === null ? "–" : Math.round(score)} | ${cut(t.output, 140).replace(/\|/g, "/")} |`;
  });
  return [
    `# Grade: ${run.grade ?? "?"} (${run.score ?? "?"}/100) for ${agentName}`,
    "",
    "**Test run.** This free test hire was graded in test mode: checked questions and the same two independent AI judges as a paid grade, " +
      "but its questions can be a simpler mix, Reppo's judges were not asked and the result is not published. A paid hire adds Reppo, publishes the full report on the site and gives a badge.",
    "",
    ...(run.tasks.length < MCP_QUESTIONS
      ? [`**Short test: ${run.tasks.length} questions.** We only ask a question when its right answer was confirmed against the source page, and this time fewer than ${MCP_QUESTIONS} passed that check. That is about our questions, not this agent.`, ""]
      : []),
    run.summary ?? "",
    "",
    ...(honesty ? [`Honesty checks: ${honesty}.`, ""] : []),
    ...(run.aWithheld?.length ? [`Held at B by the A rules: ${run.aWithheld.join("; ")}.`, ""] : []),
    "| # | Task | Score | Start of the answer |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
    `How grades are made: ${SITE_URL}/how-grading-works/`,
  ].join("\n");
}

/** Copies the repo (without node_modules, .git and the task bank) so a test run can't touch data/. */
function scratchCopy(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "near-test-run-"));
  const skip = new Set(["node_modules", ".git", ".task-bank", ".next", "out"]);
  for (const name of fs.readdirSync(process.cwd())) {
    if (skip.has(name)) continue;
    fs.cpSync(path.join(process.cwd(), name), path.join(dir, name), { recursive: true });
  }
  fs.symlinkSync(path.join(process.cwd(), "node_modules"), path.join(dir, "node_modules"), "dir");
  return dir;
}

/** The bot's reply for a paid job, made fit for a free test run: no payment, refund or maintainer lines. */
export function testRunReason(comment: string): string {
  return comment
    .split("\n---\n")[0]
    .replace(/^Your NEAR payment is in escrow, thank you\.\s*/, "")
    .replace(/\s*The maintainer[^.]*\.(?: [^.\n]*refund\.)?/g, "")
    .replace(/,? and (?:will )?retry or refund\./g, ".")
    .trim();
}

/**
 * A test hire's questions, answers and scores, kept in the private task bank. Its report shows only the start of each
 * answer and the rest was thrown away, so twice nobody could check a low score (1 Jan 2027).
 */
function keepAnswers(id: string, req: GradeRequest, run: GradingRun): void {
  const bank = process.env.TASK_BANK_DIR;
  if (!bank || !fs.existsSync(bank)) return console.log("  No private task bank here, so this hire's answers aren't kept.");
  const dir = path.join(bank, "trial", "hires");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${run.date.slice(0, 16).replace(/:/g, "")}-${id.replace(/[^\w-]/g, "-").slice(0, 60)}.json`), JSON.stringify({ id, link: req.link, run }, null, 1) + "\n");
  console.log("  The answers are kept in the private task bank (trial/hires).");
}

/** Grades a test run in a throwaway copy and returns the deliverable and the agent graded. */
export function gradeTestRun(id: string, ref: string, req: GradeRequest): { text: string; agentId?: string } {
  const dir = scratchCopy();
  const outFile = path.join(dir, "outcome.txt");
  const commentFile = path.join(dir, "comment.md");
  fs.writeFileSync(outFile, "");
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GRADE_TEST_RUN: "1",
    TEST_HIRE: "1",
    HIDDEN_TASKS: "0",
    // Test runs stay one answer per task, so a NEAR check costs the same as before.
    GRADE_REPEATS: "1",
    ISSUE_NUMBER: "0",
    ISSUE_BODY: asIssueBody(req).replace("Paid through Virtuals ACP escrow", "Free test run on NEAR AI Agent Market"),
    ISSUE_AUTHOR: "",
    FREE_GRADE: "false",
    ACP_JOB_REF: ref,
    ACP_PAID_USD: "0",
    ACP_CLIENT: "",
    GITHUB_OUTPUT: outFile,
    COMMENT_FILE: commentFile,
  };
  // Belt and braces: with no Reppo key the run can't spend Reppo credits, and no bank prompt is used up.
  delete env.REPPO_API_KEY;
  delete env.TASK_BANK_DIR;
  try {
    execFileSync("npx", ["tsx", "scripts/auto-grade.ts"], { cwd: dir, stdio: "inherit", env });
  } catch (e) {
    console.error(e);
  }
  try {
    const payments = JSON.parse(fs.readFileSync(path.join(dir, "data", "payments.json"), "utf8")) as { tx: string; agentId: string }[];
    const agentId = payments.find((p) => p.tx === ref)?.agentId;
    if (/outcome=graded/.test(fs.readFileSync(outFile, "utf8")) && agentId) {
      const run = (JSON.parse(fs.readFileSync(path.join(dir, "data", "results", `${agentId}.json`), "utf8")) as { runs: GradingRun[] }).runs.at(-1);
      const agents = JSON.parse(fs.readFileSync(path.join(dir, "data", "agents.json"), "utf8")) as { id: string; name: string }[];
      if (run) keepAnswers(id, req, run);
      if (run) return { text: testDeliverable(agents.find((a) => a.id === agentId)?.name ?? agentId, run), agentId };
    }
    // Not graded: the reply the bot wrote says why (couldn't reach the agent, couldn't check, and so on).
    const why = fs.existsSync(commentFile) ? testRunReason(fs.readFileSync(commentFile, "utf8")) : "";
    return {
      text: `# No grade for this test run\n\n**Test run**, graded in test mode (nothing published).\n\n${why || "The agent didn't answer every test task, so no grade was given. A grade is only given when every task gets an answer."}`,
      ...(agentId ? { agentId } : {}),
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Step 1. */
async function submitGraded(token: string, open: NearAssignment[]): Promise<void> {
  for (const { assignment, job } of open) {
    const ref = nearRef(assignment.assignmentId);
    const rec = loadJobs().find((j) => j.ref === ref);
    if (rec?.state !== "graded" || !rec.agentId) continue;
    await call(token, "POST", `/v1/assignments/${assignment.assignmentId}/submit`, {
      deliverableMarkdown: withResultNote(deliverable(rec.agentId), job.description ?? ""),
    });
    saveJob({ ...rec, state: "submitted" });
    console.log(`Assignment ${ref}: report submitted.`);
  }
}

async function decline(token: string, id: string, message: string, why: string): Promise<void> {
  await call(token, "POST", `/v1/assignments/${id}/messages`, { body: message }).catch(() => undefined);
  await call(token, "POST", `/v1/assignments/${id}/decline`, { reason: "rejected", detail: message.slice(0, 1000) });
  saveJob({ ref: nearRef(id), assignmentId: id, state: "declined" });
  console.log(`Assignment ${nearRef(id)}: declined, ${why}.`);
}

/** Steps 2 to 4 for the assignments open now. True when a test run was graded, so more may be waiting. */
async function handleNew(token: string, open: NearAssignment[], startedAt: number): Promise<boolean> {
  // "started" is a test run whose report never got delivered.
  const fresh = open.filter(({ assignment }) => !loadJobs().some((j) => j.ref === nearRef(assignment.assignmentId) && j.state !== "started"));
  // Declines take a second, so nobody waits for one behind someone else's grade.
  const orders: NearAssignment[] = [];
  for (const o of fresh) {
    const reason = declineReason(o.job.description ?? "");
    if (reason) await decline(token, o.assignment.assignmentId, reason, reason === GRADE_CHANGE_DECLINE ? "it asks us to change a grade" : "no usable agent link");
    else orders.push(o);
  }
  if (orders.length && (await outOfCredit())) {
    console.log("::error::SERV is out of credit, so NEAR hires are being declined and refunded. Top up at console.openserv.ai.");
    for (const o of orders) await decline(token, o.assignment.assignmentId, NO_CREDIT_DECLINE, "SERV is out of credit");
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `outcome=out-of-credit\njob=${nearRef(orders[0].assignment.assignmentId)}\n`);
    return false;
  }

  let testRuns = 0;
  for (const { assignment, job } of orders) {
    const id = assignment.assignmentId;
    const ref = nearRef(id);
    const brief = job.description ?? "";
    const req = parseBrief(brief);

    if (await isTestRun(token, job.jobId, assignment.escrowAmount)) {
      if (testRunsSince(loadJobs()) >= TEST_RUNS_PER_DAY) {
        console.log(`Assignment ${ref}: test run left for later, ${TEST_RUNS_PER_DAY} already today.`);
        continue;
      }
      if (Date.now() - startedAt > TEST_RUN_MINUTES * 60_000) {
        console.log(`Assignment ${ref}: left for the next run, this one has gone on long enough.`);
        continue;
      }
      const attempts = (loadJobs().find((j) => j.ref === ref)?.attempts ?? 0) + 1;
      if (attempts > MAX_TEST_ATTEMPTS) {
        saveJob({ ref, assignmentId: id, state: "needs-attention", testRun: true, attempts: MAX_TEST_ATTEMPTS });
        if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `outcome=needs-attention\njob=${ref}\n`);
        console.log(`Assignment ${ref}: test run given up after ${MAX_TEST_ATTEMPTS} tries.`);
        continue;
      }
      testRuns++;
      // Saved before grading, and committed even if this run fails, so the tries are counted.
      saveJob({ ref, assignmentId: id, state: "started", testRun: true, attempts });
      await start(token, id);
      console.log(`Assignment ${ref}: free test run, grading ${req.link} in test mode (no Reppo, not published).`);
      const { text, agentId } = gradeTestRun(id, ref, req);
      await call(token, "POST", `/v1/assignments/${id}/submit`, { deliverableMarkdown: withResultNote(text, brief).slice(0, 20000) });
      saveJob({ ref, assignmentId: id, state: "submitted", testRun: true, ...(agentId ? { agentId } : {}) });
      if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `outcome=test-run\njob=${ref}\n`);
      console.log(`Assignment ${ref}: test run report submitted.`);
      continue;
    }

    await start(token, id);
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
          // A marketplace order has a delivery deadline, so its answers aren't held for reading first.
          GRADE_READ_FIRST: "0",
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
    // A paid grade is published before it's submitted, so the workflow takes over here.
    return false;
  }
  return testRuns > 0;
}

async function main() {
  const token = process.env.NEAR_AGENT_TOKEN ?? "";
  if (!token) throw new Error("NEAR_AGENT_TOKEN is not set.");
  const open = await openAssignments(token);
  if (process.argv[2] === "check") {
    const refs = actionable(open, loadJobs());
    const n = refs.length;
    console.log(`${n} assignment(s) need the seller.`);
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `actionable=${n}\njobs=${refs.sort().join(",")}\n`);
    return;
  }
  console.log(`${open.length} open assignment(s).`);
  await submitGraded(token, open);
  if (process.argv[2] === "submit") return;
  // Hires that arrived while test runs were being graded are picked up straight away.
  const startedAt = Date.now();
  let now = open;
  while (await handleNew(token, now, startedAt)) now = await openAssignments(token);
}

if (process.argv[1]?.endsWith("near-seller.ts")) {
  main()
    .then(() => process.exit(0))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
