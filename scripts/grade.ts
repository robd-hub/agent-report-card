/**
 * Runs every agent's test tasks, checks each answer with SERV Reasoning,
 * sends it to Reppo for human evaluation, and saves a grading run.
 *
 *   npm run grade                 # grade every agent
 *   npm run grade -- serv-baseline  # grade one agent
 *   npm run grade -- --refresh    # move the Reppo queue along once and stop
 *   npm run grade -- --watch      # keep moving the Reppo queue until every grade is final
 *   npm run grade -- --rebuild    # recompute the latest grade and summary from saved results
 *   npm run grade -- --resume     # carry on tests that stopped early (data/unfinished/), keeping every answer already paid for
 *   npm run grade -- --redo       # do again only the questions named in data/redo/ (src/lib/redo.ts), then finish those grades
 *   npm run grade -- --disagreements  # list tasks where Reppo and SERV are far apart (no API calls)
 *
 * Every run ends in one state (src/lib/runGate.ts): Accepted (published), Blocked or Exhausted (nothing published, the
 * reason printed, exit code 3). Answers and scores are saved as they arrive in data/unfinished/.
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
import { DISAGREEMENT_GAP, confirmPossibleA, PAIR_CLEAR_FAIL_FROM, TEST_RUN_REPPO_NOTE, disagreement, gradeRun, isProvisional, pairFirstOn, taskScore, testHireOn, testRunOn } from "../src/lib/grade";
import { PAIR_AUDIT_ONE_IN, PAIR_MODEL_A, PAIR_MODEL_B, inAudit, pairVerdict } from "../src/lib/pair";
import { settleSplit } from "../src/lib/tiebreak";
import { currentJudges, rulebookFor, rulebookOf } from "../src/lib/rulebook";
import { consistencyOf, repeatRecord, repeatsFor } from "../src/lib/repeats";
import { loadAgents, loadReport, saveHeld, saveReport } from "../src/lib/data";
import { clearUnfinished, listUnfinished, loadUnfinished, reusable, saveUnfinished, type SavedAnswer, type Unfinished } from "../src/lib/unfinished";
import { RunStop, TRIES, answerProblems, firstAnswerProblem, attempt, endLine, publishProblems, validScore, type EndState } from "../src/lib/runGate";
import { preflight } from "../src/lib/preflight";
import { bankSpend, loadSpend, spendLine } from "../src/lib/spend";
import { movedFacts, uncheckedQuestions } from "../src/lib/questionCheck";
import { paysPerAnswer } from "../src/lib/paidAgents";
import { noteAsked } from "../src/lib/privateQuestions";
import { clearRedo, keepAnswer, keptAnswers, listRedo, loadRedo, newerScores, type RedoPlan } from "../src/lib/redo";
import { couldntCheck, holdReason, reviewTail, type GradeOutcome } from "../src/lib/gradeGuard";
import { logReview } from "../src/lib/reviewLog";
import { toolsAtTest } from "../src/lib/toolWatch";
import { REPPO_CREDITS_EACH, fetchEvaluation, reppoConfigured, submitEvaluation } from "../src/lib/reppo";
import { servChat, servCheck, servConfigured } from "../src/lib/serv";
import { servJudge } from "../src/lib/servGraph";
import { ourGaps, probeFacts, type FactCheck } from "../src/lib/factProbe";
import { isToolOutput } from "../src/lib/efficiency";
import { missingFacts } from "../src/lib/missingFacts";
import { harderRules } from "../src/lib/efficiency";
import { answerLimit, held } from "../src/lib/limits";
import { TRAP_KINDS } from "../src/lib/taskKinds";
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
  return held(t.pair?.score ?? null, t.limit) ?? taskScore(t);
}

function earlyRunScore(tasks: TaskResult[]): number | null {
  const scores = tasks.map(earlyScore).filter((s): s is number => s !== null);
  return scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
}

/** Asks the agent once, timing the attempt that answered (the agent's own time when the adapter knows it). */
async function timedRun(agent: AgentConfig, prompt: string): Promise<AgentReply & { answerMs: number }> {
  const start = performance.now();
  const reply = await runAgent(agent, prompt);
  return { ...reply, answerMs: reply.agentMs ?? Math.round(performance.now() - start) };
}

/** How each agent's run ended. Every agent asked for gets exactly one entry. */
const ends = new Map<string, { state: EndState; reason: string }>();

/** The test being paid for now, so what it costs is written down against it (src/lib/spend.ts). */
let paying: { agentId: string; date: string } | null = null;
const bank = (state?: string) => paying && bankSpend(paying.agentId, paying.date, state ? { end: state } : {});

function end(agent: AgentConfig, state: EndState, reason = "", ours = false): void {
  ends.set(agent.id, { state, reason });
  const date = paying?.agentId === agent.id ? paying.date : loadUnfinished(agent.id)?.date;
  if (date) {
    bankSpend(agent.id, date, { end: state });
    const cost = loadSpend(agent.id).find((e) => e.what === "test" && e.date === date);
    if (cost) console.log(`  Cost so far: ${spendLine(agent.id, cost)}`);
  }
  if (state === "accepted") return noteOutcome({ kind: "accepted", agentId: agent.id });
  noteFailure("run", reason);
  noteOutcome({ kind: state, agentId: agent.id, reason, ours, waiting: !!loadUnfinished(agent.id)?.run, ...(loadUnfinished(agent.id)?.review === "waiting" ? { review: true } : {}) });
  const u = loadUnfinished(agent.id);
  if (u) saveUnfinished({ ...u, stopped: { state, reason, at: new Date().toISOString() } });
}

/**
 * Every full test stops once all its answers are in, so someone reads them before Reppo is paid (rulebook 4.7).
 * GRADE_READ_FIRST=0 turns it off, for orders with a delivery deadline (scripts/acp-seller.ts, near-seller.ts).
 */
const readFirst = () => process.env.GRADE_READ_FIRST !== "0";
function endForReading(agent: AgentConfig, run: GradingRun): void {
  const toPay = run.tasks.filter((t) => t.reppo.status === "queued").length;
  end(agent, "blocked", `Every answer is in. Read them (npx tsx scripts/answers.ts read ${agent.id}), then approve the test to send ${toPay} answer(s) to Reppo, up to ${toPay * REPPO_CREDITS_EACH} credits`, true);
}

/** GRADE_MAX_MINUTES: stop starting new work in time to save and say so, before the workflow is killed. */
const startedAt = Date.now();
function checkTime(): void {
  const max = Number(process.env.GRADE_MAX_MINUTES);
  if (max > 0 && Date.now() - startedAt > max * 60_000) throw new RunStop("exhausted", `The run reached its ${max} minute limit`, true);
}

/** Grades one agent and always records how it ended, whatever goes wrong. */
async function gradeAgent(agent: AgentConfig, redo: RedoPlan | null = null, resume = false): Promise<void> {
  try {
    await askAndJudge(agent, redo, resume);
  } catch (e) {
    if (e instanceof RunStop) return end(agent, e.state, e.message, e.ours);
    console.error(e);
    end(agent, "blocked", `The grader itself failed: ${(e as Error).message}`, true);
  }
}

async function askAndJudge(agent: AgentConfig, redo: RedoPlan | null, resume: boolean): Promise<void> {
  console.log(`\nGrading ${agent.name}`);
  // A test run (GRADE_TEST_RUN=1) uses the cheap judge pair and never Reppo.
  const testRun = testRunOn();
  if (testRun) console.log("  Test run: cheap judges only, nothing goes to Reppo.");
  const pairFirst = pairFirstOn() && servConfigured() && (reppoConfigured() || testRun);
  const runs = repeatsFor(agent);
  // When our tester got only some questions wrong, the rest of that run is kept (src/lib/redo.ts).
  const newer = redo ? newerScores(redo, loadReport(agent.id).runs) : [];
  if (newer.length) throw new RunStop("blocked", `The plan in data/redo/${agent.id}.json is out of date: the published grade has a newer score for ${newer.join(", ")}. Update the plan or remove it`, true);
  const kept = redo ? keptAnswers(agent, redo) : null;

  // What an earlier try already paid for. Only a run told to carry on uses it: a fresh test asks everything afresh.
  const now = { rulebook: rulebookFor(new Date().toISOString()).version, judges: currentJudges(), repeats: runs };
  const found = loadUnfinished(agent.id);
  const before = found && (resume || (redo && found.replaces === redo.run.date)) ? found : null;
  const sameRules = before?.rulebook === now.rulebook && JSON.stringify(before.judges) === JSON.stringify(now.judges);
  const runDate = before && sameRules ? before.date : new Date().toISOString();
  const issue = issueRef().issue ?? before?.issue;
  paying = { agentId: agent.id, date: runDate };
  const u: Unfinished = { agentId: agent.id, date: runDate, ...now, ...(issue ? { issue } : {}), answers: {}, ...(redo ? { replaces: redo.run.date } : before?.replaces ? { replaces: before.replaces } : {}) };
  for (const task of agent.tasks) u.answers[task.id] = { prompt: task.prompt, criteria: task.criteria, saved: reusable(before, task, now) };
  const have = Object.values(u.answers).flatMap((a) => a.saved).filter(Boolean).length;

  // A question whose right answer nobody looked up is never asked (src/lib/questionCheck.ts).
  const unchecked = uncheckedQuestions({ ...agent, tasks: agent.tasks.filter((t) => !kept?.has(t.id)) });
  if (unchecked.length) throw new RunStop("blocked", `Nobody has looked up the right answer to ${unchecked.join(", ")}, so nothing was asked`, true);

  // A right answer that has changed since it was looked up would mark every server down (rulebook 5.0). Free.
  const moved = await movedFacts(agent.tasks.filter((t) => !kept?.has(t.id) && !u.answers[t.id].saved.some(Boolean)));
  if (moved.length) throw new RunStop("blocked", `The right answer may have changed since we looked it up, so nothing was asked: ${moved.join("; ")}`, true);

  // Nothing is asked, and nothing is paid, until everything the run needs is there.
  // A kept answer Reppo skipped still counts: if the new run could be an A, Reppo confirms every task (confirmPossibleA).
  const toScore = agent.tasks.filter((t) => !kept?.has(t.id) || redo!.rejudge.includes(t.id) || kept.get(t.id)!.reppo.status !== "done").length;
  await preflight(agent, { reppoScores: testRun ? 0 : toScore, pair: pairFirst, testRun });
  // Set up anything the agent needs (such as its OpenServ workflow) once, before
  // the tasks run side by side, so parallel tasks don't each create one.
  await attempt("Setting the agent up", () => prepareAgent(agent));
  // From here the agent meets its questions, so they no longer count as unseen (src/lib/privateQuestions.ts).
  noteAsked(agent.id);
  // Does the server hold the facts we are about to ask for? Free, and it never stops a test: it tells the reader whose fault a gap is.
  if (before?.facts && sameRules) u.facts = before.facts;
  const unlooked = agent.tasks.filter((t) => !kept?.has(t.id) && !u.facts?.[t.id] && u.answers[t.id].saved.filter(Boolean).length < runs);
  if (agent.adapter === "mcp" && !testRun && process.env.GRADE_FACT_CHECK !== "0" && unlooked.length) {
    try {
      const found = await probeFacts(agent, unlooked, { light: true });
      for (const [id, f] of found) (u.facts ??= {})[id] = f;
      const all = [...found.values()];
      if (all.length) console.log(`  Fact check: plain searches found ${all.flatMap((f) => f.held).length} of the ${all.flatMap((f) => [...f.held, ...f.notFound]).length} facts we ask for on the server.`);
      for (const [id, f] of found) if (f.notFound.length) console.log(`    ${id}: not found by a plain search: ${f.notFound.join("; ")}`);
    } catch (e) {
      console.log(`  Fact check not done: ${(e as Error).message}`);
    }
  }
  // An MCP server's tools as they are now, so a later change can be noticed (display only).
  const tools = testRun ? undefined : await toolsAtTest(agent);

  saveUnfinished(u);
  if (have) console.log(`  Carrying on: ${have} answer(s) from the last try are kept, not asked or paid for again.`);
  if (redo) console.log(`  Redoing part of the run of ${redo.run.date}: asking ${redo.ask.join(", ") || "nothing"} again, judging ${redo.rejudge.join(", ") || "nothing"} again, keeping the rest.`);
  if (runs > 1) console.log(`  Answering each task ${runs} times; the middle answer is kept (repeat runs).`);

  // The first problem no retry could fix stops every task before its next paid call.
  let stop: RunStop | null = null;
  const goOn = () => {
    if (stop) throw stop;
    checkTime();
  };
  const mcp = agent.adapter === "mcp";
  const harder = mcp && harderRules(runDate, agent.tasks);
  type Task = AgentConfig["tasks"][number];
  /** A saved answer being judged again is the only one; the agent isn't asked. */
  const countOf = (task: Task) => (kept?.has(task.id) ? 1 : runs);
  /** Asks and judges the first `upTo` answers to a question, skipping whatever is saved. */
  const answer = async (task: Task, upTo: number): Promise<void> => {
    const old = kept?.get(task.id);
    const saved = u.answers[task.id].saved;
    const count = countOf(task);
    for (let i = 0; i < upTo; i++) {
      const label = `${task.id}${count > 1 ? ` (answer ${i + 1})` : ""}`;
      let a = saved[i];
      if (!a) {
        goOn();
        if (old) a = { output: old.output, ...(old.meta ? { meta: old.meta } : {}), answerMs: old.answerMs ?? 0, ...(old.reply ? { reply: old.reply } : {}) };
        else {
          // An agent we pay for each answer is asked at most twice.
          const r = await attempt(label, () => timedRun(agent, task.prompt), paysPerAnswer(agent) ? 2 : TRIES);
          a = { output: r.answer, ...(r.meta ? { meta: r.meta } : {}), answerMs: r.answerMs, ...(r.reply ? { reply: r.reply } : {}) };
        }
        saved[i] = a;
        saveUnfinished(u);
      }
      if (!a.serv) {
        goOn();
        a.serv = await attempt(`${label}, first judge`, () => servJudge(task.prompt, task.criteria, a!.output, { mcp }));
        saveUnfinished(u);
        bank();
      }
      if (pairFirst && !a.pair) {
        goOn();
        a.pair = await attempt(`${label}, second judge`, () => cheapPair(task.prompt, task.criteria, a!.output, a!.serv!, `${agent.id}:${task.id}:${runDate}`, runDate, testRun, mcp));
        saveUnfinished(u);
        bank();
      }
    }
  };
  const oneTask = async (task: Task): Promise<TaskResult> => {
    const old = kept?.get(task.id);
    if (old && !redo!.rejudge.includes(task.id)) {
      const t = keepAnswer(old);
      const limit = harder ? answerLimit(t) : null;
      if (limit) t.limit = limit;
      else delete t.limit;
      return t;
    }
    const count = countOf(task);
    await answer(task, count);
    const saved = u.answers[task.id].saved;
    const answers = saved.slice(0, count) as SavedAnswer[];
    // Plain code's limit counts here too, so the middle answer is the middle one of what they can really score (rulebook 5.0).
    const limitOf = (a: SavedAnswer) => (harder ? answerLimit({ output: a.output, criteria: task.criteria, kind: task.kind, pair: a.pair, ...(old?.shown ? { shown: old.shown } : {}) }) : null);
    const scoreOf = (a: SavedAnswer) => held(a.pair?.score ?? a.serv?.score ?? null, limitOf(a));
    const record = old ? old.repeats && { ...old.repeats, scores: old.repeats.scores.map((x, i) => (i === old.repeats!.kept ? scoreOf(answers[0]) : x)) } : runs > 1 ? repeatRecord(answers.map((a) => ({ output: a.output, score: scoreOf(a) }))) : undefined;
    const { output, meta, answerMs, reply, serv = null, pair } = answers[old ? 0 : (record?.kept ?? 0)];
    const limit = limitOf(answers[old ? 0 : (record?.kept ?? 0)]);
    let reppo: ReppoResult = testRun ? { status: "skipped", reason: TEST_RUN_REPPO_NOTE } : { status: "queued" };
    if (pair && !pair.escalate && !testRun) reppo = { status: "skipped", reason: "The cheap judge pair agreed clearly." };
    console.log(`  ${task.id}: SERV ${serv ? serv.score : "skipped"}${pair ? `, pair ${pair.score ?? "-"}${pair.escalate ? " (to Reppo)" : ""}` : ""}, Reppo ${reppo.status}${limit ? `, ${limit.ceiling} at most` : ""}${record ? `, answers ${record.scores.map((x) => x ?? "-").join("/")} (spread ${record.spread})` : ""}`);
    return { taskId: task.id, prompt: task.prompt, criteria: task.criteria, ...(task.kind ? { kind: task.kind } : {}), ...(task.answerKeys?.length ? { answerKeys: task.answerKeys } : {}), ...(task.wordBudget ? { wordBudget: task.wordBudget } : {}), output, serv, reppo, ...(pair ? { pair: structuredClone(pair) } : {}), ...(meta ? { meta } : {}), answerMs, ...(reply ? { reply } : {}), ...(limit ? { limit } : {}), ...(old?.shown ? { shown: old.shown } : {}), ...(record ? { repeats: record } : {}) };
  };
  // One answer goes the whole way first, so a fault in our questions or tester shows before the rest is paid for. A test
  // carrying on has its first answer already, and someone has seen why it stopped.
  const asked = agent.tasks.filter((t) => !kept?.has(t.id));
  const first = asked.find((t) => (t.kind ?? "core") === "core") ?? asked.find((t) => !TRAP_KINDS.includes(t.kind));
  const started = Object.values(u.answers).some((a) => a.saved.some((s) => s?.serv));
  if (first && !started && asked.length * runs > 1) {
    await answer(first, 1);
    const a = u.answers[first.id].saved[0]!;
    // In a redo someone has already looked at this question and asked for it again, so a low score alone doesn't stop it.
    const wrong = firstAnswerProblem(a.output, redo || testHireOn() ? null : (a.pair?.score ?? a.serv?.score ?? null));
    if (wrong) throw new RunStop("blocked", `The first answer (${first.id}) needs a look before the rest is asked: ${wrong}`, true);
    console.log(`  First answer (${first.id}) looks right. Asking the rest.`);
  }

  // Every task is waited for, even after a stop, so an answer already on its way is saved.
  const settled = await Promise.all(
    agent.tasks.map(async (task) => {
      try {
        return await oneTask(task);
      } catch (e) {
        if (!stop) {
          stop = e instanceof RunStop ? e : new RunStop("blocked", `${task.id}: the grader itself failed: ${(e as Error).message}`, true);
          console.log(`  Stopping: ${stop.message}. Everything answered so far is saved.`);
        }
        return null;
      }
    }),
  );
  if (stop) throw stop;
  const tasks = settled as TaskResult[];

  // Mostly "not found", empty or "unauthorized" replies test our setup, not the agent: no grade at all,
  // and nothing goes to Reppo (src/lib/gradeGuard.ts).
  // A trap question can rightly come back "not found", so it never counts as a blocked answer.
  const blocked = couldntCheck(tasks.filter((t) => !TRAP_KINDS.includes(t.kind)).map((t) => ({ taskId: t.taskId, output: t.output, score: earlyScore(t) })));
  if (blocked) {
    console.log(`  Couldn't check: ${blocked.reason} Nothing published, no Reppo credits spent.`);
    clearUnfinished(agent.id);
    bank("couldn't check");
    ends.set(agent.id, { state: "blocked", reason: `Couldn't check: ${blocked.reason}` });
    noteOutcome({ kind: "couldnt-check", agentId: agent.id, ...blocked });
    if (!testRun) logReview({ agentId: agent.id, action: "couldnt-check", ...issueRef(), reason: blocked.reason });
    return;
  }
  // The first half of the "done" gate, before any Reppo credit is spent (src/lib/runGate.ts).
  const problems = answerProblems(agent, tasks, { pair: pairFirst });
  if (problems.length) throw new RunStop("blocked", `The answers don't pass our checks: ${problems.join("; ")}`, true);

  const origin = redo?.run.origin ?? (process.env.GRADE_ORIGIN === "requested" || process.env.GRADE_ORIGIN === "unsolicited" ? process.env.GRADE_ORIGIN : undefined);
  const extras = { ...(tools ? { tools } : {}), ...(origin ? { origin } : {}), ...(process.env.GRADE_TRIGGER === "surveillance" ? { trigger: "surveillance" as const } : {}), ...(redo ? { redone: { reason: redo.reason, from: redo.run.date, asked: redo.ask, rejudged: redo.rejudge } } : {}) };
  // A very low or very high score from a server that works on an account waits for the maintainer before Reppo or publishing.
  const early = earlyRunScore(tasks);
  const tail = reviewTail(agent, early, process.env, runDate);
  if (tail && early !== null) {
    const reason = holdReason(agent.name, early, tail);
    console.log(`  Held for review: ${reason} Saved to data/held/${agent.id}.json; nothing sent to Reppo.`);
    saveHeld({ agentId: agent.id, ...(issue ? { issue } : {}), reason, heldAt: new Date().toISOString(), run: { ...(await buildRun(agent, tasks, runDate)), ...extras } });
    clearUnfinished(agent.id);
    bank("held");
    ends.set(agent.id, { state: "blocked", reason: `Held for the maintainer: ${reason}` });
    noteOutcome({ kind: "held", agentId: agent.id, score: early, reason });
    logReview({ agentId: agent.id, action: "held", ...issueRef(), score: early, reason });
    return;
  }
  if (pairFirst && !testRun) {
    const sent = confirmPossibleA(tasks, runDate);
    if (sent) console.log(`  Could be an A: sending ${sent} more task(s) to Reppo to confirm.`);
  }
  // Kept out of data/results until every judge has scored it.
  u.run = { ...(await buildRun(agent, tasks, runDate, "")), ...extras };
  // The plan stays until the answers are approved, in case one must be asked again.
  if (!testRun && readFirst()) {
    // The last look before Reppo can be paid: search directly for every fact a kept answer lacks.
    const lacking = u.run.tasks.filter((t) => missingFacts(t.criteria ?? "", t.output).some((f) => !u.facts?.[t.taskId]?.held.includes(f)));
    if (agent.adapter === "mcp" && process.env.GRADE_FACT_CHECK !== "0" && lacking.length) {
      const found = await probeFacts(agent, agent.tasks.filter((t) => lacking.some((l) => l.taskId === t.id))).catch((e: Error) => (console.log(`  Fact check not done: ${e.message}`), new Map<string, FactCheck>()));
      for (const [id, f] of found) (u.facts ??= {})[id] = f;
    }
    for (const t of u.run.tasks) {
      const ours = ourGaps(t.criteria ?? "", t.output, u.facts?.[t.taskId]);
      if (ours.length) console.log(`  Possibly our fault: ${t.taskId} lacks ${ours.join("; ")}, and the server gave it to a plain search. Reppo isn't paid until that is settled.`);
    }
    u.review = "waiting";
    saveUnfinished(u);
    return endForReading(agent, u.run);
  }
  saveUnfinished(u);
  if (redo) clearRedo(agent.id);
}

/** The second cheap judge on one answer (the SERV check already scored it), and what the pair makes of the two. */
async function cheapPair(prompt: string, criteria: string, output: string, serv: NonNullable<TaskResult["serv"]>, ref: string, date: string, testRun = false, mcp = false): Promise<PairCheck> {
  const b = await servCheck(prompt, criteria, output, PAIR_MODEL_B);
  // The second judge gets the same code ceiling as the SERV check (rulebook 4.1); the SERV check is already capped.
  const capped = precheckOn(date) ? capScore(b, precheck(prompt, output, { mcp })) : b;
  const p = pairVerdict({ model: PAIR_MODEL_A, score: serv.score, summary: serv.summary }, { model: PAIR_MODEL_B, score: capped.score, summary: capped.summary }, { clearFail: date.slice(0, 10) >= PAIR_CLEAR_FAIL_FROM });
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
}

/** Why no more answers are being sent to Reppo in this run. They keep their place in the queue. */
let reppoStop: RunStop | null = null;
/** Times Reppo didn't take an answer in this run, by agent and question. */
const notTaken = new Map<string, number>();

/** How many Reppo evaluations may be in flight at once. */
const MAX_IN_FLIGHT = 5;

/** The run being judged: the unpublished one, or a published grade still waiting for scores (from before rulebook 4.6). */
interface Judging {
  agent: AgentConfig;
  run: GradingRun;
  /** Null for a run already in data/results. */
  unfinished: Unfinished | null;
  save(): void;
}

function judging(agent: AgentConfig): Judging | null {
  const unfinished = loadUnfinished(agent.id);
  // Nobody has read these answers yet, so nothing is sent to Reppo or published (scripts/answers.ts).
  if (unfinished?.run && unfinished.review === "waiting") return null;
  if (unfinished?.run) return { agent, run: unfinished.run, unfinished, save: () => saveUnfinished(unfinished) };
  if (unfinished) return null;
  const report = loadReport(agent.id);
  const run = report.runs.at(-1);
  return run ? { agent, run, unfinished: null, save: () => saveReport(report) } : null;
}

const waitingAtReppo = (t: TaskResult) => t.reppo.status === "queued" || t.reppo.status === "pending";

/**
 * Moves the Reppo queue along: checks pending evaluations, then submits
 * queued answers until MAX_IN_FLIGHT are pending, and publishes each run whose
 * scores are all in. Returns how many answers are still waiting on Reppo.
 */
async function stepReppoQueue(agents: AgentConfig[]): Promise<number> {
  const all = agents.map(judging).filter((j): j is Judging => j !== null && !ends.has(j.agent.id));
  const open = all.flatMap((j) => j.run.tasks.map((t) => ({ j, t })));
  if (!reppoConfigured() && open.some((o) => waitingAtReppo(o.t))) reppoStop ??= new RunStop("blocked", "REPPO_API_KEY is not set", true);

  // Give each answer one more try at Reppo after an error.
  for (const { j, t } of open.filter((o) => o.t.reppo.status === "error" && !o.t.reppoRetried)) {
    console.log(`  ${j.agent.name} / ${t.taskId}: retrying at Reppo after an error`);
    // Out of credit was once saved as an error. That wasn't the answer's fault, so it keeps its one retry.
    if (!/out of reppo credits/i.test((t.reppo as { message: string }).message)) t.reppoRetried = true;
    t.reppo = { status: "queued" };
    j.save();
  }

  let inFlight = 0;
  for (const { j, t } of open.filter((o) => o.t.reppo.status === "pending" && reppoConfigured())) {
    t.reppo = await fetchEvaluation((t.reppo as { evalId: string }).evalId);
    if (t.reppo.status === "pending") inFlight++;
    else {
      console.log(`  ${j.agent.name} / ${t.taskId}: Reppo ${t.reppo.status === "done" ? t.reppo.score + "/100" : t.reppo.status}`);
      j.save();
    }
  }

  for (const { j, t } of open.filter((o) => o.t.reppo.status === "queued")) {
    if (inFlight >= MAX_IN_FLIGHT || reppoStop) break;
    // Judge the answer against the wording it was actually given.
    const task = taskWording(t, j.agent)!;
    const outcome = await submitEvaluation({ prompt: task.prompt, criteria: task.criteria, output: t.output });
    if (outcome.status === "busy") {
      console.log("  Reppo says it's busy; will retry.");
      break;
    }
    if (outcome.status === "refused") {
      // Not the answer's fault, so it keeps its place in the queue and its one retry.
      reppoStop = new RunStop("blocked", outcome.message, true);
      console.log(`  ${outcome.message} The remaining answers wait in the queue.`);
      break;
    }
    if (outcome.status === "again") {
      const key = `${j.agent.id}/${t.taskId}`;
      notTaken.set(key, (notTaken.get(key) ?? 0) + 1);
      console.log(`  ${j.agent.name} / ${t.taskId}: ${outcome.message}; will retry.`);
      if (notTaken.get(key)! >= TRIES) reppoStop = new RunStop("exhausted", `${outcome.message} (tried ${TRIES} times)`, true);
      break;
    }
    if (outcome.status === "pending") {
      inFlight++;
      bankSpend(j.agent.id, j.run.date, { reppoScores: 1 });
    }
    t.reppo = outcome;
    console.log(`  Sent ${j.agent.name} / ${t.taskId} to Reppo: ${outcome.status}${outcome.status === "error" ? ` (${outcome.message})` : ""}`);
    j.save();
  }

  // Only runs with something new to finish: a published final grade is left alone.
  for (const j of all) if ((j.unfinished || j.run.provisional) && !isProvisional(j.run.tasks)) await finish(j);
  return open.filter((o) => waitingAtReppo(o.t)).length;
}

/** Every score is in: settles splits, writes the summary, and publishes only if the run passes the "done" gate. */
async function finish(j: Judging): Promise<void> {
  paying = { agentId: j.agent.id, date: j.run.date };
  try {
    for (const t of j.run.tasks) {
      if (await attempt(`${t.taskId}, third judge`, () => settleSplit(t, j.agent))) {
        console.log(`  ${j.agent.name} / ${t.taskId}: judges were ${disagreement(t)?.gap} points apart; the third judge gave ${t.tiebreak!.score}, siding with ${t.tiebreak!.sidedWith}`);
        j.save();
      }
    }
    const summary = await attempt("The written summary", () => writeSummary(j.agent, j.run.tasks));
    const rebuilt = { ...j.run, ...(await buildRun(j.agent, j.run.tasks, j.run.date, summary)) };
    if (!gradeRun(j.run.tasks, j.run.date).aWithheld) delete rebuilt.aWithheld;
    const problems = publishProblems(rebuilt);
    if (problems.length) throw new RunStop("blocked", `Not published: ${problems.join("; ")}`, true);
    publish(j, rebuilt);
    end(j.agent, "accepted", `${rebuilt.grade} ${rebuilt.score}`);
  } catch (e) {
    const s = e instanceof RunStop ? e : new RunStop("blocked", `The grader itself failed: ${(e as Error).message}`, true);
    end(j.agent, s.state, s.message, s.ours);
  }
}

/** Puts an accepted run in data/results: added as the newest, or in the place of the run it corrects. */
function publish(j: Judging, run: GradingRun): void {
  const report = loadReport(j.agent.id);
  const at = report.runs.findIndex((r) => r.date === (j.unfinished ? j.unfinished.replaces : run.date));
  if (at >= 0) report.runs[at] = run;
  else report.runs.push(run);
  saveReport(report);
  clearUnfinished(j.agent.id);
}

async function buildRun(agent: AgentConfig, tasks: TaskResult[], date = new Date().toISOString(), summary?: string): Promise<GradingRun> {
  const { score, grade, aWithheld, pointsOff } = gradeRun(tasks, date);
  return {
    date,
    tasks,
    score,
    grade,
    ...(pointsOff ? { pointsOff } : {}),
    ...(aWithheld ? { aWithheld } : {}),
    provisional: isProvisional(tasks),
    summary: summary ?? (await writeSummary(agent, tasks)),
    // Which rules and judges made this grade, so it can be compared with others (src/lib/rulebook.ts).
    rulebook: rulebookOf(tasks, date),
    judges: currentJudges(),
    ...(consistencyOf(tasks) ? { consistency: consistencyOf(tasks) } : {}),
  };
}

async function writeSummary(agent: AgentConfig, tasks: TaskResult[]): Promise<string> {
  if (!servConfigured()) return "";
  const notes = tasks
    .map((t) => {
      const critiques = t.reppo.status === "done" ? t.reppo.critiques.join("; ") : "none yet";
      return `Task ${t.taskId}${typeof t.serv?.score === "number" ? ` (${t.serv.score} of 100)` : ""}: automatic check: ${t.serv?.summary ?? "n/a"}. Human critiques: ${critiques}.`;
    })
    .join("\n");
  // A server that had seven of eight right was told its weakness was "raw tool output" (1 Jan 2027).
  const server = tasks.some((t) => isToolOutput(t.output));
  return servChat(
    "You write short, plain-English report cards for AI agents. Two to three sentences: one strength, the biggest weakness, and what would most improve the grade. Use only what the notes say, and name no weakness when every task scored 90 or more." +
      (server ? " This is a tool server: raw tool output is the right form of answer, so never call its form, length, layout or missing citations a weakness. Judge only whether it returned what was asked for." : ""),
    `Agent: ${agent.name}\n${notes}`,
  );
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
  const resuming = args.includes("--resume");
  const only = args.filter((a) => !a.startsWith("--"));
  // Only agents with a plan can be redone, so this never starts a full test.
  if (redoing) {
    const planned = listRedo().filter((id) => !only.length || only.includes(id));
    if (!planned.length) return console.log("Nothing to redo: no plan in data/redo/.");
    // Each plan costs money, so with several waiting the ones to run are named.
    if (!only.length && planned.length > 1) {
      console.error(`Nothing was run. Several plans are waiting, so name the ones to run: ${planned.join(" ")}`);
      process.exitCode = 1;
      return;
    }
    only.splice(0, only.length, ...planned);
  }
  // Only tests already started can be carried on, so this never starts a new one either.
  if (resuming) {
    const started = listUnfinished().filter((id) => !only.length || only.includes(id));
    if (!started.length) return console.log("Nothing to carry on: no unfinished test in data/unfinished/.");
    only.splice(0, only.length, ...started);
  }
  const agents = loadAgents().filter((a) => only.length === 0 || only.includes(a.id));
  if (rebuild) {
    for (const agent of agents) {
      const report = loadReport(agent.id);
      const run = report.runs.at(-1);
      if (!run) continue;
      const after = { ...run, ...(await buildRun(agent, run.tasks, run.date)) };
      if (!gradeRun(run.tasks, run.date).aWithheld) delete after.aWithheld;
      report.runs[report.runs.length - 1] = after;
      saveReport(report);
      console.log(`${agent.name}: ${after.grade ?? "no grade"} ${after.score ?? ""}${after.provisional ? " (provisional)" : ""}`);
    }
    return;
  }
  if (!refresh && !watch) {
    for (const agent of agents) {
      const u = resuming || redoing ? loadUnfinished(agent.id) : null;
      if (u?.run && u.review === "waiting") {
        endForReading(agent, u.run);
        continue;
      }
      if (resuming && u?.run) {
        // Every answer is in. Carrying on by hand gives a failed Reppo score a fresh try.
        for (const t of u.run.tasks) if (t.reppo.status === "error") (t.reppo = { status: "queued" }), delete t.reppoRetried;
        saveUnfinished(u);
        continue;
      }
      await gradeAgent(agent, redoing || u?.replaces ? loadRedo(agent.id) : null, resuming);
      const e = ends.get(agent.id);
      // Our own account or service failed, so the next agent would fail the same way. A test waiting to be read is not a
      // failure, though its reason names Reppo too: on 30 Dec 2026 that kept two servers from being asked.
      if (e && /SERV|Reppo/.test(e.reason) && e.state !== "accepted" && loadUnfinished(agent.id)?.review !== "waiting" && agents.length > 1) {
        for (const other of agents) if (!ends.has(other.id) && !loadUnfinished(other.id)?.run) end(other, e.state, `Not started: ${e.reason}`, true);
        break;
      }
    }
  }
  paying = null;
  // With agent ids given, only those agents' answers move through Reppo, so a run never spends credits on
  // anything else. With no ids, the queue covers every agent.
  const allAgents = only.length ? agents : loadAgents();
  let waiting = await stepReppoQueue(allAgents);
  console.log(`${waiting} answer(s) still waiting on Reppo.`);
  if (refresh) return;
  // Give up on Reppo after this long with no new score; the answers keep their place for finish-grades.yml.
  const patience = (Number(process.env.GRADE_REPPO_MINUTES) || 20) * 60_000;
  const inFlight = () => allAgents.flatMap((a) => judging(a)?.run.tasks ?? []).filter((t) => t.reppo.status === "pending").length;
  let moved = Date.now();
  while (waiting > 0 && !(reppoStop && inFlight() === 0)) {
    try {
      checkTime();
      if (Date.now() - moved > patience) throw new RunStop("exhausted", `Reppo gave no new score for ${Math.round(patience / 60_000)} minutes`, true);
    } catch (e) {
      reppoStop = e as RunStop;
      break;
    }
    await new Promise((r) => setTimeout(r, Number(process.env.GRADE_STEP_MS) || 20_000));
    const now = await stepReppoQueue(allAgents);
    if (now < waiting) moved = Date.now();
    waiting = now;
    console.log(`${new Date().toISOString()}: ${waiting} answer(s) still waiting on Reppo.`);
  }
  paying = null;
  // Whatever isn't published by now says exactly why.
  for (const agent of allAgents) {
    const j = ends.has(agent.id) ? null : judging(agent);
    if (!j || (!j.unfinished && !j.run.provisional)) continue;
    const open = j.run.tasks.filter((t) => t.reppo.status !== "done" && t.reppo.status !== "skipped");
    const failed = open.filter((t) => t.reppo.status === "error").map((t) => `${t.taskId} (${(t.reppo as { message: string }).message})`);
    if (failed.length) end(agent, "exhausted", `Reppo failed twice on ${failed.join(", ")}`, true);
    else end(agent, reppoStop?.state ?? "exhausted", `${reppoStop?.message ?? "Reppo hasn't finished"} ${open.length} judge score(s) still missing.`, true);
  }
}

/** Prints how each agent's run ended, on the workflow page too, and says it with the exit code: 3 when any isn't accepted. */
function report(): void {
  if (!ends.size) return;
  const names = new Map(loadAgents().map((a) => [a.id, a.name]));
  const lines = [...ends].map(([id, e]) => endLine(names.get(id) ?? id, e.state, e.reason));
  console.log(`\n${lines.join("\n")}`);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.map((l) => `- ${l}\n`).join(""));
  if ([...ends.values()].some((e) => e.state !== "accepted")) process.exitCode = 3;
}

main()
  .then(async () => {
    report();
    // An ACP connection keeps an event stream open; close it so the run ends.
    if (loadAgents().some((a) => a.adapter === "virtuals-acp")) await (await import("../src/lib/acp")).closeAcp();
  })
  .catch((e) => {
    console.error(e);
    // Setting an agent up can fail before any task runs (such as an OpenServ workflow call); say so in the reply too.
    noteFailure("setup", (e as Error)?.message ?? String(e));
    process.exit(1);
  });
