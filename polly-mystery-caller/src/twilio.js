// Twilio pieces: TwiML for ConversationRelay, webhook signature checks, and starting calls.

export const CALL_TIME_LIMIT_S = 300; // Twilio hangs up any of our calls after 5 minutes

export const xml = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** TwiML that hands the call to ConversationRelay at our WebSocket. */
// Attribute names and values are from Twilio's <ConversationRelay> reference (checked 28 Dec 2026).
// speakerEvents adds events="speaker-events" (agentSpeaking / clientSpeaking info messages, used
// for the turn-taking numbers), ignoreBackchannel stops an "uh-huh" from cutting Polly off, and
// turnDetection swaps the silence timer for Twilio's semantic end-of-turn model.
export function relayTwiml({ wsUrl, actionUrl, greeting = "", voice = "", ttsProvider = "", language = "en-US", hints = "", speakerEvents = false, ignoreBackchannel = false, turnDetection = false }) {
  const attrs = [
    `url="${xml(wsUrl)}"`,
    greeting ? `welcomeGreeting="${xml(greeting)}"` : "",
    `language="${xml(language)}"`,
    ttsProvider ? `ttsProvider="${xml(ttsProvider)}"` : "",
    voice ? `voice="${xml(voice)}"` : "",
    `interruptible="speech"`,
    `dtmfDetection="true"`,
    hints ? `hints="${xml(hints)}"` : "",
    speakerEvents ? `events="speaker-events"` : "",
    ignoreBackchannel ? `ignoreBackchannel="true"` : "",
    turnDetection ? `turnDetection="true"` : "",
  ].filter(Boolean).join(" ");
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect${actionUrl ? ` action="${xml(actionUrl)}"` : ""}>
    <ConversationRelay ${attrs} />
  </Connect>
</Response>`;
}

export const hangupTwiml = (say = "") => `<?xml version="1.0" encoding="UTF-8"?>
<Response>${say ? `<Say>${xml(say)}</Say>` : ""}<Hangup/></Response>`;

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));

/** Twilio's signature: HMAC-SHA1 of the full URL plus the POST fields sorted by name. */
export async function twilioSignature(authToken, url, params = {}) {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(authToken), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  return b64(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
}

export async function validSignature(authToken, signature, url, params) {
  if (!authToken || !signature) return false;
  const want = await twilioSignature(authToken, url, params);
  if (want.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

/** E.164 phone numbers only (a plus and 8 to 15 digits), so short and emergency codes are refused. */
export const isPhoneNumber = (s) => /^\+[1-9]\d{7,14}$/.test(String(s || ""));
export const maskNumber = (s) => (isPhoneNumber(s) ? `${s.slice(0, 3)}…${s.slice(-3)}` : "");

/** Starts an outbound call whose TwiML comes from `twimlUrl`. */
export async function createCall({ env, to, from, twimlUrl, statusUrl, fetchImpl = fetch }) {
  const sid = env.TWILIO_ACCOUNT_SID;
  const user = env.TWILIO_API_KEY || sid;
  const pass = env.TWILIO_API_SECRET || env.TWILIO_AUTH_TOKEN;
  if (!sid || !pass) throw new Error("Twilio account details are not set");
  const body = new URLSearchParams({ To: to, From: from, Url: twimlUrl, Method: "POST", TimeLimit: String(CALL_TIME_LIMIT_S) });
  if (statusUrl) { body.set("StatusCallback", statusUrl); body.set("StatusCallbackEvent", "completed"); body.set("StatusCallbackMethod", "POST"); }
  const res = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Calls.json`, {
    method: "POST",
    headers: { Authorization: `Basic ${btoa(`${user}:${pass}`)}`, "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Twilio ${res.status}: ${String(d.message || "call not started").slice(0, 200)}`);
  return d.sid;
}
