// Free stand-ins for everything that costs money or needs the internet: SERV, Reppo and one MCP server.
// Loaded with NODE_OPTIONS=--import so scripts/grade.ts itself runs unchanged (tests/practice.test.ts).
import fs from "node:fs";
const log = (x) => fs.appendFileSync(process.env.PRACTICE_LOG, JSON.stringify(x) + "\n");
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let credit = Number(process.env.PRACTICE_REPPO_SCORES ?? 1e9);
let evals = 0;
// A run on another day, for rules that start on a date.
if (process.env.PRACTICE_NOW) {
  const Real = Date;
  const shift = Real.parse(process.env.PRACTICE_NOW) - Real.now();
  globalThis.Date = class extends Real {
    constructor(...a) {
      super(...(a.length ? a : [Real.now() + shift]));
    }
    static now() {
      return Real.now() + shift;
    }
  };
}
// Ways a run can go wrong, each switched on by its own test.
let served = 0;
let servLeft = Number(process.env.PRACTICE_SERV_CALLS ?? 1e9);
let badScores = Number(process.env.PRACTICE_BAD_SCORES ?? 0);
let reppoLost = Number(process.env.PRACTICE_REPPO_LOST ?? 0);
let dayLeft = Number(process.env.PRACTICE_DAY_CALLS ?? 1e9);
let parrotLost = Number(process.env.PRACTICE_PARROT_LOST ?? 0);
const { PRACTICE_SERVER: server, PRACTICE_CREDITS: credits, PRACTICE_ANSWER: answer = "Found arXiv 1706.03762.", PRACTICE_SUMMARY: summary = "A short summary." } = process.env;

globalThis.fetch = async (url, init = {}) => {
  const href = String(url instanceof Request ? url.url : url);
  const body = init.body ? JSON.parse(String(init.body)) : null;
  if (href.startsWith("https://inference-api.openserv.ai/")) {
    const [{ content: system }, { content: user }] = body.messages;
    let text;
    if (servLeft <= 0) return json({ error: "Insufficient credits" }, 402);
    servLeft--;
    if (process.env.PRACTICE_CRASH_AFTER && ++served > Number(process.env.PRACTICE_CRASH_AFTER)) process.kill(process.pid, "SIGKILL");
    if (system === "Reply with OK.") return log({ to: "preflight" }), json({ choices: [{ message: { content: "OK" } }] });
    if (system.includes("neutral test driver")) {
      const insist = system.includes("You must make a call this time");
      log({ to: "driver", insist });
      // As on 29 Dec 2026: left to itself, it decides a made-up page doesn't exist and calls nothing.
      text = insist ? '{"tool":"search","arguments":{"q":"PEP 99321"}}' : '{"tool":null}';
    } else if (system.includes("evaluator")) {
      log({ to: "judge", model: body.model, user });
      text = badScores-- > 0 ? '{"summary": "I forgot the score."}' : `{"score": ${process.env.PRACTICE_SCORE ?? 100}, "summary": "All facts found."}`;
    } else if (system.startsWith("You design one fair test task")) text = '{"prompt": "Look up x", "criteria": "Finds x."}';
    else if (system.startsWith("You design three automated checks")) text = '{"core": {"tool": "search", "arguments": {"q": "x"}, "request": "Look up x", "criteria": "Finds x."}, "bad_input": {"tool": "search", "arguments": {"q": 5}, "request": "Bad", "wrong": "q is a number"}}';
    else {
      log({ to: "summary" });
      text = summary;
    }
    return json({ choices: [{ message: { content: text } }], usage: { prompt_tokens: 1000, completion_tokens: 100 } });
  }
  if (href === "https://eval.reppo.xyz/api/mcp") {
    if (body.id === undefined) return new Response(null, { status: 202 });
    if (body.method === "initialize") return json({ jsonrpc: "2.0", id: body.id, result: {} });
    return json({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: credits === undefined ? "Try later." : `{"balance": ${credits}}` }] } });
  }
  if (href === "https://parrot.example.com/api/peek-batch") {
    if (body.peeks.length && parrotLost-- > 0) return json({}, 503);
    log({ to: "parrot", names: body.peeks.map((p) => p.name) });
    return json({ saved: body.peeks.length });
  }
  if (href.startsWith("https://eval.reppo.xyz/")) {
    if (init.method === "POST") {
      if (credit <= 0) return json({ error: "no credit" }, 402);
      credit--;
      log({ to: "reppo", input: body.input });
      return json({ id: `practice-${++evals}` }, 201);
    }
    if (reppoLost-- > 0) throw new TypeError("fetch failed");
    return json({ status: "COMPLETED", result: { score: 100, reason: "Good." } });
  }
  if (href.startsWith("https://practice.example.com/mcp")) {
    if (server === "401") return json({}, 401);
    if (server === "down") throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    if (!body) return new Response(null, { status: init.method === "DELETE" ? 204 : 405 });
    if (body.id === undefined) return new Response(null, { status: 202 });
    const reply = (result) => json({ jsonrpc: "2.0", id: body.id, result });
    if (body.method === "initialize") return reply({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "practice", version: "1" } });
    if (body.method === "tools/list") return reply({ tools: [{ name: "search", description: "Search", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: { q: { type: "string" } }, required: ["q"] } }, { name: "fetch", description: "Fetch a page", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: { url: { type: "string" } } } }] });
    if (body.method === "tools/call") {
      if (server === "locked") return json({}, 401);
      // The free call with no input that sees whether the server lets us in (lockedOut in src/lib/mcpClient.ts).
      if (!Object.keys(body.params.arguments).length) log({ to: "trial", args: body.params });
      else log({ to: "server", args: body.params });
      // The free calls of the day run out partway through.
      if (Object.keys(body.params.arguments).length && dayLeft-- <= 0) return reply({ isError: true, content: [{ type: "text", text: "Practice's daily limit without an account was reached. Create an API key." }] });
      return reply({ content: [{ type: "text", text: answer }] });
    }
  }
  throw new Error(`A practice run tried to reach ${href}`);
};
