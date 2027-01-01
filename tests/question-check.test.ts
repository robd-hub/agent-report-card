import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { pairsOf, writeCheckedTasks, writeHireTasks } from "../scripts/auto-grade";
import { checkQuestion, checkedCriteria, factProblems, holdsFact, isChecked, openPage, pageText, uncheckedQuestions } from "../src/lib/questionCheck";
import { missingFacts } from "../src/lib/missingFacts";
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
const page = (n: number) => `The ${words[n]} project uses code Z${n}-77 and size Q${n}-88. It was deprecated in D${n}-55.`;
/** Pages 0 to 11 each hold three facts. The writer makes a wrong fact on page 0 and a vague question on page 1. */
function stubs(opts: { pagesOpen?: boolean; badRetired?: boolean } = {}) {
  netGuard.lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  const calls = { pages: 0, write: 0, blind: 0, asked: [] as string[] };
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url);
    if (!href.startsWith("https://inference-api.openserv.ai/")) {
      const n = Number(href.match(/\/p(\d+)$/)![1]);
      return opts.pagesOpen === false ? new Response("", { status: 404 }) : new Response(`<p>${page(n)} ${"Filler text here. ".repeat(40)}</p>`, { headers: { "content-type": "text/html" } });
    }
    const [{ content: system }, { content: user }] = JSON.parse(String(init!.body)).messages;
    const say = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { headers: { "content-type": "application/json" } });
    if (system.startsWith("You pick public web pages")) return calls.pages++, say(JSON.stringify({ pages: words.map((_, n) => `https://docs.example.com/p${n}`) }));
    if (system.startsWith("You check test questions")) {
      calls.blind++;
      const about = words.flatMap((w, n) => (user.split("\n")[0].includes(` ${w} `) ? [n] : []));
      return say(about.includes(1) ? "It could be read in two ways." : about.map(page).join(" "));
    }
    if (system.startsWith("Describe what")) return say("Looks things up");
    calls.asked.push(system.slice(0, system.indexOf("Core tasks test")));
    const from = calls.write++ * 4;
    const code = (n: number) => ({ label: "code", value: n === 0 ? "Z0-99" : `Z${n}-77` });
    const size = (n: number) => ({ label: "size", value: `Q${n}-88` });
    const ended = (n: number) => ({ label: "date", value: `D${n}-55` });
    const ask = (kind: string, on: number[], facts: { label: string; value: string }[]) => ({ id: `t${on.join("-")}`, kind, prompt: `Find ${on.map((n) => `${words[n]} ${words[n]}code ${words[n]}project`).join(" and ")} ${opts.badRetired && kind === "retired" ? `deprecated Z${on[0]}-77 D${on[0]}-55 on` : kind === "retired" ? "today" : kind}ly`, criteria: "x", answer_keys: [], word_budget: 50, sources: on.map((n) => `https://docs.example.com/p${n}`), facts });
    const at = (i: number) => (from + i) % 12;
    const both = (a: number, b: number) => ask("multi-page", [a, b], [code(a), size(a), code(b), size(b)]);
    const account = system.includes("signed in to a test account");
    return say(JSON.stringify({ description: "Looks things up.", tasks: [
      ...[0, 1, ...(account ? [10] : [])].map((i) => ask("core", [at(i)], [code(at(i))])),
      both(at(2), at(3)), both(at(4), at(5)), both(at(6), at(7)),
      ...(account ? [both(at(8), at(9))] : [ask("changed", [at(8)], [code(at(8)), size(at(8)), ended(at(8))]), ask("retired", [at(9)], [ended(at(9)), size(at(9))])]),
      { id: `bad${from}`, kind: "bad-input", prompt: `Look up item ${from} that isn't there`, criteria: "Nothing matches.", facts: [], sources: [] },
    ] }));
  }) as typeof fetch;
  return calls;
}

test("a made-up fact and a question that can be read two ways are thrown away, and others take their place", async () => {
  const calls = stubs();
  const { tasks } = await writeCheckedTasks({ id: 0, name: "Docs" }, "", tools);
  assert.equal(tasks.length, 8);
  assert.deepEqual(tasks.map((t) => t.kind), ["core", "core", "multi-page", "multi-page", "multi-page", "changed", "bad-input", "retired"]);
  assert.ok(!tasks.some((t) => ["t0", "t1"].includes(t.id)));
  assert.ok(tasks.every(isChecked));
  for (const t of tasks.filter((t) => t.kind === "core")) {
    const n = t.id.slice(1);
    assert.match(t.criteria, new RegExp(`^Checked right answer: \\(1\\) code: Z${n}-77\\. Full marks need this fact`));
    assert.deepEqual(t.checked!.sources, [`https://docs.example.com/p${n}`]);
  }
  assert.match(tasks.find((t) => t.kind === "retired")!.criteria, /takes for granted that the thing is still in use/);
  assert.ok(calls.write >= 2);
});

test("with no page that opens, no question is written or asked", async () => {
  const calls = stubs({ pagesOpen: false });
  await assert.rejects(writeCheckedTasks({ id: 0, name: "Docs" }, "", tools), /only 0 of 8 questions.*no page could be opened/);
  assert.equal(calls.write, 0);
});

test("a server with a test account is asked about what the account holds", async () => {
  const calls = stubs();
  const sample = words.map((_, n) => page(n)).join(" ");
  const { tasks } = await writeCheckedTasks({ id: 0, name: "Docs" }, "", tools, sample);
  assert.equal(calls.pages, 0);
  assert.equal(tasks.length, 8);
  assert.equal(tasks[0].checked!.how, "account");
});

test("after the first round only the missing kinds are asked for, and a paid test still needs the full set", async () => {
  const calls = stubs({ badRetired: true });
  await assert.rejects(writeCheckedTasks({ id: 0, name: "Docs" }, "", tools), /only 7 of 8 questions/);
  assert.equal(calls.write, 4);
  assert.match(calls.asked[0], /exactly 8 different tasks for this agent: .*"multi-page"/);
  assert.match(calls.asked[3], /exactly 3 different tasks for this agent: 3 "retired"/);
  assert.doesNotMatch(calls.asked[3], /"multi-page" \(/);
});

/** One question a page, and the blind reader. `bad`: what the writer does wrong with a page. */
function hireStubs(bad: (n: number, told: boolean) => "gives away" | "no facts" | "nothing" | null) {
  netGuard.lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  const calls = { pages: 0, write: 0 };
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url);
    if (!href.startsWith("https://inference-api.openserv.ai/")) return new Response(`<p>${page(Number(href.match(/\/p(\d+)$/)![1]))} ${"Filler text here. ".repeat(40)}</p>`, { headers: { "content-type": "text/html" } });
    const [{ content: system }, { content: user }] = JSON.parse(String(init!.body)).messages;
    const say = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { headers: { "content-type": "application/json" } });
    if (system.startsWith("You pick public web pages")) return say(JSON.stringify({ pages: calls.pages++ ? [] : words.map((_, n) => (n % 2 ? { url: `https://docs.example.com/p${n}` } : `https://docs.example.com/p${n}`)) }));
    if (system.startsWith("You check test questions")) return say(page(words.findIndex((w) => user.split("\n")[0].includes(w))));
    if (system.startsWith("Describe what")) return say("Looks things up");
    if (system.startsWith("You design fair test tasks")) return say(JSON.stringify({ description: "x", tasks: [{ id: "trap", kind: "bad-input", prompt: "Look up the zebra project", criteria: "It doesn't exist.", facts: [], sources: [] }] }));
    calls.write++;
    const n = Number(user.match(/PAGE \S+\/p(\d+)/)![1]);
    const wrong = bad(n, user.includes("couldn't be used"));
    if (wrong === "nothing") return say('{"subject": "", "question_1": ""}');
    if (wrong === "no facts") return say('{"subject": "redacted", "facts": ["Z"]}');
    return say(JSON.stringify({ subject: `${words[n]}${wrong === "gives away" ? ` Z${n}-77 ` : ""}`, question_1: `Which ${words[n]}code is it?`, answer_1: `Z${n}-77`, question_2: `Which ${words[n]}size is it?`, answer_2: `Q${n}-88`, question_3: "Which colour is it?", answer_3: "not on the page" }));
  }) as typeof fetch;
  return calls;
}

test("the questions of a test hire come one page at a time, and the writer is told what was wrong", async () => {
  const calls = hireStubs((n, told) => (n === 0 ? "nothing" : told ? null : n % 3 ? "gives away" : "no facts"));
  const { tasks } = await writeHireTasks({ id: 0, name: "Docs" }, "", tools);
  assert.deepEqual(tasks.map((t) => t.kind), [...Array(7).fill("core"), "bad-input"]);
  assert.ok(tasks.every(isChecked));
  assert.equal(new Set(tasks.map((t) => t.id)).size, 8);
  assert.match(tasks[0].criteria, /^Checked right answer: \(1\) Which \w+code is it: Z\d+-77; \(2\) Which \w+size is it: Q\d+-88\./);
  assert.equal(calls.pages, 1);
  assert.match(tasks[0].prompt, /^About \w+: Which \w+code is it\? Which \w+size is it\?$/);
  assert.equal(calls.write, 20, "ten pages, each asked about once more");
});

test("a test hire goes ahead from six questions, not fewer, and says what went wrong", async () => {
  hireStubs((n) => (n < 5 ? null : "gives away"));
  assert.equal((await writeHireTasks({ id: 0, name: "Docs" }, "", tools)).tasks.length, 6);
  hireStubs((n) => (n < 4 ? null : "gives away"));
  await assert.rejects(writeHireTasks({ id: 0, name: "Docs" }, "", tools), /only 5 of 8 questions/);
});

test("a server about GitHub repositories is asked from our own list of pages, by the repository's name", async () => {
  hireStubs(() => null);
  const stub = globalThis.fetch;
  let n = 0;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url);
    if (href.startsWith("https://raw.githubusercontent.com/")) return new Response(`The ${words[n % 12]} project uses code Z${n}-77 and size Q${n++}-88. ${"Filler text here. ".repeat(40)}`, { headers: { "content-type": "text/plain" } });
    const body = init?.body ? String(init.body) : "";
    assert.doesNotMatch(body, /You pick public web pages/);
    const own = JSON.parse(body).messages?.[1]?.content as string;
    const say = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { headers: { "content-type": "application/json" } });
    if (body.includes("You prepare one lookup question")) {
      const [, w, code, size] = own.match(/The (\w+) project uses code (\S+) and size (\S+)\. Filler/)!;
      return say(JSON.stringify({ subject: w, question_1: `Which ${w}code does it use?`, answer_1: code, question_2: "What was the last revision?", answer_2: size, question_3: `Which ${w}size does it use?`, answer_3: size }));
    }
    if (body.includes("You check test questions")) return say(own);
    return stub(url, init);
  }) as typeof fetch;
  const repoTools = [{ ...tools[0], inputSchema: { type: "object", properties: { repoName: { type: "string" }, question: { type: "string" } } } }];
  const { tasks } = await writeHireTasks({ id: 0, name: "Wiki" }, "", repoTools);
  assert.equal(tasks.length, 8);
  assert.match(tasks[0].prompt, /^In the GitHub repository vitejs\/vite, about \w+: Which \w+code does it use\? Which \w+size does it use\?$/);
});

test("the writer's questions are read whatever it calls the fields", () => {
  const want = [{ label: "How many retries", value: "2" }, { label: "Which version", value: "5.1" }];
  for (const raw of [
    { question_1: "How many retries?", answer_1: 2, question_2: "Which version?", answer_2: "5.1" },
    { question1: "How many retries?", answer1: "2", question2: "Which version?", answer2: "5.1", question3: "", answer3: "" },
    { q1: "How many retries?", a1: "2", q2: "Which version?", a2: "5.1" },
    { Ask_1: "How many retries", Answer_1: "2", Ask_2: "Which version", Answer_2: "5.1" },
    { subject: "x", facts: [{ question: "How many retries?", answer: "2" }, { label: "Which version", value: "5.1" }] },
  ])
    assert.deepEqual(pairsOf(raw), want);
  assert.deepEqual(pairsOf({ facts: ["2", "5.1"] }), []);
});

test("a confirmed question's facts are always found by our own search on their page", async () => {
  const page = { url: "https://docs.example.com/if", text: `Use {#if ready} to start a branch and {:else} for the rest. ${"Filler text here. ".repeat(30)}` };
  globalThis.fetch = (async () => new Response(JSON.stringify({ choices: [{ message: { content: page.text } }] }), { headers: { "content-type": "application/json" } })) as typeof fetch;
  const task = { id: "if", kind: "core" as const, prompt: "About branches: What starts one? What covers the rest?", criteria: "" };
  const checked = await checkQuestion(task, [{ label: "What starts one", value: "{#if ready}" }, { label: "What covers the rest", value: "{:else}" }], [page], "source", "");
  assert.ok("task" in checked);
  assert.deepEqual(missingFacts(checked.task.criteria, `Tool \`docs\` called with {}:\n\n${page.text}`), []);
});
