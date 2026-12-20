/**
 * Polly Mystery Shopper (src/lib/mysteryShop.ts). Workflow: mystery-shop.yml.
 *
 *   npx tsx scripts/mystery-shop.ts        # dry run: pick agents, write jobs, pay nothing
 *
 * A dry run reads the public listings of the NEAR AI Agent Market
 * (market.near.ai, GET /v1/agents and each agent's pricing plans) and Virtuals
 * ACP (GET api.acp.virtuals.io/agents/search, public). The x402 Bazaar reader
 * stays for MYSTERY_SHOP_MARKETS=near,x402. It keeps live, paid agents
 * that fit the pilot limits and aren't ours, and has the SERV task writer
 * graph write one harmless job for each. It saves the plan to
 * data/mystery-shop/dry-run.json and a table for Rob to review in
 * data/mystery-shop/dry-run.md. It never pays, hires, messages or posts.
 *
 * This script never buys, whatever the switch says. Buying is
 * scripts/mystery-buy.ts (round 1, Virtuals only), behind the repository
 * variable MYSTERY_SHOP and a typed confirmation.
 *
 * Costs: the task writer graph, about $0.001 a job (at most MAX_GRAPH_RUNS
 * runs). Listings are read once per run, a few dozen requests in all.
 */
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_TASK_GRAPH,
  JOB_MAX_USD,
  MAX_GRAPH_RUNS,
  PILOT_AGENTS,
  AGENT_MAX_USD,
  PILOT_MAX_USD,
  SHOPS_PER_AGENT,
  isSkip,
  jobBody,
  jobProblem,
  nearCandidate,
  pilotCost,
  reviewMarkdown,
  shortlist,
  fitsBudget,
  planFileName,
  shoppedKeys,
  writerInput,
  x402Candidate,
  type Candidate,
  type DryRun,
  type NearAgent,
  type NearPlan,
  type PlannedJob,
  type Skip,
  type X402Resource,
  type AcpListing,
  type Market,
  PILOT_MARKETS,
  virtualsCandidate,
} from "../src/lib/mysteryShop";
import { servGraphTask } from "../src/lib/servGraph";

const NEAR_API = (process.env.NEAR_API_URL || "https://market.near.ai").replace(/\/$/, "");
const BAZAAR_API = (process.env.X402_DISCOVERY_URL || "https://api.cdp.coinbase.com/platform/v2/x402/discovery").replace(/\/$/, "");
const OUT_DIR = path.join(process.cwd(), "data", "mystery-shop");
/** Searches that find services doing real work (not price feeds or lookups). */
const BAZAAR_QUERIES = ["research", "summarize", "write", "analysis", "answer questions", "translate", "review", "explain", "report", "agent"];
const VIRTUALS_API = (process.env.ACP_API_URL || "https://api.acp.virtuals.io").replace(/\/$/, "");
/** Searches across the kinds of work a text job can test. */
const VIRTUALS_QUERIES = ["research", "writing", "analysis", "summary", "report", "content", "code review", "translation", "explain", "data"];
const NEAR_PAGES = 3;
const BAZAAR_LIST_PAGES = 3;

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { accept: "application/json", "user-agent": "agent-report-card-shopper/1.0" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function nearCandidates(errors: string[]): Promise<{ cands: Candidate[]; skipped: Skip[]; seen: number }> {
  const agents: NearAgent[] = [];
  for (let page = 0; page < NEAR_PAGES; page++) {
    try {
      const body = (await getJson(`${NEAR_API}/v1/agents?sort=delivered&limit=50&offset=${page * 50}`)) as { agents?: NearAgent[] };
      const got = body.agents ?? [];
      agents.push(...got);
      if (got.length < 50) break;
    } catch (e) {
      errors.push(`NEAR listings: ${(e as Error).message}`);
      break;
    }
  }
  const cands: Candidate[] = [];
  const skipped: Skip[] = [];
  for (const a of agents) {
    const first = nearCandidate(a, null) as Skip;
    if (first.reason !== "no price found") {
      skipped.push(first);
      continue;
    }
    let plans: NearPlan[] | null = null;
    try {
      plans = (await getJson(`${NEAR_API}/v1/agents/${a.agent_id}/pricing-plans`)) as NearPlan[];
    } catch (e) {
      errors.push(`NEAR price for ${a.name}: ${(e as Error).message}`);
    }
    const c = nearCandidate(a, plans);
    if (isSkip(c)) skipped.push(c);
    else cands.push(c);
  }
  return { cands, skipped, seen: agents.length };
}

async function virtualsCandidates(errors: string[]): Promise<{ cands: Candidate[]; skipped: Skip[]; seen: number }> {
  const byId = new Map<string, AcpListing>();
  for (const q of VIRTUALS_QUERIES) {
    const qs = new URLSearchParams({ query: q, chainIds: "8453", sortBy: "successfulJobCount", topK: "30" });
    try {
      const body = (await getJson(`${VIRTUALS_API}/agents/search?${qs}`)) as { data?: AcpListing[] };
      for (const a of body.data ?? []) if (a?.id !== undefined && !byId.has(String(a.id))) byId.set(String(a.id), a);
    } catch (e) {
      errors.push(`Virtuals search "${q}": ${(e as Error).message}`);
      if (/→ 4\d\d/.test((e as Error).message)) break;
    }
  }
  // Our own ACP seller and test buyer (repository variables).
  const own = [process.env.ACP_WALLET_ADDRESS, process.env.ACP_BUYER_WALLET_ADDRESS].filter((w): w is string => Boolean(w));
  const cands: Candidate[] = [];
  const skipped: Skip[] = [];
  for (const a of byId.values()) {
    const c = virtualsCandidate(a, own);
    if (isSkip(c)) skipped.push(c);
    else cands.push(c);
  }
  return { cands, skipped, seen: byId.size };
}

async function bazaarCandidates(errors: string[]): Promise<{ cands: Candidate[]; skipped: Skip[]; seen: number }> {
  const byUrl = new Map<string, X402Resource>();
  for (const q of BAZAAR_QUERIES) {
    const qs = new URLSearchParams({ query: q, network: "eip155:8453", maxUsdPrice: String(JOB_MAX_USD), limit: "20" });
    try {
      const body = (await getJson(`${BAZAAR_API}/search?${qs}`)) as { resources?: X402Resource[] };
      for (const r of body.resources ?? []) if (r?.resource) byUrl.set(r.resource, r);
    } catch (e) {
      errors.push(`x402 search "${q}": ${(e as Error).message}`);
      if (/→ 4\d\d/.test((e as Error).message)) break; // the search itself is refused; the list below still runs
    }
  }
  for (let page = 0; page < BAZAAR_LIST_PAGES; page++) {
    try {
      const body = (await getJson(`${BAZAAR_API}/resources?type=http&limit=100&offset=${page * 100}`)) as { items?: X402Resource[] };
      const got = body.items ?? [];
      for (const r of got) if (r?.resource && !byUrl.has(r.resource)) byUrl.set(r.resource, r);
      if (got.length < 100) break;
    } catch (e) {
      errors.push(`x402 list: ${(e as Error).message}`);
      break;
    }
  }
  const cands: Candidate[] = [];
  const skipped: Skip[] = [];
  for (const r of byUrl.values()) {
    const c = x402Candidate(r);
    if (isSkip(c)) skipped.push(c);
    else cands.push(c);
  }
  return { cands, skipped, seen: byUrl.size };
}

async function writeJobs(list: Candidate[], errors: string[], alreadyUsd = 0, want = PILOT_AGENTS): Promise<{ jobs: PlannedJob[]; noJob: DryRun["noJob"]; runs: number }> {
  const graphId = process.env.SERV_TASK_GRAPH_ID?.trim() || DEFAULT_TASK_GRAPH;
  const jobs: PlannedJob[] = [];
  const noJob: DryRun["noJob"] = [];
  let runs = 0;
  if (!process.env.SERV_API_KEY) {
    errors.push("SERV_API_KEY is not set, so no jobs were written.");
    return { jobs, noJob, runs };
  }
  for (const c of list) {
    if (jobs.length >= want) break;
    if (!fitsBudget(jobs.map((j) => j.candidate), c, alreadyUsd)) continue;
    let reason = "";
    for (let attempt = 0; attempt < 2 && runs < MAX_GRAPH_RUNS; attempt++) {
      runs++;
      try {
        const t = await servGraphTask(writerInput(c), graphId);
        const problem = jobProblem(t.prompt);
        if (problem) {
          reason = problem;
          continue;
        }
        const fairness = t.graph.steps.find((s) => /fair/i.test(s.name))?.note;
        jobs.push({
          candidate: c,
          prompt: t.prompt,
          criteria: t.criteria,
          ...(t.answerKeys ? { answerKeys: t.answerKeys } : {}),
          ...(t.wordBudget ? { wordBudget: t.wordBudget } : {}),
          body: jobBody(c, t.prompt),
          writer: { graphId, runId: t.graph.runId, seconds: Math.round(t.ms / 1000), tokensIn: t.usage.inputTokens, tokensOut: t.usage.outputTokens, ...(fairness ? { fairness } : {}) },
        });
        reason = "";
        break;
      } catch (e) {
        reason = (e as Error).message.slice(0, 200);
      }
    }
    if (reason) noJob.push({ name: c.name, market: c.market, reason });
    if (runs >= MAX_GRAPH_RUNS && jobs.length < want) {
      errors.push(`Stopped at ${MAX_GRAPH_RUNS} task writer runs.`);
      break;
    }
  }
  return { jobs, noJob, runs };
}

async function main() {
  const errors: string[] = [];
  const markets = (process.env.MYSTERY_SHOP_MARKETS?.split(",").map((m) => m.trim()).filter(Boolean) as Market[] | undefined) ?? PILOT_MARKETS;
  const readers: Record<Market, (e: string[]) => Promise<{ cands: Candidate[]; skipped: Skip[]; seen: number }>> = { near: nearCandidates, virtuals: virtualsCandidates, x402: bazaarCandidates };
  const results = await Promise.all(markets.map(async (m) => [m, await readers[m](errors)] as const));
  const all = results.flatMap(([, r]) => r.cands);
  // A later batch skips every agent an earlier batch planned or a purchase has, and counts their planned cost against the pilot limit.
  const batch = Math.max(1, Number(process.env.MYSTERY_SHOP_BATCH || 1));
  const earlier: DryRun[] = [];
  for (let b = 1; b < batch; b++) {
    try {
      earlier.push(JSON.parse(fs.readFileSync(path.join(OUT_DIR, `${planFileName(b)}.json`), "utf8")) as DryRun);
    } catch {
      throw new Error(`Batch ${batch} needs batch ${b}'s plan, data/mystery-shop/${planFileName(b)}.json.`);
    }
  }
  let bought: { market: string; seller: string }[] = [];
  try {
    bought = (JSON.parse(fs.readFileSync(path.join(OUT_DIR, "purchases.json"), "utf8")) as { purchases: { market: string; seller: string }[] }).purchases;
  } catch {}
  const skip = shoppedKeys(earlier, bought);
  const alreadyUsd = Math.round(earlier.reduce((s, p) => s + pilotCost(p.jobs.map((j) => j.candidate)), 0) * 100) / 100;
  // A later batch may name its agents (MYSTERY_SHOP_PICKS, NEAR handles or Virtuals ids, shopped first) and how many to pick (MYSTERY_SHOP_AGENTS).
  const want = batch > 1 ? Math.max(1, Math.min(10, Number(process.env.MYSTERY_SHOP_AGENTS || PILOT_AGENTS))) : PILOT_AGENTS;
  const picks = batch > 1 ? (process.env.MYSTERY_SHOP_PICKS?.split(",").map((x) => x.trim()).filter(Boolean) ?? []) : undefined;
  const list = batch > 1 ? shortlist(all, want, 10, markets, picks, skip) : shortlist(all, PILOT_AGENTS, 10, markets);
  if (batch > 1) console.log(`Batch ${batch}: skipping ${skip.size} agents already planned or bought; $${alreadyUsd} of the $${PILOT_MAX_USD} limit is planned already.`);
  console.log(`${results.map(([m, r]) => `${m}: ${r.seen} seen, ${r.cands.length} fit`).join("; ")}. Writing jobs for up to ${want} of ${list.length}.`);
  const { jobs, noJob, runs } = await writeJobs(list, errors, alreadyUsd, want);
  if (jobs.length < want) errors.push(`Only ${jobs.length} of ${want} agents have a job.`);
  const tokens = jobs.reduce((s, j) => s + j.writer.tokensIn + j.writer.tokensOut, 0);
  const run: DryRun = {
    date: new Date().toISOString(),
    mode: "dry-run",
    paid: 0,
    limits: { jobMaxUsd: JOB_MAX_USD, agentMaxUsd: AGENT_MAX_USD, pilotMaxUsd: PILOT_MAX_USD, shopsPerAgent: SHOPS_PER_AGENT },
    seen: Object.fromEntries(results.map(([m, r]) => [m, r.seen])),
    jobs,
    skipped: results.flatMap(([, r]) => r.skipped),
    noJob,
    graphRuns: runs,
    // About $0.001 a run (3 Dec 2026); doubled to stay on the safe side.
    costUsd: { pilotIfRun: pilotCost(jobs.map((j) => j.candidate)), servEstimate: Math.round(runs * 0.002 * 1000) / 1000 },
    errors,
  };
  if (tokens) console.log(`Task writer: ${runs} runs, ${tokens} tokens.`);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, `${planFileName(batch)}.json`), JSON.stringify(run, null, 2) + "\n");
  const md = (batch > 1 ? `Batch ${batch}. Earlier batches plan $${alreadyUsd} of the $${PILOT_MAX_USD} pilot limit.\n\n` : "") + reviewMarkdown(run);
  fs.writeFileSync(path.join(OUT_DIR, `${planFileName(batch)}.md`), md + "\n");
  console.log("\n" + md);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
}

if (process.argv[1]?.endsWith("mystery-shop.ts")) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
