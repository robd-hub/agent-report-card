import assert from "node:assert/strict";
import test from "node:test";
import { parseIssueForm } from "../scripts/auto-grade";
import { resetRateLimits } from "../src/lib/rateLimit";
import { signWebhook } from "../src/lib/stripe";
import { webhookPOST } from "../src/server/card";
import { POST } from "../src/server/request";

// Card payments taken on Agent Parrot: it makes its own Checkout Session (metadata.source "agent-parrot"),
// then sends the saved details here with the checkout id and the shared PARROT_GRADER_SECRET.
const CS = "cs_live_parrotA1B2c3D4e5F6";
const SECRET = "parrot-secret-0123456789";
const WEBHOOK = "whsec_test_parrot";

const session = (over: Record<string, unknown> = {}) => ({
  id: CS, object: "checkout.session", livemode: true, payment_status: "paid", status: "complete",
  amount_total: 1000, currency: "usd", created: Math.floor(Date.now() / 1000) - 60, metadata: { source: "agent-parrot", kind: "test" }, ...over,
});

function fakeFetch(s: Record<string, unknown>) {
  const created: { title: string; body: string }[] = [];
  const issues: { html_url: string; body: string }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("https://api.stripe.com/v1/checkout/sessions/")) return Response.json(s);
    if (url.includes("api.github.com") && init?.method === "POST") {
      const issue = JSON.parse(String(init.body));
      created.push(issue);
      const html_url = `https://github.com/robd-hub/agent-report-card/issues/${300 + created.length}`;
      issues.unshift({ html_url, body: issue.body });
      return Response.json({ html_url }, { status: 201 });
    }
    if (url.includes("api.github.com")) return Response.json(issues);
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  return { created, restore: () => (globalThis.fetch = real) };
}

const env = { GITHUB_TOKEN: "ghp_x", STRIPE_SECRET_KEY: "rk_live_x", PARROT_GRADER_SECRET: SECRET, STRIPE_WEBHOOK_SECRET: WEBHOOK, STRIPE_ALLOW_TEST: undefined };
const withEnv = (fn: () => Promise<void>) => async () => {
  const old = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(env)) (v === undefined ? delete process.env[k] : (process.env[k] = v));
  resetRateLimits();
  try {
    await fn();
  } finally {
    for (const [k, v] of Object.entries(old)) (v === undefined ? delete process.env[k] : (process.env[k] = v));
  }
};

const form = { agent: "https://example.com/agent", whatItDoes: "Writes research summaries.", payment: CS, name: "Research Bot" };
const send = async (body: Record<string, string>, auth?: string) => {
  const headers: Record<string, string> = auth ? { Authorization: `Bearer ${auth}` } : {};
  const res = await POST(new Request("https://grader.designimp.com/api/request/", { method: "POST", body: JSON.stringify(body), headers }));
  return { status: res.status, body: (await res.json()) as Record<string, string> };
};

test(
  "Agent Parrot opens one grade request for a card payment it took",
  withEnv(async () => {
    const f = fakeFetch(session());
    try {
      const first = await send(form, SECRET);
      assert.equal(first.status, 201);
      const parsed = parseIssueForm(f.created[0].body);
      assert.equal(parsed["Payment transaction"], CS);
      assert.equal(parsed["Where can we find it?"], "https://example.com/agent");
      assert.match(f.created[0].body, /Agent Parrot/);
      const again = await send(form, SECRET);
      assert.equal(again.body.request, first.body.request);
      assert.equal(f.created.length, 1);
    } finally {
      f.restore();
    }
  }),
);

test(
  "a card payment code without the secret, or with the wrong one, opens nothing",
  withEnv(async () => {
    const f = fakeFetch(session());
    try {
      assert.equal((await send(form)).body.field, "payment");
      assert.equal((await send(form, "wrong-secret-0123456789")).body.field, "payment");
      assert.equal(f.created.length, 0);
    } finally {
      f.restore();
    }
  }),
);

test(
  "an unpaid or too-small Agent Parrot checkout opens nothing",
  withEnv(async () => {
    let f = fakeFetch(session({ payment_status: "unpaid" }));
    try {
      assert.equal((await send(form, SECRET)).status, 400);
    } finally {
      f.restore();
    }
    f = fakeFetch(session({ amount_total: 200 }));
    try {
      const short = await send(form, SECRET);
      assert.equal(short.status, 400);
      assert.match(short.body.error, /costs \$2\.50/);
      assert.equal(f.created.length, 0);
    } finally {
      f.restore();
    }
  }),
);

test(
  "the grader's own webhook leaves Agent Parrot's checkouts alone",
  withEnv(async () => {
    const f = fakeFetch(session());
    try {
      const raw = JSON.stringify({ type: "checkout.session.completed", data: { object: session({ custom_fields: [{ key: "agentlink", text: { value: "https://example.com/agent" } }] }) } });
      const res = await webhookPOST(new Request("https://grader.designimp.com/api/stripe-webhook/", { method: "POST", body: raw, headers: { "stripe-signature": signWebhook(raw, WEBHOOK) } }));
      assert.equal(res.status, 200);
      assert.match((await res.json()).ignored, /Agent Parrot/);
      assert.equal(f.created.length, 0);
    } finally {
      f.restore();
    }
  }),
);
