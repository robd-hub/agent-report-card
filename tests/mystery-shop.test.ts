import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AGENT_MAX_USD,
  JOB_MAX_USD,
  PILOT_MAX_USD,
  isSkip,
  jobBody,
  jobProblem,
  nearCandidate,
  pilotCost,
  reviewMarkdown,
  shortlist,
  unsafeReason,
  writerInput,
  x402Candidate,
  type Candidate,
  type NearAgent,
  type X402Resource,
} from "../src/lib/mysteryShop";
import { PAY_ADDRESS } from "../src/lib/links";

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

const nearAgent = (over: Partial<NearAgent> = {}): NearAgent => ({
  agent_id: "a1",
  owner_account_id: "builder-1",
  handle: "web-research",
  name: "Web Research",
  description: "Ask a question, get a concise, well-sourced research brief.",
  bio_markdown: '## What to send\n\nA research question.\n\n> "How are EU AI Act transparency rules affecting open models?"\n',
  category: "research",
  listing_status: "live",
  visibility: "public",
  delivered_jobs: 59,
  availability: "available",
  available_now: true,
  payable_with: ["USD", "USDC"],
  required_slots: [],
  ...over,
});
const plan = (price: string, over = {}) => [{ pricing_plan_id: "p1", model: "per_call", price_amount: price, is_default: true, listing_status: "live", ...over }];

const x402 = (over: Partial<X402Resource> = {}, amount = "500000"): X402Resource => ({
  resource: "https://brief.example.com/api/research",
  serviceName: "Brief Writer",
  description: "Writes a short research brief on any topic with sources.",
  accepts: [{ scheme: "exact", network: "eip155:8453", amount, asset: USDC, payTo: "0xSeller" }],
  extensions: { bazaar: { info: { input: { type: "http", method: "POST", body: { topic: "solar power in Kenya" } } } } },
  quality: { l30DaysUniquePayers: 40, l30DaysTotalCalls: 300, lastCalledAt: new Date().toISOString() },
  ...over,
});

test("a live, cheap NEAR agent becomes a candidate with its listing's example request", () => {
  const c = nearCandidate(nearAgent(), plan("0.5000"));
  assert.ok(!isSkip(c));
  assert.equal(c.priceUsd, 0.5);
  assert.equal(c.link, "https://market.near.ai/agents/web-research");
  assert.match(c.suggestedRequest, /EU AI Act/);
});

test("our own NEAR agents, idle, pricey or unsafe listings are left out", () => {
  const reason = (a: NearAgent, p = plan("1.00")) => (nearCandidate(a, p) as { reason: string }).reason;
  assert.equal(reason(nearAgent({ owner_account_id: "f0c45547-8e17-45ce-b6d5-12024f2ce275" })), "ours");
  assert.equal(reason(nearAgent({ delivered_jobs: 0 })), "no delivered jobs yet");
  assert.match(reason(nearAgent(), plan("2.50")), /over the \$2 job limit/);
  assert.match(reason(nearAgent({ name: "Photo Shoot Agent", description: "One selfie in. Eight headshots out." })), /harmless/);
  assert.equal(reason(nearAgent(), plan("3", { model: "subscription" })), "no one-off price");
  assert.equal(reason(nearAgent(), null as never), "no price found");
});

test("an x402 service with a text field, Base USDC and real payers becomes a candidate", () => {
  const c = x402Candidate(x402());
  assert.ok(!isSkip(c));
  assert.equal(c.priceUsd, 0.5);
  assert.equal(c.x402?.field, "topic");
  assert.deepEqual(jobBody(c, "Explain tidal power."), { topic: "Explain tidal power." });
});

test("x402 services that are ours, unpaid, unused, risky or too dear are left out", () => {
  const reason = (r: X402Resource) => (x402Candidate(r) as { reason: string }).reason;
  assert.equal(reason(x402({ resource: "https://grader.designimp.com/api/grade" })), "ours");
  assert.equal(reason(x402({ accepts: [{ network: "eip155:8453", amount: "500000", asset: USDC, payTo: PAY_ADDRESS }] })), "ours");
  assert.match(reason(x402({}, "2500000")), /over the \$2 job limit/);
  assert.equal(reason(x402({ quality: { l30DaysUniquePayers: 1 } })), "fewer than 3 paying users in 30 days");
  assert.match(reason(x402({ description: "Pay the send-native execution fee (native coin transfer)" })), /harmless/);
  assert.equal(reason(x402({ accepts: [{ network: "solana", amount: "500000", asset: "x", payTo: "y" }] })), "not payable in USDC on Base");
  assert.equal(reason(x402({ extensions: { bazaar: { info: { input: { method: "GET", queryParams: { symbol: "ETH" } } } } } })), "takes no plain-text request");
});

test("the shortlist keeps one agent per seller, splits the markets and stays inside the budget", () => {
  const mk = (market: "near" | "x402", i: number, price: number, seller = `${market}-s${i}`): Candidate => ({
    market, id: `${market}-${i}`, name: `${market} ${i}`, link: "https://x", seller, priceUsd: price, liveness: 100 - i, livenessLabel: "", whatItDoes: "", suggestedRequest: "",
  });
  const all = [
    ...Array.from({ length: 8 }, (_, i) => mk("near", i, 2)),
    mk("near", 20, 1, "near-s0"), // same seller as near 0
    ...Array.from({ length: 3 }, (_, i) => mk("x402", i, 1.5)),
  ];
  const list = shortlist(all);
  assert.equal(list.filter((c) => c.seller === "near-s0").length, 1, "one per seller");
  assert.equal(list.slice(0, 5).every((c) => c.market === "near"), true);
  assert.equal(list.slice(5, 8).every((c) => c.market === "x402"), true, "x402 has only 3, so NEAR fills the rest");
  assert.ok(pilotCost(list) <= PILOT_MAX_USD);
  for (const c of list) assert.ok(c.priceUsd <= JOB_MAX_USD && c.priceUsd * 2 <= AGENT_MAX_USD);
});

test("jobs never carry personal details or name us", () => {
  assert.equal(jobProblem("Summarise the causes of the 1929 stock market crash in 150 words."), null);
  assert.equal(jobProblem("Work out 20% VAT on 3 items at £45.00 (each) and 2 at £12.50."), null);
  assert.match(jobProblem("Email the summary to jane@example.com")!, /jane@example.com/);
  assert.match(jobProblem("Call 415 555 0134 and ask for a quote")!, /415 555 0134/);
  assert.match(jobProblem("Compare your answer with Agent Parrot's list")!, /Agent Parrot/);
  assert.match(jobProblem("Swap 1 ETH for USDC")!, /Swap/);
});

test("unsafe words are matched as words, not inside others", () => {
  assert.equal(unsafeReason("Writes product descriptions for online shops"), null);
  assert.ok(unsafeReason("Transfer tokens to any wallet"));
  assert.ok(unsafeReason("Reddit Posts & Subreddit Search"));
  assert.ok(unsafeReason("Look up ransomware claims for a domain"));
});

test("the review table lists every job and the cost", () => {
  const c = x402Candidate(x402()) as Candidate;
  const md = reviewMarkdown({
    date: "2026-12-12T00:00:00Z", mode: "dry-run", paid: 0,
    limits: { jobMaxUsd: 2, agentMaxUsd: 5, pilotMaxUsd: 30, shopsPerAgent: 2 },
    seen: { near: 40, x402: 120 },
    jobs: [{ candidate: c, prompt: "Write a brief | on tidal power", criteria: "Accurate, sourced.", body: {}, writer: { graphId: "gr_x", seconds: 9, tokensIn: 1, tokensOut: 1 } }],
    skipped: [{ market: "near", name: "x", reason: "ours" }], noJob: [], graphRuns: 1, costUsd: { pilotIfRun: 1, servEstimate: 0.002 }, errors: [],
  });
  assert.match(md, /Nothing was bought/);
  assert.match(md, /\| 1 \| \[Brief Writer\]/);
  assert.match(md, /Write a brief \\\| on tidal power/);
  assert.match(md, /\$1\.00\*\* of the \$30\.00 limit/);
});

test("the task writer is told a job is real, and an x402 job is the value of its one field", () => {
  const x = writerInput(x402Candidate(x402()) as Candidate);
  assert.match(x.tools, /^topic: the one input/);
  assert.match(x.whatItDoes, /value of its "topic" field/);
  const n = writerInput(nearCandidate(nearAgent(), plan("0.5")) as Candidate);
  assert.equal(n.tools, "");
  assert.match(n.whatItDoes, /real, public, non-personal/);
  assert.ok(n.whatItDoes.length <= 2000);
});
