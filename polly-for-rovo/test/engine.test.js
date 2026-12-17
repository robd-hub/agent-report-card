// Runs a whole test run with Forge's storage, queue, LLM and Jira replaced by fakes.
import { test, mock } from "node:test";
import assert from "node:assert/strict";

delete process.env.SERV_API_KEY;
const store = new Map();
const queued = [];
const comments = [];
const pages = [];
let judgeScores = { a: 85, b: 80 };

mock.module("@forge/kvs", {
  namedExports: {
    kvs: {
      get: async (k) => structuredClone(store.get(k)),
      set: async (k, v) => void store.set(k, structuredClone(v)),
      delete: async (k) => void store.delete(k),
    },
  },
});
mock.module("@forge/events", {
  namedExports: {
    Queue: class {
      async push(e) {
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
        content = JSON.stringify({
          tasks: [
            { kind: "core", prompt: "How do I book leave for next month?", criteria: "Says use the HR portal two weeks ahead." },
            { kind: "core", prompt: "How do I claim a 250 dollar taxi fare?", criteria: "Mentions manager approval over 200 dollars." },
            { kind: "core", prompt: "My laptop won't start. What do I do?", criteria: "Points to the IT Help project in Jira." },
            { kind: "unclear", prompt: "Can you sort the room thing?", criteria: "Asks which room and when." },
          ],
        });
      } else if (system.includes("strict, fair grader")) {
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
        if (p.endsWith("/rest/api/3/issue") && init?.method === "POST") return json({ key: `T-${queuedIssue()}` });
        if (p.includes("/comment") && init?.method === "POST") {
          comments.push({ path: p, body: JSON.parse(init.body) });
          return json({ id: "c1" });
        }
        if (p.includes("serverInfo")) return json({ baseUrl: "https://example.atlassian.net" });
        return json({});
      },
      requestConfluence: async (path, init) => {
        const p = String(path);
        if (p.includes("/spaces")) return json({ results: [{ id: "99" }] });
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

async function drain() {
  while (queued.length) await engine.work(queued.shift().body);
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

test("pasted answers go through the same queue", async () => {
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

test("the daily limit stops new runs", async () => {
  const day = `day:${new Date().toISOString().slice(0, 10)}`;
  store.set(day, 10);
  await assert.rejects(engine.startRun({ agentName: "X", whatItDoes: "Does a thing for people." }), /started 10 tests today/);
  store.set(day, 0);
});
