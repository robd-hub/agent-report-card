/**
 * Polly Peek a batch of listed MCP servers, cheaply.
 *
 *   npm run peek-batch -- probe [--file data/peek-batch/candidates.json]
 *       Free. Connects to each server with no key and lists its tools.
 *       No AI calls. Saves data/peek-batch/probe.json.
 *   npm run peek-batch -- peek --max 25 --budget 2 [--parallel 6]
 *       Runs a real Polly Peek (src/lib/lite.ts) on the servers the probe
 *       found open, own-domain makers first, until --max Peeks or the --budget in US
 *       dollars (SERV estimate) is reached. Saves data/peek-batch/peeks.json.
 *
 * No Reppo, no grade, no GitHub issue, nothing on Agent Parrot. Bands stay
 * private: they are only for picking which servers deserve a full test.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { connectMcp, isSafeTool, listTools } from "../src/lib/mcpClient";
import { runLite } from "../src/lib/lite";

interface Candidate {
  name: string;
  endpoint: string;
  whatItDoes: string;
}
interface Probe extends Candidate {
  open: boolean;
  why?: string;
  tools?: number;
  readOnly?: number;
  ms?: number;
}

const args = process.argv.slice(2);
const mode = args[0];
const opt = (k: string, d: string) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
const file = opt("file", "data/peek-batch/candidates.json");
const PROBE_OUT = "data/peek-batch/probe.json";
const PEEK_OUT = "data/peek-batch/peeks.json";

async function probeOne(c: Candidate): Promise<Probe> {
  const t0 = Date.now();
  let conn;
  try {
    conn = await connectMcp(c.endpoint, AbortSignal.timeout(20_000));
    const tools = await listTools(conn);
    if (!tools.length) return { ...c, open: false, why: "lists no tools" };
    const readOnly = tools.filter(isSafeTool).length;
    if (!readOnly) return { ...c, open: false, why: "every tool changes things", tools: tools.length, readOnly };
    return { ...c, open: true, tools: tools.length, readOnly, ms: Date.now() - t0 };
  } catch (e) {
    const msg = (e as Error).message;
    return { ...c, open: false, why: /\b(401|403)\b/.test(msg) ? "needs a key or sign-in" : msg.slice(0, 120) };
  } finally {
    await conn?.close().catch(() => {});
  }
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

async function probe() {
  const cands = JSON.parse(readFileSync(file, "utf8")) as Candidate[];
  const res = await pool(cands, 8, probeOne);
  writeFileSync(PROBE_OUT, JSON.stringify(res, null, 1) + "\n");
  const open = res.filter((r) => r.open);
  const why = new Map<string, number>();
  for (const r of res.filter((r) => !r.open)) why.set(r.why ?? "?", (why.get(r.why ?? "?") ?? 0) + 1);
  console.log(`Probed ${res.length}: ${open.length} open without a key (free, no AI calls).`);
  for (const r of open) console.log(`  OPEN  ${r.name.padEnd(56)} ${r.tools} tools, ${r.readOnly} read-only  ${r.endpoint}`);
  console.log("Closed, by reason:");
  for (const [w, n] of [...why].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`  ${String(n).padStart(4)}  ${w}`);
}

async function peek() {
  if (!process.env.SERV_API_KEY) throw new Error("SERV_API_KEY is not set");
  const max = Number(opt("max", "25"));
  const budget = Number(opt("budget", "2"));
  if (!existsSync(PROBE_OUT)) throw new Error("Run the free probe first.");
  // Servers on their own domain (a real maker) before ones on a free app host (app.vercel..., app.netlify...).
  const hosted = (p: Probe) => (p.name.startsWith("app.") ? 1 : 0);
  const open = (JSON.parse(readFileSync(PROBE_OUT, "utf8")) as Probe[]).filter((p) => p.open).sort((a, b) => hosted(a) - hosted(b));
  const results: unknown[] = [];
  let spend = 0;
  let stopped = false;
  // Several Peeks at once: each spends most of its time waiting on the server or SERV.
  const parallel = Math.max(1, Math.min(10, Number(opt("parallel", "1"))));
  await pool(open.slice(0, max), parallel, async (p) => {
    if (spend >= budget) {
      if (!stopped) console.log(`Stopped: estimated spend $${spend.toFixed(3)} reached the $${budget} budget.`);
      stopped = true;
      return;
    }
    const r = await runLite({ adapter: "mcp", endpoint: p.endpoint, name: p.name, whatItDoes: p.whatItDoes || p.name });
    spend += r.cost.estimatedUsd;
    results.push({ name: p.name, endpoint: p.endpoint, band: r.band, average: r.average, reason: r.reason, checks: r.checks, tasks: r.tasks, findings: r.findings, cost: r.cost });
    console.log(`${r.bandLabel.padEnd(15)} ${p.name.padEnd(56)} ${r.cost.servCalls} calls, ${r.cost.inputTokens}/${r.cost.outputTokens} tokens, ~$${r.cost.estimatedUsd.toFixed(4)}`);
  });
  writeFileSync(PEEK_OUT, JSON.stringify(results, null, 1) + "\n");
  console.log(`\n${results.length} Peeks, estimated SERV spend $${spend.toFixed(3)} (about $${(spend / Math.max(1, results.length)).toFixed(4)} each).`);
}

const run = mode === "probe" ? probe() : mode === "peek" ? peek() : Promise.reject(new Error("Usage: peek-batch probe | peek --max N --budget USD"));
run.catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
