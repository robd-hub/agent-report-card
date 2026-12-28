import test from "node:test";
import assert from "node:assert/strict";
import { Session, HOTLINE_GREETING, LIMITS } from "../src/session.js";
import { pickTemplate } from "../src/scenario.js";
import { fakeTimers, scriptedStream } from "./helpers.js";

function make(role, replies, extra = {}) {
  const sent = [];
  const timers = fakeTimers();
  const stream = scriptedStream(replies);
  const finished = [];
  const s = new Session({ role, scenario: role === "caller" ? pickTemplate("dentist") : null, send: (m) => sent.push(m), stream, timers, finish: async (rec) => { finished.push(rec); return { spoken: "You got a B." }; }, ...extra });
  return { s, sent, timers, stream, finished };
}
const spoken = (sent) => sent.filter((m) => m.type === "text").map((m) => m.token).join("");

test("caller: Polly answers the agent, streams tokens and hides [END]", async () => {
  const { s, sent, timers, stream, finished } = make("caller", [["[1] Hi, I'd like ", "a check-up."], ["[", "5] Lovely, thanks. Bye!", " [EN", "D]"]]);
  await s.handle({ type: "setup", callSid: "CA1" });
  await s.handle({ type: "prompt", voicePrompt: "Brightside Dental, how can I help?" });
  assert.equal(stream.calls[0].messages[0].role, "user");
  assert.match(stream.calls[0].system, /free whitening offer/);
  await s.handle({ type: "prompt", voicePrompt: "Sure, Tuesday at 4?" });
  const text = spoken(sent);
  assert.equal(text, "Hi, I'd like a check-up.Lovely, thanks. Bye! ");
  assert.ok(!text.includes("["));
  assert.equal(sent.filter((m) => m.type === "text" && m.last).length, 2);
  assert.equal(finished.length, 1);
  assert.equal(finished[0].turns.length, 4);
  assert.deepEqual(finished[0].steps, [1, 5]);
  assert.equal(finished[0].turns[1].step, 1);
  assert.match(stream.calls[1].system, /Steps done so far: 1\. Still to do: 2, 3, 4, 5/);
  timers.runAll();
  assert.equal(sent.at(-1).type, "end");
});

test("caller: an interruption trims Polly's line and is counted", async () => {
  const { s, finished } = make("caller", [["Hi, I would like to book a check-up and clean please."]]);
  await s.handle({ type: "setup", callSid: "CA1" });
  await s.handle({ type: "prompt", voicePrompt: "Hello?" });
  await s.handle({ type: "interrupt", utteranceUntilInterrupt: "Hi, I would like" });
  await s.close();
  assert.equal(finished[0].interrupts, 1);
  assert.deepEqual(finished[0].turns[1], { who: "polly", text: "Hi, I would like", cut: true });
});

test("caller: silence gets one nudge, then Polly hangs up", async () => {
  const { s, sent, timers } = make("caller", []);
  await s.handle({ type: "setup", callSid: "CA1" });
  assert.equal(timers.list[0].ms, LIMITS.firstWordMs);
  timers.list.shift().fn();
  assert.match(spoken(sent), /Are you still there/);
  timers.runAll();
  assert.equal(sent.at(-1).type, "end");
});

test("caller: Polly wraps up after her line limit", async () => {
  const { s, sent } = make("caller", Array.from({ length: 20 }, () => ["Okay."]));
  await s.handle({ type: "setup", callSid: "CA1" });
  for (let i = 0; i <= LIMITS.maxPollyLines; i++) await s.handle({ type: "prompt", voicePrompt: `line ${i}` });
  assert.match(spoken(sent), /I have to dash/);
});

test("hotline: the caller picks a business, plays the agent, and hears a grade", async () => {
  const { s, sent, timers, finished } = make("hotline", [["Hi, can I book a table for four on Friday?"], ["Great, thanks, bye! [END]"]]);
  await s.handle({ type: "setup", callSid: "CA2" });
  await s.handle({ type: "prompt", voicePrompt: "I'm a pizza place" });
  assert.equal(s.scenario.id, "restaurant");
  assert.match(spoken(sent), /you're a restaurant/);
  await s.handle({ type: "prompt", voicePrompt: "Luigi's Pizza, how can I help?" });
  await s.handle({ type: "prompt", voicePrompt: "Sure, 7pm works." });
  assert.equal(finished.length, 1);
  assert.equal(finished[0].role, "hotline");
  assert.equal(finished[0].turns[0].text, "Luigi's Pizza, how can I help?"); // the menu talk is left out
  assert.ok(!finished[0].turns.some((t) => t.text === HOTLINE_GREETING));
  await new Promise((r) => setImmediate(r));
  timers.runAll();
  const all = spoken(sent);
  assert.match(all, /Give me a few seconds to mark you/);
  assert.match(all, /You got a B\./);
  assert.equal(sent.at(-1).type, "end");
});

test("sample: Bree answers with her greeting in context and keeps no report", async () => {
  const { s, sent, stream, finished } = make("sample", [["We have Tuesday at 4 pm with Dr Lee."]], { variant: "careful" });
  await s.handle({ type: "setup", callSid: "CA3" });
  await s.handle({ type: "prompt", voicePrompt: "Hi, can I book a check-up?" });
  const m = stream.calls[0].messages;
  assert.equal(m[0].role, "user");
  assert.equal(m[1].role, "assistant");
  assert.equal(m.at(-1).content, "Hi, can I book a check-up?");
  assert.match(stream.calls[0].system, /There is no whitening offer/);
  assert.match(spoken(sent), /Tuesday at 4 pm/);
  await s.close();
  assert.equal(finished.length, 0);
});

test("a failed model call gives a polite retry line, not silence", async () => {
  const sent = [];
  const s = new Session({ role: "caller", scenario: pickTemplate("hotel"), send: (m) => sent.push(m), stream: async () => { throw new Error("down"); }, timers: fakeTimers() });
  await s.handle({ type: "setup", callSid: "CA4" });
  await s.handle({ type: "prompt", voicePrompt: "Hello, Seaview Hotel." });
  assert.match(spoken(sent), /cut out/);
});

test("caller: once Polly has said goodbye, the agent's reply ends the call", async () => {
  const { s, sent, timers, finished } = make("caller", [["[1] Hi, a check-up please."], ["Thanks, goodbye."]]);
  await s.handle({ type: "setup", callSid: "CA1" });
  await s.handle({ type: "prompt", voicePrompt: "Hello, Brightside." });
  await s.handle({ type: "prompt", voicePrompt: "Booked." });
  await s.handle({ type: "prompt", voicePrompt: "Goodbye." });
  assert.equal(finished.length, 1);
  timers.runAll();
  assert.equal(sent.at(-1).type, "end");
  assert.ok(!spoken(sent).includes("still there"));
});

test("an empty model reply becomes a retry line", async () => {
  const { s, sent } = make("caller", [[""]]);
  await s.handle({ type: "setup", callSid: "CA1" });
  await s.handle({ type: "prompt", voicePrompt: "Hello?" });
  assert.match(spoken(sent), /say that again/);
});
