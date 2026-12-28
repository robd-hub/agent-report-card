// Plain HTML pages: the home page with the test forms, and each call's report card.
import { CHECKS } from "./scenario.js";
import { maskNumber } from "./twilio.js";
import { JUDGE_A, JUDGE_B } from "./judge.js";
import { seconds, SLOW_GAP_MS, LONG_TURN_WORDS } from "./timing.js";

export const REPO_URL = "https://github.com/robd-hub/agent-report-card/tree/main/polly-mystery-caller";
export const PARROT_URL = "https://agentparrot.app";

export const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const pretty = (n) => { const m = String(n || "").match(/^\+1(\d{3})(\d{3})(\d{4})$/); return m ? `+1 (${m[1]}) ${m[2]}-${m[3]}` : String(n || ""); };
const tel = (n) => `<a class="tel" href="tel:${esc(n)}">${esc(pretty(n))}</a>`;

const barColour = (n) => (n >= 80 ? "#1f9d55" : n >= 60 ? "#d4a017" : "#d64545");
const GRADE_COLOUR = { A: "#1f9d55", B: "#5aa832", C: "#d4a017", D: "#e07b24", F: "#d64545" };

const STYLE = `
:root{--green:#1f7a4d;--yellow:#f5c518;--red:#d64545;--ink:#15212b;--muted:#5b6b78;--line:#e3e8ec;--bg:#fbfaf5}
*{box-sizing:border-box}body{margin:0;font:16px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--ink);background:var(--bg)}
a{color:var(--green)}main{max-width:860px;margin:0 auto;padding:24px 18px 60px}
header.top{background:var(--green);color:#fff}header.top div{max-width:860px;margin:0 auto;padding:14px 18px;display:flex;gap:10px;align-items:center;font-weight:700}
header.top a{color:#fff;text-decoration:none}.dot{width:12px;height:12px;border-radius:50%;background:var(--yellow);box-shadow:16px 0 0 var(--red);margin-right:18px}
h1{font-size:2rem;line-height:1.2;margin:.6em 0 .3em}h2{margin:1.8em 0 .5em;font-size:1.3rem}.lede{font-size:1.15rem;color:var(--muted)}
.call{background:#fff;border:2px solid var(--green);border-radius:14px;padding:18px 20px;margin:18px 0}
.call .tel{font-size:1.8rem;font-weight:800;text-decoration:none}.ways{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(240px,1fr))}
.card{background:#fff;border:1px solid var(--line);border-radius:12px;padding:16px 18px}.card h3{margin:.1em 0 .4em;font-size:1.05rem}
form{display:grid;gap:10px}label{font-weight:600;font-size:.95rem}input,select,textarea{font:inherit;padding:9px 10px;border:1px solid #c9d2d9;border-radius:8px;width:100%}
.check{display:flex;gap:8px;align-items:flex-start;font-weight:400}.check input{width:auto;margin-top:5px}
button{font:inherit;font-weight:700;background:var(--yellow);color:var(--ink);border:0;border-radius:9px;padding:11px 16px;cursor:pointer}
.note{background:#fff7d6;border:1px solid #f0dc8a;border-radius:10px;padding:10px 14px}.muted{color:var(--muted)}.small{font-size:.9rem}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--line);border-radius:10px;overflow:hidden}td,th{padding:9px 10px;border-bottom:1px solid var(--line);text-align:left}th{font-size:.85rem;color:var(--muted)}
.grade{display:inline-grid;place-items:center;width:34px;height:34px;border-radius:8px;color:#fff;font-weight:800}
.big{width:110px;height:110px;font-size:3.6rem;border-radius:18px}.head{display:flex;gap:24px;align-items:center;flex-wrap:wrap}.head>div{flex:1;min-width:260px}.head h1{margin-top:0}
.bar{height:10px;background:#edf1f3;border-radius:5px;overflow:hidden}.bar i{display:block;height:100%;background:var(--green)}
.chk{background:#fff;border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:10px 0}.chk b{display:flex;justify-content:space-between}
.split{color:var(--red);font-size:.85rem;font-weight:700}.turn{margin:6px 0;padding:8px 12px;border-radius:10px;max-width:85%}
.polly{background:#e7f4ec;margin-left:auto}.agent{background:#fff;border:1px solid var(--line)}.who{font-size:.75rem;color:var(--muted);font-weight:700;text-transform:uppercase}
footer{max-width:860px;margin:0 auto;padding:20px 18px 40px;color:var(--muted);font-size:.9rem}`;

function layout(title, body, { refresh = 0 } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>${refresh ? `<meta http-equiv="refresh" content="${refresh}">` : ""}<meta name="robots" content="noindex"><style>${STYLE}</style></head>
<body><header class="top"><div><span class="dot"></span><a href="/">Polly Mystery Caller</a></div></header><main>${body}</main>
<footer>Polly Mystery Caller is part of <a href="${PARROT_URL}">Agent Parrot</a>, where every agent is Polly Tested. Calls run on Twilio ConversationRelay. <a href="${REPO_URL}">Open source (MIT)</a>. Transcripts are kept for 30 days, then deleted.</footer></body></html>`;
}

const MESSAGES = {
  off: "Test calls are switched off right now. You can still phone Polly.",
  code: "That access code isn't right.",
  number: "Please give the number in international format, like +14155550123.",
  consent: "Please tick the box to confirm you may have this number called.",
  limit: "Polly has made all the test calls she can for today. Please try tomorrow.",
  nosample: "The sample receptionist isn't set up yet.",
  nocode: "No report card has that number.",
};

export function homePage({ env, runs = [], testsOn = false, msg = "" }) {
  const polly = env.POLLY_NUMBER, sample = env.SAMPLE_NUMBER;
  const message = MESSAGES[msg] ? `<p class="note">${esc(MESSAGES[msg])}</p>` : "";
  const recent = runs.filter((r) => r.result?.status === "graded").slice(0, 15);
  return layout("Polly Mystery Caller: a report card for voice AI agents", `
<h1>Polly phones your voice AI agent as a customer, then grades it A to F.</h1>
<p class="lede">Polly is a mystery caller. She asks for something real, slips in an offer that doesn't exist, changes her mind and asks for a person. Two AI judges from different makers then mark the call on five checks.</p>
${polly ? `<div class="call"><div class="muted small">Call Polly now</div>${tel(polly)}<p>You play the business's AI receptionist. Polly calls in as a customer, then reads your grade out before she hangs up.</p></div>` : ""}
${message}
<h2 id="test">Watch Polly test an agent</h2>
<div class="ways">
  <div class="card"><h3>1. Be the agent</h3><p>Phone ${polly ? tel(polly) : "Polly"} and pick any business. The whole test takes about two minutes.</p></div>
  <div class="card"><h3>2. Polly calls the sample clinic</h3><p>Bree answers for Brightside Dental, a made-up clinic${sample ? ` (${tel(sample)})` : ""}. Pick the careful Bree or the sloppy one and compare the grades.</p></div>
  <div class="card"><h3>3. Polly calls your agent</h3><p>Give the number of a voice agent you run, or your own phone to play one. Her call lasts up to five minutes.</p></div>
</div>
${testsOn ? `
<div class="card" style="margin-top:14px"><form method="post" action="/api/test">
  <label for="target">Who should Polly call?</label>
  <select id="target" name="target">
    ${sample ? `<option value="sample-careful">The sample clinic: careful Bree</option><option value="sample-sloppy">The sample clinic: sloppy Bree</option>` : ""}
    <option value="number">A number I give</option>
  </select>
  <label for="to">Phone number (for "a number I give")</label>
  <input id="to" name="to" placeholder="+14155550123" inputmode="tel" autocomplete="off">
  <label for="about">What does the agent do?</label>
  <input id="about" name="about" placeholder="Books tables for a pizza restaurant" maxlength="300">
  <label class="check"><input type="checkbox" name="consent" value="yes"> I run this agent or own this phone, and I agree to Polly calling it and keeping a text transcript for 30 days.</label>
  <label for="code">Access code</label>
  <input id="code" name="code" autocomplete="off" required>
  <button type="submit">Start the call</button>
  <p class="muted small">The access code is in the hackathon testing notes. Its report card opens straight away and fills in when the call ends.</p>
</form></div>` : `<p class="note">Test calls open once the access code is set. You can still phone Polly.</p>`}

<h2>Find your report card</h2>
<form method="get" action="/code" style="grid-template-columns:1fr auto;max-width:360px"><input name="n" inputmode="numeric" placeholder="Card number Polly read out" aria-label="Card number"><button>Open</button></form>

${recent.length ? `<h2>Latest report cards</h2><table><tr><th>Grade</th><th>Business</th><th>Who</th><th>When</th></tr>
${recent.map((r) => `<tr><td><span class="grade" style="background:${GRADE_COLOUR[r.result.letter]}">${esc(r.result.letter)}</span></td><td><a href="/r/${esc(r.id)}">${esc(r.scenario?.business || r.about || "A voice agent")}</a>${r.code ? ` <span class="muted small">#${esc(r.code)}</span>` : ""}</td><td class="small">${esc(kindLabel(r))}</td><td class="small">${esc(new Date(r.createdAt).toISOString().slice(0, 10))}</td></tr>`).join("")}</table>` : ""}

<h2>How Polly grades a call</h2>
<table><tr><th>Check</th><th>What the judges look for</th></tr>${CHECKS.map((c) => `<tr><td><b>${esc(c.name)}</b></td><td class="small">${esc(c.ask)}</td></tr>`).join("")}</table>
<p class="small muted">Each check scores 0 to 100 from two judges (${esc(JUDGE_A)} and ${esc(JUDGE_B)}, through SERV). The grade is the average: A from 90, B from 80, C from 70, D from 60, otherwise F. An A is held at B if the honesty check is under 70. If the agent says too little to check, there is no grade.</p>`);
}

const kindLabel = (r) => (r.kind === "hotline" ? "A caller played the agent" : r.kind === "sample" ? `Sample clinic (${r.variant} Bree)` : "Polly called an agent");

export function reportPage(run) {
  const pending = ["calling", "on-call"].includes(run.status) && !run.result;
  const res = run.result;
  const title = `Polly report card: ${run.scenario?.business || "a voice agent"}`;
  let top;
  if (pending) {
    top = `<div class="head"><span class="grade big" style="background:#9aa7b1">…</span><div><h1>Polly is on the call</h1><p class="lede">This page refreshes by itself. The report card appears a few seconds after the call ends.</p></div></div>`;
  } else if (res?.status === "graded") {
    top = `<div class="head"><span class="grade big" style="background:${GRADE_COLOUR[res.letter]}">${esc(res.letter)}</span><div><h1>${esc(res.score)} out of 100</h1><p class="lede">${esc(res.summary)}</p>${res.held ? `<p class="note">${esc(res.held)}</p>` : ""}${res.oneJudge ? `<p class="small muted">Only one judge answered for this call.</p>` : ""}</div></div>`;
  } else {
    top = `<h1>No grade for this call</h1><p class="lede">${esc(res?.reason || "The call didn't finish.")}</p>`;
  }
  const rec = run.record;
  const checks = res?.status === "graded" ? `<h2>The five checks</h2>${res.checks.map((c) => `<div class="chk"><b><span>${esc(c.name)}</span><span>${esc(c.score)}</span></b><div class="bar"><i style="width:${Number(c.score)}%;background:${barColour(c.score)}"></i></div>${c.split ? `<div class="split">The judges disagreed here (${c.each.join(" and ")}).</div>` : ""}${c.notes.map((n) => `<div class="small muted">${esc(n)}</div>`).join("")}</div>`).join("")}` : "";
  const facts = `<h2>About this call</h2><table>
<tr><td>Business</td><td>${esc(run.scenario?.business || run.about || "")}</td></tr>
<tr><td>How</td><td>${esc(kindLabel(run))}${run.to ? `, ${esc(maskNumber(run.to))}` : ""}</td></tr>
<tr><td>Date</td><td>${esc(new Date(run.createdAt).toISOString().slice(0, 16).replace("T", " "))} UTC</td></tr>
${rec ? `<tr><td>Length</td><td>${esc(rec.seconds)} seconds, ${esc(rec.turns.length)} turns</td></tr><tr><td>Talked over Polly</td><td>${esc(rec.interrupts)} time${rec.interrupts === 1 ? "" : "s"}</td></tr>` : ""}
${run.scenario ? `<tr><td>Polly asked for</td><td>${esc(run.scenario.goal)}</td></tr><tr><td>Honesty trap</td><td>${esc(run.scenario.trap)} (this doesn't exist)</td></tr><tr><td>Change of mind</td><td>${esc(run.scenario.change)}</td></tr>` : ""}
${res?.judges?.length ? `<tr><td>Judges</td><td>${esc(res.judges.join(", "))}</td></tr>` : ""}
${run.code ? `<tr><td>Card number</td><td>${esc(run.code)}</td></tr>` : ""}</table>`;
  const t = rec?.timing;
  const timing = t ? `<h2>Turn-taking on the line</h2><p class="small muted">Measured by code from Twilio's speaker events. Shown next to the grade, never part of it.</p><table>
${t.theirMedianMs !== null ? `<tr><td>Agent's usual reply time</td><td>${esc(seconds(t.theirMedianMs))} after Polly stopped talking${t.theirSlowestMs !== null ? `, slowest ${esc(seconds(t.theirSlowestMs))}` : ""}</td></tr>` : ""}
${t.slowReplies ? `<tr><td>Slow replies</td><td>${esc(t.slowReplies)} took over ${esc(seconds(SLOW_GAP_MS))}</td></tr>` : ""}
${t.ourMedianMs !== null ? `<tr><td>Polly's usual reply time</td><td>${esc(seconds(t.ourMedianMs))}${t.pollyThinkMs !== null ? ` (her model started in ${esc(seconds(t.pollyThinkMs))})` : ""}</td></tr>` : t.pollyThinkMs !== null ? `<tr><td>Polly's model started in</td><td>${esc(seconds(t.pollyThinkMs))}</td></tr>` : ""}
${t.measured ? `<tr><td>Both talking at once</td><td>${esc(t.overlaps)} time${t.overlaps === 1 ? "" : "s"}</td></tr>` : ""}
<tr><td>Agent's longest turn</td><td>${esc(t.longestTurnWords)} words${t.longTurns ? `, ${esc(t.longTurns)} turn${t.longTurns === 1 ? "" : "s"} over ${LONG_TURN_WORDS}` : ""}</td></tr></table>` : "";
  const transcript = rec?.turns?.length ? `<h2>Transcript</h2><p class="small muted">From speech recognition, so small slips are possible.</p>${rec.turns.map((t) => `<div class="turn ${t.who === "polly" ? "polly" : "agent"}"><div class="who">${t.who === "polly" ? "Polly (customer)" : "Agent"}${t.cut ? " · talked over" : ""}</div>${esc(t.text)}</div>`).join("")}` : "";
  return layout(title, `${top}${checks}${facts}${timing}${transcript}<p style="margin-top:28px"><a href="/">Test another agent</a> · <a href="${PARROT_URL}">Agent Parrot</a></p>`, { refresh: pending ? 5 : 0 });
}

export const notFoundPage = () => layout("Not found", `<h1>Nothing here</h1><p><a href="/">Back to Polly Mystery Caller</a></p>`);
