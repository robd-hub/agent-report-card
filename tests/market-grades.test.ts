import { test } from "node:test";
import assert from "node:assert/strict";
import { SpendLedger, paysPerAnswer } from "../src/lib/paidAgents";
import { gradedKeys, marketSeedCost, marketSeedPlan, seedAgentConfig, seedAgentId, MARKET_SEED_TASKS } from "../src/lib/marketSeed";
import { basePayment, paymentHeader, readPaymentRequired, transferAuthorization, x402Request } from "../src/lib/x402Hire";
import { a2aUrl } from "../src/lib/nearHire";
import { BUTLER_MIN_SCORE, butlerDeliverable, butlerJob, butlerPicks, butlerRank, nearGraded, wordFit } from "../src/lib/butler";
import { repeatsFor } from "../src/lib/repeats";
import { skipReason } from "../src/lib/surveillance";
import { freshRegradePlan } from "../src/lib/taskBank";
import { topUpPlan } from "../scripts/auto-grade";
import { gradeGate } from "../scripts/market-seed";
import type { Candidate } from "../src/lib/mysteryShop";
import type { AgentConfig, AgentReport, GradingRun } from "../src/lib/types";

const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";

test("NEAR and x402 agents pay per answer, so they answer once and keep their tasks", () => {
  for (const adapter of ["near-a2a", "x402", "virtuals-acp"] as const) {
    const a = { id: "a", name: "A", description: "", adapter, tasks: [] } as AgentConfig;
    assert.equal(paysPerAnswer(a), true);
    assert.equal(repeatsFor(a, { GRADE_REPEATS: "3" }), 1);
    assert.equal(freshRegradePlan(a, 8), null);
    assert.deepEqual(topUpPlan(a), { write: 0, standard: [] });
    assert.ok(skipReason(a));
  }
  assert.equal(paysPerAnswer({ adapter: "mcp" }), false);
});

test("the spend ledger refuses a task over the cap and a run past the agent cap", () => {
  const l = new SpendLedger(1, 3);
  assert.match(l.problem("x", 1.5)!, /limit for one task/);
  l.add("x", 1);
  l.add("x", 1);
  assert.equal(l.problem("x", 1), null);
  l.add("x", 1);
  assert.match(l.problem("x", 0.01)!, /past the \$3 limit/);
  assert.equal(l.problem("y", 0.5), null);
});

const near = (i: number, over: Partial<Candidate> = {}): Candidate => ({
  market: "near", id: `id${i}`, name: `Near ${i}`, link: `https://market.near.ai/agents/h${i}`, seller: `owner${i}`, priceUsd: 0.1,
  liveness: 100 - i, livenessLabel: `${100 - i} jobs delivered`, whatItDoes: "Writes research briefs", suggestedRequest: "",
  near: { handle: `h${i}`, pricingPlanId: "p" }, ...over,
});
const x402 = (i: number, over: Partial<Candidate> = {}): Candidate => ({
  market: "x402", id: `https://svc${i}.example.com/ask`, name: `Svc ${i}`, link: `https://svc${i}.example.com/ask`, seller: `0x${i}`, priceUsd: 0.05,
  liveness: 50 - i, livenessLabel: `${50 - i} paying users in 30 days`, whatItDoes: "Answers questions", suggestedRequest: "",
  x402: { method: "POST", field: "prompt", network: "base", payTo: `0x${"1".repeat(40)}`, amount: "50000" }, ...over,
});

test("the seed picks the busiest agents per market, one per seller, inside the price and budget", () => {
  const cands = [near(3), near(1), near(2, { seller: "owner1" }), near(4, { priceUsd: 0.9 }), x402(1), x402(2)];
  const { picks, skipped } = marketSeedPlan(cands, { graded: new Set(["x402:https://svc2.example.com/ask"]), count: 10, maxUsd: 20, maxTaskUsd: 0.5 });
  assert.deepEqual(picks.map((p) => p.name), ["Near 1", "Near 3", "Svc 1"]);
  assert.ok(skipped.some((s) => s.name === "Near 2" && /same seller/.test(s.reason)));
  assert.ok(skipped.some((s) => s.name === "Near 4" && /over the seed limit/.test(s.reason)));
  assert.ok(skipped.some((s) => s.name === "Svc 2" && /already graded/.test(s.reason)));
  const c = marketSeedCost(0.1);
  assert.equal(c.hireUsd, 0.3);
  assert.equal(c.reppoCredits, MARKET_SEED_TASKS * 440);
  const tight = marketSeedPlan([near(1), near(2), near(3)], { count: 10, maxUsd: 1.5, maxTaskUsd: 0.5 });
  assert.equal(tight.picks.length, 1);
});

test("a seed pick becomes a catalogue entry for its market", () => {
  const { picks } = marketSeedPlan([near(1), x402(1)], { count: 1 });
  const tasks = [{ id: "t", prompt: "p", criteria: "c" }];
  const n = seedAgentConfig(picks[0], "near-1", "Writes research briefs, on the OpenServ marketplace.", tasks);
  assert.equal(n.adapter, "near-a2a");
  assert.equal(n.nearHandle, "h1");
  assert.equal(n.description, "Writes research briefs, on the NEAR AI Agent Market.");
  const x = seedAgentConfig(picks[1], "svc-1", "Answers questions", tasks);
  assert.equal(x.adapter, "x402");
  assert.equal(x.endpoint, "https://svc1.example.com/ask");
  assert.deepEqual(x.x402Call, { method: "POST", field: "prompt", priceUsd: 0.05 });
  assert.deepEqual([...gradedKeys([n, x])], ["near:h1", "x402:https://svc1.example.com/ask"]);
  assert.equal(seedAgentId("Near 1", "near", new Set(["near-1"])), "near-1-2");
});

test("grading only pays with every gate open", () => {
  assert.match(gradeGate({})!, /MARKET_SEED/);
  assert.match(gradeGate({ MARKET_SEED: "1", GITHUB_REF: "refs/heads/x" })!, /main/);
  assert.match(gradeGate({ MARKET_SEED: "1", GITHUB_REF: "refs/heads/main", MARKET_SEED_CONFIRM: "plan" })!, /grade/);
  assert.equal(gradeGate({ MARKET_SEED: "1", GITHUB_REF: "refs/heads/main", MARKET_SEED_CONFIRM: "grade" }), null);
});

test("x402: reads v1 and v2 price answers and refuses anything over the listed price", () => {
  const row = { scheme: "exact", network: "base", asset: USDC, maxAmountRequired: "50000", payTo: `0x${"2".repeat(40)}` };
  assert.deepEqual(readPaymentRequired({ x402Version: 1, accepts: [row] }, null), { version: 1, rows: [row] });
  const v2 = Buffer.from(JSON.stringify({ x402Version: 2, accepts: [{ ...row, network: "eip155:8453", amount: "50000" }] })).toString("base64");
  assert.equal(readPaymentRequired("x", v2)!.version, 2);
  const ok = basePayment([row], 0.05);
  assert.ok(!("problem" in ok) && ok.usd === 0.05 && ok.atomic === 50000n);
  assert.match((basePayment([row], 0.04) as { problem: string }).problem, /more than the listed/);
  assert.match((basePayment([{ ...row, asset: "0xdead" }], 1) as { problem: string }).problem, /no USDC-on-Base/);
});

test("x402: the authorisation pays exactly the row's amount to its address, and the header names the version", () => {
  const row = { scheme: "exact", network: "base", asset: USDC, payTo: `0x${"2".repeat(40)}`, maxTimeoutSeconds: 120 };
  const t = transferAuthorization(`0x${"3".repeat(40)}`, row, 50000n, 1_000_000, `0x${"0".repeat(64)}`);
  assert.equal(t.message.value, 50000n);
  assert.equal(t.message.to, row.payTo);
  assert.equal(t.message.validBefore, 1_000_120n);
  assert.equal(t.domain.chainId, 8453);
  const h1 = paymentHeader(1, row, "0xsig", t.message);
  assert.equal(h1.name, "X-PAYMENT");
  assert.equal(JSON.parse(Buffer.from(h1.value, "base64").toString()).payload.authorization.value, "50000");
  assert.equal(paymentHeader(2, row, "0xsig", t.message).name, "PAYMENT-SIGNATURE");
  const get = x402Request("https://a.example.com/q", { method: "GET", field: "q", priceUsd: 0.01 }, "hello world");
  assert.equal(get.url, "https://a.example.com/q?q=hello+world");
  const post = x402Request("https://a.example.com/q", { method: "POST", field: "prompt", priceUsd: 0.01, extraBody: { lang: "en" } }, "hi");
  assert.deepEqual(JSON.parse(String(post.init.body)), { lang: "en", prompt: "hi" });
});

test("NEAR: only real market handles become an A2A address", () => {
  assert.equal(a2aUrl("page-doctor"), "https://page-doctor.market.near.ai/a2a/v1");
  assert.throws(() => a2aUrl("evil.com/x"));
});

const run = (score: number, grade: string, date: string, tasks = 3): GradingRun => ({ date, score, grade, tasks: Array(tasks).fill({}), provisional: false }) as unknown as GradingRun;
const nearAgent = (id: string, over: Partial<AgentConfig> = {}): AgentConfig => ({ id, name: id, description: "Writes research briefs with sources, on the NEAR AI Agent Market.", adapter: "near-a2a", nearHandle: id, nearPriceUsd: 0.1, tasks: [], ...over });

test("the butler ranks graded NEAR agents by the public order, ours last, and names no Agent Parrot", () => {
  const agents = [nearAgent("b"), nearAgent("a"), nearAgent("ours", { selfGraded: "ours" }), nearAgent("ungraded"), { ...nearAgent("mcp"), adapter: "mcp" as const }];
  const reports: Record<string, AgentReport> = {
    a: { agentId: "a", runs: [run(80, "B", "2026-12-20")] },
    b: { agentId: "b", runs: [run(80, "B", "2026-12-21")] },
    ours: { agentId: "ours", runs: [run(95, "A", "2026-12-21")] },
    ungraded: { agentId: "ungraded", runs: [] },
    mcp: { agentId: "mcp", runs: [run(99, "A", "2026-12-21")] },
  };
  const entries = nearGraded(agents, (id) => reports[id]);
  assert.deepEqual(butlerRank(entries).map((e) => e.agent.id), ["b", "a", "ours"]);
  const picks = butlerPicks(butlerRank(entries), new Set(["a", "ours"]));
  assert.deepEqual(picks.map((p) => p.id), ["a", "ours"]);
  assert.equal(picks[0].shortTest, true);
  const text = butlerDeliverable(butlerJob("**Write** a research brief"), picks, entries.length);
  assert.match(text, /Grade \*\*B\*\* \(80\/100\)/);
  assert.match(text, /built by the Agent Report Card team/);
  assert.match(text, /https:\/\/market\.near\.ai\/agents\/a/);
  assert.doesNotMatch(text, /agent ?parrot|agentparrot/i);
  assert.doesNotMatch(butlerDeliverable("x", [], 3), /agent ?parrot|agentparrot/i);
  assert.equal(wordFit("Write a research brief with sources on solar", agents[0]), true);
  assert.equal(wordFit("Translate my poem", agents[0]), false);
});

test("a research batch keeps research writers only, asks for a cited brief and files it under research-brief", async () => {
  const { fitsFocus, seedFocus, seedRequest, researchTasks, RESEARCH_JOB, marketSeedPlan: plan, marketSeedMarkdown } = await import("../src/lib/marketSeed");
  assert.equal(seedFocus("research"), "research");
  assert.equal(seedFocus(" Research "), "research");
  assert.equal(seedFocus(""), "");
  assert.equal(seedFocus("anything"), "");
  assert.ok(fitsFocus({ name: "Deep Research", whatItDoes: "Answers questions" }, "research"));
  assert.ok(fitsFocus({ name: "Scout", whatItDoes: "Writes a cited report with sources" }, "research"));
  assert.ok(!fitsFocus({ name: "Token price", whatItDoes: "Returns the price of a token" }, "research"));
  assert.ok(fitsFocus({ name: "Token price", whatItDoes: "Returns the price of a token" }, ""));
  const research = x402(1, { name: "Research Brief Writer", whatItDoes: "Writes sourced research briefs on any topic" });
  const other = x402(2, { name: "Weather now", whatItDoes: "Current weather for a city" });
  assert.deepEqual(plan([research, other], { focus: "research", count: 10 }).picks.map((p) => p.name), ["Research Brief Writer"]);
  assert.equal(plan([research, other], { count: 10 }).picks.length, 2);
  assert.ok(seedRequest("Tell me about solar", "research").includes("numbered"));
  assert.ok(seedRequest("Tell me about solar", "research").includes("Tell me about solar"));
  assert.equal(seedRequest("Tell me about solar", ""), "Tell me about solar");
  const t = { id: "core-1", prompt: "p", criteria: "c" };
  assert.equal(researchTasks([t], "research")[0].job, RESEARCH_JOB);
  assert.equal(researchTasks([t], "")[0].job, undefined);
  assert.match(marketSeedMarkdown("2026-12-21", [], [], "research"), /Focus: research writers/);
  assert.doesNotMatch(marketSeedMarkdown("2026-12-21", [], []), /Focus/);
});

test("a seed batch can be limited to named agents (NEAR handle or x402 address)", async () => {
  const { seedOnly, isNamed, marketSeedPlan: plan } = await import("../src/lib/marketSeed");
  assert.equal(seedOnly("").size, 0);
  const only = seedOnly(" PageDoctor , https://svc2.example.com/ask ");
  assert.ok(only.has("pagedoctor"));
  assert.ok(isNamed({ id: "x", near: { handle: "pagedoctor" } } as never, only));
  assert.ok(!isNamed({ id: "x", near: { handle: "other" } } as never, only));
  assert.ok(isNamed({ id: "anything" } as never, new Set()));
  const picks = plan([x402(1), x402(2), x402(3)], { count: 10, only }).picks.map((p) => p.id);
  assert.deepEqual(picks, ["https://svc2.example.com/ask"]);
});

test("a blog batch keeps blog writers, asks for a blog post and files it under blog-post", async () => {
  const { seedFocus, fitsFocus, seedRequest, focusTasks } = await import("../src/lib/marketSeed");
  assert.equal(seedFocus("blog"), "blog");
  assert.ok(fitsFocus({ name: "Blog Post & Email Writer", whatItDoes: "Writes posts" }, "blog"));
  assert.ok(!fitsFocus({ name: "Page Doctor", whatItDoes: "Page speed audit" }, "blog"));
  assert.match(seedRequest("", "blog"), /blog post/i);
  assert.equal(focusTasks([{ id: "core-1", prompt: "p", criteria: "c" }], "blog")[0].job, "blog-post");
});

test("the x402 buyer key is accepted with or without 0x, and a bad one is described, never shown", async () => {
  const { buyerKey } = await import("../src/lib/x402Hire");
  const hex = "ab".repeat(32);
  assert.equal(buyerKey(hex), `0x${hex}`);
  assert.equal(buyerKey(` "0x${hex.toUpperCase()}"\n`), `0x${hex}`);
  assert.throws(() => buyerKey("not-a-key-zz"), (e: Error) => /12 characters, no 0x, not all hex/.test(e.message) && !e.message.includes("not-a-key-zz"));
});

test("the butler never suggests a NEAR agent graded below C", () => {
  const agents = [nearAgent("pass"), nearAgent("fail"), nearAgent("edge")];
  const reports: Record<string, AgentReport> = {
    pass: { agentId: "pass", runs: [run(75, "C", "2026-12-22")] },
    fail: { agentId: "fail", runs: [run(59, "F", "2026-12-22")] },
    edge: { agentId: "edge", runs: [run(BUTLER_MIN_SCORE, "C", "2026-12-22")] },
  };
  assert.deepEqual(nearGraded(agents, (id) => reports[id]).map((e) => e.agent.id).sort(), ["edge", "pass"]);
});
