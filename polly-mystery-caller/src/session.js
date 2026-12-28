// One live ConversationRelay call. Twilio does the speech-to-text and text-to-speech; this
// class decides what to say. Roles:
//   caller  - Polly rings a voice agent as a mystery shopper (the agent speaks first)
//   hotline - someone rings Polly and plays the agent; Polly grades them aloud at the end
//   sample  - Bree, the sample dental receptionist, answers the phone
import { callerSystem, pickTemplate, stepNote } from "./scenario.js";
import { breeSystem, GREETING } from "./sample-agent.js";
import { speakerEvent, summarise, MAX_EVENTS } from "./timing.js";

export const LIMITS = {
  maxPollyLines: 14,        // Polly's customer lines before she wraps up
  maxCallMs: 270_000,       // 4.5 minutes, under Twilio's 5-minute TimeLimit we set
  silenceMs: 12_000,        // no reply this long after Polly spoke: one "hello?", then end
  firstWordMs: 8_000,       // caller role: agent silent this long after pick-up
};

export const HOTLINE_GREETING = "Hi, this is Polly, the mystery shopper from Agent Parrot. I phone AI voice agents as an ordinary customer and grade them from A to F. Right now, you get to be the agent. What kind of business are you? Say anything you like, or press 1 for a dentist, 2 for a restaurant, 3 for a hotel, or 4 for a plumber.";

/** Keypad shortcuts on the hotline menu. */
export const MENU_KEYS = { 1: "a dentist", 2: "a restaurant", 3: "a hotel", 4: "a plumber" };

const END = "[END]";

/** Words take about 0.4 seconds each to say; used to let a goodbye finish before hanging up. */
export const speakMs = (text) => 1200 + String(text).split(/\s+/).filter(Boolean).length * 400;

export class Session {
  constructor({ role, scenario = null, variant = "careful", model = "gpt-5.4-mini", key = "", send, stream, finish = async () => null, now = () => Date.now(), timers = { set: setTimeout, clear: clearTimeout } }) {
    this.role = role;
    this.scenario = scenario;
    this.variant = variant;
    this.model = model;
    this.key = key;
    this.send = send;          // (obj) => void, a ConversationRelay message
    this.stream = stream;      // streamChat-like: ({system, messages, onToken, signal}) => Promise<string>
    this.finish = finish;      // (record) => Promise<{spoken?}>, saves and grades the call
    this.now = now;
    this.timers = timers;
    this.turns = [];
    this.interrupts = 0;
    this.pollyLines = 0;
    this.stage = role === "hotline" ? "choose" : "test";
    this.ended = false;
    this.finished = false;
    this.gen = 0;
    this.abort = null;
    this.silenceTimer = null;
    this.nudged = false;
    this.startedAt = now();
    this.callSid = "";
    this.steps = new Set();
    this.events = [];          // speaker events: [{at, who, on}], ms from the start of the call
    this.thinkMs = [];         // how long each of our streamed replies took to start
    this.promptAt = 0;
  }

  // ---- incoming ConversationRelay messages ----
  async handle(msg) {
    if (!msg || this.ended) return;
    if (msg.type === "setup") return this.onSetup(msg);
    if (msg.type === "prompt") {
      if (msg.last === false) return; // a partial transcript: wait for the finished turn
      return this.onPrompt(String(msg.voicePrompt || ""));
    }
    if (msg.type === "interrupt") return this.onInterrupt(String(msg.utteranceUntilInterrupt || ""));
    if (msg.type === "info") return this.onInfo(msg);
    if (msg.type === "dtmf") return this.onDigit(String(msg.digit || ""));
    // error messages need nothing from us: Twilio reports them to the action URL too
  }

  onSetup(msg) {
    this.callSid = String(msg.callSid || "");
    if (this.role === "hotline") { this.turns.push({ who: "polly", text: HOTLINE_GREETING, stage: "choose" }); this.waitForReply(); }
    if (this.role === "sample") this.turns.push({ who: "agent", text: GREETING });
    if (this.role === "caller") this.waitForReply(LIMITS.firstWordMs);
  }

  onInfo(msg) {
    const e = speakerEvent(msg);
    if (!e) return;
    if (this.events.length < MAX_EVENTS) this.events.push({ at: this.now() - this.startedAt, ...e });
    // Count silence from when our line finished playing, not from when its text was sent.
    if (e.who === "us" && !e.on && this.silenceTimer) this.waitForReply();
  }

  onDigit(digit) {
    if (this.role === "hotline" && this.stage === "choose" && MENU_KEYS[digit]) return this.onPrompt(MENU_KEYS[digit]);
  }

  async onPrompt(text) {
    this.clearSilence();
    this.promptAt = this.now();
    this.nudged = false;
    if (!text.trim()) return;
    if (this.role === "sample") {
      this.turns.push({ who: "caller", text });
      return this.reply(breeSystem(this.variant), this.messagesFor("agent"), { who: "agent" });
    }
    if (this.stage === "choose") {
      this.turns.push({ who: "agent", text, stage: "choose" });
      this.scenario = pickTemplate(text);
      this.stage = "ready";
      const line = `Lovely, you're ${this.scenario.business}. I'll ring in as a customer now. Answer like you're its AI receptionist, and make things up as you go. Ready? Answer the phone the way you would.`;
      return this.say(line, { stage: "choose" });
    }
    if (this.stage === "ready") this.stage = "test";
    if (this.stage !== "test") return; // grading: ignore speech while Polly marks
    this.turns.push({ who: "agent", text });
    if (this.steps.has(5)) return this.endTest(""); // Polly already said goodbye: the agent's reply closes the call
    if (this.pollyLines >= LIMITS.maxPollyLines || this.now() - this.startedAt > LIMITS.maxCallMs) {
      return this.say("Sorry, I have to dash. Thanks for your help, goodbye.", { endTest: true });
    }
    return this.reply(callerSystem(this.scenario) + stepNote(this.steps), this.messagesFor("polly"), { who: "polly" });
  }

  onInterrupt(heard) {
    // The other side spoke over our line: keep only what was actually heard.
    const last = [...this.turns].reverse().find((t) => t.who === (this.role === "sample" ? "agent" : "polly"));
    if (last && heard) { last.text = heard; last.cut = this.role !== "sample"; }
    if (this.role !== "sample" && this.stage === "test") this.interrupts++;
    if (this.abort) this.abort.abort();
  }

  // ---- speaking ----
  /** Model messages with `mine` as the assistant side. */
  messagesFor(mine) {
    const test = this.turns.filter((t) => !t.stage);
    const msgs = test.map((t) => ({ role: t.who === mine ? "assistant" : "user", content: t.text }));
    while (msgs.length && msgs[0].role === "assistant") msgs.shift(); // the model wants the other side first
    if (this.role === "sample") {
      // Bree's greeting went out through Twilio's welcomeGreeting; tell the model it was said.
      return [{ role: "user", content: `(The call connected and you said: "${GREETING}")` }, { role: "assistant", content: GREETING }, ...msgs];
    }
    return msgs;
  }

  async reply(system, messages, { who }) {
    const myGen = ++this.gen;
    if (this.abort) this.abort.abort();
    const abort = new AbortController();
    this.abort = abort;
    let held = "";
    let sent = "";
    // Tags like [2] and [END] are for us, not for speaking. Hold back a "[" until its "]" arrives.
    const flush = (final) => {
      let out = held.replace(/\[[^\]]*\]/g, "");
      held = "";
      if (!final) {
        const open = out.lastIndexOf("[");
        if (open >= 0) { held = out.slice(open); out = out.slice(0, open); }
      }
      if (!sent) out = out.replace(/^\s+/, "");
      if (out && myGen === this.gen) {
        if (!sent && this.promptAt) this.thinkMs.push(this.now() - this.promptAt);
        this.send({ type: "text", token: out, last: false });
        sent += out;
      }
    };
    let whole = "";
    try {
      whole = await this.stream({ system, messages, signal: abort.signal, onToken: (t) => { if (myGen !== this.gen) return; held += t; flush(false); } });
    } catch {
      if (myGen !== this.gen || abort.signal.aborted) return;
      whole = who === "polly" ? "Sorry, you cut out there. Could you say that again?" : "Sorry, could you say that again?";
      held = whole;
    }
    if (myGen !== this.gen) return;
    if (!whole.replace(/\[[^\]]*\]/g, "").trim() && !whole.includes(END)) { // an empty reply: never leave the line silent
      whole = who === "polly" ? "Sorry, could you say that again?" : "Sorry, could you say that again?";
      held = whole;
    }
    flush(true);
    this.send({ type: "text", token: "", last: true });
    const text = (sent || whole.replace(/\[[^\]]*\]/g, "")).trim();
    const done = whole.includes(END);
    const step = Number((whole.match(/\[([1-5])\]/) || [])[1]) || 0;
    if (who === "polly" && step) this.steps.add(step);
    if (who === "polly" && /\b(good ?bye|bye)\b/i.test(text)) this.steps.add(5); // a goodbye counts even without its tag
    this.turns.push(step && who === "polly" ? { who, text, step } : { who, text });
    if (who === "polly") this.pollyLines++;
    if (done && who === "polly") return this.endTest(text);
    this.waitForReply();
  }

  say(text, { stage, endTest = false } = {}) {
    this.send({ type: "text", token: text, last: true });
    this.turns.push(stage ? { who: "polly", text, stage } : { who: "polly", text });
    if (endTest) return this.endTest(text);
    this.waitForReply();
  }

  async endTest(lastLine) {
    this.clearSilence();
    if (this.role === "caller") return this.hangUp(speakMs(lastLine));
    // hotline: step out of character, mark the call, and read the grade aloud
    this.stage = "grading";
    const wait = speakMs(lastLine);
    const t0 = this.now();
    this.timers.set(() => { if (!this.ended) this.send({ type: "text", token: "Okay, that's the end of the test. Give me a few seconds to mark you.", last: true }); }, wait);
    let marked = false;
    this.timers.set(() => { if (!marked && !this.ended) this.send({ type: "text", token: "Nearly done. My two judges are comparing notes.", last: true }); }, wait + 7000);
    const result = await this.complete();
    marked = true;
    const spoken = result?.spoken || "Thanks for calling Polly. Goodbye!";
    const delay = Math.max(0, wait + 3500 - (this.now() - t0));
    this.timers.set(() => { if (!this.ended) { this.send({ type: "text", token: spoken, last: true }); this.hangUp(speakMs(spoken)); } }, delay);
  }

  hangUp(afterMs = 0) {
    this.timers.set(() => {
      if (this.ended) return;
      this.ended = true;
      this.send({ type: "end", handoffData: JSON.stringify({ reason: "done" }) });
    }, afterMs);
    if (this.role !== "hotline") this.complete();
  }

  // ---- silence ----
  waitForReply(ms = LIMITS.silenceMs) {
    this.clearSilence();
    if (this.role === "sample") return; // the caller hangs up when they like
    this.silenceTimer = this.timers.set(() => {
      if (this.ended || this.stage === "grading") return;
      if (!this.nudged) { this.nudged = true; return this.say("Hello? Are you still there?"); }
      if (this.role === "hotline" && this.stage === "test") return this.endTest("");
      this.hangUp(0);
    }, ms);
  }

  clearSilence() { if (this.silenceTimer) this.timers.clear(this.silenceTimer); this.silenceTimer = null; }

  // ---- the record ----
  record() {
    return {
      role: this.role,
      callSid: this.callSid,
      scenario: this.scenario,
      variant: this.variant,
      turns: this.turns.filter((t) => !t.stage && t.text).map(({ who, text, cut, step }) => ({ who, text, ...(cut ? { cut } : {}), ...(step ? { step } : {}) })),
      steps: [...this.steps].sort(),
      interrupts: this.interrupts,
      timing: summarise({ events: this.events, thinkMs: this.thinkMs, farTurns: this.turns.filter((t) => !t.stage && t.who === (this.role === "sample" ? "caller" : "agent")).map((t) => t.text) }),
      seconds: Math.round((this.now() - this.startedAt) / 1000),
    };
  }

  /** Saves and grades once, whatever ends the call first (Polly's goodbye or a hang-up). */
  complete() {
    if (!this.finishing) {
      this.clearSilence();
      this.finishing = this.role === "sample" || !this.scenario ? Promise.resolve(null) : this.finish(this.record()).catch(() => null);
    }
    return this.finishing;
  }

  close() {
    this.ended = true;
    this.clearSilence();
    if (this.abort) this.abort.abort();
    return this.complete();
  }
}
