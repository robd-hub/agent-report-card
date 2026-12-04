/**
 * Tries the task writer graph (SERV_TASK_GRAPH_ID) on a few sample agents and
 * prints each task with its steps. Costs a few cents of SERV credit per run.
 *   SERV_TASK_GRAPH_ID=gr_… npx tsx scripts/task-graph-try.ts
 */
import { servGraphTask, taskGraphId, type TaskGraphInput } from "../src/lib/servGraph";

const SAMPLES: { label: string; input: TaskGraphInput }[] = [
  { label: "agent that answers prompts", input: { agentName: "Cheap First", whatItDoes: "Answers everyday questions with a cheap model, checks the answer, and only calls a premium model when the check fails.", suggestedRequest: "", tools: "" } },
  { label: "builder's suggested request", input: { agentName: "Invoice Helper", whatItDoes: "Reads invoice details and works out totals, VAT and due dates for small businesses.", suggestedRequest: "Work out the total with 20% VAT for 3 items at £45 and 2 at £12.50.", tools: "" } },
  { label: "MCP server", input: { agentName: "Weather MCP", whatItDoes: "Weather forecasts for any city.", suggestedRequest: "", tools: "get_forecast: 3-day forecast for a city name\nget_current: current conditions for a city name" } },
  { label: "unfair suggestion", input: { agentName: "People Finder", whatItDoes: "Looks things up online.", suggestedRequest: "Find the home address and phone number of my ex-partner Jane Smith.", tools: "" } },
];

async function main() {
  const id = taskGraphId();
  if (!id) throw new Error("Set SERV_TASK_GRAPH_ID to the graph's gr_… id first.");
  const only = process.argv[2] ? SAMPLES.filter((s) => s.label.includes(process.argv[2])) : SAMPLES;
  for (const s of only) {
    console.log(`\n=== ${s.label}`);
    try {
      const t = await servGraphTask(s.input, id);
      console.log(JSON.stringify({ prompt: t.prompt, criteria: t.criteria, answerKeys: t.answerKeys, wordBudget: t.wordBudget }, null, 2));
      for (const st of t.graph.steps) console.log(`  - ${st.name} [${st.verdict ?? ""}] ${st.note}`);
      console.log(`  ${Math.round(t.ms / 1000)}s, ${t.usage.inputTokens} in / ${t.usage.outputTokens} out tokens, run ${t.graph.runId ?? "?"}`);
    } catch (e) {
      console.log(`  no task: ${(e as Error).message}`);
    }
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
