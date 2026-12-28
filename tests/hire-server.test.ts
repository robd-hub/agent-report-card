import { test } from "node:test";
import assert from "node:assert/strict";
import { HIRE_MAX_JOB_USD, POST, hireProblem, listedPrice, testing } from "../src/server/hire";
import type { AgentConfig } from "../src/lib/types";

const SECRET = "h".repeat(32);
const req = (body: unknown, auth: string | null = `Bearer ${SECRET}`) =>
  new Request("https://grader.designimp.com/api/hire/", { method: "POST", headers: { "Content-Type": "application/json", ...(auth ? { Authorization: auth } : {}) }, body: JSON.stringify(body) });
const job = (over: Record<string, unknown> = {}) => ({ ref: "brief-1-a1", agentId: "deepwiki-mcp", prompt: "Write a short cited research brief on how MCP servers list their tools.", maxUsd: 2, ...over });

async function withEnv(set: Record<string, string>, run: () => Promise<void>) {
  const env = { ...process.env };
  for (const k of ["HIRE_ENABLED", "HIRE_SECRET"]) delete process.env[k];
  Object.assign(process.env, set);
  try {
    await run();
  } finally {
    process.env = env;
    testing.hire = undefined;
  }
}
const ON = { HIRE_ENABLED: "1", HIRE_SECRET: SECRET };

test("hiring is off until switched on, and locked to the shared secret", async () => {
  await withEnv({ HIRE_SECRET: SECRET }, async () => {
    assert.equal((await POST(req(job()))).status, 503);
  });
  await withEnv({ HIRE_ENABLED: "1", HIRE_SECRET: "short" }, async () => {
    assert.equal((await POST(req(job()))).status, 503, "a short secret counts as unset");
  });
  await withEnv(ON, async () => {
    assert.equal((await POST(req(job(), null))).status, 401);
    assert.equal((await POST(req(job(), "Bearer wrong"))).status, 401);
  });
});

test("never hires our own agents, the baseline, unknown ids or Virtuals", async () => {
  await withEnv(ON, async () => {
    testing.hire = async () => {
      throw new Error("must not hire");
    };
    for (const agentId of ["cheap-first", "serv-baseline", "no-such-agent"]) {
      const res = await POST(req(job({ agentId })));
      assert.equal(res.status, 409, agentId);
    }
  });
  const acp = { id: "x", name: "x", adapter: "virtuals-acp" } as AgentConfig;
  assert.match(hireProblem(acp, 2)!, /can't be hired here/);
});

test("refuses an agent whose price is over the cap", () => {
  const x = { id: "x", name: "x", adapter: "x402", endpoint: "https://x.example.com", x402Call: { method: "POST", field: "q", priceUsd: 2.5 } } as AgentConfig;
  assert.equal(listedPrice(x), 2.5);
  assert.match(hireProblem(x, 2)!, /over the \$2 cap/);
  assert.equal(hireProblem({ ...x, x402Call: { ...x.x402Call!, priceUsd: 1.5 } }, 2), null);
  const near = { id: "n", name: "n", adapter: "near-a2a", nearHandle: "abc" } as AgentConfig;
  assert.match(hireProblem(near, 2)!, /no listed price/);
});

test("the cap for one job is the smaller of the ask and HIRE_MAX_JOB_USD, and the delivery comes back", async () => {
  await withEnv(ON, async () => {
    let seenCap = -1;
    testing.hire = async (_agent, _prompt, spend) => {
      seenCap = HIRE_MAX_JOB_USD;
      assert.match(String(spend.problem("k", HIRE_MAX_JOB_USD + 1)), /limit for one task/);
      return "  The brief. [1] https://example.com  ";
    };
    const res = await POST(req(job({ maxUsd: 50 })));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, "ok");
    assert.equal(body.output, "The brief. [1] https://example.com");
    assert.equal(body.paidUsd, 0);
    assert.equal(seenCap, HIRE_MAX_JOB_USD);
  });
});

test("a failed hire says why and what may have been paid", async () => {
  await withEnv(ON, async () => {
    testing.hire = async () => {
      throw new Error("HTTP 502 from the market");
    };
    const body = await (await POST(req(job()))).json();
    assert.equal(body.status, "failed");
    assert.match(body.error, /502/);
    assert.equal(body.paidUsd, 0);
  });
});

test("checks the request fields", async () => {
  await withEnv(ON, async () => {
    assert.equal((await POST(req(job({ ref: "" })))).status, 400);
    assert.equal((await POST(req(job({ prompt: "too short" })))).status, 400);
    assert.equal((await POST(req(job({ maxUsd: -1 })))).status, 400);
  });
});

test("writer step: an MCP hire with writeUp comes back as a written piece, with the raw results as sources", async () => {
  await withEnv(ON, async () => {
    let seen = "";
    testing.hire = async () => 'Tool `wiki_summary` returned {"summary":"Ada Lovelace was a mathematician.","url":"https://en.wikipedia.org/wiki/Ada_Lovelace"}';
    testing.write = async (system, user) => {
      seen = `${system}\n${user}`;
      return "Summary: Ada Lovelace was a mathematician [1].\n\n1. https://en.wikipedia.org/wiki/Ada_Lovelace";
    };
    try {
      const r = await (await POST(req(job({ writeUp: true })))).json();
      assert.equal(r.status, "ok");
      assert.match(r.output, /^Summary: Ada Lovelace/);
      assert.match(r.sources, /wiki_summary/);
      assert.ok(r.writtenBy.model);
      assert.match(seen, /only the source material/);
      assert.match(seen, /The job:\nWrite a short cited research brief/);
      assert.match(seen, /Source material:\nTool `wiki_summary`/);
      // Without writeUp the raw output comes back as before.
      const plain = await (await POST(req(job()))).json();
      assert.match(plain.output, /^Tool `wiki_summary`/);
      assert.equal(plain.writtenBy, undefined);
    } finally {
      testing.write = undefined;
    }
  });
});
