import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_QUARTER_REPPO,
  REPPO_CREDITS_PER_EVAL,
  emptyLog,
  estimateCost,
  newStaleFlags,
  pickNext,
  planSurveillance,
  quarterCap,
  quarterOf,
  requestLink,
  spentThisQuarter,
  surveillanceOn,
} from "../src/lib/surveillance";
import { agentOfIssue, renderReport, reviewRequest } from "../scripts/surveillance";
import { parseIssueForm } from "../scripts/auto-grade";
import { findEndpoint, findMarketplaceId } from "../src/lib/requests";
import type { AgentConfig, AgentReport, Grade, GradingRun, TaskResult } from "../src/lib/types";

const NOW = new Date("2026-12-11T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

const agent = (id: string, extra: Partial<AgentConfig> = {}): AgentConfig => ({
  id,
  name: id.toUpperCase(),
  description: "Does things.",
  adapter: "openserv-marketplace",
  marketplaceId: Number(id.replace(/\D/g, "")) || 1,
  tasks: [],
  ...extra,
});
const task = (status: "done" | "skipped" = "done"): TaskResult =>
  ({ taskId: "t", output: "", reppo: status === "done" ? { status: "done", score: 90, critiques: [] } : { status: "skipped", reason: "pair" } }) as unknown as TaskResult;
const run = (grade: Grade, score: number, date: string, extra: Partial<GradingRun> = {}): GradingRun => ({
  date,
  tasks: [task()],
  score,
  grade,
  provisional: false,
  summary: "",
  ...extra,
});
const reports = (entries: [string, GradingRun[]][]) => new Map<string, AgentReport>(entries.map(([id, runs]) => [id, { agentId: id, runs }]));

test("surveillance is off unless SURVEILLANCE is 1", () => {
  assert.equal(surveillanceOn({}), false);
  assert.equal(surveillanceOn({ SURVEILLANCE: "true" }), false);
  assert.equal(surveillanceOn({ SURVEILLANCE: "1" }), true);
});

test("free re-ratings have no budget unless one is set, because retests are paid", () => {
  assert.equal(DEFAULT_QUARTER_REPPO, 0);
  assert.equal(quarterCap({}), 0);
  assert.equal(quarterCap({ SURVEILLANCE_QUARTER_REPPO: "" }), 0);
  assert.equal(quarterCap({ SURVEILLANCE_QUARTER_REPPO: "-5" }), 0);
  assert.equal(quarterCap({ SURVEILLANCE_QUARTER_REPPO: "20000" }), 20000);
});

test("with no budget, a due rating is never queued for free: it waits for a paid retest", () => {
  const plan = planSurveillance([agent("a1")], reports([["a1", [run("A", 95, daysAgo(120))]]]), NOW);
  const none = pickNext(plan, 0, 0);
  assert.equal(none.row, null);
  assert.match(none.why, /paid \$2\.50 retest/);
});

test("an A, or a B the pair could score 85+, costs every task; other B ratings the audit plus escalations", () => {
  const a = estimateCost({ adapter: "openserv-marketplace" }, { grade: "A", score: 95 });
  assert.equal(a.tasks, 10);
  assert.equal(a.maxReppo, 10 * REPPO_CREDITS_PER_EVAL);
  assert.equal(a.expectedReppo, a.maxReppo);
  assert.equal(estimateCost({ adapter: "openserv-marketplace" }, { grade: "B", score: 87 }).possibleA, true);
  const b = estimateCost({ adapter: "openserv-marketplace" }, { grade: "B", score: 82 });
  assert.equal(b.possibleA, false);
  assert.equal(b.expectedEvals, 3);
  assert.equal(b.expectedReppo, 1320);
  const mcp = estimateCost({ adapter: "mcp" }, { grade: "A", score: 99 });
  assert.equal(mcp.tasks, 8);
  assert.equal(mcp.maxReppo, 3520);
  assert.ok(mcp.servUsd > 0 && mcp.servUsd < 1);
});

test("A and B ratings fall due at 90 days, most overdue first; C, D and F are only flagged when stale", () => {
  const agents = [agent("a1"), agent("b2"), agent("c3"), agent("f4"), agent("a5"), agent("b6")];
  const plan = planSurveillance(
    agents,
    reports([
      ["a1", [run("A", 95, daysAgo(95))]],
      ["b2", [run("B", 82, daysAgo(120))]],
      ["c3", [run("C", 72, daysAgo(200))]],
      ["f4", [run("F", 40, daysAgo(100))]],
      ["a5", [run("A", 91, daysAgo(10))]],
      ["b6", [run("B", 85, daysAgo(200))]],
    ]),
    NOW,
  );
  assert.deepEqual(plan.due.map((r) => r.agentId), ["b6", "b2", "a1"]);
  assert.deepEqual(plan.upcoming.map((r) => r.agentId), ["a5"]);
  assert.deepEqual(plan.stale.map((r) => r.agentId).sort(), ["b6", "c3"]);
  assert.equal(plan.rows.find((r) => r.agentId === "c3")!.status, "stale-flag");
  assert.equal(plan.rows.find((r) => r.agentId === "f4")!.status, "not-watched");
  assert.equal(plan.rows.find((r) => r.agentId === "c3")!.cost, null);
  assert.equal(plan.quarter.agents, 4);
});

test("our own scheduled agents, Virtuals agents and SERV Baseline are never queued", () => {
  const agents = [agent("cheap", { schedule: "monthly", adapter: "http-json", endpoint: "https://x.example/api" }), agent("v1", { adapter: "virtuals-acp" }), agent("serv-baseline")];
  const plan = planSurveillance(agents, reports(agents.map((a) => [a.id, [run("A", 95, daysAgo(100))]])), NOW);
  assert.equal(plan.due.length, 0);
  assert.ok(plan.rows.every((r) => r.status === "skipped"));
  assert.equal(plan.quarter.agents, 0);
});

test("an agent with an open grade request is not queued again; provisional runs don't count", () => {
  const agents = [agent("a1"), agent("a2")];
  const plan = planSurveillance(
    agents,
    reports([
      ["a1", [run("A", 95, daysAgo(100))]],
      ["a2", [run("A", 95, daysAgo(100)), run("B", 80, daysAgo(1), { provisional: true })]],
    ]),
    NOW,
    { busy: new Set(["a1"]) },
  );
  assert.equal(plan.rows.find((r) => r.agentId === "a1")!.status, "busy");
  assert.deepEqual(plan.due.map((r) => r.agentId), ["a2"]);
});

test("the next pick fits the quarter's cap at its maximum cost", () => {
  const agents = [agent("a1"), agent("b2", { adapter: "mcp", endpoint: "https://mcp.example.com/mcp" })];
  const plan = planSurveillance(agents, reports([["a1", [run("A", 95, daysAgo(120))]], ["b2", [run("B", 81, daysAgo(100))]]]), NOW);
  assert.equal(pickNext(plan, 0, 60_000).row!.agentId, "a1");
  assert.equal(pickNext(plan, 56_000, 60_000).row!.agentId, "b2");
  const none = pickNext(plan, 59_000, 60_000);
  assert.equal(none.row, null);
  assert.match(none.why, /cap/);
  assert.match(pickNext(planSurveillance([], new Map(), NOW), 0, 1).why, /No A or B rating is due/);
});

test("spend this quarter counts finished Reppo evaluations in surveillance runs only", () => {
  const surveilled = run("A", 95, "2026-11-20T00:00:00Z", { trigger: "surveillance", tasks: [task(), task(), task("skipped")] });
  const lastQuarter = run("A", 95, "2026-09-20T00:00:00Z", { trigger: "surveillance", tasks: [task()] });
  const paid = run("A", 95, "2026-11-21T00:00:00Z", { tasks: [task(), task()] });
  assert.equal(spentThisQuarter([{ agentId: "x", runs: [lastQuarter, surveilled, paid] }], NOW), 2 * REPPO_CREDITS_PER_EVAL);
  assert.equal(quarterOf("2026-03-31T00:00:00Z"), "2026-Q1");
  assert.equal(quarterOf("2026-04-01T00:00:00Z"), "2026-Q2");
  assert.equal(quarterOf("2026-12-11T00:00:00Z"), "2026-Q4");
});

test("stale flags are logged once per rating", () => {
  const agents = [agent("c3")];
  const plan = planSurveillance(agents, reports([["c3", [run("C", 72, daysAgo(200))]]]), NOW);
  const log = emptyLog();
  const first = newStaleFlags(plan, log);
  assert.equal(first.length, 1);
  log.actions.push(...first);
  assert.equal(newStaleFlags(plan, log).length, 0);
});

test("a review request reads back as the same agent, through the grading bot's own parser", () => {
  const all = [
    agent("m39", { marketplaceId: 39 }),
    agent("wiki", { adapter: "mcp", endpoint: "https://faceabot.com/tools-mcp/wikipedia", marketplaceId: undefined }),
    agent("ms", { adapter: "mcp", endpoint: "https://learn.microsoft.com/api/mcp", marketplaceId: undefined }),
    agent("http", { adapter: "http-json", endpoint: "https://agent.example.com/ask", marketplaceId: undefined }),
  ];
  const plan = planSurveillance(all, reports(all.map((a) => [a.id, [run("A", 95, daysAgo(100))]])), NOW);
  for (const a of all) {
    const row = plan.rows.find((r) => r.agentId === a.id)!;
    const req = reviewRequest(a, row)!;
    assert.match(req.title, /90-day review/);
    const form = parseIssueForm(req.body);
    const link = form["Where can we find it?"];
    const found = findMarketplaceId(link) ?? findEndpoint(link, form["Model name (OpenAI-style endpoints only)"] ?? "")?.endpoint;
    assert.equal(found, a.adapter === "openserv-marketplace" ? a.marketplaceId : a.endpoint, a.id);
    assert.match(form["Payment transaction"], /^free \(90-day review/);
    assert.equal(agentOfIssue(req.body, all), a.id);
  }
  assert.equal(requestLink(agent("v", { adapter: "virtuals-acp", marketplaceId: undefined })), null);
});

test("the dry-run report says it is off and changed nothing, and lists costs", () => {
  const agents = [agent("a1"), agent("b2")];
  const plan = planSurveillance(agents, reports([["a1", [run("A", 95, daysAgo(120))]], ["b2", [run("B", 81, daysAgo(30))]]]), NOW);
  const text = renderReport(plan, { live: false, on: false, spent: 0, cap: 60_000, busyKnown: true, outcome: "Would queue: A1" });
  assert.match(text, /dry run/);
  assert.match(text, /\*\*off\*\*/);
  assert.match(text, /What re-rating them would cost us/);
  assert.match(text, /retests are paid/);
  assert.match(text, /\| A1 \| A 95 \|/);
  assert.match(text, /5,720/); // 4,400 for the A plus 1,320 for the B
});
