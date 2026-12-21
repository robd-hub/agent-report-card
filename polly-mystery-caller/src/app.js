// HTTP routes for the Worker. Twilio webhooks are signature-checked; the WebSocket that
// ConversationRelay opens is tied to its call by a keyed token in the path.
import { Session } from "./session.js";
import { writeScenario, pickTemplate } from "./scenario.js";
import { gradeCall, spokenGrade } from "./judge.js";
import { streamChat } from "./serv.js";
import { relayTwiml, hangupTwiml, validSignature, createCall, isPhoneNumber, maskNumber, twilioSignature } from "./twilio.js";
import { GREETING } from "./sample-agent.js";
import { HOTLINE_GREETING } from "./session.js";
import { homePage, reportPage, notFoundPage } from "./pages.js";

export const DEFAULTS = {
  DAILY_TESTS: 30,           // outbound test calls a day, all users together
  DAILY_TESTS_PER_NUMBER: 3, // outbound calls a day to any one number
  DAILY_HOTLINE: 100,        // calls a day answered on Polly's own number
  POLLY_VOICE: "en-GB-Chirp3-HD-Aoede",
  BREE_VOICE: "en-US-Chirp3-HD-Leda",
  TTS_PROVIDER: "Google",
  POLLY_MODEL: "gpt-5.4-mini",
};

const conf = (env, k) => (env[k] !== undefined && env[k] !== "" ? env[k] : DEFAULTS[k]);
const newId = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");
const html = (body, status = 200) => new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
const xmlRes = (body, status = 200) => new Response(body, { status, headers: { "Content-Type": "text/xml" } });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export function ledger(env) { return env.LEDGER.get(env.LEDGER.idFromName("main")); }

/** The token that ties a WebSocket to the call Twilio asked TwiML for. */
export async function relayToken(env, callSid) {
  return (await twilioSignature(env.TWILIO_AUTH_TOKEN || "", "relay:", { callSid })).replace(/[^a-zA-Z0-9]/g, "").slice(0, 24);
}

async function twilioForm(request, env) {
  const form = await request.formData().catch(() => null);
  const params = {};
  if (form) for (const [k, v] of form.entries()) params[k] = String(v);
  const ok = await validSignature(env.TWILIO_AUTH_TOKEN, request.headers.get("X-Twilio-Signature") || "", request.url, params);
  return { ok, params };
}

const wsBase = (url) => `wss://${url.host}`;

export async function handle(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const L = ledger(env);

  // ---- pages ----
  if (request.method === "GET" && path === "/") return html(homePage({ env, runs: await L.recentRuns(), testsOn: testsOn(env), msg: url.searchParams.get("msg") || "" }));
  if (request.method === "GET" && path.startsWith("/r/")) {
    const run = await L.getRun(path.slice(3));
    return run ? html(reportPage(run)) : html(notFoundPage(), 404);
  }
  if (request.method === "GET" && path.startsWith("/api/report/")) {
    const run = await L.getRun(path.slice(12));
    return run ? json(publicRun(run)) : json({ error: "not found" }, 404);
  }
  if (request.method === "GET" && path === "/code") {
    const run = await L.findByCode(String(url.searchParams.get("n") || "").replace(/\D/g, ""));
    return run ? Response.redirect(`${url.origin}/r/${run.id}`, 303) : Response.redirect(`${url.origin}/?msg=nocode`, 303);
  }
  if (request.method === "POST" && path === "/api/test") return startTest(request, env, url, L);

  // ---- Twilio webhooks ----
  if (request.method === "POST" && path.startsWith("/twiml/")) {
    const { ok, params } = await twilioForm(request, env);
    if (!ok) return new Response("Invalid Twilio signature", { status: 403 });
    const callSid = params.CallSid || "";
    const token = await relayToken(env, callSid);
    const action = `${url.origin}/after`;
    const [, , role, runId = "-"] = path.split("/");
    if (role === "hotline") {
      if (!(await L.allow("hotline", Number(conf(env, "DAILY_HOTLINE"))))) return xmlRes(hangupTwiml("Polly has taken all the calls she can today. Please try again tomorrow."));
      return xmlRes(relayTwiml({ wsUrl: `${wsBase(url)}/relay/hotline/-/${token}`, actionUrl: action, greeting: HOTLINE_GREETING, voice: conf(env, "POLLY_VOICE"), ttsProvider: conf(env, "TTS_PROVIDER") }));
    }
    if (role === "sample") {
      let note = null;
      if (params.From && params.From === env.POLLY_NUMBER) do note = await L.takeNote("sample-variant"); while (note && Date.now() - note.at > 120_000);
      const variant = note ? note.variant : "careful";
      return xmlRes(relayTwiml({ wsUrl: `${wsBase(url)}/relay/sample/${variant}/${token}`, actionUrl: action, greeting: GREETING, voice: conf(env, "BREE_VOICE"), ttsProvider: conf(env, "TTS_PROVIDER") }));
    }
    if (role === "caller") {
      const run = await L.getRun(runId);
      if (!run) return xmlRes(hangupTwiml());
      await L.updateRun(runId, { status: "on-call", callSid });
      return xmlRes(relayTwiml({ wsUrl: `${wsBase(url)}/relay/caller/${runId}/${token}`, actionUrl: action, voice: conf(env, "POLLY_VOICE"), ttsProvider: conf(env, "TTS_PROVIDER") }));
    }
    return xmlRes(hangupTwiml());
  }
  if (request.method === "POST" && path === "/after") {
    const { ok } = await twilioForm(request, env);
    return ok ? xmlRes(hangupTwiml()) : new Response("Invalid Twilio signature", { status: 403 });
  }
  if (request.method === "POST" && path.startsWith("/status/")) {
    const { ok, params } = await twilioForm(request, env);
    if (!ok) return new Response("Invalid Twilio signature", { status: 403 });
    const run = await L.getRun(path.slice(8));
    if (run && ["calling", "on-call"].includes(run.status) && params.CallStatus && params.CallStatus !== "completed") {
      await L.updateRun(run.id, { status: "no-answer", result: { status: "couldnt-check", reason: `The call was not answered (${params.CallStatus}).` } });
    }
    return new Response("", { status: 204 });
  }

  // ---- the ConversationRelay WebSocket ----
  if (path.startsWith("/relay/") && request.headers.get("Upgrade") === "websocket") return openRelay(path, env, ctx, L);

  return html(notFoundPage(), 404);
}

export const testsOn = (env) => Boolean(env.ACCESS_CODE && String(env.ACCESS_CODE).length >= 6 && env.TWILIO_ACCOUNT_SID && env.POLLY_NUMBER && env.SERV_API_KEY);

/** The report as shown publicly: the target number is masked. */
export function publicRun(run) {
  const { to, ...rest } = run;
  return { ...rest, to: maskNumber(to) };
}

async function startTest(request, env, url, L) {
  const back = (msg) => Response.redirect(`${url.origin}/?msg=${msg}#test`, 303);
  if (!testsOn(env)) return back("off");
  const form = await request.formData().catch(() => null);
  const get = (k) => String(form?.get(k) || "").trim();
  if (get("code") !== String(env.ACCESS_CODE)) return back("code");
  const target = get("target");
  let to, about, variant = "";
  if (target === "sample-careful" || target === "sample-sloppy") {
    if (!env.SAMPLE_NUMBER) return back("nosample");
    to = env.SAMPLE_NUMBER; about = "a dental clinic"; variant = target.slice(7);
  } else {
    to = get("to").replace(/[\s().-]/g, "");
    about = get("about").slice(0, 300);
    if (!isPhoneNumber(to)) return back("number");
    if (get("consent") !== "yes") return back("consent");
    if (to === env.POLLY_NUMBER) return back("number");
  }
  if (!(await L.allow("tests", Number(conf(env, "DAILY_TESTS"))))) return back("limit");
  if (!variant && !(await L.allow(`to:${to}`, Number(conf(env, "DAILY_TESTS_PER_NUMBER"))))) return back("limit");
  const scenario = await writeScenario({ about, key: env.SERV_API_KEY, model: conf(env, "POLLY_MODEL") });
  const id = newId();
  const run = { id, kind: variant ? "sample" : "outbound", variant, to, about, scenario, status: "calling", createdAt: Date.now() };
  await L.putRun(run);
  if (variant) await L.setNote("sample-variant", { variant, at: Date.now() });
  try {
    await createCall({ env, to, from: env.POLLY_NUMBER, twimlUrl: `${url.origin}/twiml/caller/${id}`, statusUrl: `${url.origin}/status/${id}` });
  } catch (e) {
    await L.updateRun(id, { status: "failed", result: { status: "couldnt-check", reason: "The call could not be started." }, error: String(e.message).slice(0, 200) });
  }
  return Response.redirect(`${url.origin}/r/${id}`, 303);
}

async function openRelay(path, env, ctx, L) {
  const [, , role, arg, token] = path.split("/");
  if (!["caller", "hotline", "sample"].includes(role)) return new Response("Unknown role", { status: 404 });
  const run = role === "caller" ? await L.getRun(arg) : null;
  if (role === "caller" && !run) return new Response("Unknown run", { status: 404 });

  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);
  server.accept();
  const key = env.SERV_API_KEY || "";
  const model = role === "sample" ? "gpt-5.4-mini" : conf(env, "POLLY_MODEL");
  const send = (obj) => { try { server.send(JSON.stringify(obj)); } catch { /* socket closed */ } };

  const finish = async (record) => {
    const result = await gradeCall({ key, scenario: record.scenario, turns: record.turns, steps: record.steps });
    if (role === "caller") {
      await L.updateRun(run.id, { status: "done", record, result, finishedAt: Date.now() });
      return { result };
    }
    const id = newId();
    const code = await L.claimCode(id);
    await L.putRun({ id, code, kind: "hotline", about: record.scenario?.business || "", scenario: record.scenario, status: "done", record, result, createdAt: Date.now(), finishedAt: Date.now() });
    return { result, spoken: spokenGrade(result, code) };
  };

  const session = new Session({
    role,
    scenario: run?.scenario || null,
    variant: role === "sample" ? (arg === "sloppy" ? "sloppy" : "careful") : "careful",
    model,
    key,
    send,
    finish,
    stream: ({ system, messages, onToken, signal }) => streamChat({ key, model, system, messages, onToken, signal, maxTokens: 300 }),
  });

  // The first message must be Twilio's setup for the call this token was made for.
  let verify = null;
  server.addEventListener("message", (event) => {
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    if (!verify) {
      verify = msg.type === "setup" ? relayToken(env, msg.callSid || "").then((t) => t === token) : Promise.resolve(false);
      verify.then((ok) => { if (!ok) server.close(1008, "not verified"); });
    }
    ctx.waitUntil(verify.then((ok) => (ok ? session.handle(msg) : null)).catch(() => {}));
  });
  server.addEventListener("close", () => { if (verify) ctx.waitUntil(verify.then((ok) => (ok ? session.close() : null)).catch(() => {})); });
  return new Response(null, { status: 101, webSocket: client });
}

export { pickTemplate };
