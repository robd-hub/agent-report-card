/**
 * Seed grades on the NEAR AI Agent Market and the x402 Bazaar (src/lib/marketSeed.ts).
 *
 *   npx tsx scripts/market-seed.ts          # plan only: writes data/market-seed/plan.json and plan.md, spends nothing
 *   npx tsx scripts/market-seed.ts grade    # plan, then grade the picks (pays the agents)
 *
 * `grade` pays only when every gate is open: the repository variable MARKET_SEED is 1,
 * the run was started by hand on main (GITHUB_REF refs/heads/main), and its confirm box
 * says "grade" (MARKET_SEED_CONFIRM). Otherwise it prints the plan and stops.
 * MARKETS ("near,x402" by default) picks the markets.
 *
 * For each pick it writes one task for the agent (SERV), adds the agent to
 * data/agents.json with the two standard honesty tasks, and grades all of them in
 * one scripts/grade.ts run, which pays each answer inside the caps in
 * src/lib/paidAgents.ts. A pick whose run wasn't saved is taken out of the
 * catalogue again. Every new run is stamped unsolicited (src/lib/origin.ts).
 *
 * NEAR jobs carry the test task only: never mention or link Agent Parrot in
 * anything sent through the NEAR market (its terms 9.2(k)).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { loadAgents, loadReport, saveReport } from "../src/lib/data";
import { loadUnfinished } from "../src/lib/unfinished";
import {
  gradedKeys,
  marketSeedMarkdown,
  marketSeedPlan,
  marketSeedTotals,
  MARKET_SEED_WRITTEN,
  seedAgentConfig,
  researchTasks,
  seedFocus,
  seedOnly,
  seedRequest,
  seedAgentId,
  SEED_MARKETS,
} from "../src/lib/marketSeed";
import type { Candidate, Market } from "../src/lib/mysteryShop";
import type { AgentConfig } from "../src/lib/types";
import { writeTasks } from "./auto-grade";
import { bankSpend } from "../src/lib/spend";
import { bazaarCandidates, nearCandidates } from "./mystery-shop";

const OUT = path.join(process.cwd(), "data", "market-seed");
const AGENTS_FILE = path.join(process.cwd(), "data", "agents.json");

function report(md: string) {
  console.log("\n" + md);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
}

/** Why `grade` may not pay, or null when every gate is open. */
export function gradeGate(env: Record<string, string | undefined> = process.env): string | null {
  if (env.MARKET_SEED !== "1") return "the repository variable MARKET_SEED isn't 1";
  if (env.GITHUB_REF !== "refs/heads/main") return "the run wasn't started on main";
  if ((env.MARKET_SEED_CONFIRM ?? "").trim().toLowerCase() !== "grade") return 'the confirm box doesn\'t say "grade"';
  return null;
}

async function main() {
  const mode = process.argv[2] === "grade" ? "grade" : "plan";
  const markets = (process.env.MARKETS || SEED_MARKETS.join(",")).split(",").map((m) => m.trim()).filter((m): m is Market => (SEED_MARKETS as string[]).includes(m));
  const errors: string[] = [];
  const cands: Candidate[] = [];
  if (markets.includes("near")) cands.push(...(await nearCandidates(errors)).cands);
  if (markets.includes("x402")) cands.push(...(await bazaarCandidates(errors)).cands);
  const agents = loadAgents();
  const focus = seedFocus();
  const { picks, skipped } = marketSeedPlan(cands, { graded: gradedKeys(agents), focus, only: seedOnly() });
  const date = new Date().toISOString();
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, "plan.json"), JSON.stringify({ date, markets, focus, errors, totals: marketSeedTotals(picks), picks, skipped }, null, 2) + "\n");
  const md = marketSeedMarkdown(date.slice(0, 10), picks, skipped, focus);
  fs.writeFileSync(path.join(OUT, "plan.md"), md);
  report(md);
  if (errors.length) console.error(`Listing errors: ${errors.join(" | ")}`);
  if (mode === "plan") return;

  const gate = gradeGate();
  if (gate) {
    report(`Not grading: ${gate}. Nothing was paid.`);
    return;
  }
  if (!picks.length) {
    report("Nothing to grade.");
    return;
  }

  // Write each pick's task and add it to the catalogue.
  const taken = new Set(agents.map((a) => a.id));
  const added: AgentConfig[] = [];
  for (const p of picks) {
    const c = p.candidate;
    try {
      const written = await writeTasks(
        { id: 0, name: c.name, capabilities_description: c.whatItDoes.slice(0, 4000) } as Parameters<typeof writeTasks>[0],
        seedRequest(c.suggestedRequest, focus),
        MARKET_SEED_WRITTEN,
      );
      const id = seedAgentId(c.name, p.market, taken);
      taken.add(id);
      bankSpend(id, new Date().toISOString(), { what: "questions" });
      added.push(seedAgentConfig(p, id, written.description, researchTasks(written.tasks, focus)));
    } catch (e) {
      console.error(`${c.name}: couldn't write a task (${(e as Error).message}); left out, nothing paid.`);
    }
  }
  if (!added.length) {
    report("No task could be written for any pick. Nothing was paid.");
    return;
  }
  fs.writeFileSync(AGENTS_FILE, JSON.stringify([...agents, ...added], null, 2) + "\n");

  // One grading run for all of them, so the spend caps cover the whole batch.
  try {
    execFileSync("npx", ["tsx", "scripts/grade.ts", ...added.map((a) => a.id)], { stdio: "inherit", env: { ...process.env, NODE_USE_ENV_PROXY: "1", GRADE_ORIGIN: "unsolicited" } });
  } catch (e) {
    console.error(`Grading run ended with an error: ${(e as Error).message}`);
  }

  // Keep only the agents whose run was saved, and stamp those runs as chosen by us.
  const graded: string[] = [];
  for (const a of added) {
    const rep = loadReport(a.id);
    const run = rep.runs.at(-1);
    if (!run) continue;
    if (!run.origin) {
      run.origin = "unsolicited";
      saveReport(rep);
    }
    graded.push(a.id);
  }
  // A test that stopped early keeps its agent, so the answers already paid for can be carried on (grade.ts --resume).
  const started = added.filter((a) => !graded.includes(a.id) && loadUnfinished(a.id));
  const keep = new Set([...graded, ...started.map((a) => a.id)]);
  const now = loadAgents().filter((a) => !added.some((x) => x.id === a.id) || keep.has(a.id));
  fs.writeFileSync(AGENTS_FILE, JSON.stringify(now, null, 2) + "\n");
  report(
    `Graded ${graded.length} of ${added.length}: ${graded.join(", ") || "none"}.` +
      (started.length ? ` Not finished, saved to carry on: ${started.map((a) => a.name).join(", ")}.` : "") +
      (added.length > keep.size ? ` Not saved (missed a task, or couldn't be paid): ${added.filter((a) => !keep.has(a.id)).map((a) => a.name).join(", ")}.` : ""),
  );
}

if (process.argv[1]?.endsWith("market-seed.ts")) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
