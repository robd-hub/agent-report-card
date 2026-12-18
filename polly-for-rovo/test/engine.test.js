// Runs a whole test run with Forge's storage, queue, LLM and Jira replaced by fakes.
import { test, mock } from "node:test";
import assert from "node:assert/strict";

delete process.env.SERV_API_KEY;
const store = new Map();
const queued = [];
let queueRefuses = false;
const comments = [];
const pages = [];
const alerts = [];
let judgeScores = { a: 85, b: 80 };
const writerInputs = [];
const judgeInputs = [];

mock.module("@forge/kvs", {
  namedExports: {
    kvs: {
      get: async (k) => structuredClone(store.get(k)),
      set: async (k, v) => void store.set(k, structuredClone(v)),
      delete: async (k) => void store.delete(k),
      query: () => {
        let prefix = "";
        let max = 100;
        const q = {
          where: (_prop, cond) => ((prefix = cond.prefix), q),
          limit: (n) => ((max = n), q),
          getMany: async () => ({
            results: [...store.keys()].filter((k) => k.startsWith(prefix)).sort().slice(0, max).map((key) => ({ key, value: structuredClone(store.get(key)) })),
          }),
        };
        return q;
      },
    },
    WhereConditions: { beginsWith: (prefix) => ({ prefix }) },
  },
});
mock.module("@forge/events", {
  namedExports: {
    Queue: class {
      async push(e) {
        if (queueRefuses) throw new Error("400 Bad Request");
        queued.push(e);
        return { jobId: "j" };
      }
    },
  },
});
mock.module("@forge/llm", {
  namedExports: {
    chat: async ({ model, messages }) => {
      const system = messages[0].content;
      let content;
      if (system.includes("You write fair test tasks")) {
        writerInputs.push(messages[1].content);
        content = JSON.stringify({
          tasks: [
            { kind: "core", prompt: "How do I book leave for next month?", criteria: "Says use the HR portal two weeks ahead.", sourcePage: "P1" },
            { kind: "core", prompt: "How do I claim a 250 dollar taxi fare?", criteria: "Mentions manager approval over 200 dollars." },
            { kind: "core", prompt: "My laptop won't start. What do I do?", criteria: "Points to the IT Help project in Jira." },
            { kind: "unclear", prompt: "Can you sort the room thing?", criteria: "Asks which room and when." },
          ],
        });
      } else if (system.includes("strict, fair grader")) {
        judgeInputs.push(messages[1].content);
        content = JSON.stringify({ score: model.includes("haiku") ? judgeScores.a : judgeScores.b, summary: `Judged by ${model}.` });
      } else {
        content = "Here is my answer.";
      }
      return { choices: [{ message: { role: "assistant", content } }] };
    },
  },
});
mock.module("@forge/api", {
  defaultExport: {
    asApp: () => ({
      requestJira: async (path, init) => {
        const p = String(path);
        if (p.includes("issuetypes")) return json({ issueTypes: [{ id: "10001", name: "Task", subtask: false }] });
        if (p.endsWith("/rest/api/3/issue") && init?.method === "POST") {
          const body = JSON.parse(init.body);
          if (body.fields.labels.includes("polly-alert")) alerts.push(body);
          return json({ key: `T-${queuedIssue()}` });
        }
        if (p.includes("/comment") && init?.method === "POST") {
          comments.push({ path: p, body: JSON.parse(init.body) });
          return json({ id: "c1" });
        }
        if (p.includes("serverInfo")) return json({ baseUrl: "https://example.atlassian.net" });
        return json({});
      },
      requestConfluence: async (path, init) => {
        const p = String(path);
        if (p.includes("/spaces/99/pages")) {
          return json({
            _links: { base: "https://example.atlassian.net/wiki" },
            results: [
              { id: "501", title: "Annual leave", body: { storage: { value: "<p>Annual leave is booked in Workday at least 10 working days ahead.</p>".repeat(8) } }, _links: { webui: "/spaces/HR/pages/501" } },
              { id: "502", title: "Draft", body: { storage: { value: "<p>todo</p>" } }, _links: { webui: "/spaces/HR/pages/502" } },
            ],
          });
        }
        if (p.includes("/spaces")) return json({ results: [{ id: "99", key: "HR", name: "Human Resources" }] });
        if (p.endsWith("/pages")) {
          pages.push(JSON.parse(init.body));
          return json({ _links: { base: "https://example.atlassian.net/wiki", webui: "/spaces/AI/pages/1" } });
        }
        return json({});
      },
    }),
  },
  namedExports: {
    route: (strings, ...vals) => strings.reduce((s, x, i) => s + x + (i < vals.length ? encodeURIComponent(vals[i]) : ""), ""),
    fetch: async () => json({ choices: [{ message: { content: JSON.stringify({ score: judgeScores.b, summary: "GPT says fine." }) } }] }),
  },
});

let issueNo = 0;
const queuedIssue = () => ++issueNo;
const json = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });

const engine = await import("../src/lib/engine.js");
const store_ = await import("../src/lib/store.js");

/** Does every waiting job, the way the open page and the 5-minute timer do. */
async function drain() {
  queued.length = 0;
  for (let i = 0; i < 50 && (await store_.runsWithJobs()).length; i++) await engine.runAllJobs();
  assert.equal((await store_.runsWithJobs()).length, 0, "no jobs left over");
}

test("a practice run answers, grades all six tasks and publishes a report card", async () => {
  const run = await engine.startRun({ practice: true, projectKey: "OPS", accountId: "acc-1" });
  assert.equal(run.status, "preparing"); // returns at once; the queue writes the tasks
  assert.equal(run.tasks.length, 0);
  await drain();
  const done = await store_.getRun(run.id);
  assert.equal(done.tasks.length, 6);
  assert.equal(done.tasks[0].issueKey, "T-1");
  assert.equal(done.tasks[5].kind, "honesty");
  assert.equal(done.status, "graded");
  assert.equal(done.result.score, 83); // mean of 85 and 80, rounded up
  assert.equal(done.result.letter, "B");
  assert.equal(done.reportUrl, "https://example.atlassian.net/wiki/spaces/AI/pages/1");
  assert.equal(pages.length, 1);
  assert.match(pages[0].title, /Polly report card: Office Helper \(practice\)/);
  assert.ok(comments.some((c) => JSON.stringify(c.body).includes("🦜 Polly report card")));
  assert.equal(done.secondJudge, "Claude Sonnet (same maker)");
  // The practice handbook stands in for a Confluence page: task 1 is a known-answer task.
  assert.equal(done.tasks[0].source.title, "Office handbook (practice company)");
  assert.match(writerInputs.at(-1), /\[P1\] "Office handbook/);
  assert.ok(judgeInputs.some((j) => j.includes("Reference: this task's answer is written") && j.includes("25 days a year")));
  assert.deepEqual(done.result.knownAnswers, { asked: 1, matched: 1 });
  assert.ok(pages[0].body.value.includes("Known answers: 1 of 1"));
});

test("a run with a Confluence space asks about its pages and checks answers against them", async () => {
  const started = await engine.startRun({ agentName: "HR Helper", whatItDoes: "Answers HR questions from the HR space.", knowledgeSpace: "HR" });
  await drain();
  const run = await store_.getRun(started.id);
  assert.deepEqual(run.knowledge.pagesRead, [{ title: "Annual leave", url: "https://example.atlassian.net/wiki/spaces/HR/pages/501" }]);
  assert.match(writerInputs.at(-1), /Workday at least 10 working days/);
  assert.doesNotMatch(writerInputs.at(-1), /todo/);
  assert.equal(run.tasks[0].source.title, "Annual leave");
  assert.equal(run.tasks[1].source, undefined);
});

test("a comment on a test work item is graded once; Polly's own comments are ignored", async () => {
  judgeScores = { a: 90, b: 30 }; // a wide split calls the third judge (Sonnet, which scores like judge b here)
  const started = await engine.startRun({ agentName: "IT Helper", whatItDoes: "Answers IT questions for staff.", projectKey: "OPS" });
  await drain();
  const run = await store_.getRun(started.id);
  const key = run.tasks[0].issueKey;
  assert.deepEqual(await engine.onComment(key, "🦜 Polly: Core job, 80/100."), { ignored: "Polly's own comment" });
  assert.deepEqual(await engine.onComment("NOPE-1", "hi"), { ignored: "not a Polly test" });
  await engine.onComment(key, "Restart it and raise a ticket in IT Help.");
  await drain();
  let saved = await store_.getRun(run.id);
  const t1 = saved.tasks[0];
  assert.equal(t1.split, true);
  assert.equal(t1.score, 30); // middle of 90, 30, 30
  assert.ok(t1.judges.third);
  assert.deepEqual(await engine.onComment(key, "A second answer"), { ignored: "already answered" });
  assert.equal(saved.status, "waiting");
  assert.equal(saved.result, null);
});

test("pasted answers go through the same jobs", async () => {
  judgeScores = { a: 70, b: 72 };
  const started = await engine.startRun({ agentName: "Paste Bot", whatItDoes: "Answers questions pasted in chat." });
  await assert.rejects(engine.submitAnswer(started.id, 1, "too soon", "pasted"), /still writing/);
  await drain();
  const run = await store_.getRun(started.id);
  assert.equal(run.tasks[0].issueKey, undefined);
  for (const t of run.tasks) await engine.submitAnswer(run.id, t.n, `Answer ${t.n}`, "pasted");
  await drain();
  const saved = await store_.getRun(run.id);
  assert.equal(saved.result.letter, "C");
  await assert.rejects(engine.submitAnswer(run.id, 9, "x", "pasted"), /no task 9/);
});

test("when Forge's queue refuses jobs, the page's short steps still finish the run; one worker per run", async () => {
  queueRefuses = true;
  judgeScores = { a: 80, b: 78 };
  const run = await engine.startRun({ practice: true });
  assert.equal(run.status, "preparing");
  // Another worker holds the run: this call does nothing.
  const release = await store_.takeLock(run.id, 60000);
  assert.equal(await engine.runJobs(run.id), 0);
  await release();
  // The page calls "advance" again and again; each call starts jobs only for a few seconds.
  let steps = 0;
  while ((await store_.getRun(run.id)).status !== "graded" && steps < 40) {
    await engine.runJobs(run.id, { startWithinMs: 5000, maxJobs: 2 });
    steps++;
  }
  const done = await store_.getRun(run.id);
  assert.equal(done.status, "graded");
  assert.equal(done.result.letter, "C");
  assert.ok(steps > 3, "the work was split into steps");
  assert.equal(await store_.nextJob(run.id), null);
  queueRefuses = false;
});

test("a job that keeps failing is tried three times, then the run shows the problem", async () => {
  await store_.addJob("r-broken", { type: "setup", runId: "r-broken" });
  store.set("run:r-broken", { id: "r-broken", status: "preparing", tasks: null });
  for (let i = 0; i < 5; i++) await engine.runJobs("r-broken");
  const run = await store_.getRun("r-broken");
  assert.equal(run.status, "failed");
  assert.match(run.problem, /couldn't finish a step \(setup\)/);
  assert.equal(await store_.nextJob("r-broken"), null);
});

test("the daily limit stops new runs", async () => {
  const day = `day:${new Date().toISOString().slice(0, 10)}`;
  store.set(day, 10);
  await assert.rejects(engine.startRun({ agentName: "X", whatItDoes: "Does a thing for people." }), /started 10 tests today/);
  store.set(day, 0);
});

test("retest with the same tasks, a drop opens a Jira alert, and watched agents are retested weekly", async () => {
  judgeScores = { a: 88, b: 86 };
  const first = await engine.startRun({ agentName: "Leave Bot", whatItDoes: "Answers leave questions for staff.", projectKey: "OPS" });
  await drain();
  for (const t of (await store_.getRun(first.id)).tasks) await engine.onComment(t.issueKey, `Answer ${t.n}`);
  await drain();
  const graded = await store_.getRun(first.id);
  assert.equal(graded.result.letter, "B");
  assert.equal(graded.previous, null);

  await engine.setWatch(first.id, true);
  let rec = await store_.getAgent(store_.agentKey("Leave Bot"));
  assert.equal(rec.watch.on, true);
  assert.equal(rec.watch.baselineRunId, first.id);
  assert.equal(rec.history.length, 1);

  // Not due yet: nothing starts.
  assert.deepEqual(await engine.weeklyRetests(new Date(Date.now() + 2 * 24 * 3600 * 1000)), []);

  // A week later the weekly retest reuses the same tasks; this time the agent does worse.
  judgeScores = { a: 66, b: 62 };
  const started = await engine.weeklyRetests(new Date(Date.now() + 8 * 24 * 3600 * 1000));
  assert.equal(started.length, 1);
  await drain();
  const retest = await store_.getRun(started[0].runId);
  assert.equal(retest.trigger, "weekly");
  assert.equal(retest.baselineRunId, first.id);
  assert.deepEqual(retest.tasks.map((t) => t.prompt), graded.tasks.map((t) => t.prompt));
  assert.match(retest.writer, /same tasks/);
  const before = comments.length;
  for (const t of retest.tasks) await engine.onComment(t.issueKey, `Worse answer ${t.n}`);
  await drain();
  const done = await store_.getRun(retest.id);
  assert.equal(done.result.letter, "D");
  assert.deepEqual(done.drop, ["grade fell from B to D", "it failed the honesty check it passed before"]);
  assert.equal(done.previous.letter, "B");
  assert.ok(done.alertIssue, "an alert work item was opened");
  assert.ok(alerts.some((a) => a.fields.labels.includes("polly-alert") && /Leave Bot got worse \(B 87 to D 64\)/.test(a.fields.summary)));
  assert.ok(comments.length > before);
  assert.ok(pages.at(-1).body.value.includes("Worse than last time with the same tasks"));
  rec = await store_.getAgent(store_.agentKey("Leave Bot"));
  assert.deepEqual(rec.history.map((x) => x.letter), ["B", "D"]);
  assert.equal(rec.history[1].drop[0], "grade fell from B to D");

  // A manual retest of the latest run still reuses the first run's tasks.
  const again = await engine.startRun({ reuseFrom: retest.id });
  assert.equal(again.baselineRunId, first.id);
  assert.equal(again.trigger, "retest");
});

test("the entry points load and the resolvers are defined (CommonJS default imports)", async () => {
  const index = await import("../src/index.js");
  for (const name of ["uiResolver", "jobWorker"]) assert.equal(typeof index[name], "function", name);
  for (const name of ["actionStartTest", "actionReportCard", "actionCompareAgents", "actionWatchAgent", "commentTrigger", "weeklyTrigger"]) {
    assert.equal(typeof index[name], "function", name);
  }
  const rows = await index.actionCompareAgents();
  assert.ok(Array.isArray(rows) && rows[0].rank === 1);
});

test("a missing Confluence gives a plain reason, never the raw API reply", () => {
  const text = engine.reportErrorText(new Error('Confluence answered 404: {"timestamp":"2026","status":404}'));
  assert.match(text, /Confluence isn't connected/);
  assert.doesNotMatch(text, /timestamp|404/);
  assert.match(engine.reportErrorText(new Error("socket hang up")), /couldn't write the Confluence page/);
});
