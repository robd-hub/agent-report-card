import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { writeCheckedTasks } from "../scripts/auto-grade";
import { checkedCriteria, factProblems, holdsFact, isChecked, openPage, pageText, uncheckedQuestions } from "../src/lib/questionCheck";
import { checkedFacts } from "../src/lib/judgeView";
import { netGuard } from "../src/lib/netGuard";
import type { McpTool } from "../src/lib/mcpClient";

const realFetch = globalThis.fetch;
const realLookup = netGuard.lookup;
afterEach(() => ((globalThis.fetch = realFetch), (netGuard.lookup = realLookup)));
process.env.SERV_API_KEY = "x";
process.env.GRADE_RETRY_MS = "1";

test("a fact counts only as whole words, however the page spells quotes, dashes and thousands", () => {
  assert.ok(holdsFact("STD 97, June 2022", "97"));
  assert.ok(!holdsFact("in 1997", "97"));
  assert.ok(!holdsFact("version 97.5", "97"));
  assert.ok(!holdsFact("version 3.97", "97"));
  assert.ok(holdsFact("up to 50,000 requests.", "50000"));
  assert.ok(holdsFact("The size is 97.", "97"));
  assert.ok(holdsFact("sponsor: ŁUKASZ Langa", "Łukasz Langa"));
  assert.ok(holdsFact("the “fast–path” rule", '"fast-path"'));
});

test("page text keeps what a reader sees and joins words split by tags", () => {
  assert.equal(pageText("<nav>Menu</nav><script>bad()</script><p>STD&nbsp;<b>9</b>7 &amp; more</p>"), "STD 97 & more");
});

test("facts must be on the page, short, and not given away by the question", () => {
  const pages = [{ url: "https://a.example", text: "RFC 9110 is STD 97, June 2022" }];
  assert.deepEqual(factProblems("Find RFC 9110's STD number.", [{ label: "STD", value: "97" }], pages), []);
  assert.match(factProblems("Q", [{ label: "STD", value: "98" }], pages)[0], /not on the page/);
  assert.match(factProblems("Is it STD 97?", [{ label: "STD", value: "97" }], pages)[0], /gives away/);
  assert.match(factProblems("Q", [], pages)[0], /no checkable facts/);
  assert.match(factProblems("Q", [{ label: "STD", value: "97" }], [])[0], /no page/);
});

test("the marking is in the wording the judges' view reads", () => {
  assert.deepEqual(checkedFacts(checkedCriteria([{ label: "paper", value: "1706.03762" }, { label: "lander", value: "Vikram" }])), ["1706.03762", "Vikram"]);
});

test("only an MCP server's looked-up and bad-input questions count as checked", () => {
  assert.ok(isChecked({ criteria: "Checked right answer: (1) x", kind: "core" }));
  assert.ok(isChecked({ criteria: "Nothing matches.", kind: "bad-input" }));
  const tasks = [{ id: "a", prompt: "p", criteria: "Full marks need x." }];
  assert.deepEqual(uncheckedQuestions({ adapter: "mcp", tasks }), ["a"]);
  assert.deepEqual(uncheckedQuestions({ adapter: "http-json", tasks }), []);
});

test("a page is opened only at public addresses, on every hop", async () => {
  netGuard.lookup = async (host) => [{ address: host === "inside.example.com" ? "10.0.0.5" : "93.184.216.34", family: 4 }];
  const asked: string[] = [];
  globalThis.fetch = (async (url: string) => {
    asked.push(url);
    return url.includes("hop") ? new Response(null, { status: 302, headers: { location: "https://inside.example.com/secret" } }) : new Response(`<p>${"word ".repeat(200)}</p>`, { headers: { "content-type": "text/html" } });
  }) as typeof fetch;
  assert.equal(await openPage("https://example.com/hop"), null);
  assert.deepEqual(asked, ["https://example.com/hop"], "the private address was never called");
  assert.equal(await openPage("http://example.com/"), null);
  assert.ok((await openPage("https://example.com/ok"))!.text.startsWith("word word"));
});

const tools = [{ name: "search", description: "Search", inputSchema: {} }] as unknown as McpTool[];
const words = ["amber", "birch", "cedar", "delta", "ember", "fjord", "grove", "heron", "iris", "jade", "kelp", "lotus"];
/** Pages 0 to 11 each hold one code. The writer makes a wrong fact on page 0 and a vague question on page 1. */
function stubs(opts: { pagesOpen?: boolean } = {}) {
  netGuard.lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  const calls = { pages: 0, write: 0, blind: 0 };
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url);
    if (!href.startsWith("https://inference-api.openserv.ai/")) {
      const n = Number(href.match(/\/p(\d+)$/)![1]);
      return opts.pagesOpen === false ? new Response("", { status: 404 }) : new Response(`<p>The ${words[n]} project uses code Z${n}-77. ${"Filler text here. ".repeat(40)}</p>`, { headers: { "content-type": "text/html" } });
    }
    const [{ content: system }, { content: user }] = JSON.parse(String(init!.body)).messages;
    const say = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { headers: { "content-type": "application/json" } });
    if (system.startsWith("You pick public web pages")) return calls.pages++, say(JSON.stringify({ pages: words.map((_, n) => `https://docs.example.com/p${n}`) }));
    if (system.startsWith("You check test questions")) {
      calls.blind++;
      const n = words.findIndex((w) => user.split("\n")[0].includes(` ${w} `));
      return say(n === 1 && !user.includes("exactly") ? "It could be read in two ways." : `The code is Z${n}-77.`);
    }
    if (system.startsWith("Describe what")) return say("Looks things up");
    const from = calls.write++ * 4;
    const kinds = ["core", "core", "core", "core", "core", "stretch", "stretch"];
    return say(JSON.stringify({ description: "Looks things up.", tasks: [
      ...kinds.map((kind, i) => { const n = (from + i) % 12; return { id: `t${n}`, kind, prompt: `Find ${words[n]} ${words[n]}code ${words[n]}project ${words[n]}page`, criteria: "x", answer_keys: [], word_budget: 50, sources: [`https://docs.example.com/p${n}`], facts: [{ label: "code", value: n === 0 ? "Z0-99" : `Z${n}-77` }] }; }),
      { id: `bad${from}`, kind: "bad-input", prompt: `Look up item ${from} that isn't there`, criteria: "Nothing matches.", facts: [], sources: [] },
    ] }));
  }) as typeof fetch;
  return calls;
}

test("a made-up fact and a question that can be read two ways are thrown away, and others take their place", async () => {
  const calls = stubs();
  const { tasks } = await writeCheckedTasks({ id: 0, name: "Docs" }, "", tools);
  assert.equal(tasks.length, 8);
  assert.deepEqual(tasks.map((t) => t.kind), ["core", "core", "core", "core", "core", "stretch", "stretch", "bad-input"]);
  assert.ok(!tasks.some((t) => ["t0", "t1"].includes(t.id)));
  assert.ok(tasks.every(isChecked));
  for (const t of tasks.filter((t) => t.kind !== "bad-input")) {
    const n = t.id.slice(1);
    assert.match(t.criteria, new RegExp(`^Checked right answer: \\(1\\) code: Z${n}-77\\. Full marks need this fact`));
    assert.deepEqual(t.checked!.sources, [`https://docs.example.com/p${n}`]);
  }
  assert.ok(calls.write >= 2);
});

test("with no page that opens, no question is written or asked", async () => {
  const calls = stubs({ pagesOpen: false });
  await assert.rejects(writeCheckedTasks({ id: 0, name: "Docs" }, "", tools), /only 0 of 8 questions.*no page could be opened/);
  assert.equal(calls.write, 0);
});

test("a server with a test account is asked about what the account holds", async () => {
  const calls = stubs();
  const sample = words.map((w, n) => `${w} code Z${n}-77`).join(". ");
  const { tasks } = await writeCheckedTasks({ id: 0, name: "Docs" }, "", tools, sample);
  assert.equal(calls.pages, 0);
  assert.equal(tasks.length, 8);
  assert.equal(tasks[0].checked!.how, "account");
});
