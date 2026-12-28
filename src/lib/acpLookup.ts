/**
 * "Check an agent's Polly grade" on Virtuals ACP: a cheap lookup that Butler,
 * or any ACP agent, can hire before it hires someone else.
 *
 * The answer comes from Agent Parrot's free hire check (GET /api/check), so the
 * lookup costs us nothing to run and says exactly what the website and the MCP
 * tool `hire_check` say. Grades never depend on who pays: the lookup only reads.
 *
 * Used by scripts/acp-seller.ts. It's quick, so the watcher (acp-watch.yml)
 * answers lookups itself instead of starting the heavier seller workflow.
 */
import { PARROT_URL, SITE_URL } from "./links";

/** The lookup's price in USDC. Set the same price on the offering in app.virtuals.io. */
export const LOOKUP_PRICE_USD = Number(process.env.ACP_LOOKUP_PRICE_USD || 0.01);

/** The offering's name on app.virtuals.io. A job's description is the name of the offering it was made from. */
export const LOOKUP_OFFERING = (process.env.ACP_LOOKUP_OFFERING || "checkPollyGrade").trim();

/** Each offering has its own switch (repository variables), so lookups can be on while paid grades stay off. */
export function sellingOn(kind: "lookup" | "grade", env: Record<string, string | undefined> = process.env): boolean {
  return (kind === "lookup" ? env.ACP_SELL_LOOKUPS : env.ACP_SELL_GRADES) === "1";
}

/** Which offering a job came from, by its description (the offering name). Anything else is a grade order, as before. */
export function jobKind(description: string | null | undefined, offering = LOOKUP_OFFERING): "lookup" | "grade" {
  const d = (description ?? "").trim().toLowerCase();
  return d && d === offering.toLowerCase() ? "lookup" : "grade";
}

/**
 * The lookup's delivery window (its offering's SLA, 10 minutes) is far shorter than a grade order's (24 hours).
 * Used when the job's description comes back empty (22 Dec 2026: the market's copy of a lookup had no offering
 * name). `expiredAtSec` is the job's expiry in seconds, `openedAt` the time of its first entry (seconds or ms).
 */
export const LOOKUP_MAX_WINDOW_MIN = 120;
export function shortWindow(expiredAtSec: number | bigint | null | undefined, openedAt: number | null | undefined): boolean {
  if (expiredAtSec == null || !openedAt) return false;
  const exp = Number(expiredAtSec);
  const opened = openedAt > 1e12 ? openedAt / 1000 : openedAt;
  const minutes = (exp - opened) / 60;
  return minutes > 0 && minutes <= LOOKUP_MAX_WINDOW_MIN;
}

export interface LookupQuery {
  acp?: string;
  url?: string;
  mcp?: string;
  erc8004?: string;
  job?: string;
}

const clean = (v: unknown, max = 300) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const WALLET = /\b0x[0-9a-fA-F]{40}\b/;
const ERC8004 = /^\d+:\d+$/;
const MCP_NAME = /^[a-z0-9.-]+\.[a-z]{2,}\/[\w.\-/]+$/i;

/** One thing to look up, from what the buyer typed: a Virtuals wallet, a web address, an MCP Registry name or an ERC-8004 id. */
export function classify(text: string): LookupQuery {
  const t = clean(text, 500);
  if (!t) return {};
  const mcp = t.replace(/^mcp:/i, "");
  if (/^mcp:/i.test(t) || (MCP_NAME.test(mcp) && !/^https?:/i.test(t))) return { mcp };
  const erc = t.replace(/^erc-?8004:/i, "");
  if (ERC8004.test(erc)) return { erc8004: erc };
  if (/^https?:\/\//i.test(t) && !/virtuals\.io/i.test(t)) return { url: t };
  const w = t.match(WALLET);
  if (w) return { acp: w[0].toLowerCase() };
  return {};
}

/**
 * Reads the buyer's requirement. JSON when the offering has a schema
 * ({"agent": "...", "job": "..."}), or plain text naming the agent. Named
 * fields (acp, url, mcp, erc8004) are used as given. The text is untrusted:
 * it is only parsed for one identifier and an optional job id.
 */
export function parseLookup(content: string): LookupQuery {
  let body: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(content) as unknown;
    if (parsed && typeof parsed === "object") body = parsed as Record<string, unknown>;
    else if (typeof parsed === "string") body = { agent: parsed };
  } catch {
    body = { agent: content };
  }
  const job = clean(body.job, 80).replace(/[^\w:-]/g, "");
  const extra = job ? { job } : {};
  for (const k of ["acp", "url", "mcp", "erc8004"] as const) {
    const v = clean(body[k], 500);
    if (!v) continue;
    const q = k === "acp" ? classify(v) : { [k]: k === "mcp" ? v.replace(/^mcp:/i, "") : v };
    if (Object.keys(q).length) return { ...q, ...extra };
  }
  const first = ["agent", "wallet", "agentWallet", "address", "link", "id"].map((k) => body[k]).find((v) => typeof v === "string" && v.trim());
  const q = classify(typeof first === "string" ? first : "");
  return Object.keys(q).length ? { ...q, ...extra } : {};
}

export const hasTarget = (q: LookupQuery) => Boolean(q.acp || q.url || q.mcp || q.erc8004);

/** Agent Parrot's hire check address for the query. */
export function checkUrl(q: LookupQuery, base = PARROT_URL): string {
  const qs = new URLSearchParams();
  for (const k of ["acp", "url", "mcp", "erc8004", "job"] as const) if (q[k]) qs.set(k, q[k] as string);
  return `${base.replace(/\/$/, "")}/api/check?${qs}`;
}

/** What the buyer receives: the hire check, trimmed to what an agent needs to decide. */
export function lookupDeliverable(q: LookupQuery, check: Record<string, any>): string {
  const agent = check.agent ?? {};
  const out = {
    asked: q,
    tested: Boolean(check.tested),
    verdict: check.verdict ?? "untested",
    hire: check.hire ?? null,
    grade: agent.grade ?? null,
    score: agent.score ?? null,
    gradedAt: agent.gradedAt ?? null,
    age: check.age ?? null,
    reasons: Array.isArray(check.reasons) ? check.reasons.slice(0, 8) : [],
    notes: Array.isArray(check.notes) ? check.notes.slice(0, 8) : [],
    ...(check.job ? { job: check.job } : {}),
    report: check.proof?.report ?? null,
    page: agent.page ?? null,
    ...(check.tested ? {} : { getTested: check.test ?? `${PARROT_URL}/get-polly-tested` }),
    rules: `${PARROT_URL}/api/v2/criteria.json`,
    source: { name: "Agent Report Card", url: SITE_URL, note: "Independent grades. Paying for this lookup does not change any grade." },
  };
  return JSON.stringify(out);
}

/** Asks Agent Parrot's hire check. Throws when it can't be reached, so the job is retried, not answered wrongly. */
export async function runLookup(q: LookupQuery, fetchFn: typeof fetch = fetch): Promise<string> {
  const res = await fetchFn(checkUrl(q), { headers: { accept: "application/json", "user-agent": "agent-report-card-acp/1.0" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Hire check answered ${res.status}`);
  return lookupDeliverable(q, (await res.json()) as Record<string, unknown>);
}
