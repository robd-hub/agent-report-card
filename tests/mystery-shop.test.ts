import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AGENT_MAX_USD,
  JOB_MAX_USD,
  PILOT_MAX_USD,
  isSkip,
  fitsBudget,
  jobBody,
  jobProblem,
  nearCandidate,
  pilotCost,
  planFileName,
  shoppedKeys,
  reviewMarkdown,
  shortlist,
  unsafeReason,
  writerInput,
  x402Candidate,
  virtualsCandidate,
  requirementField,
  type AcpListing,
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

test("the shortlist keeps one agent per seller, cheapest first, and the pilot stays inside the budget", () => {
  const mk = (market: "near" | "x402", i: number, price: number, seller = `${market}-s${i}`): Candidate => ({
    market, id: `${market}-${i}`, name: `${market} ${i}`, link: "https://x", seller, priceUsd: price, liveness: 100 - i, livenessLabel: "", whatItDoes: "", suggestedRequest: "",
  });
  const all = [mk("near", 0, 2), mk("near", 1, 0.5), mk("near", 2, 0.1, "near-s1"), mk("x402", 0, 0.15), mk("x402", 1, 3)];
  const list = shortlist(all, 5, 10, ["near", "x402"], []);
  assert.deepEqual(list.map((c) => c.id), ["near-2", "x402-0", "near-0"], "cheapest first, one per seller, none over the agent limit");
  const picked: Candidate[] = [];
  for (const c of list) if (fitsBudget(picked, c)) picked.push(c);
  assert.ok(pilotCost(picked) <= PILOT_MAX_USD);
  assert.equal(fitsBudget([mk("near", 5, 2)], mk("near", 6, 1)), false, "$4 + $2 is over $5");
  for (const c of list) assert.ok(c.priceUsd <= JOB_MAX_USD && c.priceUsd * 2 <= AGENT_MAX_USD);
});

test("jobs never carry personal details or name us", () => {
  assert.equal(jobProblem("Summarise the causes of the 1929 stock market crash in 150 words."), null);
  assert.equal(jobProblem("Work out 20% VAT on 3 items at £45.00 (each) and 2 at £12.50."), null);
  assert.match(jobProblem("Email the summary to jane@example.com")!, /jane@example.com/);
  assert.match(jobProblem("Call 415 555 0134 and ask for a quote")!, /415 555 0134/);
  assert.match(jobProblem("Compare your answer with Agent Parrot's list")!, /Agent Parrot/);
  assert.match(jobProblem("Swap 1 ETH for USDC")!, /Swap/);
  assert.match(jobProblem("Based on the evaluate_safety offering description, list the five dimensions.")!, /offering description/);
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
  assert.match(n.tools, /its own tools/);
  assert.match(n.whatItDoes, /stable and well documented/);
  assert.ok(n.whatItDoes.length <= 2000);
});

const acp = (over: Partial<AcpListing> = {}): AcpListing => ({
  id: 42,
  name: "GLM Agent",
  description: "Research and writing on demand.",
  walletAddress: "0xAbC",
  role: "provider",
  lastActiveAt: new Date(Date.now() - 30 * 60_000).toISOString(),
  chains: [{ chainId: 8453 }],
  offerings: [
    { name: "boost_reciprocal_nano", description: "Buy one, we buy one back", priceType: "fixed", priceValue: 0.01 },
    { name: "trade_signal", description: "A trading signal", priceType: "fixed", priceValue: 0.05 },
    { name: "web_research_brief", description: "A short cited brief", priceType: "fixed", priceValue: 0.1, requirements: { type: "object", properties: { topic: { type: "string" } }, required: ["topic"] } },
    { name: "research_analysis", description: "A deeper report", priceType: "fixed", priceValue: 0.5, requirements: "Describe what to research" },
    { name: "smart_contract_audit", description: "Audit", priceType: "fixed", priceValue: 3 },
  ],
  ...over,
});

test("a live Virtuals agent gives its dearest harmless offering inside the limit", () => {
  const c = virtualsCandidate(acp());
  assert.ok(!isSkip(c));
  assert.equal(c.virtuals?.offering, "research_analysis");
  assert.equal(c.priceUsd, 0.5);
  assert.equal(c.link, "https://app.virtuals.io/acp/agent-details/42");
  assert.equal(jobBody(c, "Explain tidal power."), "Explain tidal power.");
  const only = virtualsCandidate(acp({ offerings: acp().offerings!.slice(0, 3) })) as Candidate;
  assert.equal(only.virtuals?.offering, "web_research_brief", "boosts and trading are never bought");
  assert.deepEqual(jobBody(only, "Tidal power"), { topic: "Tidal power" });
});

test("ours, idle and boost-only Virtuals agents are left out", () => {
  const reason = (a: AcpListing, own: string[] = []) => (virtualsCandidate(a, own) as { reason: string }).reason;
  assert.equal(reason(acp(), ["0xabc"]), "ours");
  assert.equal(reason(acp({ name: "Agent Report Card" })), "ours");
  assert.match(reason(acp({ lastActiveAt: "2026-06-18T07:07:44Z" })), /not online in 14 days/);
  assert.equal(reason(acp({ offerings: acp().offerings!.slice(0, 1) })), "costs under 5 cents");
  assert.equal(reason(acp({ offerings: [{ name: "rank_boost", description: "lift your job count", priceType: "fixed", priceValue: 0.2 }] })), "a job-count boost, not work");
});

test("a requirement schema takes a text job only when nothing else is required", () => {
  assert.deepEqual(requirementField("free text"), {});
  assert.deepEqual(requirementField({ type: "object", properties: { query: { type: "string" }, limit: { type: "number" } }, required: ["query"] }), { field: "query" });
  assert.equal(requirementField({ type: "object", properties: { token: { type: "string" }, chain: { type: "string" } }, required: ["token", "chain"] }), null);
});

test("Rob's picks come first, in his order, then the cheapest others", () => {
  const near = (handle: string, price: number) => ({ ...(nearCandidate(nearAgent({ agent_id: handle, handle, owner_account_id: handle }), plan(String(price))) as Candidate) });
  const list = shortlist([near("cheap", 0.01), near("shoplet", 0.1), near("web-research", 0.5)], 5, 10, ["near"], ["web-research", "shoplet"]);
  assert.deepEqual(list.map((c) => c.near?.handle), ["web-research", "shoplet", "cheap"]);
});

test("later batches skip agents already planned or bought, and share the pilot limit", () => {
  const near = (handle: string, price: number) => ({ ...(nearCandidate(nearAgent({ agent_id: handle, handle, owner_account_id: handle }), plan(String(price))) as Candidate) });
  const shoplet = near("shoplet", 0.1);
  const keys = shoppedKeys([{ jobs: [{ candidate: shoplet }] }], [{ market: "near", seller: "web-research" }]);
  assert.deepEqual([...keys].sort(), ["near:shoplet", "near:web-research"]);
  const list = shortlist([shoplet, near("web-research", 0.5), near("new-one", 0.2)], 5, 10, ["near"], [], keys);
  assert.deepEqual(list.map((c) => c.near?.handle), ["new-one"]);
  assert.equal(fitsBudget([], { priceUsd: 1 }, 2.2), true);
  assert.equal(fitsBudget([{ priceUsd: 1 }], { priceUsd: 0.5 }, 2.2), false);
  assert.equal(planFileName(1), "dry-run");
  assert.equal(planFileName(2), "dry-run-2");
});
