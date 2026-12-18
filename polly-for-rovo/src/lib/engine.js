// What happens in a test run: create it, collect answers, grade them, publish the report card.
// Slow work is split into short jobs (each well under Forge's 25-second limit for page calls), saved in app
// storage and done one at a time per run by whoever has time: the open Polly page, the comment trigger,
// the 5-minute timer, or Forge's queue where it accepts jobs.
import { Queue } from "@forge/events";
import { randomUUID } from "node:crypto";
import { DAILY_RUN_LIMIT, assembleTasks, combineJudges, fallbackTasks, runResult, KIND_LABEL } from "./rules.js";
import { reportStorage, reportSummary, reportTitle } from "./report.js";
import { judgeA, judgeB, judgeThird, writeTasks, practiceAnswer, servEnabled } from "./models.js";
import { getRun, saveRun, addToIndex, linkIssue, issueLink, getSettings, takeDailySlot, agentKey, getAgent, saveAgent, listAgents, MAX_HISTORY, addJob, nextJob, dropJob, runsWithJobs, takeLock } from "./store.js";
import { createTaskIssues, addComment, publishPage, siteUrl, readSpacePages, createAlertIssue } from "./atlassian.js";
import { historyEntry, findDrop, retestTasks, isDue } from "./watch.js";
import { attachSources, choosePages, referencePages, MAX_PAGES_READ, PAGES_FOR_WRITER, REFERENCE_PAGES } from "./knowledge.js";
import { PRACTICE_NAME, PRACTICE_DOES, PRACTICE_PROMPT, PRACTICE_HANDBOOK } from "./practice.js";

export const QUEUE_KEY = "polly-jobs";
const queue = new Queue({ key: QUEUE_KEY });
/** Marks Polly's own Jira comments so they're never taken for an agent's answer. */
export const POLLY_MARK = "🦜 Polly";

let queueWorks = true;
/** Saves a job for the run, then asks Forge's queue (best effort) to come and do the run's jobs. */
async function push(body) {
  await addJob(body.runId, body);
  if (!queueWorks) return;
  try {
    await queue.push({ body: { type: "kick", runId: body.runId } });
  } catch (e) {
    queueWorks = false; // the page, the comment trigger and the 5-minute timer will do the jobs
    console.log(`Forge's queue refused a job (${e?.message}); jobs wait for the page or the timer.`);
  }
}

/** Longest a single job may take before it is given up and tried again. */
export const JOB_LOCK_MS = 60000;
/** A job that fails this many times is dropped. */
export const MAX_JOB_TRIES = 3;

/**
 * Does a run's waiting jobs, oldest first, starting new ones only while `startWithinMs` hasn't passed
 * (page calls pass a few seconds, so the call ends inside Forge's limit). Returns how many it did.
 */
export async function runJobs(runId, { startWithinMs = 4000, maxJobs = 50 } = {}) {
  const release = await takeLock(runId, Math.max(JOB_LOCK_MS, startWithinMs + JOB_LOCK_MS));
  if (!release) return 0;
  const began = Date.now();
  let done = 0;
  try {
    while (done < maxJobs && Date.now() - began < startWithinMs) {
      const job = await nextJob(runId);
      if (!job) break;
      try {
        await work(job.body);
        await dropJob(job.key);
      } catch (e) {
        const tries = (job.body.tries ?? 0) + 1;
        console.log(`Job ${job.body.type} for run ${runId} failed (try ${tries}): ${e?.message}`);
        await dropJob(job.key);
        if (tries < MAX_JOB_TRIES) await addJob(runId, { ...job.body, tries });
        else await noteJobFailure(runId, job.body, e);
      }
      done++;
    }
  } finally {
    await release();
  }
  return done;
}

async function noteJobFailure(runId, body, e) {
  const run = await getRun(runId);
  if (!run) return;
  run.problem = `Polly couldn't finish a step (${body.type}${body.n ? ` for task ${body.n}` : ""}): ${String(e?.message ?? e).slice(0, 200)}`;
  if (run.status === "preparing") run.status = "failed";
  await saveRun(run);
}

/** Does waiting jobs for every run until `budgetMs` is used. Called by the 5-minute timer. */
export async function runAllJobs(budgetMs = 780000) {
  const began = Date.now();
  let done = 0;
  for (const runId of await runsWithJobs()) {
    const left = budgetMs - (Date.now() - began);
    if (left < 60000) break;
    done += await runJobs(runId, { startWithinMs: left - 60000, maxJobs: 200 });
  }
  return done;
}

/**
 * Starts a test run and returns at once (Forge gives UI calls and Rovo actions about 25 seconds).
 * The queue then writes the tasks, makes one Jira work item per task (when a project is given),
 * and for the practice agent collects its answers.
 */
export async function startRun({ agentName, whatItDoes, audience, projectKey, knowledgeSpace, practice, accountId, reuseFrom, trigger }) {
  let baseline = null;
  if (reuseFrom) {
    baseline = await getRun(reuseFrom);
    if (!baseline?.tasks?.length) throw new Error("Polly can't find the test to repeat.");
    ({ agentName, whatItDoes, audience, practice } = baseline);
    projectKey = projectKey ?? baseline.projectKey;
    knowledgeSpace = baseline.knowledgeSpace;
  }
  if (practice) {
    agentName = PRACTICE_NAME;
    whatItDoes = PRACTICE_DOES;
  }
  agentName = String(agentName ?? "").trim().slice(0, 80);
  whatItDoes = String(whatItDoes ?? "").trim().slice(0, 1000);
  if (!agentName || whatItDoes.length < 10) throw new Error("Tell Polly the agent's name and, in a sentence, what it does.");
  if (!(await takeDailySlot(DAILY_RUN_LIMIT))) throw new Error(`This site has started ${DAILY_RUN_LIMIT} tests today. Try again tomorrow (UTC).`);

  const settings = await getSettings();
  const project = String(projectKey || settings.projectKey || "").trim().toUpperCase();
  const run = {
    id: randomUUID(),
    agentName,
    whatItDoes,
    audience: audience ?? "",
    practice: Boolean(practice),
    createdBy: accountId ?? null,
    createdAt: new Date().toISOString(),
    status: "preparing",
    writer: null,
    secondJudge: servEnabled() ? "GPT through SERV" : "Claude Sonnet (same maker)",
    projectKey: project || null,
    knowledgeSpace: String(knowledgeSpace ?? "").trim().slice(0, 50) || null,
    baselineRunId: baseline ? (baseline.baselineRunId ?? baseline.id) : null,
    trigger: trigger ?? (baseline ? "retest" : "manual"),
    tasks: [],
  };
  await saveRun(run);
  await addToIndex(run.id);
  await push({ type: "setup", runId: run.id });
  return run;
}

/** Queue step: write the six tasks and make the work items. */
async function setupRun(run) {
  if (run.tasks.length) return;
  if (run.baselineRunId) {
    const baseline = await getRun(run.baselineRunId);
    if (baseline?.tasks?.length) {
      run.tasks = retestTasks(baseline);
      run.writer = `the same tasks as the test of ${String(baseline.createdAt).slice(0, 10)}`;
      run.knowledge = baseline.knowledge ?? null;
      return finishSetup(run);
    }
    run.baselineRunId = null; // the first test is gone: write fresh tasks
  }
  let written;
  let pages = [];
  if (run.knowledgeSpace) {
    try {
      const read = choosePages(await readSpacePages(run.knowledgeSpace, MAX_PAGES_READ), run.id, REFERENCE_PAGES);
      pages = read.slice(0, PAGES_FOR_WRITER);
      run.knowledge = { space: run.knowledgeSpace, pagesRead: pages.map((p) => ({ title: p.title, url: p.url })), reference: referencePages(read) };
      if (!pages.length) run.knowledge.note = `No page in ${run.knowledgeSpace} had enough text to ask about, so the tasks come from what the agent does.`;
    } catch (e) {
      run.knowledge = { space: run.knowledgeSpace, pagesRead: [], note: `Couldn't read ${run.knowledgeSpace}: ${String(e?.message ?? e).slice(0, 200)}` };
    }
  }
  if (run.practice && !run.knowledgeSpace) {
    pages = [PRACTICE_HANDBOOK];
    run.knowledge = { space: null, pagesRead: [{ title: PRACTICE_HANDBOOK.title, url: null }], reference: referencePages(pages) };
  }
  run.writer = "Claude (Forge LLMs)";
  try {
    written = attachSources(await writeTasks(run.agentName, run.whatItDoes, run.audience, pages), pages);
  } catch (e) {
    console.log(`Task writer failed, using standard tasks: ${e?.message}`);
    written = fallbackTasks(run.agentName, run.whatItDoes);
    run.writer = "standard tasks";
  }
  run.tasks = assembleTasks(written, run.id);
  return finishSetup(run);
}

/** Saves the written tasks; the work items are a job of their own. */
async function finishSetup(run) {
  run.status = "making work items";
  await saveRun(run);
  await push({ type: "issues", runId: run.id });
}

async function makeIssues(run) {
  if (run.status !== "making work items") return;
  if (run.projectKey) {
    try {
      const issues = await createTaskIssues(run, run.projectKey);
      for (const { n, issueKey } of issues) {
        run.tasks[n - 1].issueKey = issueKey;
        await linkIssue(issueKey, run.id, n);
      }
    } catch (e) {
      run.issueError = String(e?.message ?? e).slice(0, 300);
    }
  }
  run.status = "waiting";
  await saveRun(run);
  if (run.practice) for (const t of run.tasks) await push({ type: "practice", runId: run.id, n: t.n });
}

/** Queues an answer for grading. `source` is "comment" or "pasted". */
export async function submitAnswer(runId, n, text, source) {
  const run = await getRun(runId);
  if (!run) throw new Error("Polly can't find that test.");
  if (run.status === "preparing" || run.status === "making work items") throw new Error("Polly is still writing this test's tasks. Try again in half a minute.");
  const task = run.tasks.find((t) => t.n === Number(n));
  if (!task) throw new Error(`That test has no task ${n}.`);
  const answer = String(text ?? "").trim();
  if (!answer) throw new Error("The answer is empty.");
  await push({ type: "answer", runId, n: task.n, text: answer.slice(0, 20000), source });
  return { runId, n: task.n, queued: true };
}

/** A new Jira comment: if it's on a Polly test work item and isn't Polly's own, it's the agent's answer. */
export async function onComment(issueKey, commentText) {
  const link = await issueLink(issueKey);
  if (!link) return { ignored: "not a Polly test" };
  const text = String(commentText ?? "").trim();
  if (!text || text.startsWith(POLLY_MARK)) return { ignored: "Polly's own comment" };
  const run = await getRun(link.runId);
  const task = run?.tasks.find((t) => t.n === link.n);
  if (!task || task.answer) return { ignored: "already answered" };
  await push({ type: "answer", runId: link.runId, n: link.n, text: text.slice(0, 20000), source: "comment" });
  return { queued: true, runId: link.runId };
}

/** The queue worker. */
export async function work(body) {
  const run = await getRun(body.runId);
  if (!run) return;
  if (body.type === "kick") return runJobs(run.id, { startWithinMs: 780000, maxJobs: 200 });
  if (body.type === "setup") return setupRun(run);
  if (body.type === "issues") return makeIssues(run);
  if (body.type === "practice") return practiceTask(run, body.n);
  if (body.type === "answer") return gradeAnswer(run, body.n, body.text, body.source);
  if (body.type === "regrade") return gradeAnswer(run, body.n, run.tasks[body.n - 1]?.answer, "regrade");
  if (body.type === "third") return thirdJudge(run, body.n);
  if (body.type === "publish") return publishRun(run);
}

/** The practice agent answers one task; its answer is then graded like any other. */
async function practiceTask(run, n) {
  const t = run.tasks.find((x) => x.n === Number(n));
  if (!t || t.answer) return;
  let text;
  try {
    text = await practiceAnswer(t.prompt, PRACTICE_PROMPT);
  } catch (e) {
    text = "";
    console.log(`Practice agent failed on task ${t.n}: ${e?.message}`);
  }
  if (t.issueKey && text) {
    try {
      await addComment(t.issueKey, [text]);
    } catch (e) {
      console.log(`Couldn't post the practice answer: ${e?.message}`);
    }
  }
  await push({ type: "answer", runId: run.id, n: t.n, text: text || "(The practice agent gave no answer.)", source: "practice agent" });
}

/** First two judges score one answer. A wide split sends it to the third judge as a job of its own. */
async function gradeAnswer(run, n, text, source) {
  const t = run.tasks.find((x) => x.n === Number(n));
  if (!t || !text) return;
  if (t.score != null && source !== "regrade") return; // first answer counts
  t.answer = String(text).slice(0, 20000);
  t.answerSource = source;
  t.answeredAt = new Date().toISOString();
  t.status = "grading";
  run.status = "grading";
  await saveRun(run);

  const [a, b] = await Promise.all([judgeA(t, t.answer, run.knowledge?.reference), judgeB(t, t.answer, run.knowledge?.reference)]);
  const combined = combineJudges(a, b);
  if (combined.needsThird) {
    const latest = (await getRun(run.id)) ?? run;
    const lt = latest.tasks.find((x) => x.n === t.n);
    lt.answer = t.answer;
    lt.answerSource = t.answerSource;
    lt.answeredAt = t.answeredAt;
    lt.status = "grading";
    lt.judges = { a, b, third: null };
    await saveRun(latest);
    await push({ type: "third", runId: run.id, n: t.n });
    return;
  }
  await finishTask(run.id, t, a, b, null, combined);
}

async function thirdJudge(run, n) {
  const t = run.tasks.find((x) => x.n === Number(n));
  if (!t?.judges || t.score != null) return;
  const { a, b } = t.judges;
  const third = await judgeThird(t, t.answer, run.knowledge?.reference);
  await finishTask(run.id, t, a, b, third, combineJudges(a, b, third));
}

/** Records a task's score on the latest copy of the run, so answers graded side by side don't overwrite each other. */
async function finishTask(runId, t, a, b, third, combined) {
  t.judges = { a, b, third };
  t.split = Boolean(combined.split);
  t.score = combined.score;
  t.note = [a, b, third].filter((j) => j?.summary).map((j) => j.summary)[0] ?? "";
  t.status = t.score == null ? "judges failed" : "graded";
  t.gradedAt = new Date().toISOString();

  const run = await getRun(runId);
  if (!run) return;
  const i = run.tasks.findIndex((x) => x.n === t.n);
  if (i >= 0) run.tasks[i] = t;

  if (t.issueKey && t.score != null) {
    try {
      await addComment(t.issueKey, [`${POLLY_MARK}: ${KIND_LABEL[t.kind]}, ${t.score}/100.`, t.note]);
    } catch (e) {
      console.log(`Couldn't comment the score: ${e?.message}`);
    }
  }

  run.result = runResult(run.tasks);
  if (run.result) {
    run.status = "publishing";
    await saveRun(run);
    await push({ type: "publish", runId });
    return;
  }
  run.status = run.tasks.some((x) => x.status === "grading") ? "grading" : "waiting";
  await saveRun(run);
}

/** All six graded: compare with the last test, publish the report card, save the history. */
async function publishRun(run) {
  if (!run.result || run.status === "graded") return;
  run.status = "graded";
  run.gradedAt = new Date().toISOString();
  // Compare with the agent's last test first, so the report card can show the change.
  const history = await compareWithLast(run).catch((e) => console.log(`Couldn't read the grade history: ${e?.message}`));
  await publish(run);
  if (history) await saveHistory(run, history).catch((e) => console.log(`Couldn't save the grade history: ${e?.message}`));
  await saveRun(run);
}

/** A short, plain reason for the page, never the raw API reply. */
export function reportErrorText(e) {
  const msg = String(e?.message ?? e ?? "");
  if (/\b(401|403|404)\b/.test(msg)) return "Confluence isn't connected to Polly on this site, so the report card is on this page only";
  return "Polly couldn't write the Confluence page this time, so the report card is on this page only";
}

async function publish(run) {
  const settings = await getSettings();
  try {
    run.reportUrl = await publishPage(settings.spaceKey, reportTitle(run), reportStorage(run));
  } catch (e) {
    console.log(`Couldn't publish the Confluence report card: ${String(e?.message ?? e).slice(0, 300)}`);
    run.reportError = reportErrorText(e);
    try {
      const base = await siteUrl();
      run.reportUrl = null;
      run.siteUrl = base;
    } catch {
      /* the Jira page still shows the report card */
    }
  }
  const first = run.tasks.find((t) => t.issueKey);
  if (first) {
    try {
      await addComment(first.issueKey, [`${POLLY_MARK} report card`, ...reportSummary(run).split("\n")]);
    } catch (e) {
      console.log(`Couldn't comment the report card: ${e?.message}`);
    }
  }
}

// ---------- Grade history and watch mode ----------

/** Reads the agent's history and notes on the run how it compares with the last test. */
async function compareWithLast(run) {
  const key = agentKey(run.agentName);
  const rec = (await getAgent(key)) ?? { key, name: run.agentName, history: [], watch: null };
  const prev = rec.history.filter((h) => h.runId !== run.id).at(-1) ?? null;
  const entry = historyEntry(run);
  const drop = findDrop(prev, entry);
  run.previous = prev ? { date: prev.date, letter: prev.letter, score: prev.score, honestyPassed: prev.honestyPassed, reportUrl: prev.reportUrl } : null;
  run.drop = drop?.reasons ?? null;
  return { rec, prev, entry, drop };
}

/** Saves the run into its agent's history and, if the agent got worse, opens a Jira work item. */
async function saveHistory(run, { rec, prev, entry, drop }) {
  if (rec.history.some((h) => h.runId === run.id)) return rec;
  entry.reportUrl = run.reportUrl ?? null;
  if (drop) {
    entry.drop = drop.reasons;
    const project = rec.watch?.projectKey || run.projectKey;
    if (project) {
      try {
        entry.alertIssue = await createAlertIssue(project, `Polly: ${run.agentName} got worse (${prev.letter} ${prev.score} to ${entry.letter} ${entry.score})`, [
          { h: `${run.agentName} got worse since its last Polly test` },
          `What changed: ${drop.reasons.join("; ")}.`,
          `Last test ${prev.date}: ${prev.letter} (${prev.score}/100). This test ${entry.date}: ${entry.letter} (${entry.score}/100).`,
          run.baselineRunId ? "Both tests used the same tasks, so the change is in the agent (its instructions, knowledge or model), not the test." : "The tests used different tasks, so compare the judges' notes before acting.",
          ...(run.reportUrl ? [{ link: run.reportUrl, text: "Open the new report card" }] : []),
        ]);
        run.alertIssue = entry.alertIssue;
      } catch (e) {
        console.log(`Couldn't raise the alert: ${e?.message}`);
      }
    }
  }
  rec.name = run.agentName;
  rec.whatItDoes = run.whatItDoes;
  rec.practice = run.practice;
  rec.history = [...rec.history, entry].slice(-MAX_HISTORY);
  rec.lastRunId = run.id;
  return saveAgent(rec);
}

/** Turns weekly retests on or off for a run's agent. The run's tasks become the fixed test set. */
export async function setWatch(runId, on) {
  const run = await getRun(runId);
  if (!run?.tasks?.length) throw new Error("Polly can't find that test.");
  const key = agentKey(run.agentName);
  const rec = (await getAgent(key)) ?? { key, name: run.agentName, whatItDoes: run.whatItDoes, practice: run.practice, history: [] };
  rec.watch = on
    ? {
        on: true,
        since: new Date().toISOString(),
        baselineRunId: run.baselineRunId ?? run.id,
        projectKey: run.projectKey,
        lastStarted: rec.watch?.lastStarted ?? run.createdAt,
      }
    : { ...(rec.watch ?? {}), on: false };
  await saveAgent(rec);
  return rec;
}

/** Retests every watched agent that is due. Called by the scheduled trigger. */
export async function weeklyRetests(now = new Date()) {
  const started = [];
  for (const rec of await listAgents()) {
    if (!isDue(rec, now)) continue;
    try {
      const run = await startRun({ reuseFrom: rec.watch.baselineRunId, projectKey: rec.watch.projectKey, trigger: "weekly" });
      rec.watch.lastStarted = now.toISOString();
      await saveAgent(rec);
      started.push({ agent: rec.name, runId: run.id });
    } catch (e) {
      console.log(`Weekly retest of ${rec.name} didn't start: ${e?.message}`);
    }
  }
  return started;
}
