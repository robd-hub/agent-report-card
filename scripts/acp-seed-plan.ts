/**
 * Plans the Virtuals seed batch (src/lib/acpSeed.ts): reads Virtuals' public
 * agent search, picks the busiest agents we can grade cheaply, prices them and
 * writes data/acp-seed/plan.json and plan.md. Hires nobody, spends nothing.
 *
 *   npx tsx scripts/acp-seed-plan.ts
 *
 * Workflow "Plan the Virtuals seed batch" (acp-seed.yml) runs it by hand and on
 * pull requests that change it, and saves the plan to the branch.
 */
import fs from "node:fs";
import path from "node:path";
import { loadAgents } from "../src/lib/data";
import { seedMarkdown, seedPlan, seedTotals } from "../src/lib/acpSeed";
import type { AcpListing } from "../src/lib/mysteryShop";

const API = (process.env.ACP_API_URL || "https://api.acp.virtuals.io").replace(/\/$/, "");
// Broad searches (the search needs a query), merged in the market's own order (most successful jobs first).
const QUERIES = ["agent", "research", "analysis", "trading", "crypto", "writing", "data", "token", "market", "summary", "report", "code"];

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { accept: "application/json", "user-agent": "agent-report-card-seed/1.0" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function main() {
  const best = new Map<string, { a: AcpListing; pos: number }>();
  const errors: string[] = [];
  for (const q of QUERIES) {
    const qs = new URLSearchParams({ query: q, chainIds: "8453", sortBy: "successfulJobCount", topK: "50" });
    try {
      const body = (await getJson(`${API}/agents/search?${qs}`)) as { data?: AcpListing[] };
      (body.data ?? []).forEach((a, i) => {
        const key = String(a.walletAddress ?? a.id).toLowerCase();
        const had = best.get(key);
        if (!had || i < had.pos) best.set(key, { a, pos: i });
      });
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  const listings = [...best.values()].sort((x, y) => x.pos - y.pos).map((x) => x.a);
  const own = [process.env.ACP_WALLET_ADDRESS, process.env.ACP_BUYER_WALLET_ADDRESS].filter((w): w is string => Boolean(w));
  const graded = loadAgents().map((a) => a.acpWallet ?? "").filter(Boolean);
  const { picks, skipped } = seedPlan(listings, { own, graded });
  const date = new Date().toISOString();
  const dir = path.join(process.cwd(), "data", "acp-seed");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "plan.json"), JSON.stringify({ date, seen: listings.length, errors, totals: seedTotals(picks), picks, skipped }, null, 2) + "\n");
  const md = seedMarkdown(date.slice(0, 10), picks, skipped);
  fs.writeFileSync(path.join(dir, "plan.md"), md);
  console.log(md);
  if (errors.length) console.error(`Search errors: ${errors.join(" | ")}`);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  if (!listings.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
