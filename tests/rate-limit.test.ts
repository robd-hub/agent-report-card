import { test } from "node:test";
import assert from "node:assert/strict";
import { LIMIT_RETRIES, LIMIT_SPACING_MS, rateLimitWait, taskClock, withinRateLimit } from "../src/lib/mcpClient";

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
