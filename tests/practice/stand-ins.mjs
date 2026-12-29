// Free stand-ins for everything that costs money or needs the internet: SERV, Reppo and one MCP server.
// Loaded with NODE_OPTIONS=--import so scripts/grade.ts itself runs unchanged (tests/practice.test.ts).
import fs from "node:fs";
const log = (x) => fs.appendFileSync(process.env.PRACTICE_LOG, JSON.stringify(x) + "\n");
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let credit = Number(process.env.PRACTICE_REPPO_SCORES ?? 1e9);
let evals = 0;
// SERV judge calls allowed before SERV answers 402, as on 29 Dec 2026 (grade request #206). Empty: every SERV call is refused.
let judgeCredit = Number(process.env.PRACTICE_JUDGE_CREDIT ?? 1e9);
const servEmpty = process.env.PRACTICE_SERV_EMPTY === "1";

globalThis.fetch = async (url, init = {}) => {
  const href = String(url instanceof Request ? url.url : url);
  const body = init.body ? JSON.parse(String(init.body)) : null;
  if (href.startsWith("https://inference-api.openserv.ai/")) {
    const [{ content: system }, { content: user }] = body.messages;
    if (servEmpty) return new Response('{"error":"Insufficient credits. Balance: $0.00"}', { status: 402 });
    let text;
    if (system.includes("neutral test driver")) {
      const insist = system.includes("You must make a call this time");
      log({ to: "driver", insist });
      // As on 29 Dec 2026: left to itself, it decides a made-up page doesn't exist and calls nothing.
      text = insist && process.env.PRACTICE_DRIVER_NEVER !== "1" ? '{"tool":"search","arguments":{"q":"PEP 99321"}}' : '{"tool":null}';
    } else if (system.includes("evaluator")) {
      if (judgeCredit-- <= 0) {
        log({ to: "judge-refused" });
        return new Response('{"error":"Insufficient credits. Balance: $0.02"}', { status: 402 });
      }
      log({ to: "judge", model: body.model, user });
      text = '{"score": 100, "summary": "All facts found."}';
    } else text = "A short summary.";
    return json({ choices: [{ message: { content: text } }] });
  }
  if (href.startsWith("https://eval.reppo.xyz/")) {
    if (init.method === "POST") {
      if (credit <= 0) return json({ error: "no credit" }, 402);
      credit--;
      log({ to: "reppo", input: body.input });
      return json({ id: `practice-${++evals}` }, 201);
    }
    return json({ status: "COMPLETED", result: { score: 100, reason: "Good." } });
  }
  if (href.startsWith("https://practice.example.com/mcp")) {
    if (!body) return new Response(null, { status: init.method === "DELETE" ? 204 : 405 });
    if (body.id === undefined) return new Response(null, { status: 202 });
    const reply = (result) => json({ jsonrpc: "2.0", id: body.id, result });
    if (body.method === "initialize") return reply({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "practice", version: "1" } });
    if (body.method === "tools/list") return reply({ tools: [{ name: "search", description: "Search", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: { q: { type: "string" } }, required: ["q"] } }, { name: "fetch", description: "Fetch a page", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: { url: { type: "string" } } } }] });
    if (body.method === "tools/call") {
      log({ to: "server", args: body.params });
      return reply({ content: [{ type: "text", text: process.env.PRACTICE_SERVER_TEXT || "No results." }] });
    }
  }
  throw new Error(`A practice run tried to reach ${href}`);
};
