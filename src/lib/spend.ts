import fs from "node:fs";
import path from "node:path";
import { REPPO_CREDITS_EACH } from "./reppo";
import { takeMeter, type Meter } from "./meter";

/**
 * What each full test really cost us: data/spend/<agent id>.json, one entry per test. Tests that failed or were never
 * published are in it too, because those are paid for as well. It never changes a grade.
 */
export interface SpendEntry {
  /** The test's date (GradingRun.date), or when the questions were written. */
  date: string;
  what: "test" | "questions";
  /** How the last try ended. */
  end?: string;
  serv: Meter;
  /** From SERV's price list. Null when a model isn't in SERV_PRICES. */
  servUsd: number | null;
  /** Answers Reppo took, and their price. */
  reppo: { scores: number; credits: number; usd: number };
  usd: number | null;
}

/** US dollars per million tokens, in and out (docs.openserv.ai/serv-reasoning/models, checked 29 Dec 2026). */
export const SERV_PRICES: Record<string, { in: number; out: number }> = {
  "gpt-5.4-mini": { in: 1, out: 6 },
  "gpt-5.4": { in: 3.25, out: 20 },
  "gemini-3.1-pro-preview": { in: 2.5, out: 16 },
};
/** Reppo, pay as you go: 2,000 credits a dollar. */
export const REPPO_USD_PER_CREDIT = 1 / 2000;

const round = (n: number) => Math.round(n * 10_000) / 10_000;

export function servUsd(m: Meter): number | null {
  let usd = 0;
  for (const [model, u] of Object.entries(m)) {
    const p = SERV_PRICES[model];
    if (!p) return null;
    usd += (u.inputTokens * p.in + u.outputTokens * p.out) / 1e6;
  }
  return round(usd);
}

const dir = () => path.resolve(process.cwd(), process.env.ARC_DATA_DIR || "data", "spend");

export function loadSpend(agentId: string): SpendEntry[] {
  const file = path.join(dir(), `${agentId}.json`);
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as { tests: SpendEntry[] }).tests : [];
}

export function listSpend(): string[] {
  return fs.existsSync(dir()) ? fs.readdirSync(dir()).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort() : [];
}

/** Adds everything spent since the last call to one test's entry. Carrying a test on adds to the same entry. */
export function bankSpend(agentId: string, date: string, more: { what?: SpendEntry["what"]; end?: string; reppoScores?: number } = {}): void {
  const used = takeMeter();
  const what = more.what ?? "test";
  const tests = loadSpend(agentId);
  let e = tests.find((t) => t.date === date && t.what === what);
  // Nothing new to write down.
  if (!Object.keys(used).length && !more.reppoScores && !(e && more.end)) return;
  if (!e) tests.push((e = { date, what, serv: {}, servUsd: 0, reppo: { scores: 0, credits: 0, usd: 0 }, usd: 0 }));
  for (const [model, u] of Object.entries(used)) {
    const m = (e.serv[model] ??= { calls: 0, inputTokens: 0, outputTokens: 0 });
    m.calls += u.calls;
    m.inputTokens += u.inputTokens;
    m.outputTokens += u.outputTokens;
    if (u.unreported) m.unreported = (m.unreported ?? 0) + u.unreported;
  }
  e.reppo.scores += more.reppoScores ?? 0;
  e.reppo.credits = e.reppo.scores * REPPO_CREDITS_EACH;
  e.reppo.usd = round(e.reppo.credits * REPPO_USD_PER_CREDIT);
  e.servUsd = servUsd(e.serv);
  e.usd = e.servUsd === null ? null : round(e.servUsd + e.reppo.usd);
  if (more.end) e.end = more.end;
  fs.mkdirSync(dir(), { recursive: true });
  const file = path.join(dir(), `${agentId}.json`);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ agentId, tests }, null, 2) + "\n");
  fs.renameSync(`${file}.tmp`, file);
}

const money = (n: number | null) => (n === null ? "unknown" : `$${n.toFixed(2)}`);

/** One entry on one line. */
export function spendLine(agentId: string, e: SpendEntry): string {
  const sum = (f: (m: Meter[string]) => number) => Object.values(e.serv).reduce((n, m) => n + f(m), 0);
  const missing = sum((m) => m.unreported ?? 0);
  const serv = `SERV ${money(e.servUsd)} for ${sum((m) => m.calls)} calls${missing ? `, ${missing} without a token count` : ""}`;
  return `${agentId}, ${e.what} of ${e.date.slice(0, 16).replace("T", " ")} UTC: ${money(e.usd)} (${serv}; Reppo ${money(e.reppo.usd)} for ${e.reppo.scores} scores)${e.end ? `, ${e.end}` : ""}`;
}
