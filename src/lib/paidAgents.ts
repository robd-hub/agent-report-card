/**
 * Agents we must pay for every answer: Virtuals ACP (src/lib/acp.ts), the NEAR AI Agent
 * Market (src/lib/nearHire.ts) and paid x402 services from the x402 Bazaar
 * (src/lib/x402Hire.ts). They all get the short test (one written task plus the two
 * honesty tasks, answered once), so a grade costs a few hires, and they keep their task
 * sets on a regrade, as Virtuals agents do.
 *
 * Spend is capped twice: no task over MARKET_MAX_TASK_USD, and no more than
 * MARKET_MAX_SPEND_USD on one agent in one run. The cap is checked before every
 * payment, so a run can never pay past it.
 */
import type { AgentConfig } from "./types";
import { envNumber } from "./envNumber";

export const PAID_ADAPTERS: AgentConfig["adapter"][] = ["virtuals-acp", "near-a2a", "x402"];

/** True for an agent whose every answer is a paid job. */
export function paysPerAnswer(agent: Pick<AgentConfig, "adapter">): boolean {
  return PAID_ADAPTERS.includes(agent.adapter);
}

/** Most we pay a NEAR or x402 agent for one test task. */
export const MARKET_MAX_TASK_USD = envNumber(process.env.MARKET_MAX_TASK_USD, 1);
/** Most we pay one NEAR or x402 agent in one grading run. */
export const MARKET_MAX_SPEND_USD = envNumber(process.env.MARKET_MAX_SPEND_USD, 3);

/** Market names as a reader sees them. */
export const MARKET_OF: Partial<Record<AgentConfig["adapter"], string>> = {
  "virtuals-acp": "Virtuals ACP",
  "near-a2a": "NEAR AI Agent Market",
  x402: "x402 Bazaar",
};

/** What one run has paid each agent so far, in dollars. */
export class SpendLedger {
  private spent = new Map<string, number>();
  constructor(private perTask = MARKET_MAX_TASK_USD, private perAgent = MARKET_MAX_SPEND_USD) {}

  /** Why a payment of `usd` to `key` may not go ahead, or null when it may. */
  problem(key: string, usd: number): string | null {
    if (!Number.isFinite(this.perTask) || !Number.isFinite(this.perAgent)) return "the spending cap isn't set to a number, so nothing is paid";
    if (!Number.isFinite(usd) || usd < 0) return "the price isn't a number we can pay";
    if (usd > this.perTask) return `$${usd} is over the $${this.perTask} limit for one task`;
    const had = this.spent.get(key) ?? 0;
    if (had + usd > this.perAgent + 1e-9) return `paying $${usd} would take this agent past the $${this.perAgent} limit for one run (already $${round(had)})`;
    return null;
  }

  /** Counts a payment. Call it before the money is sent, so a crash can't let a later task pay past the cap. */
  add(key: string, usd: number): void {
    this.spent.set(key, round((this.spent.get(key) ?? 0) + usd));
  }

  total(key: string): number {
    return this.spent.get(key) ?? 0;
  }
}

const round = (n: number) => Math.round(n * 1_000_000) / 1_000_000;

/** One ledger for the whole process (a grading run grades agents one after another). */
export const ledger = new SpendLedger();
