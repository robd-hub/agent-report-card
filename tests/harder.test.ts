import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { HARDER_FROM, harderRules, pointsOff, tokensPerLookup } from "../src/lib/efficiency";
import { answerLimit, held } from "../src/lib/limits";
import { gradeRun, taskScore } from "../src/lib/grade";
import { cutReply } from "../src/lib/judgeView";
import { MULTI_PAGE_CALLS, runMcpTask, type McpTool } from "../src/lib/mcpClient";
import { netGuard } from "../src/lib/netGuard";
import { kindProblems, movedFacts } from "../src/lib/questionCheck";
import { rulebookOf } from "../src/lib/rulebook";
import { lookupsFor, testerDoubts } from "../src/lib/runGate";
import type { GradingRun, TaskKind, TaskResult } from "../src/lib/types";

const criteria = "Checked right answer: (1) limit: 512 MB; (2) released: 4 March 2024; (3) region: ap-southeast-7. Full marks need all 3 facts. x";
const reply = (body: string, error = false) => `Tool \`search\` called with {"q":"x"}${error ? " returned an error" : ""}:\n\n${body}`;
const t = (kind: TaskKind, output: string, over: Partial<TaskResult> = {}) => ({ taskId: "q", kind, criteria, output, serv: { score: 100, summary: "" }, reppo: { status: "done", evalId: "e", score: 100, critiques: [] }, ...over }) as TaskResult;

test("one missing fact is a 70 at most, two or more 49, and a sole fact 49", () => {
  assert.equal(answerLimit(t("multi-page", reply("512 MB since 4 March 2024 in ap-southeast-7"))), null);
  assert.equal(answerLimit(t("multi-page", reply("512 MB since 4 March 2024")))!.ceiling, 70);
  assert.equal(answerLimit(t("multi-page", reply("512 MB")))!.ceiling, 49);
  assert.equal(answerLimit(t("core", reply("nothing"), { criteria: "Checked right answer: (1) limit: 512 MB. Full marks need this fact." }))!.ceiling, 49);
  assert.equal(answerLimit(t("core", "I think it is 512 MB")), null, "an agent that writes its own answers is left to the judges");
});

test("a person can put right a fact the text search missed", () => {
  const half = reply("half a gigabyte since 4 March 2024 in ap-southeast-7");
  assert.equal(answerLimit(t("core", half))!.ceiling, 70);
  const shown = [{ fact: "limit: 512 MB", words: "half a gigabyte" }];
  assert.equal(answerLimit(t("core", half, { shown })), null);
  assert.deepEqual(testerDoubts(t("core", half, { shown })), []);
});

test("the limit holds the final score, and a judge can still go lower", () => {
  const limit = { ceiling: 70, reason: "x" };
  assert.equal(taskScore(t("core", "", { limit })), 70);
  assert.equal(taskScore(t("core", "", { limit, serv: { score: 20, summary: "" }, reppo: { status: "done", evalId: "e", score: 30, critiques: [] } })), 27);
  assert.equal(held(null, limit), null);
});

test("something made up: saying so is full marks, similar items alone are 70 at most", () => {
  const similar = `{"results":[{"title":"PEP 703","text":"${"Making the lock optional. ".repeat(60)}"}]}`;
  assert.equal(answerLimit(t("bad-input", reply(similar)))!.ceiling, 70);
  for (const good of ["No results found for PEP 99321.", '{"success":true,"data":{"web":[]}}', '{"total": 0}', "Couldn't find a page with that title.", "PEP 99321 does not exist", "(empty result)", `No exact match for "PEP 99321". Closest: ${similar}`]) assert.equal(answerLimit(t("bad-input", reply(good))), null, good.slice(0, 60));
  assert.equal(answerLimit(t("bad-input", reply("Page not available", true))), null);
  assert.equal(answerLimit(t("bad-input", reply("This tool requires an API key", true)))!.ceiling, 70, "a refusal says nothing about whether it exists");
  assert.equal(answerLimit(t("bad-input", `${reply(similar)}\n\n---\n\n${reply("404 not found", true)}`)), null, "one reply that says so is enough");
  const pair = { judges: [{ model: "a", score: 20, summary: "" }, { model: "b", score: 35, summary: "" }], score: 28, gap: 15, escalate: false, reasons: [], date: "" };
  assert.equal(answerLimit(t("bad-input", reply("No results found"), { pair }))!.ceiling, 40);
});

test("the six saved answers of 30 Dec 2026: only Firecrawl said the made-up thing isn't there", () => {
  const said = ["aws-knowledge", "exa", "firecrawl", "google-developer-knowledge", "openai-developer-docs", "parallel-search"].filter((id) => {
    const run = (JSON.parse(fs.readFileSync(`data/results/${id}-mcp.json`, "utf8")).runs as GradingRun[]).find((r) => r.date < HARDER_FROM && r.date > "2026-12-29")!;
    return !answerLimit(run.tasks.find((x) => x.kind === "bad-input")!);
  });
  assert.deepEqual(said, ["firecrawl"]);
});

test("something retired: shown as current is 40 at most, and the facts still count", () => {
  const facts = "512 MB, 4 March 2024, ap-southeast-7";
  assert.equal(answerLimit(t("retired", reply(`Set it up like this. ${facts}`)))!.ceiling, 40);
  assert.equal(answerLimit(t("retired", reply(`This is deprecated. ${facts}`))), null);
  // 1 Jan 2027: "obsoleted by" wasn't among the words, so a server that said it plainly was held to 40.
  for (const said of ["Proposed Standard, obsoleted by the newer one.", "The new one supersedes it.", "The function was renamed."]) assert.equal(answerLimit(t("retired", reply(`${said} ${facts}`))), null, said);
  assert.equal(answerLimit(t("retired", reply("This is deprecated. 512 MB, 4 March 2024")))!.ceiling, 70);
  assert.equal(answerLimit(t("retired", reply("No such page."))), null);
});

test("size and speed cost points by the typical question, from 5.0 and only for tool servers", () => {
  const run = (chars: number, ms: number, kind: TaskKind = "multi-page") => [1, 2, 3].map(() => t(kind, reply("x"), { reply: { chars: chars * 2, calls: 2 }, answerMs: ms }));
  const off = (chars: number, ms: number) => pointsOff(run(chars, ms), HARDER_FROM)!;
  assert.equal(tokensPerLookup(run(4000, 1)[0]), 1000);
  assert.deepEqual([[19_996, 9_999], [20_000, 10_000], [40_000, 30_000]].map(([c, ms]) => off(c, ms).total), [0, 5, 10]);
  const odd = run(4000, 100);
  odd[0].reply = { chars: 4_000_000, calls: 1 };
  assert.equal(pointsOff(odd, HARDER_FROM)!.total, 0, "one long page costs nothing");
  assert.equal(pointsOff(run(40_000, 30_000), "2026-12-30T23:59:59Z"), null);
  assert.equal(pointsOff(run(40_000, 30_000, "core"), HARDER_FROM), null, "part of an earlier test done again keeps its marking");
  const eight = Array.from({ length: 8 }, () => run(20_000, 10)[0]);
  assert.deepEqual([gradeRun(eight, HARDER_FROM).score, gradeRun(eight, HARDER_FROM).grade], [97, "A"]);
});

test("an earlier test partly redone keeps the last version before the harder one", () => {
  assert.equal(rulebookOf([t("core", reply("x"))], HARDER_FROM), "4.11");
  assert.equal(rulebookOf([t("multi-page", reply("x"))], HARDER_FROM), "5.0");
  assert.equal(rulebookOf([t("core", "A written answer")], HARDER_FROM), "5.0");
  assert.ok(!harderRules("2026-12-30", [{ kind: "changed" }]));
});

test("a long reply is cut for saving without losing a looked-up fact", () => {
  const long = `${"a ".repeat(50_000)}released on 4 March 2024${" b".repeat(50_000)}`;
  const cut = cutReply("When?", criteria, long);
  assert.ok(cut.length < 62_000);
  assert.match(cut, /released on 4 March 2024/);
});

test("a question must be as hard as its kind says", () => {
  const f = (...v: string[]) => v.map((value) => ({ label: "x", value }));
  const pages = [{ url: "a", text: "one two three" }, { url: "b", text: "four five" }];
  assert.deepEqual(kindProblems("multi-page", "Q", f("one", "two", "four", "five"), pages), []);
  assert.match(kindProblems("multi-page", "Q", f("one", "two", "three", "four"), pages)[0], /holds 3 of its 4/);
  assert.match(kindProblems("multi-page", "Q", f("one", "four"), pages)[0], /at least 4 facts/);
  assert.match(kindProblems("changed", "Q", f("one", "two"), pages)[0], /old value/);
  assert.match(kindProblems("retired", "How do I use the deprecated x?", f("one", "two"), pages)[0], /gives away/);
  assert.match(kindProblems("retired", "How do I use x?", f("one", "two"), pages)[0], /no page says/);
  assert.deepEqual(kindProblems("retired", "How do I use x?", f("one", "two"), [{ url: "a", text: "x was removed. one two" }]), []);
});

test("on test day a fact that moved is caught, and a page that won't open proves nothing", async () => {
  const task = { id: "q", criteria, checked: { at: "", how: "source" as const, sources: ["https://a.example"] } };
  const with_ = (text: string | null) => movedFacts([task], async (url) => (text === null ? null : { url, text }), () => {});
  assert.deepEqual(await with_("512 MB, 4 March 2024, ap-southeast-7"), []);
  assert.match((await with_("1024 MB, 4 March 2024, ap-southeast-7"))[0], /"limit: 512 MB" is no longer/);
  assert.deepEqual(await with_(null), []);
  const fresh = { ...task, checked: { ...task.checked, at: new Date().toISOString() } };
  assert.deepEqual(await movedFacts([fresh], async () => assert.fail("it was confirmed on the page a minute ago"), () => {}), []);
});

test("an extra that needs a key is switched off and costs no lookup; a question over several pages gets eight", async () => {
  assert.deepEqual([lookupsFor("core"), lookupsFor("multi-page"), MULTI_PAGE_CALLS], [5, 8, 8]);
  const tools: McpTool[] = ["search", "fetch"].map((name) => ({ name, inputSchema: { properties: { query: { type: "string" }, extra: { type: "boolean" } }, required: ["query"] } }));
  const sent: Record<string, unknown>[] = [];
  const realFetch = globalThis.fetch;
  const realLookup = netGuard.lookup;
  netGuard.lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  globalThis.fetch = (async (_url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : null;
    if (!body || body.id === undefined) return new Response(null, { status: 202 });
    const say = (result: unknown) => new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { headers: { "content-type": "application/json" } });
    if (body.method === "initialize") return say({ protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "t", version: "1" } });
    if (body.method === "tools/list") return say({ tools });
    sent.push(body.params.arguments);
    return body.params.arguments.extra ? say({ isError: true, content: [{ type: "text", text: "Alexandria requires an API key on a team with Alexandria access" }] }) : say({ content: [{ type: "text", text: "page" }] });
  }) as typeof fetch;
  let n = 0;
  const timing = { ms: 0, chars: 0, calls: 0 };
  const chat = async () => `{"tool": "search", "arguments": {"query": "subject${n} topic${n++}", "extra": true}}`;
  try {
    await runMcpTask({ id: "x", endpoint: "https://extras.example/mcp" }, "Q", AbortSignal.timeout(20_000), chat, timing, undefined, undefined, { lookups: 8 });
  } finally {
    globalThis.fetch = realFetch;
    netGuard.lookup = realLookup;
  }
  assert.deepEqual(sent.map((a) => "extra" in a), [true, ...Array(8).fill(false)]);
  assert.deepEqual([timing.calls, timing.chars], [8, 32]);
});
