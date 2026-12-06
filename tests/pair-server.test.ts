import { test } from "node:test";
import assert from "node:assert/strict";
import { inAudit } from "../src/lib/pair";
import { isOwnParty, POST, testing } from "../src/server/pair";

const SECRET = "p".repeat(32);
const quiet = Array.from({ length: 200 }, (_, i) => `job-${i}`).find((ref) => !inAudit(ref))!;
const job = (over: Record<string, unknown> = {}) => ({
  ref: quiet,
  usd: 2,
  task: "Summarise the attached note in three bullet points.",
  criteria: "Three bullet points, each a true statement from the note.",
  output: "- One\n- Two\n- Three",
  worker: "https://worker.example.com/agent",
  buyer: "https://buyer.example.com",
  ...over,
});
const req = (body: unknown, auth: string | null = `Bearer ${SECRET}`) =>
  new Request("https://grader.designimp.com/api/pair/", { method: "POST", headers: { "Content-Type": "application/json", ...(auth ? { Authorization: auth } : {}) }, body: JSON.stringify(body) });
const scores = (a: number, b: number) => {
  let n = 0;
  testing.check = async () => ({ score: n++ === 0 ? a : b, summary: "" });
};

async function withEnv(set: Record<string, string>, run: () => Promise<void>) {
  const env = { ...process.env };
  for (const k of ["PAIR_ENABLED", "PAIR_SECRET", "SERV_API_KEY", "PAIR_MODEL_A", "PAIR_MODEL_B"]) delete process.env[k];
  Object.assign(process.env, set);
  try {
    await run();
  } finally {
    process.env = env;
    testing.check = undefined;
  }
}
const ON = { PAIR_ENABLED: "1", PAIR_SECRET: SECRET, SERV_API_KEY: "k" };

test("work checks are off until switched on, and locked to the shared secret", async () => {
  await withEnv({ PAIR_SECRET: SECRET, SERV_API_KEY: "k" }, async () => {
    assert.equal((await POST(req(job()))).status, 503, "off without PAIR_ENABLED=1");
  });
  await withEnv(ON, async () => {
    assert.equal((await POST(req(job(), null))).status, 401);
    assert.equal((await POST(req(job(), "Bearer wrong"))).status, 401);
  });
});

test("a clear small job gets a final verdict from the pair", async () => {
  await withEnv(ON, async () => {
    scores(90, 94);
    const res = await POST(req(job()));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.verdict, "pass");
    assert.equal(body.final, true);
    assert.equal(body.fullCheck.full, false);
    assert.equal(body.judges.length, 2);
  });
});

test("a split, a bigger job or an appeal is never final", async () => {
  await withEnv(ON, async () => {
    scores(90, 40);
    const split = await (await POST(req(job()))).json();
    assert.equal(split.verdict, "cannot-judge");
    assert.equal(split.final, false);
    scores(90, 94);
    const big = await (await POST(req(job({ usd: 5 })))).json();
    assert.equal(big.verdict, "pass");
    assert.equal(big.final, false);
    scores(90, 94);
    const appeal = await (await POST(req(job({ appealed: true })))).json();
    assert.equal(appeal.final, false);
  });
});

test("jobs over the pilot cap, with missing details or involving our own agents are turned away", async () => {
  await withEnv(ON, async () => {
    scores(90, 94);
    assert.equal((await POST(req(job({ usd: 26 })))).status, 400);
    assert.equal((await POST(req(job({ usd: 0 })))).status, 400);
    assert.equal((await POST(req(job({ criteria: "" })))).status, 400);
    assert.equal((await POST(req(job({ output: "" })))).status, 400);
    assert.equal((await POST(req(job({ ref: "" })))).status, 400);
    const own = await POST(req(job({ worker: "https://grader.designimp.com/api/mcp" })));
    assert.equal(own.status, 409);
    assert.equal((await own.json()).status, "refused");
  });
});

test("our own agents are spotted by id or web address, never by a name alone", () => {
  const agents = [
    { id: "cheap-first", name: "Cheap First", endpoint: "https://cheap-first.example.com/api/ask", schedule: "monthly" },
    { id: "other", name: "Other", endpoint: "https://other.example.com/ask" },
  ] as never;
  assert.equal(isOwnParty("cheap-first", agents), true);
  assert.equal(isOwnParty("https://cheap-first.example.com/", agents), true);
  assert.equal(isOwnParty("https://grader.designimp.com/x", agents), true);
  assert.equal(isOwnParty("https://other.example.com/ask", agents), false);
  assert.equal(isOwnParty("Cheap First", agents), false);
  assert.equal(isOwnParty("", agents), false);
});
