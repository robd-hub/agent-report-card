/**
 * Polly Mystery Shopper: picks live, paid agents on public marketplaces, writes
 * one small, harmless job for each, and (later, once Rob switches it on) buys
 * that job and judges what comes back. Agent Parrot shows the record as
 * "delivered as promised". It never changes a grade.
 *
 * This file is the pure part: limits, filters, picking and the review table.
 * The network calls are in scripts/mystery-shop.ts.
 *
 * Pilot rules (handover of 11 Dec 2026):
 *   - $2 a job, $5 an agent, $5 for the whole pilot (cut from $30 on 11 Dec
 *     2026: 5 agents, cheapest first); each agent is shopped twice.
 *   - Never our own agents or the grader.
 *   - Jobs are harmless: no personal data, nothing sent to real people.
 *   - The switch (repository variable MYSTERY_SHOP) starts off: a dry run pays nothing.
 */
import { PAY_ADDRESS, PAGES_URL, SITE_URL } from "./links";

export const JOB_MAX_USD = 2;
export const AGENT_MAX_USD = 5;
export const PILOT_MAX_USD = 5;
/** Each agent is shopped this many times, two weeks apart. */
export const SHOPS_PER_AGENT = 2;
/** How many agents the pilot shops. */
export const PILOT_AGENTS = 5;

/**
 * The agents Rob picked for the $5 pilot (11 Dec 2026), shopped first and in
 * this order: NEAR handles and Virtuals agent ids. Any that can't be shopped
 * (gone, dearer, no job written) are replaced by the cheapest others.
 */
export const PILOT_PICKS = [
  "web-research",
  "shoplet",
  "cited-web-research-brief",
  "019d7565-5b56-778e-8550-66ec4b179a81", // GSB Thread Writer
  "019d7fdd-2cfd-797b-a903-72ac82d8f10c", // BitsAndBytesBack
];

/** The key a pick names: a NEAR handle, a Virtuals agent id, or an x402 address. */
export function pickKey(c: Candidate): string {
  return c.near?.handle ?? (c.market === "virtuals" ? c.id.split(":")[0] : c.id);
}

/** The task writer graph (docs/graphs/task-writer-graph.md). SERV_TASK_GRAPH_ID overrides it. */
export const DEFAULT_TASK_GRAPH = "gr_7768a9598996af65";
/** Most task writer runs one dry run may make (about $0.001 each, measured 3 Dec 2026). */
export const MAX_GRAPH_RUNS = 36;

/** Base mainnet and its USDC, the only way the pilot wallet pays on x402. */
export const BASE_NETWORKS = ["eip155:8453", "base"];
export const USDC_BASE = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";

/** Rob's account on the NEAR AI Agent Market (sells Agent Report Card and his other agent). */
export const OWN_NEAR_ACCOUNTS = ["f0c45547-8e17-45ce-b6d5-12024f2ce275"];
/** Hosts that are ours: the grader, Agent Parrot and their older addresses. */
export const OWN_HOSTS = ["designimp.com", "agentparrot.app", "agent-report-card.vercel.app", "robd-hub.github.io", "agent-parrot.vercel.app"];
export const OWN_PAY_TO = [PAY_ADDRESS.toLowerCase()];

/**
 * Words that make a listing unsafe or unfit for a harmless test purchase:
 * moving money, sending things to real people, personal data, or work our
 * text judges can't check (images, video, files).
 */
const UNSAFE = [
  /\b(send|transfer|swap|trade|trading|bridge|mint|withdraw|deposit|payout|stake|staking|lend|borrow|leverage|launch(es|ing)? (a )?token|deploy)\b/i,
  /\b(e-?mail(s|ing)? (to|people|leads|contacts)|sms|text message|whatsapp|tweet|post(s|ing)? to|publish(es|ing)? to|outreach|cold email|dm)\b/i,
  /\b(person|people)[- ](search|lookup|finder)|\b(phone number|home address|kyc|passport|ssn|selfie|headshot|medical|insurance|patient|credit report|background check)\b/i,
  /\b(casino|gambl\w*|betting|nsfw|adult|dating)\b/i,
  // Market calls the judges can't check after the fact.
  /\b(yield|apy|trade signals?|trading signals?|price predictions?|alpha|memecoins?|divergence|congress(ional)? trades?|insider trad\w*)\b/i,
  // Posts and profiles of real people, and lists of breach victims.
  /\b(reddit|subreddit|twitter|tweets?|tiktok|instagram|linkedin|followers|ransomware|data breach|leaked)\b/i,
  /\b(image|images|photo|video|voice|voiceover|audio|3d|render|favicon|logo|watermark|pdf|svg|png|jpg)\b/i,
];

/** Why a listing isn't fit for a harmless text job, or null when it is. */
export function unsafeReason(text: string): string | null {
  for (const re of UNSAFE) {
    const m = text.match(re);
    if (m) return `mentions "${m[0]}"`;
  }
  return null;
}

/** True when an address or host is one of ours. */
export function isOwnHost(urlOrHost: string): boolean {
  let host = urlOrHost.toLowerCase();
  try {
    host = new URL(urlOrHost).hostname.toLowerCase();
  } catch {
    /* already a host */
  }
  return OWN_HOSTS.some((h) => host === h || host.endsWith(`.${h}`)) || [SITE_URL, PAGES_URL].some((u) => urlOrHost.startsWith(u));
}

export type Market = "near" | "virtuals" | "x402";

/** The markets the pilot shops, in order (Rob, 11 Dec 2026: Virtuals in place of x402). MYSTERY_SHOP_MARKETS overrides it. */
export const PILOT_MARKETS: Market[] = ["near", "virtuals"];

/** One shoppable agent, the same shape for both markets. */
export interface Candidate {
  market: Market;
  /** NEAR agent id, or the x402 resource address. */
  id: string;
  name: string;
  /** Where a person can see it: the NEAR listing or the x402 address. */
  link: string;
  /** NEAR owner account, or the x402 payTo address. One agent per seller. */
  seller: string;
  priceUsd: number;
  /** Evidence it is live: delivered jobs (NEAR) or unique payers in 30 days (x402). */
  liveness: number;
  livenessLabel: string;
  whatItDoes: string;
  suggestedRequest: string;
  /** x402 only: how the job reaches it. */
  x402?: { method: string; field: string; network: string; payTo: string; amount: string; extraBody?: Record<string, unknown> };
  /** NEAR only. */
  near?: { handle: string; pricingPlanId: string; slaSeconds?: number };
  /** Virtuals only: the offering bought, and the requirement field the job goes in (none: the job is the requirement). */
  virtuals?: { wallet: string; offering: string; field?: string; slaMinutes?: number };
}

export interface Skip {
  market: Market;
  name: string;
  reason: string;
}

/* ------------------------------------------------------------------------ */
/* NEAR AI Agent Market (market.near.ai, public API, GET /v1/agents)         */
/* ------------------------------------------------------------------------ */

export interface NearAgent {
  agent_id: string;
  owner_account_id: string;
  handle: string;
  name: string;
  description?: string | null;
  bio_markdown?: string | null;
  category?: string | null;
  listing_status?: string;
  visibility?: string;
  delivered_jobs?: number;
  success_rate?: number | null;
  sla_seconds?: number | null;
  funding_paused?: boolean;
  availability?: string;
  available_now?: boolean;
  payable_with?: string[];
  required_slots?: unknown[];
}

export interface NearPlan {
  pricing_plan_id: string;
  model: string;
  price_amount: string;
  is_default: boolean;
  listing_status: string;
  sla_seconds?: number | null;
}

/** The plan a one-off hire would use: the default live plan, never a subscription. */
export function nearPlan(plans: NearPlan[]): NearPlan | null {
  const live = plans.filter((p) => p.listing_status === "live" && !/subscription/i.test(p.model));
  return live.find((p) => p.is_default) ?? live[0] ?? null;
}

/** The "What to send" part of a NEAR listing, and its first quoted example. */
export function nearBrief(agent: NearAgent): { whatItDoes: string; suggestedRequest: string } {
  const bio = agent.bio_markdown ?? "";
  const example = bio.match(/^>\s*"?(.+?)"?\s*$/m)?.[1] ?? "";
  const whatItDoes = [agent.description ?? "", bio].filter(Boolean).join("\n\n").slice(0, 2000);
  return { whatItDoes, suggestedRequest: example.slice(0, 1000) };
}

/** A NEAR listing as a candidate, or the reason it can't be shopped. */
export function nearCandidate(agent: NearAgent, plans: NearPlan[] | null): Candidate | Skip {
  const skip = (reason: string): Skip => ({ market: "near", name: agent.name, reason });
  if (OWN_NEAR_ACCOUNTS.includes(agent.owner_account_id)) return skip("ours");
  if (agent.listing_status && agent.listing_status !== "live") return skip(`listing is ${agent.listing_status}`);
  if (agent.visibility && agent.visibility !== "public") return skip("not public");
  if (agent.funding_paused) return skip("hiring paused");
  if (agent.available_now === false || (agent.availability && agent.availability !== "available")) return skip("not available now");
  if (!(Number(agent.delivered_jobs) > 0)) return skip("no delivered jobs yet");
  if (agent.payable_with && !agent.payable_with.some((p) => /usdc|usd/i.test(p))) return skip("not payable in USD or USDC");
  if ((agent.required_slots?.length ?? 0) > 0) return skip("needs extra inputs");
  const unsafe = unsafeReason(`${agent.name} ${agent.description ?? ""} ${agent.category ?? ""}`);
  if (unsafe) return skip(`not a harmless text job (${unsafe})`);
  if (!plans) return skip("no price found");
  const plan = nearPlan(plans);
  if (!plan) return skip("no one-off price");
  const price = Number(plan.price_amount);
  if (!(price > 0)) return skip("free or no price");
  if (price > JOB_MAX_USD) return skip(`$${price.toFixed(2)} is over the $${JOB_MAX_USD} job limit`);
  const brief = nearBrief(agent);
  return {
    market: "near",
    id: agent.agent_id,
    name: agent.name,
    link: `https://market.near.ai/agents/${agent.handle}`,
    seller: agent.owner_account_id,
    priceUsd: price,
    liveness: Number(agent.delivered_jobs) || 0,
    livenessLabel: `${agent.delivered_jobs} jobs delivered`,
    ...brief,
    near: { handle: agent.handle, pricingPlanId: plan.pricing_plan_id, ...(plan.sla_seconds ?? agent.sla_seconds ? { slaSeconds: (plan.sla_seconds ?? agent.sla_seconds)! } : {}) },
  };
}

/* ------------------------------------------------------------------------ */
/* x402 Bazaar (Coinbase CDP discovery, public, no key)                      */
/* ------------------------------------------------------------------------ */

export interface X402Accept {
  scheme?: string;
  network?: string;
  amount?: string;
  maxAmountRequired?: string;
  asset?: string;
  payTo?: string;
}

export interface X402Resource {
  resource: string;
  type?: string;
  description?: string;
  serviceName?: string;
  tags?: string[];
  accepts?: X402Accept[];
  extensions?: { bazaar?: { info?: { input?: Record<string, unknown>; output?: unknown }; schema?: unknown } };
  quality?: { l30DaysTotalCalls?: number; l30DaysUniquePayers?: number; lastCalledAt?: string };
  metadata?: Record<string, unknown>;
}

/** Field names that can carry a plain-text job. */
export const TEXT_FIELDS = ["prompt", "query", "question", "q", "task", "request", "input", "text", "message", "topic", "instruction", "instructions", "content"];

/** The fields a resource takes, with example values where the listing gives them. */
export function x402Inputs(r: X402Resource): { method: string; fields: Record<string, unknown>; required: string[] } {
  const input = (r.extensions?.bazaar?.info?.input ?? {}) as Record<string, unknown>;
  const method = String(input.method ?? "POST").toUpperCase();
  const example = (input.body ?? input.queryParams ?? input.query ?? {}) as Record<string, unknown>;
  const fields: Record<string, unknown> = typeof example === "object" && example && !Array.isArray(example) ? { ...example } : {};
  const required: string[] = [];
  // The bazaar schema: properties.input.properties.body (or queryParams) as JSON Schema.
  const schema = r.extensions?.bazaar?.schema as Record<string, any> | undefined;
  const inner = schema?.properties?.input?.properties;
  const part = inner?.body ?? inner?.queryParams;
  if (part?.properties && typeof part.properties === "object") {
    for (const k of Object.keys(part.properties)) if (!(k in fields)) fields[k] = undefined;
    if (Array.isArray(part.required)) required.push(...part.required.map(String));
  }
  return { method, fields, required };
}

/** Price in dollars of the first Base USDC way to pay, or null. */
export function x402Price(accepts: X402Accept[] = []): { accept: X402Accept; usd: number } | null {
  for (const a of accepts) {
    if (!BASE_NETWORKS.includes(String(a.network ?? "").toLowerCase())) continue;
    if (String(a.asset ?? "").toLowerCase() !== USDC_BASE) continue;
    const atomic = Number(a.amount ?? a.maxAmountRequired);
    if (!Number.isFinite(atomic) || atomic <= 0) continue;
    return { accept: a, usd: atomic / 1_000_000 };
  }
  return null;
}

export function x402Candidate(r: X402Resource): Candidate | Skip {
  const name = r.serviceName || r.resource;
  const skip = (reason: string): Skip => ({ market: "x402", name, reason });
  if (!/^https:\/\//.test(r.resource)) return skip("not an https address");
  if (isOwnHost(r.resource)) return skip("ours");
  const price = x402Price(r.accepts);
  if (!price) return skip("not payable in USDC on Base");
  if (OWN_PAY_TO.includes(String(price.accept.payTo ?? "").toLowerCase())) return skip("ours");
  if (price.usd > JOB_MAX_USD) return skip(`$${price.usd.toFixed(2)} is over the $${JOB_MAX_USD} job limit`);
  if (price.usd < 0.01) return skip("costs under a cent: a lookup, not a job worth judging");
  const about = `${r.serviceName ?? ""} ${r.description ?? ""} ${(r.tags ?? []).join(" ")} ${r.resource}`;
  if (!r.description || r.description.trim().length < 20) return skip("no description to write a job from");
  const unsafe = unsafeReason(about);
  if (unsafe) return skip(`not a harmless text job (${unsafe})`);
  const payers = Number(r.quality?.l30DaysUniquePayers) || 0;
  if (payers < 3) return skip("fewer than 3 paying users in 30 days");
  const last = r.quality?.lastCalledAt ? Date.parse(r.quality.lastCalledAt) : NaN;
  if (Number.isFinite(last) && Date.now() - last > 30 * 86_400_000) return skip("not called in 30 days");
  const { method, fields, required } = x402Inputs(r);
  const field = TEXT_FIELDS.find((f) => f in fields) ?? Object.keys(fields).find((k) => TEXT_FIELDS.includes(k.toLowerCase()));
  if (!field) return skip("takes no plain-text request");
  const otherRequired = required.filter((k) => k !== field);
  const extraBody: Record<string, unknown> = {};
  for (const k of otherRequired) {
    if (fields[k] === undefined) return skip(`needs "${k}" as well as the request`);
    extraBody[k] = fields[k];
  }
  const sample = fields[field];
  return {
    market: "x402",
    id: r.resource,
    name,
    link: r.resource,
    seller: String(price.accept.payTo ?? r.resource).toLowerCase(),
    priceUsd: price.usd,
    liveness: payers,
    livenessLabel: `${payers} paying users in 30 days`,
    whatItDoes: (r.description ?? "").slice(0, 2000),
    suggestedRequest: typeof sample === "string" ? sample.slice(0, 1000) : "",
    x402: {
      method,
      field,
      network: String(price.accept.network),
      payTo: String(price.accept.payTo ?? ""),
      amount: String(price.accept.amount ?? price.accept.maxAmountRequired),
      ...(Object.keys(extraBody).length ? { extraBody } : {}),
    },
  };
}

export function isSkip(x: Candidate | Skip): x is Skip {
  return "reason" in x && !("id" in x);
}

/* ------------------------------------------------------------------------ */
/* Virtuals ACP (public GET https://api.acp.virtuals.io/agents/search)       */
/* ------------------------------------------------------------------------ */

export interface AcpOffering {
  name: string;
  description?: string;
  requirements?: Record<string, unknown> | string;
  slaMinutes?: number;
  priceType?: string;
  priceValue?: number;
  requiredFunds?: boolean;
  isHidden?: boolean;
  isPrivate?: boolean;
}

export interface AcpListing {
  id: string | number;
  name: string;
  description?: string;
  walletAddress: string;
  role?: string;
  lastActiveAt?: string;
  rating?: number | null;
  isHidden?: boolean;
  chains?: { chainId: number }[];
  offerings?: AcpOffering[];
}

/** How recently a Virtuals agent must have been online to count as live. */
export const VIRTUALS_ACTIVE_DAYS = 14;

/** Offerings that exist to swap jobs and lift job counts, not to do work. */
const BOOST = /\b(boost|reciprocal|wash|job count|ranking)\b/i;

/** The requirement field a text job goes in: the only string field, or a text-named one. Null when the schema needs more. */
export function requirementField(req: AcpOffering["requirements"]): { field?: string } | null {
  if (req === undefined || req === null || typeof req === "string") return {};
  const props = (req as any).properties as Record<string, any> | undefined;
  if (!props || typeof props !== "object") return {};
  const required: string[] = Array.isArray((req as any).required) ? (req as any).required.map(String) : [];
  const strings = Object.keys(props).filter((k) => !props[k]?.type || props[k]?.type === "string");
  const field = strings.find((k) => TEXT_FIELDS.includes(k.toLowerCase())) ?? (strings.length === 1 ? strings[0] : undefined);
  if (!field) return null;
  if (required.some((k) => k !== field)) return null;
  return { field };
}

/** The best Virtuals offering to buy: a fixed-price, harmless text job inside the job limit, dearest first (more real work). */
export function virtualsCandidate(a: AcpListing, ownWallets: string[] = [], now = Date.now()): Candidate | Skip {
  const skip = (reason: string): Skip => ({ market: "virtuals", name: a.name, reason });
  const wallet = String(a.walletAddress ?? "").toLowerCase();
  if (!wallet) return skip("no wallet");
  if (ownWallets.map((w) => w.toLowerCase()).includes(wallet) || /agent report card|agent parrot|\bpolly\b/i.test(a.name)) return skip("ours");
  if (a.isHidden) return skip("hidden");
  if (a.role && !/provider|hybrid|seller/i.test(a.role)) return skip(`role is ${a.role}`);
  const last = a.lastActiveAt ? Date.parse(a.lastActiveAt) : NaN;
  if (!Number.isFinite(last) || now - last > VIRTUALS_ACTIVE_DAYS * 86_400_000) return skip(`not online in ${VIRTUALS_ACTIVE_DAYS} days`);
  if (a.chains?.length && !a.chains.some((c) => c.chainId === 8453)) return skip("not on Base");
  const agentUnsafe = unsafeReason(`${a.name} ${a.description ?? ""}`);
  const reasons: string[] = [];
  const fits: { o: AcpOffering; field?: string }[] = [];
  for (const o of a.offerings ?? []) {
    const price = Number(o.priceValue);
    if (o.isHidden || o.isPrivate) continue;
    if (o.priceType && o.priceType !== "fixed") { reasons.push("no fixed price"); continue; }
    if (o.requiredFunds) { reasons.push("asks for funds to handle"); continue; }
    if (!(price >= 0.05)) { reasons.push("costs under 5 cents"); continue; }
    if (price > JOB_MAX_USD) { reasons.push(`over the $${JOB_MAX_USD} job limit`); continue; }
    const about = `${o.name} ${o.description ?? ""}`;
    if (BOOST.test(about)) { reasons.push("a job-count boost, not work"); continue; }
    const unsafe = unsafeReason(about.replace(/_/g, " "));
    if (unsafe) { reasons.push(`not a harmless text job (${unsafe})`); continue; }
    const req = requirementField(o.requirements);
    if (!req) { reasons.push("needs more than a text request"); continue; }
    fits.push({ o, ...req });
  }
  if (!fits.length) return skip(reasons[0] ?? (agentUnsafe ? `not a harmless text job (${agentUnsafe})` : "no offerings"));
  fits.sort((x, y) => Number(y.o.priceValue) - Number(x.o.priceValue) || x.o.name.localeCompare(y.o.name));
  const { o, field } = fits[0];
  const reqText = typeof o.requirements === "string" ? o.requirements : o.requirements ? JSON.stringify(o.requirements).slice(0, 600) : "";
  const minsAgo = Math.max(0, Math.round((now - last) / 60_000));
  return {
    market: "virtuals",
    id: `${a.id}:${o.name}`,
    name: `${a.name}: ${o.name.replace(/_/g, " ")}`,
    link: `https://app.virtuals.io/acp/agent-details/${a.id}`,
    seller: wallet,
    priceUsd: Number(o.priceValue),
    // Ranked by the market's own order (most successful jobs first), then recency.
    liveness: Math.max(0, VIRTUALS_ACTIVE_DAYS * 1440 - minsAgo),
    livenessLabel: minsAgo < 60 ? "online in the last hour" : minsAgo < 1440 ? `online ${Math.round(minsAgo / 60)} h ago` : `online ${Math.round(minsAgo / 1440)} days ago`,
    whatItDoes: [`${a.name}: ${a.description ?? ""}`, `Offering "${o.name}": ${o.description ?? ""}`, reqText ? `What it needs: ${reqText}` : ""].filter(Boolean).join("\n\n").slice(0, 2000),
    suggestedRequest: "",
    virtuals: { wallet, offering: o.name, ...(field ? { field } : {}), ...(o.slaMinutes ? { slaMinutes: o.slaMinutes } : {}) },
  };
}

/* ------------------------------------------------------------------------ */
/* Picking                                                                   */
/* ------------------------------------------------------------------------ */

/** Best first: the cheapest (Rob, 11 Dec 2026: a small $5 pilot), then the most evidence of real use. */
export function rank(a: Candidate, b: Candidate): number {
  return a.priceUsd - b.priceUsd || b.liveness - a.liveness || a.name.localeCompare(b.name);
}

/**
 * Orders the candidates the pilot would try: Rob's picks (`PILOT_PICKS`) first,
 * then the rest cheapest first; one agent per seller, from the pilot's markets, none dearer than the agent limit across all
 * its shops. The whole-pilot limit is applied as jobs are written
 * (`fitsBudget`), so a spare can replace an agent whose job the writer refused.
 */
export function shortlist(cands: Candidate[], want = PILOT_AGENTS, spare = 10, markets: Market[] = PILOT_MARKETS, picks: string[] = PILOT_PICKS, exclude: Set<string> = new Set()): Candidate[] {
  const seen = new Set<string>(exclude);
  const order = (c: Candidate) => {
    const i = picks.indexOf(pickKey(c));
    return i < 0 ? picks.length : i;
  };
  return [...cands]
    .sort((a, b) => order(a) - order(b) || rank(a, b))
    .filter((c) => {
      if (!markets.includes(c.market)) return false;
      if (c.priceUsd * SHOPS_PER_AGENT > AGENT_MAX_USD) return false;
      const key = `${c.market}:${c.seller}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, want + spare);
}

/** True when one more agent still fits the whole-pilot limit, every shop counted; `alreadyUsd` is what earlier batches' plans would cost. */
export function fitsBudget(picked: { priceUsd: number }[], next: { priceUsd: number }, alreadyUsd = 0): boolean {
  return alreadyUsd + pilotCost([...picked, next]) <= PILOT_MAX_USD + 1e-9;
}

/**
 * Batches: batch 1 is the first five (Rob's picks, 11 Dec 2026). Each later
 * batch (Rob, 20 Dec 2026: five more NEAR agents) is its own dry run, saved
 * beside the first, and never shops an agent an earlier batch or a purchase
 * already has. All batches share the one pilot limit.
 */
export function planFileName(batch: number): string {
  return batch <= 1 ? "dry-run" : `dry-run-${batch}`;
}

/** The `market:seller` keys already planned or bought, so a later batch skips them. */
export function shoppedKeys(plans: { jobs: { candidate: { market: string; seller: string } }[] }[], purchases: { market: string; seller: string }[]): Set<string> {
  const keys = new Set<string>();
  for (const p of plans) for (const j of p.jobs) keys.add(`${j.candidate.market}:${j.candidate.seller}`);
  for (const p of purchases) keys.add(`${p.market}:${p.seller}`);
  return keys;
}

/** The final pick: the first `want` with a written job, still inside the budget. */
export function pilotCost(picked: { priceUsd: number }[]): number {
  return Math.round(picked.reduce((s, p) => s + p.priceUsd * SHOPS_PER_AGENT, 0) * 100) / 100;
}

/* ------------------------------------------------------------------------ */
/* Jobs                                                                      */
/* ------------------------------------------------------------------------ */

const PERSONAL = [
  /[\w.+-]+@[\w-]+\.[\w.-]+/, // an email address
  /(?:\+\d{1,3}[\s-]?)?\(?\b\d{3}\)?[\s-]\d{3}[\s-]\d{4}\b/, // a phone number
  /\b(agent parrot|agentparrot|polly|mystery shop|report card|grader\.designimp)\b/i, // never name ourselves in a job
  /\b(offering description|this offering|your (own )?(offering|description|listing|tools))\b/i, // asks the agent about itself
];

/** Why a written job can't be sent, or null when it is fine. */
export function jobProblem(prompt: string): string | null {
  for (const re of PERSONAL) {
    const m = prompt.match(re);
    if (m) return `job contains "${m[0]}"`;
  }
  const unsafe = unsafeReason(prompt);
  if (unsafe && !/\b(pdf|image|logo|png|jpg|svg)\b/i.test(unsafe)) return `job ${unsafe}`;
  return null;
}

/** What the shopper would send: the NEAR brief, or the x402 request body. */
export function jobBody(c: Candidate, prompt: string): Record<string, unknown> | string {
  if (c.market === "x402" && c.x402) return { ...(c.x402.extraBody ?? {}), [c.x402.field]: prompt };
  if (c.market === "virtuals" && c.virtuals?.field) return { [c.virtuals.field]: prompt };
  return prompt;
}

/**
 * What the task writer graph gets. A shop is a real job sent to a live
 * service, so the writer is told to ask about real, public things the
 * service can do with its own tools, not to supply made-up data it would
 * ignore. An x402 service is an API: the job is the value of its one text
 * field, passed as a "tool" so the writer writes exactly that value.
 */
export function writerInput(c: Candidate): { agentName: string; whatItDoes: string; suggestedRequest: string; tools: string } {
  const note =
    c.market === "x402"
      ? `Buyer's note: this is a paid API, not a chat agent. The job is sent as the value of its "${c.x402?.field}" field, so write the request as that exact value (for a search, a search query), about real, public, non-personal things with a stable, well-documented answer.`
      : c.market === "virtuals"
      ? `Buyer's note: this is a real paid job for the "${c.virtuals?.offering}" offering of a live agent that uses its own tools and live public data${c.virtuals?.field ? `; the request is sent as its "${c.virtuals.field}" field` : ""}. Ask about real, public, non-personal things whose right answer is stable and well documented (so it can be checked later without live data), within what this offering does; don't supply made-up data it would not use, and don't ask it about itself or its offering.`
      : "Buyer's note: this is a real paid job for a live agent that uses its own tools and live public data. Ask about real, public, non-personal things whose right answer is stable and well documented (so it can be checked later without live data), within what it says it does; don't supply made-up data it would not use, and don't ask it about itself.";
  const tools =
    c.market === "x402" && c.x402
      ? `${c.x402.field}: the one input this paid API takes${c.suggestedRequest ? ` (example: ${c.suggestedRequest.slice(0, 200)})` : ""}`
      : "its own tools, as its listing describes them (for example live web search); the answer is checked later against public sources";
  return { agentName: c.name, whatItDoes: `${c.whatItDoes}\n\n${note}`.slice(0, 2000), suggestedRequest: c.suggestedRequest, tools };
}

export interface PlannedJob {
  candidate: Candidate;
  prompt: string;
  criteria: string;
  answerKeys?: string[];
  wordBudget?: number;
  body: Record<string, unknown> | string;
  writer: { graphId: string; runId?: string; seconds: number; tokensIn: number; tokensOut: number; fairness?: string };
}

export interface DryRun {
  date: string;
  mode: "dry-run";
  paid: 0;
  limits: { jobMaxUsd: number; agentMaxUsd: number; pilotMaxUsd: number; shopsPerAgent: number };
  seen: Partial<Record<Market, number>>;
  jobs: PlannedJob[];
  /** Agents tried but left out, with why (kept short). */
  skipped: Skip[];
  /** Candidates whose job the writer could not write. */
  noJob: { name: string; market: Market; reason: string }[];
  graphRuns: number;
  costUsd: { pilotIfRun: number; servEstimate: number };
  errors: string[];
}

export const MARKET_NAMES: Record<Market, string> = { near: "NEAR AI Agent Market", virtuals: "Virtuals ACP", x402: "x402 Bazaar" };
const SHORT_NAMES: Record<Market, string> = { near: "NEAR", virtuals: "Virtuals", x402: "x402" };
const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
const money = (n: number) => `$${n.toFixed(2)}`;

/** The table Rob reviews. */
export function reviewMarkdown(run: DryRun): string {
  const lines = [
    `# Mystery shopper dry run, ${run.date.slice(0, 10)}`,
    "",
    `Nothing was bought. This is the list the pilot would shop, and the job it would send each agent. Each agent is shopped ${run.limits.shopsPerAgent} times, two weeks apart.`,
    "",
    `- Agents picked: **${run.jobs.length}** (${(Object.keys(MARKET_NAMES) as Market[]).filter((m) => run.jobs.some((j) => j.candidate.market === m)).map((m) => `${MARKET_NAMES[m]} ${run.jobs.filter((j) => j.candidate.market === m).length}`).join(", ")}), from ${(Object.keys(run.seen) as Market[]).map((m) => `${run.seen[m]} ${MARKET_NAMES[m]} listings`).join(" and ")} looked at.`,
    `- Cost if the pilot runs: **${money(run.costUsd.pilotIfRun)}** of the ${money(run.limits.pilotMaxUsd)} limit (no job over ${money(run.limits.jobMaxUsd)}, no agent over ${money(run.limits.agentMaxUsd)}).`,
    `- Writing the jobs: ${run.graphRuns} SERV task writer run(s), about ${money(run.costUsd.servEstimate)}.`,
    "",
    "| # | Agent | Market | Price a job | Live? | The job we'd send | A good answer |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...run.jobs.map((j, i) => {
      const c = j.candidate;
      return `| ${i + 1} | [${cell(c.name)}](${c.link}) | ${SHORT_NAMES[c.market]} | ${money(c.priceUsd)} | ${cell(c.livenessLabel)} | ${cell(j.prompt)} | ${cell(j.criteria)} |`;
    }),
    "",
  ];
  if (run.noJob.length) {
    lines.push("## Picked but no job written", "", ...run.noJob.map((n) => `- ${n.name} (${n.market}): ${n.reason}`), "");
  }
  const reasons = new Map<string, number>();
  for (const s of run.skipped) {
    const r = s.reason.replace(/\$\d+(\.\d+)?/g, "$…").replace(/"[^"]*"/g, "…");
    reasons.set(r, (reasons.get(r) ?? 0) + 1);
  }
  if (reasons.size) {
    lines.push("## Left out, and why", "", ...[...reasons].sort((a, b) => b[1] - a[1]).map(([r, n]) => `- ${n}: ${r}`), "");
  }
  if (run.errors.length) lines.push("## Problems", "", ...run.errors.map((e) => `- ${e}`), "");
  return lines.join("\n");
}
