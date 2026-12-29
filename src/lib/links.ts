/**
 * The public address of the site, for every link that leaves it: report pages,
 * badges, bot replies, listings and share pictures. Vercel serves the whole site
 * and the API here. GitHub Pages keeps a static copy at PAGES_URL, and old links
 * to it keep working, but new links point here.
 */
export const SITE_URL = "https://grader.designimp.com";
/** The static GitHub Pages copy. Older badges and cards link here; it stays up. */
export const PAGES_URL = "https://robd-hub.github.io/agent-report-card";

/**
 * Agent Parrot, the agent directory this grader sits behind (repo robd-hub/agent-parrot). It is the
 * front door for people: every grade here also shows there as a Polly Test, with reviews, comparisons and
 * health checks. Agent Parrot lives at agentparrot.app; parrot.designimp.com should keep answering.
 */
export const PARROT_URL = "https://agentparrot.app";
/** An agent's page on Agent Parrot. `from=arc` makes Agent Parrot send it back here if it hasn't copied the agent yet. */
export const parrotAgentUrl = (agentId: string) => `${PARROT_URL}/agents/${encodeURIComponent(agentId)}?from=arc`;

export const GRADE_REQUEST_URL =
  "https://github.com/robd-hub/agent-report-card/issues/new?template=grade-request.yml";
/** A "Reply to a grade" issue with the agent filled in (.github/ISSUE_TEMPLATE/builder-reply.yml). */
export const builderReplyUrl = (agentId: string) =>
  `https://github.com/robd-hub/agent-report-card/issues/new?template=builder-reply.yml&agent-id=${encodeURIComponent(agentId)}`;
export const X_URL = "https://x.com/agentreportcard";
export const STATUS_URL = "https://stats.uptimerobot.com/qX2nWP1BOo";
/** Our MCP server's listing on mcprush (the link its badge uses). */
export const MCPRUSH_URL = "https://mcprush.com/to/agent-report-card-mcp?ref=badge";

/** Grades are paid in USDC on Base. PAY_ADDRESS is Rob's public Base wallet address. */
export const PAY_ADDRESS = "0x57dE743368Ef3cf200ea6295Ab4981C8784a1054";
export const PAY_URL = `https://basescan.org/address/${PAY_ADDRESS}`;
/**
 * Rob, 29 Dec 2026: $5, up from $2.50, because a test that might earn an A costs about $2.75 to $3.25 to run (Reppo
 * $1.76 for an MCP server, $2.20 for a 10-task test, plus about $1 to $1.50 of SERV). Change it here only;
 * Agent Parrot's src/prices.js must say the same, or its request form refuses the quote.
 */
export const GRADE_PRICE_USD = 5;
/** A retest costs the same as a first grade (Rob, 11 Dec 2026): it is the same work, and the price never depends on the grade. */
export const REGRADE_PRICE_USD = GRADE_PRICE_USD;
/** "$2.50", "$10": cents only when there are some. */
export const usd = (n: number): string => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
/** "2.50", "10": the same without the dollar sign, for "2.50 USDC". */
export const amount = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/**
 * Where a card buyer goes; empty until card payments are switched on (CARD_PAYMENT_LINK). It is Agent Parrot's own
 * checkout, which always charges GRADE_PRICE_USD: a Stripe Payment Link has a fixed amount, so after a price change
 * it would take the old price and the grade would then be refused.
 */
export const CARD_LINK = process.env.NEXT_PUBLIC_CARD_LINK ? `${PARROT_URL}/request` : "";
export const CARD_LINK_REGRADE = process.env.NEXT_PUBLIC_CARD_LINK_REGRADE || "";
