/**
 * Writes the questions of a free test hire for each of NEAR's five review cases, with the real model, and stops there:
 * no answers are asked, no judge, no Reppo, no NEAR job, nothing saved. Costs a few cents of SERV a server and prints what
 * it really cost, so only after Rob has agreed the price.
 *
 *   npx tsx scripts/hire-rehearsal.ts [times]
 *   HIRE=1 npx tsx scripts/hire-rehearsal.ts     # the whole hire: questions, answers, marking and report, about $0.60 each
 *
 * Started by .github/workflows/trial.yml ("write"), from any branch, so a change to the question writer is tried before it
 * is merged. It prints the questions: a test hire's are written fresh each time and never used for a published grade.
 */
import { probeFacts } from "../src/lib/factProbe";
import { isSafeTool, probeMcp } from "../src/lib/mcpClient";
import { takeMeter } from "../src/lib/meter";
import { listedFacts } from "../src/lib/missingFacts";
import { servUsd } from "../src/lib/spend";
import { writeHireTasks } from "./auto-grade";
import { gradeTestRun, nearRef, parseBrief } from "./near-seller";

/** The positive cases of our Verified submission, word for word. */
export const NEAR_CASES = [
  "Agent: https://learn.microsoft.com/api/mcp / Name: Microsoft Learn MCP / About: searches and reads Microsoft's official documentation",
  '{"agent": "https://docs.mcp.cloudflare.com/mcp", "name": "Cloudflare Docs MCP", "about": "searches Cloudflare\'s developer documentation"}',
  "Please grade the DeepWiki MCP server at https://mcp.deepwiki.com/mcp. It answers questions about public GitHub repositories from their generated wikis.",
  "Agent: https://faceabot.com/tools-mcp/wikipedia / Name: Wikipedia MCP / Task: Find the English Wikipedia page for Ada Lovelace and give its one-line description.",
  "Agent: https://mcp.svelte.dev/mcp / Name: Svelte MCP / About: Svelte and SvelteKit documentation",
];
/** Stops before the next server once this much is spent. */
const MAX_USD = Number(process.env.MAX_USD) || 0.5;

/** Prints the start of every reply the model gives. Without it a log says "no facts" and not what came instead. */
function showReplies() {
  const real = globalThis.fetch;
  globalThis.fetch = async (...args: Parameters<typeof fetch>) => {
    const res = await real(...args);
    if (!String(args[0]).includes("openserv.ai")) return res;
    const body = (await res.clone().json().catch(() => null)) as { choices?: { finish_reason?: string; message?: { content?: unknown } }[] } | null;
    const got = body?.choices?.[0];
    console.log(`    reply ${res.status} ${got?.finish_reason ?? "?"}: ${JSON.stringify(got?.message?.content ?? body).slice(0, 450)}`);
    return res;
  };
}

/** The whole of a free test hire for each server, as NEAR's buyer would get it, from any branch. Stops at the first without a grade. */
function rehearseHires(cases: string[]) {
  for (const brief of cases) {
    const req = parseBrief(brief);
    console.log(`\n== ${req.link}`);
    const { text, agentId } = gradeTestRun(`rehearsal-${new URL(req.link).hostname}`, nearRef(crypto.randomUUID()), req);
    console.log(text);
    if (agentId && /^# Grade: [A-F]/.test(text)) continue;
    console.log("NOT READY: no grade");
    process.exitCode = 1;
    return;
  }
}

async function main() {
  if (!process.env.HIRE) showReplies();
  const times = Math.min(3, Number(process.argv[2]) || 1);
  // The servers named in ONLY, or all five.
  const words = (process.env.ONLY ?? "").split(/\s+/).filter(Boolean);
  const cases = NEAR_CASES.filter((c) => !words.length || words.some((w) => c.includes(w)));
  if (process.env.HIRE) return rehearseHires(cases);
  let usd = 0;
  let ready = 0;
  for (let n = 0; n < times; n++)
    for (const brief of cases) {
      if (usd >= MAX_USD) throw new Error(`Stopped: $${usd.toFixed(2)} spent, and the limit is $${MAX_USD}.`);
      const req = parseBrief(brief);
      const started = Date.now();
      console.log(`\n== ${req.link}`);
      try {
        const probe = await probeMcp(req.link);
        if (!probe.ok) throw new Error(probe.reason);
        const tools = (probe.tools ?? []).filter(isSafeTool);
        const about = `${req.about ?? ""}${probe.instructions ? `\n\nThe server's own notes: ${probe.instructions.slice(0, 1500)}` : ""}`;
        const { tasks } = await writeHireTasks({ id: 0, name: req.name || new URL(req.link).hostname, capabilities_description: about.slice(0, 4000) }, req.task ?? "", tools);
        ready++;
        // Free: can plain searches on the server itself reach the facts? None at all would mean the questions don't suit it.
        const held = await probeFacts({ id: "rehearsal", endpoint: req.link }, tasks).catch(() => null);
        for (const t of tasks) {
          console.log(`- [${t.kind}] ${t.prompt}`);
          console.log(`    ${listedFacts(t.criteria).join(" | ") || "(doesn't exist)"}`);
          const found = held?.get(t.id);
          if (found) console.log(`    plain searches found ${found.held.length}, not ${found.notFound.length}`);
        }
        console.log(`READY: ${tasks.length} questions`);
      } catch (e) {
        console.log(`NOT READY: ${(e as Error).message}`);
        process.exitCode = 1;
      }
      const cost = servUsd(takeMeter()) ?? 0;
      usd += cost;
      console.log(`${Math.round((Date.now() - started) / 1000)} s, $${cost.toFixed(3)}`);
      // One that isn't ready settles it, so nothing more is spent.
      if (process.exitCode) return;
    }
  console.log(`\n${ready} of ${times * cases.length} ready, $${usd.toFixed(2)} of SERV in all.`);
}

if (/hire-rehearsal\.ts$/.test(process.argv[1] ?? ""))
  main().catch((e: Error) => {
    console.error(e.message);
    process.exitCode = 1;
  });
