// Runs the test set and prints how each invoice was decided.
//   node scripts/run-cases.mjs          free: code only, no model, no key needed
//   node scripts/run-cases.mjs --live   also runs the model steps on SERV (needs SERV_API_KEY;
//                                       optional INVOICE_READER_GRAPH_ID / INVOICE_CHECKER_GRAPH_ID)
// --live stops when the estimated spend passes --max-usd (default 0.25). Results: results/<free|live>.json

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { guard } from "../lib/guard.js";

const args = process.argv.slice(2);
const live = args.includes("--live");
const maxUsd = Number(args[args.indexOf("--max-usd") + 1]) || 0.25;
// Our own rough price estimate for gpt-6-luna per million tokens, not SERV's price list.
const USD_IN = 0.5, USD_OUT = 2;
const set = JSON.parse(readFileSync(new URL("../test/cases.json", import.meta.url), "utf8"));
const ctx = { today: set.today, approvalLimit: set.approvalLimit, suppliers: set.suppliers, quotes: set.quotes };
const key = live ? process.env.SERV_API_KEY : undefined;
if (live && !key) { console.error("--live needs SERV_API_KEY"); process.exit(1); }
const graphs = { reader: process.env.INVOICE_READER_GRAPH_ID || undefined, checker: process.env.INVOICE_CHECKER_GRAPH_ID || undefined };

let usd = 0;
const rows = [];
const all = [...set.cases.map((c) => ({ ...c, input: { invoice: c.invoice } })), ...set.textCases.map((c) => ({ ...c, input: { text: c.text } }))];
for (const c of all) {
  if (usd > maxUsd) { console.log(`stopped: estimated spend $${usd.toFixed(4)} passed $${maxUsd}`); break; }
  const started = Date.now();
  const r = await guard({ ...c.input, ctx, key, graphs });
  const tokens = r.steps.reduce((a, s) => ({ in: a.in + (s.tokens?.in || 0), out: a.out + (s.tokens?.out || 0) }), { in: 0, out: 0 });
  const cost = (tokens.in * USD_IN + tokens.out * USD_OUT) / 1e6;
  usd += cost;
  rows.push({ id: c.id, kind: c.kind, expect: c.expect, got: r.verdict, ok: r.verdict === c.expect, needsModel: !!c.needsModel, settledInCode: r.settledInCode,
    codes: r.findings.map((f) => f.code), steps: r.steps.map((s) => s.by + (s.error ? ` (error: ${s.error})` : "") + (s.problems ? ` (${s.problems.join("; ")})` : "")),
    note: r.note, query: r.query?.body || null, ms: Date.now() - started, usd: Number(cost.toFixed(5)) });
  const row = rows.at(-1);
  console.log(`${row.ok ? "ok  " : "MISS"} ${c.id} expect ${c.expect.padEnd(4)} got ${r.verdict.padEnd(4)} ${row.codes.join(",") || "-"}${row.needsModel && !live ? "  (needs the reader model)" : ""}`);
}

const scored = rows.filter((r) => live || !r.needsModel);
const right = scored.filter((r) => r.ok).length;
const genuine = scored.filter((r) => r.expect === "pay");
const bad = scored.filter((r) => r.expect !== "pay");
const summary = {
  mode: live ? "live" : "free",
  graphs,
  invoices: scored.length,
  right,
  // A missed hold (paid or only queried) is the costly mistake; a false alarm only costs a check.
  holdsMissed: scored.filter((r) => r.expect === "hold" && r.got !== "hold").map((r) => r.id),
  problemsPaid: bad.filter((r) => r.got === "pay").map((r) => r.id),
  falseAlarms: genuine.filter((r) => r.got !== "pay").map((r) => r.id),
  // No model call at all (clean invoices from known suppliers with no notes).
  noModelCall: rows.filter((r) => r.settledInCode).length,
  // The verdict came from code alone; the model only worded it (it raised the verdict on the rest).
  verdictByCode: rows.filter((r) => !r.codes.some((c) => c === "model-concern" || c === "graph-stricter")).length,
  modelRaised: rows.filter((r) => r.codes.some((c) => c === "model-concern" || c === "graph-stricter")).map((r) => r.id),
  wordingRejected: rows.filter((r) => r.steps.some((s) => s.includes("code wording"))).map((r) => r.id),
  modelSkipped: rows.filter((r) => r.needsModel && !live).map((r) => r.id),
  estimatedUsd: Number(usd.toFixed(4)),
};
console.log(JSON.stringify(summary, null, 2));
mkdirSync(new URL("../results/", import.meta.url), { recursive: true });
writeFileSync(new URL(`../results/${summary.mode}.json`, import.meta.url), JSON.stringify({ summary, rows }, null, 2) + "\n");
