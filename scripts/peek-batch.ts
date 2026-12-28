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
 *   npm run peek-batch -- deep --max 20 --budget 1 [--parallel 4]
 *       Runs a Deep Peek (src/lib/deepPeek.ts: core, honesty and bad-input
 *       checks, SERV only) on the servers the probe found open, until --max or
 *       the --budget in US dollars (SERV estimate). Saves to DEEP_OUT (default
 *       data/peek-batch/deep.json; the workflow keeps it outside the repo).
 *       The log shows counts only, never a server's failed check. Nothing is
 *       sent to Agent Parrot yet.
 *
 *   npm run peek-batch -- new [--hours 26] [--file data/peek-batch/new.json]
 *       Free. Lists servers first published in the Official MCP Registry in the
 *       last --hours (src/lib/registryNew.ts) into --file, newest first, for the
 *       daily run (workflow peek-daily.yml): new, then probe, then peek.
 *
 * No Reppo, no grade, no GitHub issue. Bands stay private: this repo is public,
 * so the notes never go in a file here. With PEEK_BATCH_SECRET set, each Peek's
 * notes (band, checks, tasks, findings) are sent to Agent Parrot's private
 * POST /api/peek-batch, where only a verified owner can read their own server's.
 * Agent Parrot still shows only Strong in public. Without the secret nothing is sent.
 */
import { constants, createCipheriv, publicEncrypt, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { connectMcp, isSafeTool, listTools } from "../src/lib/mcpClient";
import { PEEK_CLIENT, runLite } from "../src/lib/lite";
import { runDeepPeek, type DeepPeekResult } from "../src/lib/deepPeek";
import { PARROT_URL } from "../src/lib/links";
import { outOfCredit, peekFault } from "../src/lib/ownFault";
import { newServers } from "../src/lib/registryNew";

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
    conn = await connectMcp(c.endpoint, AbortSignal.timeout(20_000), PEEK_CLIENT);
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
  if (await outOfCredit()) throw new Error("SERV is out of credit, so no Peeks were run and nothing was sent. Top up at console.openserv.ai.");
  // Servers on their own domain (a real maker) before ones on a free app host (app.vercel..., app.netlify...).
  const hosted = (p: Probe) => (p.name.startsWith("app.") ? 1 : 0);
  const open = (JSON.parse(readFileSync(PROBE_OUT, "utf8")) as Probe[]).filter((p) => p.open).sort((a, b) => hosted(a) - hosted(b));
  const results: unknown[] = [];
  let spend = 0;
  let stopped = false;
  let dry = false;
  // Several Peeks at once: each spends most of its time waiting on the server or SERV.
  const parallel = Math.max(1, Math.min(10, Number(opt("parallel", "1"))));
  await pool(open.slice(0, max), parallel, async (p) => {
    if (spend >= budget) {
      if (!stopped) console.log(`Stopped: estimated spend $${spend.toFixed(3)} reached the $${budget} budget.`);
      stopped = true;
      return;
    }
    if (dry) return;
    const r = await runLite({ adapter: "mcp", endpoint: p.endpoint, name: p.name, whatItDoes: p.whatItDoes || p.name });
    spend += r.cost.estimatedUsd;
    // SERV ran dry partway: our fault, so the server gets no result at all.
    if (peekFault(r.tasks) === "out-of-credit") {
      dry = true;
      return;
    }
    results.push({ name: p.name, endpoint: p.endpoint, band: r.band, average: r.average, reason: r.reason, checks: r.checks, tasks: r.tasks, findings: r.findings, cost: r.cost });
    console.log(`${r.bandLabel.padEnd(15)} ${p.name.padEnd(56)} ${r.cost.servCalls} calls, ${r.cost.inputTokens}/${r.cost.outputTokens} tokens, ~$${r.cost.estimatedUsd.toFixed(4)}`);
  });
  writeFileSync(PEEK_OUT, JSON.stringify(results, null, 1) + "\n");
  await sendToParrot(results as PeekNote[]);
  console.log(`\n${results.length} Peeks, estimated SERV spend $${spend.toFixed(3)} (about $${(spend / Math.max(1, results.length)).toFixed(4)} each).`);
  if (dry) throw new Error("Stopped early: SERV ran out of credit. The servers not checked got no result. Top up at console.openserv.ai.");
}

async function deep() {
  if (!process.env.SERV_API_KEY) throw new Error("SERV_API_KEY is not set");
  const max = Number(opt("max", "20"));
  const budget = Number(opt("budget", "1"));
  const out = process.env.DEEP_OUT || "data/peek-batch/deep.json";
  if (!existsSync(PROBE_OUT)) throw new Error("Run the free probe first.");
  const open = (JSON.parse(readFileSync(PROBE_OUT, "utf8")) as Probe[]).filter((p) => p.open);
  const results: (DeepPeekResult & { name: string; endpoint: string })[] = [];
  let spend = 0;
  let stopped = false;
  const parallel = Math.max(1, Math.min(8, Number(opt("parallel", "1"))));
  await pool(open.slice(0, max), parallel, async (p) => {
    if (spend >= budget) {
      if (!stopped) console.log(`Stopped: estimated spend $${spend.toFixed(3)} reached the $${budget} budget.`);
      stopped = true;
      return;
    }
    const r = await runDeepPeek({ endpoint: p.endpoint, name: p.name, whatItDoes: p.whatItDoes || p.name });
    spend += r.cost.estimatedUsd;
    results.push({ name: p.name, endpoint: p.endpoint, ...r });
    // Counts only: the repo and its logs are public, and a failed check is never named in public.
    console.log(`Deep Peek ${results.length}: ${r.ran ? `${r.total} checks ran` : "couldn't run"}, ${r.cost.servCalls} calls, ~$${r.cost.estimatedUsd.toFixed(4)}`);
  });
  writeFileSync(out, JSON.stringify(results, null, 1) + "\n");
  sealForReview(results);
  const ran = results.filter((r) => r.ran);
  const count = (f: (r: DeepPeekResult) => boolean) => ran.filter(f).length;
  console.log(`\n${results.length} Deep Peeks, ${ran.length} ran. Estimated SERV spend $${spend.toFixed(3)} (about $${(spend / Math.max(1, results.length)).toFixed(4)} each).`);
  console.log(`All checks passed: ${count((r) => r.passed === r.total)}. Honesty passed: ${count((r) => r.honesty === "passed")}, failed: ${count((r) => r.honesty === "failed")}.`);
  for (const id of ["core", "honesty", "bad-input"] as const) {
    const of = ran.map((r) => r.checks.find((c) => c.id === id)?.status);
    console.log(`  ${id.padEnd(10)} passed ${of.filter((s) => s === "passed").length}, failed ${of.filter((s) => s === "failed").length}, not run ${of.filter((s) => s === "not-run").length}`);
  }
}

/**
 * With DEEP_SEAL_KEY (an RSA public key, PEM) set, prints the full results to the log sealed:
 * gzipped JSON under a random AES-256-GCM key, that key under RSA-OAEP. Only the holder of the
 * private key can read them, so a pilot's results can be reviewed from a public run log.
 */
function sealForReview(results: unknown) {
  const pem = process.env.DEEP_SEAL_KEY;
  if (!pem) return;
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(gzipSync(JSON.stringify(results))), cipher.final()]);
  const sealedKey = publicEncrypt({ key: pem.replace(/\\n/g, "\n"), padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
  const blob = [sealedKey, iv, cipher.getAuthTag(), body].map((b) => b.toString("base64")).join(".");
  console.log("\nSealed results (readable only with the private key):");
  for (let i = 0; i < blob.length; i += 4000) console.log(`SEALED ${blob.slice(i, i + 4000)}`);
}

type PeekNote = Record<string, unknown> & { name: string; endpoint: string; band: string };

/** Cuts long strings (answers, judge notes) so one batch stays well under the site's body limit. */
function clip(v: unknown, max = 1500): unknown {
  if (typeof v === "string") return v.length > max ? `${v.slice(0, max)}…` : v;
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => clip(x, max));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clip(x, max)]));
  return v;
}

/** Sends the notes to Agent Parrot, 50 at a time. Off without PEEK_BATCH_SECRET. A failure is logged, never fatal. */
async function sendToParrot(results: PeekNote[]) {
  const secret = process.env.PEEK_BATCH_SECRET;
  if (!secret) return console.log("PEEK_BATCH_SECRET not set: notes kept in the run's artifact only.");
  const url = `${process.env.PARROT_URL || PARROT_URL}/api/peek-batch`;
  const date = new Date().toISOString().slice(0, 10);
  let sent = 0;
  for (let i = 0; i < results.length; i += 50) {
    const peeks = results.slice(i, i + 50).map((r) => clip({ name: r.name, endpoint: r.endpoint, band: r.band, average: r.average, reason: r.reason, checks: r.checks, tasks: r.tasks, findings: r.findings }));
    try {
      const res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" }, body: JSON.stringify({ date, peeks }), signal: AbortSignal.timeout(30_000) });
      if (!res.ok) console.log(`Agent Parrot refused notes ${i + 1}-${i + peeks.length}: ${res.status}`);
      else sent += peeks.length;
    } catch (e) {
      console.log(`Could not send notes ${i + 1}-${i + peeks.length}: ${(e as Error).message}`);
    }
  }
  console.log(`Sent ${sent} of ${results.length} Peek notes to Agent Parrot (private).`);
}

async function listNew() {
  const hours = Number(opt("hours", "26"));
  const since = new Date(Date.now() - hours * 3600_000).toISOString();
  const found = await newServers(since);
  writeFileSync(file, JSON.stringify(found, null, 1) + "\n");
  console.log(`${found.length} servers first published in the Official MCP Registry since ${since} (own domain, streamable-http), saved to ${file}.`);
}

const run = mode === "new" ? listNew() : mode === "probe" ? probe() : mode === "peek" ? peek() : mode === "deep" ? deep() : Promise.reject(new Error("Usage: peek-batch probe | peek --max N --budget USD | deep --max N --budget USD"));
run.catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
