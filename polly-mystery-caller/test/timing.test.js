import test from "node:test";
import assert from "node:assert/strict";
import { speakerEvent, summarise, median, seconds, SLOW_GAP_MS } from "../src/timing.js";

test("speaker events are read from Twilio's info messages and nothing else", () => {
  assert.deepEqual(speakerEvent({ type: "info", name: "agentSpeaking", value: "on" }), { who: "us", on: true });
  assert.deepEqual(speakerEvent({ type: "info", name: "clientSpeaking", value: "off" }), { who: "them", on: false });
  assert.equal(speakerEvent({ type: "info", name: "configUpdated", value: {} }), null);
  assert.equal(speakerEvent({ type: "prompt", name: "agentSpeaking", value: "on" }), null);
  assert.equal(speakerEvent({ type: "info", name: "agentSpeaking", value: "maybe" }), null);
});

test("median takes the lower middle and skips gaps", () => {
  assert.equal(median([]), null);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2);
});

test("reply gaps are measured both ways, with overlaps and long turns", () => {
  const ev = (at, who, on) => ({ at, who, on });
  const t = summarise({
    events: [
      ev(0, "them", true), ev(2000, "them", false),   // agent greets
      ev(3000, "us", true), ev(5000, "us", false),    // Polly 1 s later
      ev(5800, "them", true), ev(8000, "them", false), // agent 0.8 s later
      ev(8600, "us", true), ev(9000, "us", false),
      ev(13000, "them", true), ev(13500, "us", true), // agent 4 s later; Polly talks over it
      ev(14000, "them", false), ev(15000, "us", false),
    ],
    thinkMs: [700, 500, 900],
    farTurns: ["Hello there", Array.from({ length: 50 }, () => "word").join(" ")],
  });
  assert.equal(t.measured, true);
  assert.equal(t.theirMedianMs, 800);
  assert.equal(t.theirSlowestMs, 4000);
  assert.equal(t.slowReplies, 1);
  assert.equal(t.ourMedianMs, 600);
  assert.equal(t.pollyThinkMs, 700);
  assert.equal(t.overlaps, 1);
  assert.equal(t.longestTurnWords, 50);
  assert.equal(t.longTurns, 1);
  assert.ok(SLOW_GAP_MS < 4000);
});

test("no speaker events means no reply times, never invented ones", () => {
  const t = summarise({ farTurns: ["Hi"] });
  assert.equal(t.measured, false);
  assert.equal(t.theirMedianMs, null);
  assert.equal(t.ourMedianMs, null);
  assert.equal(seconds(null), "");
  assert.equal(seconds(1234), "1.2 s");
});
