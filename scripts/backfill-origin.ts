/**
 * One-off (19 Dec 2026): stamp `origin` (src/lib/origin.ts) on runs saved before
 * auto-grade did it. Each entry was checked against its grade-request issue:
 * - compass: issue #150, "maker invited testing through a free account" -> requested.
 * - the 7 Dec MCP servers: issues #83-#97, free grades Rob chose -> unsolicited.
 * - serv-baseline: our own reference run -> unsolicited.
 * Our own agents (Cheap First) are left alone: Agent Parrot marks them as ours.
 *
 * Usage: npx tsx scripts/backfill-origin.ts   (only fills runs that have no origin yet)
 */
import { loadReport, saveReport } from "../src/lib/data";
import type { RunOrigin } from "../src/lib/origin";

export const BACKFILL: Record<string, RunOrigin> = {
  compass: "requested",
  "microsoft-learn-mcp": "unsolicited",
  "cloudflare-docs-mcp": "unsolicited",
  "deepwiki-mcp": "unsolicited",
  "svelte-mcp": "unsolicited",
  "wikipedia-mcp-faceabot": "unsolicited",
  "serv-baseline": "unsolicited",
};

if (process.argv[1]?.endsWith("backfill-origin.ts")) {
  for (const [id, origin] of Object.entries(BACKFILL)) {
    const report = loadReport(id);
    let n = 0;
    for (const run of report.runs) if (!run.origin) { run.origin = origin; n++; }
    if (n) saveReport(report);
    console.log(`${id}: ${n} run(s) marked ${origin}`);
  }
}
