import { test } from "node:test";
import assert from "node:assert/strict";
import { dayLimitReached, hitDayLimit, LIMIT_RETRIES, LIMIT_SPACING_MS, rateLimitWait, runMcpTask, taskClock, withinRateLimit } from "../src/lib/mcpClient";
import { faultOf } from "../src/lib/runGate";

const GOOGLE = "Rate limit exceeded for unauthenticated access to SearchDocumentChunks. Please retry after 1m0s or provide an API key. See https://g.dev/cloud/dk-api-auth to set up authentication.";
const limited = { text: GOOGLE, isError: true, view: GOOGLE };
const good = { text: "found", isError: false, view: "found" };

/** A clock that only moves when something sleeps. */
function fakeTime() {
  let t = 1_000_000;
  const waits: number[] = [];
  return { waits, now: () => t, sleep: async (ms: number) => void (waits.push(ms), (t += ms)) };
}

test("a rate limit reply is recognised, with the wait it asks for", () => {
  assert.equal(rateLimitWait(GOOGLE, true), 60_000);
  assert.equal(rateLimitWait("Too many requests, retry in 30 seconds", true), 30_000);
  assert.equal(rateLimitWait("Rate limited. Try again in 2 minutes", true), 120_000);
  assert.equal(rateLimitWait("429", true), 60_000);
  assert.equal(rateLimitWait("Rate limit exceeded. Retry after 3 hours 900m", true)! <= 120_000, true);
});

test("ordinary answers and other errors are not rate limits", () => {
  assert.equal(rateLimitWait("The API has a rate limit of 60 calls a minute", false), null);
  assert.equal(rateLimitWait("Page not found", true), null);
  assert.equal(rateLimitWait("rate limit ".repeat(200), true), null);
});

test("the call waits, asks again and returns the real answer", async () => {
  const time = fakeTime();
  let n = 0;
  const r = await withinRateLimit("https://a.example/mcp", async () => (n++ ? good : limited), time);
  assert.equal(r.text, "found");
  assert.equal(n, 2);
  assert.deepEqual(time.waits, [60_000]);
  // Later calls to the same server are spaced; other servers aren't.
  await withinRateLimit("https://a.example/mcp", async () => good, time);
  assert.equal(time.waits.at(-1), LIMIT_SPACING_MS);
  const before = time.waits.length;
  await withinRateLimit("https://b.example/mcp", async () => good, time);
  assert.equal(time.waits.length, before);
});

test("a server that never stops limiting gives no answer to grade", async () => {
  let n = 0;
  await assert.rejects(withinRateLimit("https://c.example/mcp", async () => (n++, limited), fakeTime()), /rate limit/);
  assert.equal(n, LIMIT_RETRIES + 1);
});

test("an ordinary tool error is returned to be judged", async () => {
  const err = { text: "Unknown document", isError: true, view: "Unknown document" };
  assert.equal(await withinRateLimit("https://d.example/mcp", async () => err, fakeTime()), err);
});

test("the task clock stands still while paused", async () => {
  const clock = taskClock(60);
  clock.pause();
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(clock.signal.aborted, false);
  clock.resume();
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(clock.signal.aborted, true);
  clock.stop();
});

test("a rate limit while connecting or listing tools is waited out too", async () => {
  const real = globalThis.fetch;
  const limits = new Set(["initialize", "tools/list"]);
  globalThis.fetch = (async (_url: unknown, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : null;
    if (!body || body.id === undefined) return new Response(null, { status: 202 });
    if (limits.delete(body.method)) return new Response("slow down", { status: 429 });
    const result =
      body.method === "initialize"
        ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "x", version: "1" } }
        : body.method === "tools/list"
          ? { tools: [{ name: "search", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: { q: { type: "string" } }, required: ["q"] } }] }
          : { content: [{ type: "text", text: "found" }] };
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const answer = await runMcpTask({ id: "x", endpoint: "https://e.example.com/mcp" }, "x", AbortSignal.timeout(5000), undefined, undefined, fakeTime());
    assert.match(answer, /found/);
    assert.equal(limits.size, 0);
  } finally {
    globalThis.fetch = real;
  }
});

const FIRECRAWL = "Firecrawl's daily limit without an account was reached.\n\nFix: Create an API key at https://example.com/k/x and then start a new session.";

test("a used-up daily limit is recognised, and a page about one is not", () => {
  for (const t of [FIRECRAWL, "You have exceeded your monthly quota", "Limit of 50 calls per day reached", "Free quota for today is used up"]) assert.ok(dayLimitReached(t, true), t);
  for (const t of [GOOGLE, "Too many requests, retry in 30 seconds", "Page not found", "limit must be between 1 and 10"]) assert.equal(dayLimitReached(t, true), false, t);
  assert.equal(dayLimitReached(FIRECRAWL, false), false);
  assert.ok(hitDayLimit(`Tool \`s\` called with {"q":"a"}:\n\nfound\n\n---\n\nTool \`s\` called with {"q":"b"} returned an error:\n\n${FIRECRAWL}`));
  assert.equal(hitDayLimit(`Tool \`s\` called with {"q":"a"}:\n\n${FIRECRAWL}`), false);
});

test("a used-up daily limit ends the task at once, with no waiting and no answer to grade", async () => {
  const time = fakeTime();
  let n = 0;
  await assert.rejects(withinRateLimit("https://e.example/mcp", async () => (n++, { text: FIRECRAWL, isError: true, view: FIRECRAWL }), time), (e) => /daily limit was reached/.test((e as Error).message) && faultOf(e).kind === "hard" && !faultOf(e).ours);
  assert.equal(n, 1);
  assert.deepEqual(time.waits, []);
});
