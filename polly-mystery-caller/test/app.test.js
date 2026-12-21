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
