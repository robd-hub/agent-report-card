import test from "node:test";
import assert from "node:assert/strict";
import { handle, relayToken, publicRun, testsOn } from "../src/app.js";
import { twilioSignature } from "../src/twilio.js";
import { fakeEnv } from "./helpers.js";

const ctx = { waitUntil() {} };
async function twilioPost(env, url, params) {
  const sig = await twilioSignature(env.TWILIO_AUTH_TOKEN, url, params);
  return handle(new Request(url, { method: "POST", headers: { "X-Twilio-Signature": sig, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params) }), env, ctx);
}

test("Polly's number answers with ConversationRelay and a keyed WebSocket path", async () => {
  const { env } = fakeEnv({ POLLY_NUMBER: "+14155550100" });
  const res = await twilioPost(env, "https://polly.example/twiml/hotline", { CallSid: "CA9", From: "+447700900123" });
  const body = await res.text();
  assert.equal(res.status, 200);
  const token = await relayToken(env, "CA9");
  assert.ok(body.includes(`url="wss://polly.example/relay/hotline/-/${token}"`));
  assert.match(body, /welcomeGreeting="Hi, this is Polly/);
});

test("webhooks without a valid Twilio signature are refused", async () => {
  const { env } = fakeEnv();
  const res = await handle(new Request("https://polly.example/twiml/hotline", { method: "POST", headers: { "X-Twilio-Signature": "bad" }, body: new URLSearchParams({ CallSid: "CA9" }) }), env, ctx);
  assert.equal(res.status, 403);
});

test("the sample number picks the variant Polly asked for", async () => {
  const { env, core } = fakeEnv({ POLLY_NUMBER: "+14155550100" });
  await core.setNote("sample-variant", { variant: "sloppy", at: Date.now() });
  const res = await twilioPost(env, "https://polly.example/twiml/sample", { CallSid: "CA7", From: "+14155550100" });
  assert.match(await res.text(), /\/relay\/sample\/sloppy\//);
  const again = await twilioPost(env, "https://polly.example/twiml/sample", { CallSid: "CA8", From: "+14155550100" });
  assert.match(await again.text(), /\/relay\/sample\/careful\//);
});

test("test calls need every setting and the right access code", async () => {
  assert.equal(testsOn({ ACCESS_CODE: "abc" }), false);
  const { env } = fakeEnv({ ACCESS_CODE: "letmein1", TWILIO_ACCOUNT_SID: "AC1", POLLY_NUMBER: "+14155550100", SERV_API_KEY: "k" });
  assert.equal(testsOn(env), true);
  const post = (fields) => handle(new Request("https://polly.example/api/test", { method: "POST", body: new URLSearchParams(fields) }), env, ctx);
  assert.match((await post({ code: "nope", target: "number", to: "+14155550123", consent: "yes" })).headers.get("Location"), /msg=code/);
  assert.match((await post({ code: "letmein1", target: "number", to: "911", consent: "yes" })).headers.get("Location"), /msg=number/);
  assert.match((await post({ code: "letmein1", target: "number", to: "+14155550123" })).headers.get("Location"), /msg=consent/);
});

test("a test call is created, and the report page masks the number", async () => {
  const { env, core } = fakeEnv({ ACCESS_CODE: "letmein1", TWILIO_ACCOUNT_SID: "AC1", POLLY_NUMBER: "+14155550100", SERV_API_KEY: "" });
  const real = globalThis.fetch;
  let twilioBody;
  globalThis.fetch = async (url, init) => { assert.match(String(url), /api\.twilio\.com\/2010-04-01\/Accounts\/AC1\/Calls\.json/); twilioBody = new URLSearchParams(init.body); return new Response(JSON.stringify({ sid: "CA55" }), { status: 201 }); };
  try {
    env.SERV_API_KEY = "k"; // testsOn needs it; the scenario for "pizza" is a fixed template, so no SERV call
    const res = await handle(new Request("https://polly.example/api/test", { method: "POST", body: new URLSearchParams({ code: "letmein1", target: "number", to: "+1 (415) 555-0123", about: "pizza restaurant bookings", consent: "yes" }) }), env, ctx);
    const loc = res.headers.get("Location");
    assert.match(loc, /\/r\/[a-z2-9]{8}$/);
    assert.equal(twilioBody.get("To"), "+14155550123");
    assert.equal(twilioBody.get("TimeLimit"), "300");
    const id = loc.split("/r/")[1];
    const run = await core.getRun(id);
    assert.equal(run.scenario.id, "restaurant");
    assert.equal(publicRun(run).to, "+14…123");
    const page = await (await handle(new Request(`https://polly.example/r/${id}`), env, ctx)).text();
    assert.match(page, /Polly is on the call/);
    assert.ok(!page.includes("+14155550123"));
  } finally { globalThis.fetch = real; }
});

test("the home page lists Polly's number and the checks", async () => {
  const { env } = fakeEnv({ POLLY_NUMBER: "+14155550100" });
  const page = await (await handle(new Request("https://polly.example/"), env, ctx)).text();
  assert.match(page, /\+1 \(415\) 555-0100/);
  assert.match(page, /Change of mind/);
  assert.match(page, /Test calls open once the access code is set/);
});

test("ConversationRelay asks for speaker events, ignores backchannels for Polly and sends hints", async () => {
  const { env } = fakeEnv({ POLLY_NUMBER: "+14155550100" });
  const hot = await (await twilioPost(env, "https://polly.example/twiml/hotline", { CallSid: "CA9" })).text();
  assert.match(hot, /events="speaker-events"/);
  assert.match(hot, /ignoreBackchannel="true"/);
  assert.match(hot, /hints="dentist,restaurant/);
  assert.ok(!hot.includes("turnDetection"));
  const bree = await (await twilioPost(env, "https://polly.example/twiml/sample", { CallSid: "CA8" })).text();
  assert.ok(!bree.includes("ignoreBackchannel"));
  const { env: off } = fakeEnv({ SPEAKER_EVENTS: "0", TURN_DETECTION: "1" });
  const t = await (await twilioPost(off, "https://polly.example/twiml/hotline", { CallSid: "CA7" })).text();
  assert.ok(!t.includes("speaker-events"));
  assert.match(t, /turnDetection="true"/);
});

test("a failed session is kept on its run and on /health, with numbers hidden", async () => {
  const { env, core } = fakeEnv({ POLLY_NUMBER: "+14155550100" });
  await core.putRun({ id: "run1", kind: "outbound", to: "+14155550123", status: "calling", createdAt: Date.now(), scenario: { business: "a dental clinic" } });
  await twilioPost(env, "https://polly.example/twiml/caller/run1", { CallSid: "CA5" });
  await twilioPost(env, "https://polly.example/after", { CallSid: "CA5", SessionStatus: "failed", ErrorCode: "64105", ErrorMessage: "WebSocket ended for +1 415 555 0123" });
  const run = await core.getRun("run1");
  assert.equal(run.status, "failed");
  assert.match(run.result.reason, /64105/);
  const h = await (await handle(new Request("https://polly.example/health"), env, ctx)).json();
  assert.equal(h.recentErrors[0].code, "64105");
  assert.ok(!h.recentErrors[0].message.includes("555"));
  assert.equal(h.set.POLLY_NUMBER, true);
  assert.equal(h.set.SERV_API_KEY, false);
  assert.ok(!JSON.stringify(h).includes("test-token"));
});

test("the report card shows the turn-taking numbers beside the grade", async () => {
  const { reportPage } = await import("../src/pages.js");
  const html = reportPage({ id: "r1", kind: "sample", variant: "careful", createdAt: Date.now(), status: "done", scenario: { business: "a dental clinic", goal: "g", trap: "t", change: "c" },
    record: { seconds: 80, turns: [{ who: "agent", text: "Hi" }], interrupts: 0, timing: { measured: true, theirMedianMs: 1400, theirSlowestMs: 3600, slowReplies: 1, ourMedianMs: 900, pollyThinkMs: 600, overlaps: 2, longestTurnWords: 30, longTurns: 0 } },
    result: { status: "graded", score: 91, letter: "A", held: "", checks: [], summary: "Good." } });
  assert.match(html, /Turn-taking on the line/);
  assert.match(html, /1\.4 s after Polly stopped talking, slowest 3\.6 s/);
  assert.match(html, /Both talking at once<\/td><td>2 times/);
});
