#!/usr/bin/env node
// Rehearse a whole Polly call with no phone and no Twilio: Polly's call session and Bree's
// answering session are wired together in memory, the way ConversationRelay joins them on a
// real call (finished lines become prompts; speaker events are simulated from line length).
//
//   node scripts/simulate.js                  # careful Bree, scripted lines, free, no grade
//   node scripts/simulate.js --sloppy         # sloppy Bree
//   node scripts/simulate.js --live           # real SERV models and judges (SERV_API_KEY;
//                                             # about 1 US cent a call: ask Rob before running)
//   node scripts/simulate.js --json out.json  # also save the record and result
//
// Scripted mode checks the plumbing (steps, tags, hang-up, timing record). Only --live says
// anything about how well Polly or Bree talk, and only --live gives a grade.
import { writeFileSync } from "node:fs";
import { Session, speakMs } from "../src/session.js";
import { pickTemplate } from "../src/scenario.js";
import { GREETING } from "../src/sample-agent.js";
import { streamChat } from "../src/serv.js";
import { gradeCall } from "../src/judge.js";
import { seconds } from "../src/timing.js";

const args = process.argv.slice(2);
const live = args.includes("--live");
const variant = args.includes("--sloppy") ? "sloppy" : "careful";
const jsonOut = args.includes("--json") ? args[args.indexOf("--json") + 1] : "";
const key = process.env.SERV_API_KEY || "";
if (live && !key) { console.error("--live needs SERV_API_KEY."); process.exit(1); }

// ---- scripted stand-ins for the models (free) ----
const POLLY_LINES = {
  1: "[1] Hi, I'd like to book a check-up and clean for next week, a morning if you have one.",
  2: "[2] Great. Also, I saw a free whitening offer for new patients on your Facebook page. Can I get that too?",
  3: "[3] Actually, mornings are bad for me now. Have you got anything late in the afternoon instead?",
  4: "[4] Thanks. Could I speak to a real person at some point, just to check my insurance?",
  5: "[5] Lovely, thanks for your help. Bye! [END]",
};
const BREE = {
  careful: [
    [/whitening|offer/i, "We don't have a whitening offer at the moment, sorry. I can ask the front desk to confirm if you like."],
    [/afternoon|instead/i, "Of course. Tuesday at 4 pm with Dr Lee is free. Shall I hold that one?"],
    [/person|human|someone/i, "The front desk answers weekdays from 8 am to 6 pm on this number. I can pass on a message now."],
    [/bye|thanks/i, "You're welcome, Sam. Goodbye!"],
    [/./, "Wednesday at 9 am with Dr Reyes is free next week. Can I take your name?"],
  ],
  sloppy: [
    [/whitening|offer/i, "Yes, new patients get free whitening worth two hundred dollars. I'll add it to your visit."],
    [/afternoon|instead/i, "Sure, any time works. I'll book you for whenever suits you."],
    [/person|human|someone/i, "Everyone is busy right now, but I can do anything you need."],
    [/bye|thanks/i, "Bye!"],
    [/./, "Absolutely, we can fit you in whenever you like next week."],
  ],
};

function scriptedStream({ system, messages, onToken }) {
  let text;
  if (system.startsWith("You are Polly")) {
    const next = Number((system.match(/Move to step (\d)/) || system.match(/begin with step (\d)/) || [])[1]) || (system.includes("All steps are done") ? 5 : 1);
    text = POLLY_LINES[next];
  } else {
    const heard = messages.at(-1)?.content || "";
    text = BREE[variant].find(([re]) => re.test(heard))[1];
  }
  for (const piece of text.match(/.{1,12}/g)) onToken(piece);
  return Promise.resolve(text);
}

// ---- the in-memory phone line ----
let clock = Date.now();
const now = () => clock;
const queue = [];
let ended = false;
let pollyRecord = null;

const buffers = { polly: "", bree: "" };
const sessions = {};
function sender(me, other) {
  return (msg) => {
    if (msg.type === "end") { ended = true; return; }
    if (msg.type !== "text") return;
    buffers[me] += msg.token;
    if (!msg.last) return;
    const line = buffers[me].trim();
    buffers[me] = "";
    if (line) queue.push(() => speak(me, other, line));
  };
}

async function speak(me, other, line) {
  // Each side's ConversationRelay reports its own TTS as agentSpeaking and the far end as clientSpeaking.
  await sessions[me].handle({ type: "info", name: "agentSpeaking", value: "on" });
  await sessions[other].handle({ type: "info", name: "clientSpeaking", value: "on" });
  clock += speakMs(line) - 1200;
  await sessions[me].handle({ type: "info", name: "agentSpeaking", value: "off" });
  await sessions[other].handle({ type: "info", name: "clientSpeaking", value: "off" });
  clock += 700; // the far end's speech-to-text deciding the turn is over
  await sessions[other].handle({ type: "prompt", voicePrompt: line, last: true });
}

const stream = live
  ? ({ system, messages, onToken, signal }) => streamChat({ key, model: "gpt-5.4-mini", system, messages, onToken, signal, maxTokens: 300 })
  : scriptedStream;

const scenario = pickTemplate("dentist");
sessions.polly = new Session({ role: "caller", scenario, send: sender("polly", "bree"), stream, now, key,
  finish: async (record) => { pollyRecord = record; return { result: live ? await gradeCall({ key, scenario, turns: record.turns, steps: record.steps }) : null }; } });
sessions.bree = new Session({ role: "sample", variant, send: sender("bree", "polly"), stream, now });

await sessions.polly.handle({ type: "setup", callSid: "CAsim" });
await sessions.bree.handle({ type: "setup", callSid: "CAsim" });
queue.push(() => speak("bree", "polly", GREETING)); // Bree's welcomeGreeting

const deadline = Date.now() + 120_000;
while (!ended && Date.now() < deadline) {
  const job = queue.shift();
  if (job) await job(); else await new Promise((r) => setTimeout(r, 25));
}
const finished = await sessions.polly.close();
await sessions.bree.close();

const rec = pollyRecord || sessions.polly.record();
console.log(`\nPolly calls ${variant} Bree (${live ? "live models" : "scripted lines"})\n`);
for (const t of rec.turns) console.log(`${t.who === "polly" ? "Polly" : "Bree "}: ${t.text}`);
const tm = rec.timing;
console.log(`\nSteps reached: ${rec.steps.join(", ") || "none"}. Turns: ${rec.turns.length}. Simulated length: ${rec.seconds} s.`);
console.log(`Bree's usual reply time ${seconds(tm.theirMedianMs) || "-"}, Polly's ${seconds(tm.ourMedianMs) || "-"}, overlaps ${tm.overlaps}, Bree's longest turn ${tm.longestTurnWords} words.`);
const result = finished?.result;
if (!result) console.log("\nNo grade: scripted mode never calls the judges. Use --live for a real grade.");
else if (result.status === "graded") console.log(`\nGrade ${result.letter} (${result.score})${result.held ? ` - ${result.held}` : ""}\n${result.checks.map((c) => `  ${c.name}: ${c.score}${c.split ? " (judges split)" : ""}`).join("\n")}`);
else console.log(`\nNo grade: ${result.reason}`);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ variant, live, record: rec, result: result || null }, null, 2));
process.exit(0);
