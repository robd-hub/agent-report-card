/**
 * Lists every graded MCP server's tools again and notes which changed since their test (src/lib/toolWatch.ts).
 *
 *   npx tsx scripts/tool-watch.ts         # report only, changes nothing
 *   npx tsx scripts/tool-watch.ts --save  # also updates data/tool-watch.json
 *
 * Reads tools/list only. Calls no tool, model or judge, and never touches a grade.
 */
import fs from "node:fs";
import path from "node:path";
import { latestRun, loadAgents, loadReport } from "../src/lib/data";
import { nextState, readTools, watchable, type ToolWatchLog } from "../src/lib/toolWatch";

const FILE = path.resolve(process.cwd(), process.env.ARC_DATA_DIR || "data", "tool-watch.json");

async function main() {
  const old: ToolWatchLog = fs.existsSync(FILE) ? (JSON.parse(fs.readFileSync(FILE, "utf8")) as ToolWatchLog) : {};
  const at = new Date().toISOString();
  const rows = await Promise.all(
    loadAgents().filter(watchable).map(async (agent) => {
      const run = latestRun(loadReport(agent.id));
      if (!run) return null;
      try {
        const state = nextState(old[agent.id], run, await readTools(agent.endpoint!), at);
        const c = state.changed;
        const note = c ? `changed since ${c.since.slice(0, 10)}: ${c.added} added, ${c.removed} removed, ${c.updated} updated`
          : state.pending ? "different today; counts if the next check sees the same" : `same ${Object.keys(state.tools).length} tools`;
        return { id: agent.id, state, note };
      } catch (e) {
        // Not reachable today, or needs a sign-in: keep what we knew.
        return { id: agent.id, state: old[agent.id], note: `not read (${(e as Error).message})` };
      }
    }),
  );
  const log: ToolWatchLog = {};
  const report = ["# Tools since the last test", ""];
  for (const r of rows) {
    if (!r) continue;
    if (r.state) log[r.id] = r.state;
    report.push(`- ${r.id}: ${r.note}`);
  }
  console.log(report.join("\n"));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report.join("\n") + "\n");
  if (process.argv.includes("--save")) fs.writeFileSync(FILE, JSON.stringify(log, null, 2) + "\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
