import assert from "node:assert/strict";
import test from "node:test";
import { parseIssueForm } from "../scripts/auto-grade";
import { checkPayment, findTxHash, isCreditPayment } from "../src/lib/payment";
import { resetRateLimits } from "../src/lib/rateLimit";
import { POST } from "../src/server/request";

// Tests paid from a builder's credits on Agent Parrot: a cr_ reference that Agent Parrot itself confirms.
const REF = "cr_0123456789abcdef01234567";
const SECRET = "parrot-secret-0123456789";
const AGENT = "https://example.com/agent";
const paid = (over: Record<string, unknown> = {}) => ({ status: "paid", amountUsd: 5, currency: "usd", paidAt: new Date(Date.now() - 60_000).toISOString(), agent: AGENT, test: false, ...over });

async function pretend(answer: () => Response, fn: (calls: string[], created: { title: string; body: string }[]) => Promise<void>) {
  const calls: string[] = [];
  const created: { title: string; body: string }[] = [];
  const real = globalThis.fetch;
  const old = { t: process.env.GITHUB_TOKEN, s: process.env.PARROT_GRADER_SECRET };
  process.env.GITHUB_TOKEN = "ghp_x";
  process.env.PARROT_GRADER_SECRET = SECRET;
  resetRateLimits();
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (url.startsWith("https://agentparrot.app/api/credits/payment/")) return answer();
    if (url.includes("api.github.com") && init?.method === "POST") {
      created.push(JSON.parse(String(init.body)));
      return Response.json({ html_url: "https://github.com/robd-hub/agent-report-card/issues/401" }, { status: 201 });
    }
    if (url.includes("api.github.com")) return Response.json(created.map((c) => ({ html_url: "https://github.com/robd-hub/agent-report-card/issues/401", body: c.body })));
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  try {
    await fn(calls, created);
  } finally {
    globalThis.fetch = real;
    for (const [k, v] of [["GITHUB_TOKEN", old.t], ["PARROT_GRADER_SECRET", old.s]] as const) (v === undefined ? delete process.env[k] : (process.env[k] = v));
  }
}
const send = async (body: Record<string, string>, auth?: string) => {
  const res = await POST(new Request("https://grader.designimp.com/api/request/", { method: "POST", body: JSON.stringify({ agent: AGENT, whatItDoes: "Writes research summaries.", payment: REF, name: "Research Bot", ...body }), headers: auth ? { Authorization: `Bearer ${auth}` } : {} }));
  return { status: res.status, body: (await res.json()) as Record<string, string> };
};

test("a credit reference is read from the form, and near misses are not", () => {
  assert.equal(findTxHash(REF), REF);
  assert.equal(findTxHash(`paid: ${REF} thanks`), REF);
  for (const bad of ["", "cr_", "cr_short", `${REF}0`, "cr_😀"]) assert.equal(findTxHash(bad), null, bad);
  assert.equal(isCreditPayment("cs_live_abcdefghijkl"), false);
});

test("Agent Parrot's credit payment opens one request; anyone else's doesn't", async () => {
  await pretend(() => Response.json(paid()), async (calls, created) => {
    assert.equal((await send({})).status, 400, "no secret");
    assert.equal((await send({}, "wrong-secret-0123456789")).status, 400);
    assert.equal(created.length, 0);
    assert.equal(calls.length, 0);
    const first = await send({}, SECRET);
    assert.equal(first.status, 201);
    assert.equal(parseIssueForm(created[0].body)["Payment transaction"], REF);
    assert.doesNotMatch(created[0].body, /credit|balance|card/i, "the public request doesn't say how it was paid");
    assert.equal((await send({}, SECRET)).body.request, first.body.request);
    assert.equal(created.length, 1);
  });
});

test("a reference pays only for its own agent, in full, and only while it is paid", async () => {
  const check = (body: Record<string, unknown>, agent = AGENT) => {
    let out: Awaited<ReturnType<typeof checkPayment>> | undefined;
    return pretend(() => Response.json(body), async () => { out = await checkPayment(REF, 5, undefined, new Date(), agent); }).then(() => out!);
  };
  assert.deepEqual({ ...(await check(paid())), paidAt: null }, { ok: true, amountUsd: 5, from: "credits", paidAt: null });
  assert.equal((await check(paid(), "https://EXAMPLE.com/agent/")).ok, true);
  for (const [body, agent] of [
    [paid(), "https://other.example/agent"], [paid(), ""], [paid({ status: "returned" }), AGENT], [paid({ amountUsd: 4.99 }), AGENT], [paid({ amountUsd: null }), AGENT],
    [paid({ currency: "eur" }), AGENT], [paid({ paidAt: "never" }), AGENT], [paid({ paidAt: "2020-01-01T00:00:00Z" }), AGENT], [paid({ agent: undefined }), AGENT],
  ] as const) assert.equal((await check(body, agent)).ok, false, JSON.stringify(body));
  const practice = await check(paid({ test: true }));
  assert.ok(practice.ok && practice.test, "a practice payment is marked, so the bot never grades it");
});

test("Agent Parrot being down or odd goes to the maintainer, and an unknown reference is refused", async () => {
  const check = async (answer: () => Response) => {
    let out: Awaited<ReturnType<typeof checkPayment>> | undefined;
    await pretend(answer, async () => { out = await checkPayment(REF, 5, undefined, new Date(), AGENT); });
    return out as { ok: boolean; needsMaintainer?: boolean };
  };
  assert.equal((await check(() => new Response("oops", { status: 500 }))).needsMaintainer, true);
  assert.equal((await check(() => new Response("<html>", { status: 200 }))).needsMaintainer, true);
  assert.equal((await check(() => { throw new Error("down"); })).needsMaintainer, true);
  const unknown = await check(() => Response.json({ status: "unknown" }, { status: 404 }));
  assert.equal(unknown.ok, false);
  assert.equal(unknown.needsMaintainer, undefined);
});
