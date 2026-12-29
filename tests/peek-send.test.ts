import assert from "node:assert/strict";
import test from "node:test";
import { sendToParrot, type PeekNote } from "../src/lib/peekSend";

const notes = (n: number): PeekNote[] => Array.from({ length: n }, (_, i) => ({ name: `com.example/s${i}`, endpoint: `https://s${i}.example.com/mcp`, band: "strong" }));

async function withSecret<T>(fn: () => Promise<T>): Promise<T> {
  const old = process.env.PEEK_BATCH_SECRET;
  process.env.PEEK_BATCH_SECRET = "a-test-secret-of-16+";
  try {
    return await fn();
  } finally {
    if (old === undefined) delete process.env.PEEK_BATCH_SECRET;
    else process.env.PEEK_BATCH_SECRET = old;
  }
}

test("without the secret nothing is sent and nothing counts as failed", async () => {
  const old = process.env.PEEK_BATCH_SECRET;
  delete process.env.PEEK_BATCH_SECRET;
  let posts = 0;
  const c = await sendToParrot(notes(3), (async () => (posts++, Response.json({ saved: 3 }))) as typeof fetch);
  if (old !== undefined) process.env.PEEK_BATCH_SECRET = old;
  assert.deepEqual(c, { saved: 0, skipped: 0, failed: 0 });
  assert.equal(posts, 0);
});

test("saved and skipped notes are counted from Agent Parrot's answer", async () => {
  const c = await withSecret(() => sendToParrot(notes(60), (async (_u: string, init: RequestInit) => {
    const n = JSON.parse(String(init.body)).peeks.length as number;
    return Response.json({ saved: n === 50 ? 48 : n, skipped: n === 50 ? 2 : 0 });
  }) as typeof fetch));
  assert.deepEqual(c, { saved: 58, skipped: 2, failed: 0 });
});

test("a refused batch, a dropped call or an answer with no count is a failure, and later batches are still tried", async () => {
  let call = 0;
  const c = await withSecret(() => sendToParrot(notes(160), (async () => {
    call++;
    if (call === 1) return new Response("Wrong secret.", { status: 401 });
    if (call === 2) throw new Error("socket hang up");
    if (call === 3) return new Response("<html>ok</html>", { status: 200 });
    return Response.json({ saved: 10, skipped: 0 });
  }) as typeof fetch));
  assert.equal(call, 4);
  assert.deepEqual(c, { saved: 10, skipped: 0, failed: 150 });
});
