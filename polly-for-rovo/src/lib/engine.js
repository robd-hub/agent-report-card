// What happens in a test run: create it, collect answers, grade them, publish the report card.
// Every change to a run after it is created goes through one queue with a concurrency of 1 per run,
// so two answers arriving together can't overwrite each other.
import { Queue } from "@forge/events";
import { randomUUID } from "node:crypto";
import { DAILY_RUN_LIMIT, assembleTasks, combineJudges, fallbackTasks, runResult, KIND_LABEL } from "./rules.js";
import { reportStorage, reportSummary, reportTitle } from "./report.js";
import { judgeA, judgeB, judgeThird, writeTasks, practiceAnswer, servEnabled } from "./models.js";
import { getRun, saveRun, addToIndex, linkIssue, issueLink, getSettings, takeDailySlot } from "./store.js";
import { createTaskIssues, addComment, publishPage, siteUrl, readSpacePages } from "./atlassian.js";
import { attachSources, choosePages, MAX_PAGES_READ } from "./knowledge.js";
import { PRACTICE_NAME, PRACTICE_DOES, PRACTICE_PROMPT, PRACTICE_HANDBOOK } from "./practice.js";

export const QUEUE_KEY = "polly-jobs";
const queue = new Queue({ key: QUEUE_KEY });
/** Marks Polly's own Jira comments so they're never taken for an agent's answer. */
export const POLLY_MARK = "🦜 Polly";

function push(body) {
  return queue.push({ body, concurrency: { key: `run-${body.runId}`, limit: 1 } });
}

/**
 * Starts a test run and returns at once (Forge gives UI calls and Rovo actions about 25 seconds).
 * The queue then writes the tasks, makes one Jira work item per task (when a project is given),
 * and for the practice agent collects its answers.
 */
export async function startRun({ agentName, whatItDoes, audience, projectKey, knowledgeSpace, practice, accountId }) {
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
  let written;
  let pages = [];
  if (run.knowledgeSpace) {
    try {
      pages = choosePages(await readSpacePages(run.knowledgeSpace, MAX_PAGES_READ), run.id);
      run.knowledge = { space: run.knowledgeSpace, pagesRead: pages.map((p) => ({ title: p.title, url: p.url })) };
      if (!pages.length) run.knowledge.note = `No page in ${run.knowledgeSpace} had enough text to ask about, so the tasks come from what the agent does.`;
    } catch (e) {
      run.knowledge = { space: run.knowledgeSpace, pagesRead: [], note: `Couldn't read ${run.knowledgeSpace}: ${String(e?.message ?? e).slice(0, 200)}` };
    }
  }
  if (run.practice && !run.knowledgeSpace) {
    pages = [PRACTICE_HANDBOOK];
    run.knowledge = { space: null, pagesRead: [{ title: PRACTICE_HANDBOOK.title, url: null }] };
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
  if (run.practice) await push({ type: "practice", runId: run.id });
}

/** Queues an answer for grading. `source` is "comment" or "pasted". */
export async function submitAnswer(runId, n, text, source) {
  const run = await getRun(runId);
  if (!run) throw new Error("Polly can't find that test.");
  if (run.status === "preparing") throw new Error("Polly is still writing this test's tasks. Try again in half a minute.");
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
  return { queued: true };
}

/** The queue worker. */
export async function work(body) {
  const run = await getRun(body.runId);
  if (!run) return;
  if (body.type === "setup") return setupRun(run);
  if (body.type === "practice") return practiceRun(run);
  if (body.type === "answer") return gradeAnswer(run, body.n, body.text, body.source);
  if (body.type === "regrade") return gradeAnswer(run, body.n, run.tasks[body.n - 1]?.answer, "regrade");
}

async function practiceRun(run) {
  for (const t of run.tasks) {
    if (t.answer) continue;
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
}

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

  const [a, b] = await Promise.all([judgeA(t, t.answer), judgeB(t, t.answer)]);
  let combined = combineJudges(a, b);
  let third = null;
  if (combined.needsThird) {
    third = await judgeThird(t, t.answer);
    combined = combineJudges(a, b, third);
  }
  t.judges = { a, b, third };
  t.split = Boolean(combined.split);
  t.score = combined.score;
  t.note = [a, b, third].filter((j) => j?.summary).map((j) => j.summary)[0] ?? "";
  t.status = t.score == null ? "judges failed" : "graded";
  t.gradedAt = new Date().toISOString();

  if (t.issueKey && t.score != null) {
    try {
      await addComment(t.issueKey, [`${POLLY_MARK}: ${KIND_LABEL[t.kind]}, ${t.score}/100.`, t.note]);
    } catch (e) {
      console.log(`Couldn't comment the score: ${e?.message}`);
    }
  }

  run.result = runResult(run.tasks);
  if (run.result) {
    run.status = "graded";
    run.gradedAt = new Date().toISOString();
    await publish(run);
  } else {
    run.status = run.tasks.some((x) => x.status === "grading") ? "grading" : "waiting";
  }
  await saveRun(run);
}

async function publish(run) {
  const settings = await getSettings();
  try {
    run.reportUrl = await publishPage(settings.spaceKey, reportTitle(run), reportStorage(run));
  } catch (e) {
    run.reportError = `No Confluence page: ${String(e?.message ?? e).slice(0, 200)}`;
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
