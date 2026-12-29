/**
 * Runs every agent's test tasks, checks each answer with SERV Reasoning,
 * sends it to Reppo for human evaluation, and saves a grading run.
 *
 *   npm run grade                 # grade every agent
 *   npm run grade -- serv-baseline  # grade one agent
 *   npm run grade -- --refresh    # move the Reppo queue along once and stop
 *   npm run grade -- --watch      # keep moving the Reppo queue until every grade is final
 *   npm run grade -- --rebuild    # recompute the latest grade and summary from saved results
 *   npm run grade -- --redo       # do again only the questions named in data/redo/ (src/lib/redo.ts), then finish those grades
 *   npm run grade -- --disagreements  # list tasks where Reppo and SERV are far apart (no API calls)
 *
 * Cheap judges first (from PAIR_FIRST_FROM in src/lib/grade.ts): each answer is
 * also scored by a second cheap judge from another AI family. When the pair
 * agree clearly, Reppo isn't asked; split or close calls, a 1-in-10 spot check
 * and every task of a possible A still go to Reppo. GRADE_PAIR_FIRST=0 turns it off.
 *
 * Repeat runs (src/lib/repeats.ts, GRADE_REPEATS, off by default): each task is
 * answered several times, the cheap judges score every answer, and only the middle
 * one is kept and sent to Reppo. The spread is saved as a consistency figure.
 *
 * Reppo scores each answer in about 30-90 seconds. Answers are queued and
 * sent a few at a time, so a big batch doesn't reserve all our credits at once.
 */
import fs from "node:fs";
import { prepareAgent, runAgent, type AgentReply } from "../src/lib/adapters";
import { DISAGREEMENT_GAP, confirmPossibleA, PAIR_CLEAR_FAIL_FROM, TEST_RUN_REPPO_NOTE, disagreement, gradeRun, isProvisional, pairFirstOn, taskScore, testRunOn } from "../src/lib/grade";
import { PAIR_AUDIT_ONE_IN, inAudit, pairCheck } from "../src/lib/pair";
import { settleSplit } from "../src/lib/tiebreak";
import { currentJudges, rulebookFor } from "../src/lib/rulebook";
import { consistencyOf, repeatRecord, repeatsFor } from "../src/lib/repeats";
import { loadAgents, loadReport, saveHeld, saveReport } from "../src/lib/data";
import { clearRedo, keepAnswer, keptAnswers, listRedo, loadRedo, type RedoPlan } from "../src/lib/redo";
import { couldntCheck, holdReason, reviewTail, type GradeOutcome } from "../src/lib/gradeGuard";
import { logReview } from "../src/lib/reviewLog";
import { toolsAtTest } from "../src/lib/toolWatch";
import { fetchEvaluation, reppoConfigured, submitEvaluation } from "../src/lib/reppo";
import { servChat, servCheck, servConfigured } from "../src/lib/serv";
import { servJudge } from "../src/lib/servGraph";
import { clearPartial, enoughAnswers, finalGate, loadPartial, noRetry, ownHardStop, refusedSummary, resumable, savePartial, type PartialRun } from "../src/lib/checkpoint";
import { outOfCredit as servOutOfCredit } from "../src/lib/ownFault";
import { capScore, precheck, precheckOn } from "../src/lib/precheck";
import type { AgentConfig, GradingRun, PairCheck, ReppoResult, TaskResult } from "../src/lib/types";
import { taskWording } from "../src/lib/types";

/**
 * With GRADE_ERRORS_FILE set (auto-grade.ts sets it), why a task could not run is written there too,
 * so the grade request reply can say what went wrong. Long tokens are blanked and each line is cut short.
 */
/** The grade request issue this run came from, for the review log. */
function issueRef(): { issue?: number } {
  const issue = Number(process.env.ISSUE_NUMBER) || undefined;
  return issue ? { issue } : {};
}

function noteFailure(taskId: string, message: string): void {
  const file = process.env.GRADE_ERRORS_FILE;
  if (!file) return;
  const clean = message.replace(/[A-Za-z0-9_\-]{32,}/g, "[hidden]").replace(/\s+/g, " ").slice(0, 300);
  fs.appendFileSync(file, `${taskId}: ${clean}\n`);
}

/**
 * With GRADE_OUTCOME_FILE set (auto-grade.ts sets it), a run that was not published is described there
 * as JSON, so the grade request reply can say why: "couldnt-check" or "held" (src/lib/gradeGuard.ts).
 */
function noteOutcome(outcome: GradeOutcome): void {
  const file = process.env.GRADE_OUTCOME_FILE;
  if (file) fs.writeFileSync(file, JSON.stringify(outcome, null, 2) + "\n");
}

/** A task's score before Reppo: the cheap pair's average where it has one, otherwise the usual score (SERV alone until Reppo is in). */
function earlyScore(t: TaskResult): number | null {
  return t.pair?.score ?? taskScore(t);
}

function earlyRunScore(tasks: TaskResult[]): number | null {
  const scores = tasks.map(earlyScore).filter((s): s is number => s !== null);
  return scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
}

/** Runs one task, trying once more if the agent errors or times out. */
/** Asks the agent once, timing the attempt that answered (the agent's own time when the adapter knows it). */
async function timedRun(agent: AgentConfig, prompt: string): Promise<AgentReply & { answerMs: number }> {
  const start = performance.now();
  const reply = await runAgent(agent, prompt);
  return { ...reply, answerMs: reply.agentMs ?? Math.round(performance.now() - start) };
}

async function runWithRetry(agent: AgentConfig, prompt: string): Promise<AgentReply & { answerMs: number }> {
  try {
    return await timedRun(agent, prompt);
  } catch (e) {
    // A 401, 402 or 403 (ours or the agent's) gets the same answer ten seconds later, so it isn't asked twice (src/lib/checkpoint.ts).
    if (noRetry((e as Error).message)) throw e;
    console.log(`  retrying after: ${(e as Error).message}`);
    await new Promise((r) => setTimeout(r, Number(process.env.GRADE_RETRY_MS) || 10_000));
    return timedRun(agent, prompt);
  }
}

async function gradeAgent(agent: AgentConfig, redo: RedoPlan | null = null): Promise<void> {
  console.log(`\nGrading ${agent.name}`);
  // Set up anything the agent needs (such as its OpenServ workflow) once, before
  // the tasks run side by side, so parallel tasks don't each create one.
  await prepareAgent(agent);
  let failed = false;
  // A test run (GRADE_TEST_RUN=1) uses the cheap judge pair and never Reppo.
  const testRun = testRunOn();
  // Every finished answer is checkpointed in data/partial/, so a run stopped by our own account (out of credit) keeps
  // its paid work, and the next run of the same questions asks only the rest (src/lib/checkpoint.ts).
  const saving = !redo && !testRun;
  const prior = saving ? loadPartial(agent.id) : null;
  const resumed = saving ? resumable(agent, prior) : new Map<string, TaskResult>();
  const runDate = resumed.size ? prior!.date : new Date().toISOString();
  if (resumed.size) console.log(`  Resuming the stopped run of ${runDate}: keeping ${resumed.size} finished answer(s), asking the rest.`);
  const issue = Number(process.env.ISSUE_NUMBER) || prior?.issue;
  const partial: PartialRun = { agentId: agent.id, date: runDate, ...(issue ? { issue } : {}), tasks: [...resumed.values()] };
  const checkpoint = (t: TaskResult) => {
    if (!saving) return;
    partial.tasks = [...partial.tasks.filter((x) => x.taskId !== t.taskId), t];
    savePartial(partial);
  };
  /** Set by the first error from our own account that no retry can fix: every task stops asking and judging. */
  let stopped: string | null = null;
  const stopOn = (message: string) => {
    if (!ownHardStop(message)) return false;
    stopped ??= message;
    return true;
  };
  if (testRun) console.log("  Test run: cheap judges only, nothing goes to Reppo.");
  const pairFirst = pairFirstOn() && servConfigured() && (reppoConfigured() || testRun);
  const runs = repeatsFor(agent);
  // An MCP server's tools as they are now, so a later change can be noticed (display only).
  const tools = testRun ? undefined : await toolsAtTest(agent);
  // When our tester got only some questions wrong, the rest of that run is kept (src/lib/redo.ts).
  const kept = redo ? keptAnswers(agent, redo) : null;
  if (redo) console.log(`  Redoing part of the run of ${redo.run.date}: asking ${redo.ask.join(", ") || "nothing"} again, judging ${redo.rejudge.join(", ") || "nothing"} again, keeping the rest.`);
  if (runs > 1) console.log(`  Answering each task ${runs} times; the middle answer is kept (repeat runs).`);
  const tasks: TaskResult[] = await Promise.all(
    agent.tasks.map(async (task) => {
      const done = resumed.get(task.id);
      if (done) return keepAnswer(done);
      const old = kept?.get(task.id);
      if (old && !redo!.rejudge.includes(task.id)) return keepAnswer(old);
      // Each answer is judged by the cheap judges; with repeat runs the middle one is kept.
      const answers: { output: string; meta: TaskResult["meta"]; answerMs: number; serv: TaskResult["serv"]; pair?: PairCheck; score: number | null }[] = [];
      const errors: string[] = [];
      // A saved answer being judged again is the only one; the agent isn't asked.
      for (let i = 0; i < (old ? 1 : runs); i++) {
        if (stopped) break;
        let output = "";
        let meta: TaskResult["meta"];
        let answerMs = 0;
        if (old) ({ output, meta, answerMs = 0 } = old);
        else try {
          ({ answer: output, meta, answerMs } = await runWithRetry(agent, task.prompt));
        } catch (e) {
          errors.push((e as Error).message);
          if (stopOn((e as Error).message)) break;
          continue;
        }
        let serv: TaskResult["serv"] = null;
        let pair: PairCheck | undefined;
        try {
          serv = servConfigured() ? await servJudge(task.prompt, task.criteria, output, { mcp: agent.adapter === "mcp" }) : null;
          pair = pairFirst && serv ? await cheapPair(task.prompt, task.criteria, output, serv, `${agent.id}:${task.id}:${runDate}`, runDate, testRun, agent.adapter === "mcp") : undefined;
        } catch (e) {
          // An answer with no score can't be graded: it counts as a try that failed.
          errors.push(`Judging failed: ${(e as Error).message}`);
          if (stopOn((e as Error).message)) break;
          continue;
        }
        answers.push({ output, meta, answerMs, serv, pair, score: pair?.score ?? serv?.score ?? null });
      }
      // Stopped by our own account: this question is asked again when the run is resumed.
      if (stopped) return null as unknown as TaskResult;
      // With repeat answers, most tries must answer; one answer out of three is too thin to grade on.
      if (answers.length && !old && !enoughAnswers(answers.length, runs)) {
        console.log(`  ${task.id}: only ${answers.length} of ${runs} tries answered (${errors.at(-1)})`);
        noteFailure(task.id, `only ${answers.length} of ${runs} tries answered: ${errors.at(-1) ?? "unknown error"}`);
        failed = true;
        return null as unknown as TaskResult;
      }
      if (!answers.length) {
        console.log(`  ${task.id}: could not run (${errors.at(-1)})`);
        noteFailure(task.id, errors.at(-1) ?? "unknown error");
        failed = true;
        return null as unknown as TaskResult;
      }
      const record = old ? old.repeats && { ...old.repeats, scores: old.repeats.scores.map((x, i) => (i === old.repeats!.kept ? answers[0].score : x)) } : runs > 1 ? repeatRecord([...answers.map((a) => ({ output: a.output, score: a.score })), ...errors.map((m) => ({ output: `(no answer: ${m})`, score: null }))]) : undefined;
      const { output, meta, answerMs, serv, pair } = answers[old ? 0 : (record?.kept ?? 0)];
      let reppo: ReppoResult = testRun ? { status: "skipped", reason: TEST_RUN_REPPO_NOTE } : reppoConfigured() ? { status: "queued" } : { status: "unconfigured" };
      if (pair && !pair.escalate && !testRun) reppo = { status: "skipped", reason: "The cheap judge pair agreed clearly." };
      console.log(`  ${task.id}: SERV ${serv ? serv.score : "skipped"}${pair ? `, pair ${pair.score ?? "-"}${pair.escalate ? " (to Reppo)" : ""}` : ""}, Reppo ${reppo.status}${record ? `, answers ${record.scores.map((x) => x ?? "-").join("/")} (spread ${record.spread})` : ""}`);
      const result: TaskResult = { taskId: task.id, prompt: task.prompt, criteria: task.criteria, ...(task.kind ? { kind: task.kind } : {}), ...(task.answerKeys?.length ? { answerKeys: task.answerKeys } : {}), ...(task.wordBudget ? { wordBudget: task.wordBudget } : {}), output, serv, reppo, ...(pair ? { pair } : {}), ...(meta ? { meta } : {}), answerMs, ...(record ? { repeats: record } : {}) };
      checkpoint(result);
      return result;
    }),
  );
  const stop = (message: string) => {
    console.log(`  Stopped: ${message.slice(0, 200)}`);
    console.log(`  ${partial.tasks.length} finished answer(s) kept in data/partial/${agent.id}.json. Fix the account, then run this agent again: only the rest are asked.`);
    noteFailure("stopped", message);
    if (saving) savePartial({ ...partial, stopped: message.replace(/[A-Za-z0-9_\-]{32,}/g, "[hidden]").slice(0, 300) });
  };
  if (stopped) return stop(stopped);
  // A grade with a missing task wouldn't be fair, so don't save a partial run. Finished answers stay in the checkpoint.
  if (failed) return;
  // The last check (src/lib/checkpoint.ts): every question answered by a real call to the server, and every answer scored.
  const problems = finalGate(agent, tasks, servConfigured());
  if (problems.length) {
    console.log(`  Not saved, the run is incomplete: ${problems.join("; ")}`);
    noteFailure("final-check", `the run is incomplete: ${problems.join("; ")}`);
    return;
  }
  // The report card summary is the last SERV call; if our account runs dry there, every answer is already checkpointed.
  try {
    await saveGraded(agent, tasks, runDate, { redo, testRun, pairFirst, tools });
  } catch (e) {
    if (ownHardStop((e as Error).message)) return stop((e as Error).message);
    throw e;
  }
}

/** The rest of a run once every answer is in and checked: couldn't check, held for review, or saved. */
async function saveGraded(agent: AgentConfig, tasks: TaskResult[], runDate: string, o: { redo: RedoPlan | null; testRun: boolean; pairFirst: boolean; tools: GradingRun["tools"] }): Promise<void> {
  const { redo, testRun, pairFirst, tools } = o;
  // Mostly "not found", empty or "unauthorized" replies test our setup, not the agent: no grade at all,
  // and nothing goes to Reppo (src/lib/gradeGuard.ts).
  // A bad-input task is meant to come back "not found", so it never counts as a blocked answer.
  const blocked = couldntCheck(tasks.filter((t) => t.kind !== "bad-input").map((t) => ({ taskId: t.taskId, output: t.output, score: earlyScore(t) })));
  if (blocked) {
    console.log(`  Couldn't check: ${blocked.reason} Nothing saved, no Reppo credits spent.`);
    noteOutcome({ kind: "couldnt-check", agentId: agent.id, ...blocked });
    if (!testRun) logReview({ agentId: agent.id, action: "couldnt-check", ...issueRef(), reason: blocked.reason });
    clearPartial(agent.id);
    return;
  }
  // A very low or very high score from a server that works on an account waits for the maintainer before Reppo or publishing.
  const early = earlyRunScore(tasks);
  const tail = reviewTail(agent, early, process.env, runDate);
  if (tail && early !== null) {
    const reason = holdReason(agent.name, early, tail);
    console.log(`  Held for review: ${reason} Saved to data/held/${agent.id}.json; nothing sent to Reppo.`);
    const issue = Number(process.env.ISSUE_NUMBER) || undefined;
    saveHeld({ agentId: agent.id, ...(issue ? { issue } : {}), reason, heldAt: new Date().toISOString(), run: { ...(await buildRun(agent, tasks, runDate)), ...(tools ? { tools } : {}) } });
    noteOutcome({ kind: "held", agentId: agent.id, score: early, reason });
    logReview({ agentId: agent.id, action: "held", ...issueRef(), score: early, reason });
    clearPartial(agent.id);
    return;
  }
  if (pairFirst && !testRun) {
    const sent = confirmPossibleA(tasks);
    if (sent) console.log(`  Could be an A: sending ${sent} more task(s) to Reppo to confirm.`);
  }
  const report = loadReport(agent.id);
  // A partly redone run takes the place of the one it corrects.
  if (redo && report.runs.at(-1)?.date === redo.run.date) report.runs.pop();
  report.runs.push({ ...(await buildRun(agent, tasks, runDate)), ...(tools ? { tools } : {}), ...(redo?.run.origin ? { origin: redo.run.origin } : {}), ...(redo ? { redone: { reason: redo.reason, from: redo.run.date, asked: redo.ask, rejudged: redo.rejudge } } : {}) });
  saveReport(report);
  if (redo) clearRedo(agent.id);
  clearPartial(agent.id);
}

/**
 * The cheap judge pair on one answer. The SERV check already scored it, so only
 * the second judge is paid for. Null if the pair can't run (then Reppo judges as before).
 */
async function cheapPair(prompt: string, criteria: string, output: string, serv: NonNullable<TaskResult["serv"]>, ref: string, date: string, testRun = false, mcp = false): Promise<PairCheck | undefined> {
  try {
    // The second judge gets the same code ceiling as the SERV check (rulebook 4.1); the SERV check is already capped.
    const pc = precheckOn(date) ? precheck(prompt, output, { mcp }) : null;
    const check = pc ? async (p: string, c: string, o: string, m?: string) => capScore(await servCheck(p, c, o, m), pc) : undefined;
    const p = await pairCheck(prompt, criteria, output, { knownA: { score: serv.score, summary: serv.summary }, clearFail: date.slice(0, 10) >= PAIR_CLEAR_FAIL_FROM, ...(check ? { check } : {}) });
    // A test run never asks Reppo, so it has no spot check.
    const audit = !testRun && !p.escalate && inAudit(ref);
    return {
      judges: p.judges,
      score: p.score,
      gap: p.gap,
      escalate: p.escalate || audit,
      reasons: audit ? [...p.reasons, `Picked for the 1 in ${PAIR_AUDIT_ONE_IN} spot check, so Reppo judges it anyway.`] : p.reasons,
      date,
    };
  } catch (e) {
    // Our own account out of credit is not "unavailable": the run stops rather than quietly paying Reppo instead.
    if (ownHardStop((e as Error).message)) throw e;
    console.log(`  cheap judge pair unavailable (${(e as Error).message}); sending to Reppo`);
    return undefined;
  }
}

/** Set when Reppo says our account is out of credit: nothing more is sent, and the answers wait in the queue for the next run. */
let outOfCredit = false;

/** How many Reppo evaluations may be in flight at once. */
const MAX_IN_FLIGHT = 5;

/**
 * Moves the Reppo queue along: checks pending evaluations, then submits
 * queued answers until MAX_IN_FLIGHT are pending. Returns how many answers
 * are still waiting on Reppo across all agents.
 */
async function stepReppoQueue(agents: AgentConfig[]): Promise<number> {
  const reports = agents.map((a) => ({ agent: a, report: loadReport(a.id) }));
  const open = reports.flatMap(({ agent, report }) => {
    const run = report.runs.at(-1);
    if (!run) return [];
    return run.tasks.map((t) => ({ agent, report, run, t }));
  });

  // Give each answer one more try at Reppo after an error.
  for (const item of open.filter((o) => o.t.reppo.status === "error" && !o.t.reppoRetried)) {
    if (/out of reppo credits/i.test((item.t.reppo as { message: string }).message)) continue;
    console.log(`  ${item.agent.name} / ${item.t.taskId}: retrying at Reppo after an error`);
    item.t.reppo = { status: "queued" };
    item.t.reppoRetried = true;
    saveReport(item.report);
  }

  let inFlight = 0;
  for (const item of open.filter((o) => o.t.reppo.status === "pending")) {
    const before = item.t.reppo;
    item.t.reppo = await fetchEvaluation((before as { evalId: string }).evalId);
    if (item.t.reppo.status === "pending") inFlight++;
    else {
      console.log(`  ${item.agent.name} / ${item.t.taskId}: Reppo ${item.t.reppo.status === "done" ? item.t.reppo.score + "/100" : item.t.reppo.status}`);
      const split = disagreement(item.t);
      if (split) {
        console.log(`    ⚑ judges disagree: Reppo ${split.reppo} vs SERV ${split.serv} (${split.gap} points apart)`);
        if (await settleSplit(item.t, item.agent)) console.log(`    third judge: ${item.t.tiebreak!.score}, sided with ${item.t.tiebreak!.sidedWith}`);
      }
      await finish(item);
    }
  }

  for (const next of open.filter((o) => o.t.reppo.status === "queued")) {
    if (inFlight >= MAX_IN_FLIGHT || outOfCredit) break;
    {
      // Judge the answer against the wording it was actually given.
      const task = taskWording(next.t, next.agent)!;
      const outcome = await submitEvaluation({ prompt: task.prompt, criteria: task.criteria, output: next.t.output });
      if (outcome.status === "busy") {
        console.log("  Reppo says it's busy; will retry.");
        break;
      } else if (outcome.status === "error" && /out of reppo credits/i.test(outcome.message)) {
        // Not the answer's fault, so it keeps its place in the queue and its one retry.
        console.log("  Out of Reppo credits: the remaining answers wait in the queue until there are more.");
        outOfCredit = true;
        break;
      } else {
        if (outcome.status === "pending") inFlight++;
        next.t.reppo = outcome;
        console.log(`  Sent ${next.agent.name} / ${next.t.taskId} to Reppo: ${outcome.status}${outcome.status === "error" ? ` (${outcome.message})` : ""}`);
        saveReport(next.report);
      }
    }
  }
  return open.filter((o) => o.t.reppo.status === "queued" || o.t.reppo.status === "pending").length;
}

const inFlightNow = (agents: AgentConfig[]) => agents.flatMap((a) => loadReport(a.id).runs.at(-1)?.tasks ?? []).filter((t) => t.reppo.status === "pending").length;

async function finish(item: { agent: AgentConfig; report: ReturnType<typeof loadReport>; run: GradingRun }) {
  // Find the run by date: an earlier finish() in the same step may already have replaced the object.
  const idx = item.report.runs.findIndex((r) => r.date === item.run.date);
  // If SERV can't write a new summary now, the run keeps the one it has: Reppo's scores are still saved.
  const rebuilt = await buildRun(item.agent, item.run.tasks, item.run.date, item.report.runs[idx]?.summary ?? item.run.summary ?? "");
  // Keep why the run happened (a 90-day review by surveillance) when Reppo finishes it later.
  const trigger = item.report.runs[idx]?.trigger ?? item.run.trigger;
  // And whether it was asked for (src/lib/origin.ts).
  const origin = item.report.runs[idx]?.origin ?? item.run.origin;
  // And the MCP server's tools at the test (src/lib/toolWatch.ts).
  const tools = item.report.runs[idx]?.tools ?? item.run.tools;
  // And what our tester redid (src/lib/redo.ts).
  const redone = item.report.runs[idx]?.redone ?? item.run.redone;
  item.report.runs[idx] = { ...rebuilt, ...(redone ? { redone } : {}), ...(trigger ? { trigger } : {}), ...(origin ? { origin } : {}), ...(tools ? { tools } : {}) };
  saveReport(item.report);
}

async function buildRun(agent: AgentConfig, tasks: TaskResult[], date = new Date().toISOString(), keepSummary?: string): Promise<GradingRun> {
  const { score, grade, aWithheld } = gradeRun(tasks, date);
  let summary: string;
  try {
    summary = await writeSummary(agent, tasks);
  } catch (e) {
    if (keepSummary === undefined) throw e;
    console.log(`  Couldn't write a new summary (${(e as Error).message.slice(0, 120)}); keeping the old one.`);
    summary = keepSummary;
  }
  return {
    date,
    tasks,
    score,
    grade,
    ...(aWithheld ? { aWithheld } : {}),
    provisional: isProvisional(tasks),
    summary,
    // Which rules and judges made this grade, so it can be compared with others (src/lib/rulebook.ts).
    rulebook: rulebookFor(date).version,
    judges: currentJudges(),
    ...(consistencyOf(tasks) ? { consistency: consistencyOf(tasks) } : {}),
  };
}

async function writeSummary(agent: AgentConfig, tasks: TaskResult[]): Promise<string> {
  if (!servConfigured()) return "";
  const notes = tasks
    .map((t) => {
      const critiques = t.reppo.status === "done" ? t.reppo.critiques.join("; ") : "none yet";
      return `Task ${t.taskId}: automatic check: ${t.serv?.summary ?? "n/a"}. Human critiques: ${critiques}.`;
    })
    .join("\n");
  const ask = () =>
    servChat(
      "You write short, plain-English report cards for AI agents. Two to three sentences: one strength, the biggest weakness, and what would most improve the grade.",
      `Agent: ${agent.name}\n${notes}`,
    );
  // A refusal or apology is never published as the verdict: ask once more, then leave it blank (src/lib/checkpoint.ts).
  for (let i = 0; i < 2; i++) {
    const text = await ask();
    if (!refusedSummary(text)) return text;
    console.log("  The summary came back as a refusal; " + (i ? "leaving it blank." : "asking once more."));
  }
  return "";
}

/** Prints every task in the latest grades where the two judges are far apart, biggest gap first. */
function listDisagreements() {
  const rows: { agent: string; task: string; reppo: number; serv: number; gap: number; why: string }[] = [];
  for (const agent of loadAgents()) {
    const run = loadReport(agent.id).runs.at(-1);
    for (const t of run?.tasks ?? []) {
      const g = disagreement(t);
      if (g) rows.push({ agent: agent.id, task: t.taskId, reppo: g.reppo, serv: g.serv, gap: g.gap, why: t.serv?.summary ?? "" });
    }
  }
  rows.sort((a, b) => b.gap - a.gap);
  console.log(`${rows.length} task(s) where Reppo and SERV are ${DISAGREEMENT_GAP}+ points apart:\n`);
  for (const r of rows) console.log(`${r.agent} / ${r.task}: Reppo ${r.reppo}, SERV ${r.serv} (${r.gap} apart)\n  SERV: ${r.why}\n`);
}

async function main() {
  const args = process.argv.slice(2);
  const refresh = args.includes("--refresh");
  const watch = args.includes("--watch");
  const rebuild = args.includes("--rebuild");
  if (args.includes("--disagreements")) return listDisagreements();
  const redoing = args.includes("--redo");
  const only = args.filter((a) => !a.startsWith("--"));
  // Only agents with a plan can be redone, so this never starts a full test.
  if (redoing) {
    const planned = listRedo().filter((id) => !only.length || only.includes(id));
    if (!planned.length) return console.log("Nothing to redo: no plan in data/redo/.");
    only.splice(0, only.length, ...planned);
  }
  const agents = loadAgents().filter((a) => only.length === 0 || only.includes(a.id));
  if (!servConfigured()) console.log("Note: SERV_API_KEY is not set, so agents on SERV can't run and SERV checks are skipped.");
  if (!reppoConfigured()) console.log("Note: Reppo isn't configured, so grades stay provisional.");
  if (rebuild) {
    for (const agent of agents) {
      const report = loadReport(agent.id);
      const run = report.runs.at(-1);
      if (!run) continue;
      await finish({ agent, report, run });
      const after = report.runs.at(-1)!;
      console.log(`${agent.name}: ${after.grade ?? "no grade"} ${after.score ?? ""}${after.provisional ? " (provisional)" : ""}`);
    }
    return;
  }
  if (!refresh && !watch) {
    // Before anything is asked: an empty SERV account stops the run here, with nothing spent on the agent.
    if (agents.length && servConfigured() && (await servOutOfCredit())) {
      const why = "SERV Reasoning returned 402: our SERV account is out of credit, so no run was started";
      console.log(`Blocked: ${why}.`);
      noteFailure("preflight", why);
      return;
    }
    for (const agent of agents) await gradeAgent(agent, redoing ? loadRedo(agent.id) : null);
  }
  if (!reppoConfigured()) return;
  // With agent ids given (as the weekly self-grade does), only move those
  // agents' answers through Reppo, so a scheduled run never spends credits on
  // anything else. With no ids, the queue covers every agent.
  const allAgents = only.length ? agents : loadAgents();
  let waiting = await stepReppoQueue(allAgents);
  console.log(`${waiting} answer(s) still waiting on Reppo.`);
  // Out of credit with nothing in flight: stop now rather than wait for a top-up.
  while ((watch || redoing) && waiting > 0 && !(outOfCredit && inFlightNow(allAgents) === 0)) {
    await new Promise((r) => setTimeout(r, Number(process.env.GRADE_STEP_MS) || 20_000));
    waiting = await stepReppoQueue(allAgents);
    console.log(`${new Date().toISOString()}: ${waiting} answer(s) still waiting on Reppo.`);
  }
}

main()
  .then(async () => {
    // An ACP connection keeps an event stream open; close it so the run ends.
    if (loadAgents().some((a) => a.adapter === "virtuals-acp")) await (await import("../src/lib/acp")).closeAcp();
  })
  .catch((e) => {
    console.error(e);
    // Setting an agent up can fail before any task runs (such as an OpenServ workflow call); say so in the reply too.
    noteFailure("setup", (e as Error)?.message ?? String(e));
    process.exit(1);
  });
