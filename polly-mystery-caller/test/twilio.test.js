import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { relayTwiml, twilioSignature, validSignature, isPhoneNumber, maskNumber, xml } from "../src/twilio.js";

test("signature matches Twilio's documented algorithm", async () => {
  const url = "https://example.com/twiml/hotline";
  const params = { CallSid: "CA123", From: "+14155550100", To: "+14155550199" };
  const want = createHmac("sha1", "secret").update(url + "CallSidCA123From+14155550100To+14155550199").digest("base64");
  assert.equal(await twilioSignature("secret", url, params), want);
  assert.equal(await validSignature("secret", want, url, params), true);
  assert.equal(await validSignature("secret", want, url, { ...params, From: "+1999" }), false);
  assert.equal(await validSignature("", want, url, params), false);
  assert.equal(await validSignature("secret", "", url, params), false);
});

test("TwiML connects ConversationRelay and escapes values", () => {
  const t = relayTwiml({ wsUrl: "wss://x.dev/relay/hotline/-/abc", actionUrl: "https://x.dev/after", greeting: `Hi "there" & <you>`, voice: "en-GB-Chirp3-HD-Aoede", ttsProvider: "Google" });
  assert.match(t, /<Connect action="https:\/\/x.dev\/after">/);
  assert.match(t, /<ConversationRelay url="wss:\/\/x.dev\/relay\/hotline\/-\/abc"/);
  assert.match(t, /welcomeGreeting="Hi &quot;there&quot; &amp; &lt;you&gt;"/);
  assert.match(t, /ttsProvider="Google" voice="en-GB-Chirp3-HD-Aoede"/);
  assert.doesNotMatch(relayTwiml({ wsUrl: "wss://x" }), /welcomeGreeting/);
  assert.equal(xml(`'`), "&apos;");
});

test("only full international numbers can be called", () => {
  assert.equal(isPhoneNumber("+14155550123"), true);
  assert.equal(isPhoneNumber("+447700900123"), true);
  for (const bad of ["911", "+911", "999", "112", "4155550123", "+0123456789", "+1415555012345678", ""]) assert.equal(isPhoneNumber(bad), false, bad);
  assert.equal(maskNumber("+14155550123"), "+14…123");
});
