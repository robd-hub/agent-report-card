// Entry points named in manifest.yml.
import ResolverModule from "@forge/resolver";
// @forge/resolver is CommonJS: depending on the bundler, the default import is the class or the whole module.
const Resolver = ResolverModule.default ?? ResolverModule;
import { startRun, submitAnswer, onComment, work, setWatch, weeklyRetests, runJobs, runAllJobs } from "./lib/engine.js";
import { getRun, listRuns, getSettings, saveSettings, issueLink, listAgents, getAgent, agentKey } from "./lib/store.js";
import { trend } from "./lib/watch.js";
import { getComment, listProjects, listSpaces } from "./lib/atlassian.js";
import { adfToText } from "./lib/adf.js";
import { reportSummary } from "./lib/report.js";
import { KIND_LABEL, combineJudges } from "./lib/rules.js";
import { judgeA, judgeB, judgeThird, servEnabled } from "./lib/models.js";
import { PRACTICE_NAME } from "./lib/practice.js";

/** The check-answer action calls the third judge only if the first two answered within this time. */
export const THIRD_JUDGE_BEFORE_MS = 12000;
/** A page call only starts a new job within this time, so it ends inside Forge's 25-second limit. */
export const ADVANCE_START_WITHIN_MS = 5000;
const errorText = (e) => String(e?.message ?? e).slice(0, 300);

/** What the UI and Rovo see of a run: no hidden criteria for tasks still waiting for an answer. */
function publicRun(run, { withCriteria = true } = {}) {
  if (!run) return null;
  return {
    ...run,
    tasks: run.tasks.map((t) => ({
      ...t,
      label: KIND_LABEL[t.kind],
      criteria: withCriteria || t.score != null ? t.criteria : undefined,
      // The page excerpt is the answer key: keep it out of anything an agent could read.
      source: t.source ? { title: t.source.title, url: t.source.url } : undefined,
    })),
  };
}

// ---------- UI (Jira global page and work item panel) ----------
const ui = new Resolver();
/** Resolves to `fallback` if `promise` takes longer than `ms` (the UI call has about 25 seconds in all). */
function within(ms, promise, fallback, what) {
  return Promise.race([
    promise.catch((e) => {
      console.log(`Couldn't ${what}: ${errorText(e)}`);
      return fallback;
    }),
    new Promise((resolve) => setTimeout(() => {
      console.log(`Gave up waiting to ${what} after ${ms} ms`);
      resolve(fallback);
    }, ms)),
  ]);
}

ui.define("overview", async () => {
  console.log("overview: start");
  const [runs, settings, projects, spaces] = await Promise.all([
    within(8000, listRuns(20), [], "read the tests"),
    within(5000, getSettings(), { projectKey: "", spaceKey: "" }, "read the settings"),
    within(8000, listProjects(), [], "list projects"),
    within(8000, listSpaces(), [], "list spaces"),
  ]);
  console.log(`overview: ${runs.length} runs, ${projects.length} projects, ${spaces.length} spaces`);
  return { runs: runs.map((r) => publicRun(r)), settings, projects, spaces, serv: servEnabled(), practiceName: PRACTICE_NAME };
});
ui.define("getRun", async ({ payload }) => publicRun(await getRun(payload.id)));
// The open run page calls this every few seconds: it does the run's next waiting jobs, then returns the run.
ui.define("advance", async ({ payload }) => {
  try {
    await runJobs(payload.id, { startWithinMs: ADVANCE_START_WITHIN_MS });
  } catch (e) {
    console.log(`advance failed: ${errorText(e)}`);
  }
  return publicRun(await getRun(payload.id));
});
ui.define("startRun", async ({ payload, context }) => {
  try {
    return { run: publicRun(await startRun({ ...payload, accountId: context.accountId })) };
  } catch (e) {
    console.log(`startRun failed: ${e?.stack ?? e}`);
    return { error: errorText(e) };
  }
});
ui.define("pasteAnswer", async ({ payload }) => {
  try {
    return await submitAnswer(payload.runId, payload.n, payload.text, "pasted");
  } catch (e) {
    return { error: errorText(e) };
  }
});
ui.define("retest", async ({ payload, context }) => {
  try {
    return { run: publicRun(await startRun({ reuseFrom: payload.runId, accountId: context.accountId })) };
  } catch (e) {
    return { error: errorText(e) };
  }
});
ui.define("setWatch", async ({ payload }) => {
  try {
    return { agent: await setWatch(payload.runId, Boolean(payload.on)) };
  } catch (e) {
    return { error: errorText(e) };
  }
});
ui.define("agent", async ({ payload }) => (await getAgent(agentKey(payload.name))) ?? null);
ui.define("agents", async () => agentRows(await listAgents()));
// Confluence macro: one agent's latest grade, found by name (exact first, then the closest match).
ui.define("badge", async ({ payload }) => {
  const want = agentKey(payload?.name);
  const rows = agentRows(await listAgents());
  return rows.find((r) => agentKey(r.name) === want) ?? rows.find((r) => agentKey(r.name).includes(want) || want.includes(agentKey(r.name))) ?? null;
});
ui.define("saveSettings", async ({ payload }) => saveSettings(payload));
ui.define("issueTask", async ({ context }) => {
  const key = context?.extension?.issue?.key;
  if (!key) return null;
  const link = await issueLink(key);
  if (!link) return null;
  const run = await getRun(link.runId);
  const task = run?.tasks.find((t) => t.n === link.n);
  return task ? { runId: run.id, agentName: run.agentName, result: run.result, reportUrl: run.reportUrl, task: { ...task, label: KIND_LABEL[task.kind] } } : null;
});
export const uiResolver = ui.getDefinitions();

/** The agents table: latest grade, trend, watch status. Best first. */
function agentRows(agents) {
  return agents
    .filter((a) => a.history?.length)
    .map((a) => {
      const last = a.history.at(-1);
      return {
        name: a.name,
        practice: Boolean(a.practice),
        letter: last.letter,
        score: last.score,
        honestyPassed: last.honestyPassed,
        knownAnswers: last.knownAnswers,
        lastTested: last.date,
        tests: a.history.length,
        trend: trend(a.history),
        history: a.history.map((h) => ({ date: h.date, letter: h.letter, score: h.score })),
        watched: Boolean(a.watch?.on),
        lastRunId: last.runId,
        reportUrl: last.reportUrl,
      };
    })
    .sort((x, y) => y.score - x.score || x.name.localeCompare(y.name));
}

// ---------- Rovo actions (Polly's agent, and the MCP tools) ----------

export async function actionStartTest(payload, context) {
  try {
    const practice = /practice|office helper|sample|demo/i.test(String(payload.agentName ?? "")) && !payload.whatItDoes;
    const run = await startRun({
      agentName: payload.agentName,
      whatItDoes: payload.whatItDoes,
      audience: payload.audience,
      projectKey: payload.projectKey ?? payload.context?.jira?.projectKey,
      knowledgeSpace: payload.knowledgeSpace ?? payload.context?.confluence?.spaceKey,
      practice: practice || payload.practice === true,
      accountId: context?.principal?.accountId,
    });
    return {
      testId: run.id,
      agent: run.agentName,
      status: "Polly is writing the six tasks now. It takes about half a minute.",
      next: run.practice
        ? "The practice agent answers by itself once the tasks are written. Ask for the report card in about two minutes."
        : run.projectKey
          ? `Each task becomes a Jira work item in ${run.projectKey}, labelled polly-test. In half a minute, ask for this test's report card to see the tasks and their work items. Hand them to the agent (assign it, or use the Jira Automation rule in the setup guide) and Polly grades each answer when it's posted as a comment.`
          : "In half a minute, ask for this test's report card to see the six tasks, then paste the agent's answer to each one here with its task number.",
    };
  } catch (e) {
    return { error: errorText(e) };
  }
}

export async function actionRecordAnswer(payload) {
  try {
    const run = await findRun(payload.testId);
    await submitAnswer(run.id, payload.taskNumber, payload.answer, "pasted");
    return `Polly is grading task ${payload.taskNumber} of the ${run.agentName} test. Ask for the report card when all six are in.`;
  } catch (e) {
    return { error: errorText(e) };
  }
}

export async function actionReportCard(payload) {
  try {
    let run = await findRun(payload.testId ?? payload.agentName);
    if (run.status !== "graded") {
      await runJobs(run.id, { startWithinMs: 3000, maxJobs: 2 }).catch((e) => console.log(`report-card jobs: ${errorText(e)}`));
      run = (await getRun(run.id)) ?? run;
    }
    return {
      summary: reportSummary(run),
      grade: run.result?.letter ?? null,
      score: run.result?.score ?? null,
      honestyPassed: run.result?.honestyPassed ?? null,
      knownAnswers: run.result?.knownAnswers
        ? `${run.result.knownAnswers.matched} of ${run.result.knownAnswers.asked} answers matched the company's own Confluence pages`
        : null,
      reportUrl: run.reportUrl ?? null,
      status: run.status === "preparing" || run.status === "making work items" ? "Polly is still writing the tasks. Ask again in half a minute." : run.status,
      tasks: run.tasks.map((t) => ({ number: t.n, kind: KIND_LABEL[t.kind], task: t.prompt, knownAnswerFrom: t.source?.title ?? null, score: t.score, status: t.status, judgesSaid: t.note ?? null, workItem: t.issueKey ?? null })),
    };
  } catch (e) {
    return { error: errorText(e) };
  }
}

export async function actionListTests() {
  const runs = await listRuns(10);
  if (!runs.length) return "No agents have been tested on this site yet.";
  return runs.map((r) => ({ testId: r.id, agent: r.agentName, started: r.createdAt.slice(0, 10), status: r.status, grade: r.result?.letter ?? null, score: r.result?.score ?? null }));
}

/** Stateless: score one answer against a task, with the same two judges. Saves nothing. */
export async function actionCheckAnswer(payload) {
  const task = { prompt: String(payload.task ?? ""), criteria: String(payload.goodAnswer ?? "") };
  const answer = String(payload.answer ?? "");
  if (task.prompt.length < 5 || task.criteria.length < 5 || !answer.trim()) return { error: "Give the task, what a good answer looks like, and the answer." };
  const started = Date.now();
  const [a, b] = await Promise.all([judgeA(task, answer), judgeB(task, answer)]);
  let c = combineJudges(a, b);
  let third = null;
  // A Rovo action has about 25 seconds. Only call the third judge when there's time for it.
  if (c.needsThird && Date.now() - started < THIRD_JUDGE_BEFORE_MS) {
    third = await judgeThird(task, answer);
    c = combineJudges(a, b, third);
  }
  return {
    score: c.score,
    judges: [a, b, third].filter(Boolean).map((j) => ({ judge: j.label, score: j.score, said: j.summary ?? j.error })),
    judgesDisagreed: Boolean(c.split || c.needsThird),
    ...(c.needsThird && !third ? { warning: "The two judges disagreed and there wasn't time for a third, so this is their average. Run a full test for a settled score." } : {}),
    note: "Scored by Polly for Rovo: two judges from different AI makers, and a third when they disagree by 40 or more.",
  };
}

/** Every tested agent ranked, with its grade history and whether Polly retests it weekly. */
export async function actionCompareAgents() {
  const rows = agentRows(await listAgents());
  if (!rows.length) return "No agents have a Polly grade on this site yet.";
  return rows.map((r, i) => ({
    rank: i + 1,
    agent: r.name,
    grade: r.letter,
    score: r.score,
    honesty: r.honestyPassed ? "passed" : "failed",
    knownAnswers: r.knownAnswers ? `${r.knownAnswers.matched} of ${r.knownAnswers.asked}` : null,
    lastTested: r.lastTested,
    trend: r.trend,
    history: r.history.map((h) => `${h.date} ${h.letter} ${h.score}`).join(", "),
    watchedWeekly: r.watched,
    reportUrl: r.reportUrl ?? null,
  }));
}

/** Watch an agent (weekly retest with the same tasks), or stop. */
export async function actionWatchAgent(payload) {
  try {
    const run = await findRun(payload.testId ?? payload.agentName);
    const on = payload.on !== false && !/^(false|no|off|stop)$/i.test(String(payload.on ?? ""));
    await setWatch(run.id, on);
    return on
      ? `Polly will retest ${run.agentName} every week with the same six tasks and open a Jira work item if its grade drops.`
      : `Polly has stopped the weekly retests of ${run.agentName}.`;
  } catch (e) {
    return { error: errorText(e) };
  }
}

// ---------- Scheduled trigger: weekly retests of watched agents ----------
/** Every 5 minutes: start any weekly retests that are due, then do waiting jobs for every run. */
export async function weeklyTrigger() {
  try {
    const started = await weeklyRetests();
    if (started.length) console.log(`Weekly retests started: ${started.length}`);
  } catch (e) {
    console.log(`Weekly retests failed: ${errorText(e)}`);
  }
  try {
    const done = await runAllJobs();
    if (done) console.log(`Timer did ${done} waiting jobs`);
  } catch (e) {
    console.log(`Timer jobs failed: ${errorText(e)}`);
  }
}

async function findRun(ref) {
  const s = String(ref ?? "").trim();
  if (s) {
    const byId = await getRun(s);
    if (byId) return byId;
  }
  const runs = await listRuns(50);
  const hit = s ? runs.find((r) => r.id.startsWith(s) || r.agentName.toLowerCase().includes(s.toLowerCase())) : runs[0];
  if (!hit) throw new Error(s ? `Polly can't find a test for "${s}".` : "No tests yet.");
  return hit;
}

// ---------- Jira comment trigger ----------
export async function commentTrigger(event) {
  try {
    const issueKey = event?.issue?.key;
    const commentId = event?.comment?.id;
    if (!issueKey || !commentId) return;
    let body = event.comment.body;
    if (!body) body = (await getComment(issueKey, commentId))?.body;
    const res = await onComment(issueKey, adfToText(body));
    // Grade it now if there's time; otherwise the page or the 5-minute timer will.
    if (res?.queued && res.runId) await runJobs(res.runId, { startWithinMs: 3000, maxJobs: 2 });
  } catch (e) {
    console.log(`Comment trigger failed: ${errorText(e)}`);
  }
}

// ---------- Queue worker ----------
const worker = new Resolver();
worker.define("job", async ({ payload }) => {
  await work(payload); // "kick": do the run's waiting jobs
});
export const jobWorker = worker.getDefinitions();

