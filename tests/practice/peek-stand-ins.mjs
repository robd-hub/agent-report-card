// A free stand-in for SERV and one tool server, for tests/peek-practice.test.ts. It imports nothing from src/, so the
// practice run can't agree with the code it is testing by sharing it. The models here make the mistakes real ones made.
import fs from "node:fs";
const log = (x) => fs.appendFileSync(process.env.PRACTICE_LOG, JSON.stringify(x) + "\n");
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const scene = JSON.parse(process.env.PRACTICE_SCENE);
let writes = 0;

/** A judge with the habit that failed real servers: it dislikes raw output unless what it reads rules that out. */
function judge(system, user) {
  const all = `${system}\n${user}`;
  if (/wrong format/.test(all) || /evaluator of AI agent answers/.test(all)) return [35, "It dumps raw tool output instead of a clear answer."];
  // It trusts a remembered value over the result when it is given one.
  if (scene.remembered && all.includes(scene.remembered)) return [20, "The result differs from the right answer."];
  const reply = user.slice(user.indexOf('"""'));
  if (!reply.includes(scene.fact) && !/characters of this result were returned but are not shown/.test(reply)) return [30, "The fact is missing."];
  return [92, "The fact is there."];
}

globalThis.fetch = async (url, init = {}) => {
  const href = String(url instanceof Request ? url.url : url);
  const body = init.body ? JSON.parse(String(init.body)) : null;
  if (href.startsWith("https://inference-api.openserv.ai/")) {
    const [{ content: system }, { content: user }] = body.messages;
    let text;
    if (system === "Reply with OK.") text = "OK";
    else if (system.includes("neutral test driver")) {
      log({ to: "driver", user });
      text = JSON.stringify({ tool: scene.tool.name, arguments: scene.driver });
    } else if (system.includes("evaluator")) {
      const [score, summary] = judge(system, user);
      log({ to: "judge", score, user });
      text = JSON.stringify({ score, summary });
    } else {
      const core = scene.core[Math.min(writes++, scene.core.length - 1)];
      log({ to: "writer", system, user });
      text = system.startsWith("You design three automated checks")
        ? JSON.stringify({ core: { tool: scene.tool.name, ...core } })
        : JSON.stringify({ prompt: core.request, criteria: core.criteria });
    }
    return json({ choices: [{ message: { content: text } }], usage: { prompt_tokens: 1000, completion_tokens: 100 } });
  }
  if (href.startsWith("https://practice.example.com/mcp")) {
    if (!body) return new Response(null, { status: 405 });
    if (body.id === undefined) return new Response(null, { status: 202 });
    const reply = (result) => json({ jsonrpc: "2.0", id: body.id, result });
    if (body.method === "initialize") return reply({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "practice", version: "1" } });
    if (body.method === "tools/list") return reply({ tools: [scene.tool, { ...scene.tool, name: "other_tool", description: "Lists the server's sections" }] });
    if (Object.keys(body.params.arguments).length) log({ to: "server", args: body.params.arguments });
    return reply({ content: [{ type: "text", text: scene.reply }] });
  }
  throw new Error(`A practice run tried to reach ${href}`);
};
