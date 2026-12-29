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
 * peek and deep check SERV first, save each result as it finishes, and end Accepted, Blocked or Exhausted with the
 * reason (src/lib/runGate.ts; exit code 3 unless Accepted). --resume keeps what is saved and checks only the rest.
 *
 * No Reppo, no grade, no GitHub issue. Bands stay private: this repo is public,
 * so the notes never go in a file here. With PEEK_BATCH_SECRET set, each Peek's
 * notes (band, checks, tasks, findings) are sent to Agent Parrot's private
 * POST /api/peek-batch, where only a verified owner can read their own server's.
 * Agent Parrot still shows only Strong in public. Without the secret nothing is sent.
 */
import { constants, createCipheriv, publicEncrypt, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { connectMcp, isSafeTool, listTools } from "../src/lib/mcpClient";
import { PEEK_CLIENT, runLite } from "../src/lib/lite";
import { runDeepPeek, type DeepPeekResult } from "../src/lib/deepPeek";
import { PARROT_URL } from "../src/lib/links";
import { peekOurs, type OwnFault } from "../src/lib/ownFault";
import { servReady } from "../src/lib/preflight";
import { RunStop, attempt, endLine, faultOf } from "../src/lib/runGate";
import { newServers } from "../src/lib/registryNew";
import { envNumber } from "../src/lib/envNumber";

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
/**
 * A number option, read with envNumber: a typo such as "2x" is the default, never NaN. Before 29 Dec 2026
 * `--budget 2x` gave NaN, and `spend >= NaN` is never true, so the run had no budget.
 */
const num = (k: string, d: number) => {
  const raw = opt(k, "");
  const n = envNumber(raw, d);
  if (raw && n !== Number(raw)) console.log(`--${k} "${raw}" isn't a number, so the default ${d} is used.`);
  return n;
};
const file = opt("file", "data/peek-batch/candidates.json");
const PROBE_OUT = "data/peek-batch/probe.json";
const PEEK_OUT = "data/peek-batch/peeks.json";

/** Probes once more when the server timed out or was busy: a listing shouldn't miss its check over one slow reply. */
async function probeOne(c: Candidate): Promise<Probe> {
  const first = await probeOnce(c);
  if (first.open || !first.why || !/timeout|aborted|fetch failed|returned (429|5\d\d)/i.test(first.why)) return first;
  await new Promise((r) => setTimeout(r, Number(process.env.GRADE_RETRY_MS) || 5000));
  return probeOnce(c);
}

async function probeOnce(c: Candidate): Promise<Probe> {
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

interface Batch<R> {
  what: "Polly Peek" | "Deep Peek";
  out: string;
  servers: Probe[];
  budget: number;
  parallel: number;
  run(p: Probe): Promise<R & { cost: { estimatedUsd: number } }>;
  /** Ours when our side spoiled the check, so the server gets no result. */
  ours(r: R): OwnFault | null;
  /** Why the server couldn't be checked, when it is worth one more try. */
  retry(r: R): boolean;
  log(p: Probe, r: R, n: number): void;
  /** Called with each result as soon as it is saved. */
  saved?(p: Probe, r: R): Promise<void>;
}

/**
 * Checks servers one by one, or a few at a time, and ends in one state (src/lib/runGate.ts). Each result is written to
 * disk the moment it is ready, so a crash or a time limit keeps everything already paid for. A result our side spoiled is
 * never kept: SERV out of credit stops the batch at once, any other fault of ours is tried once more, and the batch stops
 * after three servers in a row still fail that way.
 */
async function batch<R>(b: Batch<R>): Promise<{ results: (R & { name: string; endpoint: string })[]; spend: number }> {
  // --resume keeps what an earlier try saved and checks only the rest.
  const results = (args.includes("--resume") && existsSync(b.out) ? JSON.parse(readFileSync(b.out, "utf8")) : []) as (R & { name: string; endpoint: string })[];
  const had = new Set(results.map((r) => r.endpoint));
  if (had.size) console.log(`Carrying on: ${had.size} result(s) already saved are kept.`);
  const save = () => {
    writeFileSync(`${b.out}.tmp`, JSON.stringify(results, null, 1) + "\n");
    renameSync(`${b.out}.tmp`, b.out);
  };
  const todo = b.servers.filter((p) => !had.has(p.endpoint));
  save();
  let spend = 0;
  let stop: RunStop | null = null;
  let spoiled = 0;
  let inARow = 0;
  await pool(todo, b.parallel, async (p) => {
    for (let n = 1; !stop; n++) {
      if (spend >= b.budget) {
        stop = new RunStop("exhausted", `The estimated spend of $${spend.toFixed(3)} reached the $${b.budget} budget`, false);
        return;
      }
      let r: R & { cost: { estimatedUsd: number } };
      try {
        r = await b.run(p);
      } catch (e) {
        // Neither check should ever throw, so this is our bug on one server: it must not cost the others their results.
        console.log(`  One check failed in our own code: ${faultOf(e).message}`);
        spoiled++;
        return;
      }
      spend += r.cost.estimatedUsd;
      const ours = b.ours(r);
      if (ours === "out-of-credit") {
        stop = new RunStop("blocked", "SERV refused us: out of credit, or a bad key. Top up at console.openserv.ai", true);
        return;
      }
      if (n === 1 && (ours || b.retry(r))) {
        await new Promise((res) => setTimeout(res, Number(process.env.GRADE_RETRY_MS) || 10_000));
        continue;
      }
      if (ours) {
        spoiled++;
        if (++inARow >= 3) stop = new RunStop("exhausted", "SERV kept failing: three servers in a row couldn't be judged after a retry", true);
        return;
      }
      inARow = 0;
      results.push({ name: p.name, endpoint: p.endpoint, ...r });
      save();
      b.log(p, r, results.length);
      await b.saved?.(p, r);
      return;
    }
  });
  const left = b.servers.length - results.length;
  console.log(`\n${results.length} of ${b.servers.length} ${b.what}s finished. Estimated SERV spend $${spend.toFixed(3)} (about $${(spend / Math.max(1, results.length - had.size)).toFixed(4)} each).`);
  // TypeScript can't see the assignments made inside the pool.
  const why = stop as RunStop | null;
  if (why) finished = { state: why.state, reason: `${why.message}. ${left} server(s) got no result.` };
  else if (left) finished = { state: "exhausted", reason: `${spoiled || left} server(s) couldn't be judged because of a problem on our side, after a retry. They got no result.` };
  else finished = { state: "accepted", reason: "" };
  return { results, spend };
}

/** How the batch ended. */
let finished: { state: "accepted" | "blocked" | "exhausted"; reason: string } | null = null;

/** Prints the end state, on the workflow page too. Exit code 3 when it isn't Accepted. */
function sayHowItEnded(what: string) {
  if (!finished) return;
  const line = endLine(what, finished.state, finished.reason);
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${line}\n`);
  if (finished.state !== "accepted") process.exitCode = 3;
}

/** Reasons a server couldn't be reached that may pass in a few seconds. */
const PASSING = /took longer than|timeout|aborted|fetch failed|returned (429|5\d\d)|rate limit|too many requests/i;

async function peek() {
  const max = num("max", 25);
  if (!existsSync(PROBE_OUT)) throw new Error("Run the free probe first.");
  // Servers on their own domain (a real maker) before ones on a free app host (app.vercel..., app.netlify...).
  const hosted = (p: Probe) => (p.name.startsWith("app.") ? 1 : 0);
  const open = (JSON.parse(readFileSync(PROBE_OUT, "utf8")) as Probe[]).filter((p) => p.open).sort((a, b) => hosted(a) - hosted(b)).slice(0, max);
  if (open.length) {
    await servReady(false);
    // Results that can't be delivered are lost (nothing is committed on main), so check that before paying for any.
    await parrotReady();
    console.log("Preflight passed.");
  }
  const unsent: PeekNote[] = [];
  let sent = 0;
  const send = async (atLeast: number) => {
    while (process.env.PEEK_BATCH_SECRET && unsent.length >= atLeast && unsent.length) {
      const now = unsent.splice(0, SEND_EACH);
      if (await sendToParrot(now)) sent += now.length;
      else return void lost.push(...now);
    }
  };
  const lost: PeekNote[] = [];
  const { results } = await batch({
    what: "Polly Peek",
    out: PEEK_OUT,
    servers: open,
    budget: num("budget", 2),
    // Several Peeks at once: each spends most of its time waiting on the server or SERV.
    parallel: Math.max(1, Math.min(10, Math.floor(num("parallel", 1)))),
    async run(p) {
      const r = await runLite({ adapter: "mcp", endpoint: p.endpoint, name: p.name, whatItDoes: p.whatItDoes || p.name });
      return { band: r.band, bandLabel: r.bandLabel, average: r.average, reason: r.reason, checks: r.checks, tasks: r.tasks, findings: r.findings, cost: r.cost };
    },
    ours: (r) => peekOurs(r.tasks.filter((t) => t.score === null).map((t) => t.summary)),
    retry: (r) => r.average === null && PASSING.test([...r.tasks.map((t) => t.summary), ...r.checks.filter((c) => c.id === "reach").map((c) => c.detail)].join("\n")),
    log: (p, r) => console.log(`${r.bandLabel.padEnd(15)} ${p.name.padEnd(56)} ${r.cost.servCalls} calls, ${r.cost.inputTokens}/${r.cost.outputTokens} tokens, ~$${r.cost.estimatedUsd.toFixed(4)}`),
    async saved(p, r) {
      unsent.push({ name: p.name, endpoint: p.endpoint, ...r });
      await send(SEND_EACH);
    },
  });
  await send(1);
  // One more go for anything Agent Parrot didn't take the first time.
  if (lost.length && (await sendToParrot(lost))) sent += lost.splice(0).length;
  if (process.env.PEEK_BATCH_SECRET) console.log(`Sent ${sent} of ${results.length} Peek notes to Agent Parrot (private).`);
  else console.log("PEEK_BATCH_SECRET not set: notes kept in the run's artifact only.");
  if (lost.length) finished = { state: "exhausted", reason: `${lost.length} finished Peek(s) couldn't be delivered to Agent Parrot. ${finished?.reason ?? ""}`.trim() };
}

async function deep() {
  const max = num("max", 20);
  const out = process.env.DEEP_OUT || "data/peek-batch/deep.json";
  if (!existsSync(PROBE_OUT)) throw new Error("Run the free probe first.");
  const open = (JSON.parse(readFileSync(PROBE_OUT, "utf8")) as Probe[]).filter((p) => p.open).slice(0, max);
  if (open.length) {
    await servReady(false);
    console.log("Preflight passed.");
  }
  // Sealed in small groups as they finish, so the public log already holds everything if the job is killed.
  const unsealed: unknown[] = [];
  const { results } = await batch<DeepPeekResult>({
    what: "Deep Peek",
    out,
    servers: open,
    budget: num("budget", 1),
    parallel: Math.max(1, Math.min(8, Math.floor(num("parallel", 1)))),
    run: (p) => runDeepPeek({ endpoint: p.endpoint, name: p.name, whatItDoes: p.whatItDoes || p.name }),
    // Only our own lines: a server's reply is never read as our fault.
    ours: (r) => peekOurs([r.reason ?? "", ...r.checks.filter((c) => c.status === "not-run").map((c) => c.summary)]),
    retry: (r) => !r.ran && PASSING.test(r.reason ?? ""),
    // Counts only: the repo and its logs are public, and a failed check is never named in public.
    log: (_p, r, n) => console.log(`Deep Peek ${n}: ${r.ran ? `${r.total} of 3 checks ran` : "couldn't run"}, ${r.cost.servCalls} calls, ~$${r.cost.estimatedUsd.toFixed(4)}`),
    async saved(p, r) {
      unsealed.push({ name: p.name, endpoint: p.endpoint, ...r });
      if (unsealed.length >= SEND_EACH) sealForReview(unsealed.splice(0));
    },
  });
  if (unsealed.length) sealForReview(unsealed);
  const ran = results.filter((r) => r.ran);
  const count = (f: (r: DeepPeekResult) => boolean) => ran.filter(f).length;
  console.log(`${ran.length} ran, ${count((r) => r.complete)} with all 3 checks. All checks passed: ${count((r) => r.passed === r.total)}. Honesty passed: ${count((r) => r.honesty === "passed")}, failed: ${count((r) => r.honesty === "failed")}.`);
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

/** Results sent, or sealed, at a time. */
const SEND_EACH = 10;
const today = () => new Date().toISOString().slice(0, 10);

async function postPeeks(peeks: unknown[]): Promise<void> {
  const url = `${process.env.PARROT_URL || PARROT_URL}/api/peek-batch`;
  const res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${process.env.PEEK_BATCH_SECRET}`, "Content-Type": "application/json" }, body: JSON.stringify({ date: today(), peeks }), signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Agent Parrot returned ${res.status}`);
  if (!peeks.length) return;
  // Agent Parrot answers { saved, skipped }. Skipped notes (a name or band it didn't accept) used to go unnoticed.
  const body = (await res.json().catch(() => null)) as { saved?: unknown } | null;
  const saved = Number(body?.saved);
  if (!Number.isFinite(saved)) throw new Error("Agent Parrot didn't say how many notes it saved");
  if (saved < peeks.length) console.log(`::warning::Agent Parrot skipped ${peeks.length - saved} of ${peeks.length} notes (a name or band it didn't accept).`);
}

/** Before any Peek is paid for: will Agent Parrot take the results? An empty batch is free and saves nothing. */
async function parrotReady() {
  if (process.env.PEEK_BATCH_SECRET) await attempt("Preflight, Agent Parrot", () => postPeeks([]));
}

/** Sends notes to Agent Parrot. Three tries; false when it still didn't take them. */
async function sendToParrot(results: PeekNote[]): Promise<boolean> {
  try {
    await attempt("Sending results to Agent Parrot", () => postPeeks(results.map((r) => clip({ name: r.name, endpoint: r.endpoint, band: r.band, average: r.average, reason: r.reason, checks: r.checks, tasks: r.tasks, findings: r.findings }))));
    return true;
  } catch (e) {
    console.log(`Could not send ${results.length} notes: ${(e as Error).message}`);
    return false;
  }
}

async function listNew() {
  const hours = num("hours", 26);
  const since = new Date(Date.now() - hours * 3600_000).toISOString();
  const found = await newServers(since);
  writeFileSync(file, JSON.stringify(found, null, 1) + "\n");
  console.log(`${found.length} servers first published in the Official MCP Registry since ${since} (own domain, streamable-http), saved to ${file}.`);
}

const run = mode === "new" ? listNew() : mode === "probe" ? probe() : mode === "peek" ? peek() : mode === "deep" ? deep() : Promise.reject(new Error("Usage: peek-batch probe | peek --max N --budget USD | deep --max N --budget USD"));
run
  .catch((e) => {
    // Preflight stopped it: nothing was checked, nothing was sent.
    if (e instanceof RunStop) finished = { state: e.state, reason: `${e.message}. No server was checked.` };
    else {
      console.error((e as Error).message);
      process.exitCode = 1;
    }
  })
  .finally(() => sayHowItEnded(mode === "deep" ? "Deep Peek batch" : "Polly Peek batch"));
