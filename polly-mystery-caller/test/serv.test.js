import test from "node:test";
import assert from "node:assert/strict";
import { sseText, streamChat, firstJson } from "../src/serv.js";

const streamOf = (chunks) => new ReadableStream({ start(c) { for (const ch of chunks) c.enqueue(new TextEncoder().encode(ch)); c.close(); } });

test("server-sent events are read even when split mid-line", async () => {
  const d = (t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`;
  const all = d("Hel") + d("lo") + ": keep-alive\n" + d(" there") + "data: [DONE]\n\n";
  const out = [];
  for await (const p of sseText(streamOf([all.slice(0, 17), all.slice(17, 50), all.slice(50)]))) out.push(p);
  assert.equal(out.join(""), "Hello there");
});

test("streamChat sends the right token field per model family", async () => {
  let body;
  const fetchImpl = async (_u, init) => { body = JSON.parse(init.body); return new Response(streamOf([`data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: [DONE]\n\n`])); };
  const pieces = [];
  assert.equal(await streamChat({ key: "k", model: "gpt-5.4-mini", system: "s", messages: [{ role: "user", content: "u" }], onToken: (t) => pieces.push(t), fetchImpl }), "Hi");
  assert.equal(body.max_completion_tokens, 300);
  assert.equal(body.messages[0].role, "system");
  await streamChat({ key: "k", model: "claude-haiku-5-5", system: "s", messages: [], fetchImpl });
  assert.equal(body.max_tokens, 300);
  assert.deepEqual(pieces, ["Hi"]);
  assert.deepEqual(firstJson('Sure: {"a":1} done'), { a: 1 });
});
