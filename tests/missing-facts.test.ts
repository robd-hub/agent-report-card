import fs from "node:fs";
import { shownToJudges } from "../src/lib/judgeView";
import { bestPage, pageForPart, partSearches } from "../src/lib/partSearch";
import { test } from "node:test";
import assert from "node:assert/strict";
import { listedFacts, missingFacts, missingNote } from "../src/lib/missingFacts";
import { testerDoubts } from "../src/lib/runGate";
import { STILL_MISSING_RULE, nextCall, type McpTool } from "../src/lib/mcpClient";
import type { TaskResult } from "../src/lib/types";

const marking = (...facts: string[]) => `Checked right answer: ${facts.map((f, i) => `(${i + 1}) ${f}`).join("; ")}. Full marks need all ${facts.length} facts. With one missing, score by the share found.`;
const answer = (text: string, query = "x") => `Tool \`search\` called with {"query":"${query}"}:\n\n${text}`;

test("the facts of a marking are read one by one", () => {
  assert.deepEqual(listedFacts(marking("Firestore document: 1 MiB (1,048,576 bytes)", "Pub/Sub topic retention: 31 days")), ["Firestore document: 1 MiB (1,048,576 bytes)", "Pub/Sub topic retention: 31 days"]);
  assert.deepEqual(listedFacts("A clear answer."), []);
});

test("a range needs both its ends", () => {
  const memory = marking("memory from 128 MB to 10,240 MB");
  assert.deepEqual(missingFacts(memory, answer("/tmp can be any whole number between 512 and 10,240 MB")), ["memory from 128 MB to 10,240 MB"]);
  for (const page of ["128 MB to 10,240 MB, in 1-MB increments", "between 128 MB and 10,240 MB", "between 128 and 10240 MB", "minimum 128 MB. Maximum: 10,240 MB"]) assert.deepEqual(missingFacts(memory, answer(page)), [], page);
  assert.deepEqual(missingFacts(marking("S3 part size: 5 MiB to 5 GiB"), answer("5 MiB to 5 GiB")), []);
  assert.equal(missingFacts(marking("S3 part size: 5 MiB to 5 GiB"), answer("objects up to 5 GiB")).length, 1);
});

test("a fact is found in the ways pages write it", () => {
  const there: [string, string][] = [
    ["1 MiB (1,048,576 bytes)", "at most 1048576 bytes"],
    ["1 MiB (1,048,576 bytes)", "Maximum size | **1 MiB**"],
    ["document name 6 KiB", "up to 6 KB long"],
    ["retention 31 days", "a maximum value of 31\\u00a0days"],
    ["128 vCPUs", "Default vCPUs: 128"],
    ["Cloud Run maximum 1,000", "increase it to 1000"],
    ["24h completion window", "within 24 hours"],
    ["posted November 28, 2023", "Posted On: Nov 28, 2023"],
    ["posted November 28, 2023", '"date":"2023-11-28T09:00"'],
    ["adopted 12 December 2015", "on 12 December, 2015"],
    ["published June 2022", "June 2022"],
    ["largest size 640x640", "640 x 640"],
    ["Aurora is available in ap-southeast-7", "ap-southeast-7"],
    ["sponsor Łukasz Langa", "Sponsor: Łukasz Langa"],
    ["values low, medium and high", "one of \"low\", \"medium\" or \"high\""],
    ["messages are kept in order within the same group", "a longer description, which a search can't settle"],
  ];
  for (const [fact, page] of there) assert.deepEqual(missingFacts(marking(fact), answer(page)), [], `${fact} in ${page}`);
});

test("a date with dashes, as Python's PEPs write it, is found", () => {
  const criteria = "Checked right answer: (1) created: 11 January 2021. Full marks need this fact.";
  for (const page of ["Created: 11-Jan-2021", "Created 11-January-2021", "Jan 11, 2021"]) assert.deepEqual(missingFacts(criteria, `Tool \`x\` called with {}:\n\n${page}`), [], page);
  assert.equal(missingFacts(criteria, "Tool `x` called with {}:\n\nCreated: 12-Jan-2021").length, 1);
});

test("a fact that isn't there is named, also when only the question or a different figure holds it", () => {
  const gone: [string, string][] = [
    ["Firestore document: 1 MiB (1,048,576 bytes)", "publisher throughput is 1 MBps for each ordering key"],
    ["document name 6 KiB", "16 KiB and 6,000 names"],
    ["posted November 28, 2023", "Posted in 2023. Updated November 30, 2023"],
    ["up to 100 domains", "at most 1,100 calls"],
    ["HTTP/3 is RFC 9114", "HTTP/3 is new"],
  ];
  for (const [fact, page] of gone) assert.deepEqual(missingFacts(marking(fact), answer(page)), [fact], `${fact} in ${page}`);
  assert.equal(missingFacts(marking("sponsor Łukasz Langa"), answer("no page", "Łukasz Langa")).length, 1, "what our driver typed is not an answer");
  assert.deepEqual(missingFacts(marking("6 KiB"), "A written answer"), [], "only a tool server's raw output is searched");
});

test("judges are told what was not found, and only then", () => {
  const m = marking("retention 31 days", "document 6 KiB");
  assert.doesNotMatch(missingNote(m, answer("31 days, 6 KiB")), /did not find/);
  const gone = missingNote(m, answer("31 days")).split("did not find")[1];
  assert.ok(gone.includes('"document 6 KiB"') && !gone.includes("31 days"));
  assert.equal(missingNote(m, "A written answer"), "");
});

test("judges are shown where a found fact stands, in the answer's own words (2 Jan 2027)", () => {
  const m = marking("no longer recommended since: Kubernetes 1.21", "gone from: Kubernetes 1.25");
  const long = `${"Old instructions. ".repeat(3000)}PodSecurityPolicy is deprecated as of Kubernetes v1.21, and will be removed in v1.25. ${"More. ".repeat(3000)}`;
  const note = missingNote(m, answer(long));
  assert.match(note, /deprecated as of Kubernetes v1\.21, and will be removed in v1\.25/);
  assert.doesNotMatch(note, /did not find/);
  assert.ok(note.length < 1500, `${note.length}`);
  // What our own driver typed is never quoted as the server's.
  assert.doesNotMatch(missingNote(m, answer("nothing", "Kubernetes 1.21")), /found words/);
});

test("one thing asked about each name in a list is searched name by name (2 Jan 2027)", () => {
  assert.deepEqual(partSearches("Find the launch date of each of these four spacecraft: Juice, Psyche, Hera and Europa Clipper.").slice(0, 4), ["Juice launch date spacecraft", "Psyche launch date spacecraft", "Hera launch date spacecraft", "Europa Clipper launch date spacecraft"]);
  assert.ok(partSearches("When did each of these laws enter into force: the Data Act and the AI Act?").some((p) => /^Data Act .*force/.test(p)));
  // Parts that are not names keep the old split.
  assert.ok(partSearches("About Acme queues: how long a message is kept, and the largest message.").some((p) => /largest message/.test(p)));
});

test("the person reading the answers is told too, with the lookups left", () => {
  const t = { criteria: marking("document 6 KiB"), output: answer("nothing"), serv: { score: 100, summary: "" } } as unknown as TaskResult;
  assert.match(testerDoubts(t)[0], /didn't find "document 6 KiB", and 4 lookup\(s\) were left/);
});

test("the driver is told to go on without being told what is missing", async () => {
  const tools: McpTool[] = [{ name: "search" }];
  let system = "";
  await nextCall(tools, "Two limits?", [], async (s) => ((system = s), '{"tool":null}'), false, false, false, true);
  assert.ok(system.includes(STILL_MISSING_RULE));
});

test("a number alone in a table cell counts, as its unit is in the heading", () => {
  const marking = "Checked right answer: (1) 3,904 GiB of memory; (2) 128 vCPUs. Full marks need all 2 facts.";
  const table = (cpus: string) => `Tool \`search\` called with {"q":"128 vCPUs"}:\n\n{"context":"| Name | vCPUs | Memory (GiB) |\\n| **x1e.32xlarge** | ${cpus} | 3,904 |"}`;
  assert.deepEqual(missingFacts(marking, table("128")), []);
  assert.deepEqual(missingFacts(marking, table("64")), ["128 vCPUs"]);
});

test("every fact a long answer holds is shown to the judges, short words and numbers too", () => {
  const prompt = "Find the values search_context_size accepts, its default value, and the most domains in the allowed_domains filter.";
  const criteria = "Checked right answer: (1) values low, medium and high; (2) default medium; (3) up to 100 domains. Full marks need all 3 facts.";
  const pad = (n: number) => "Reasoning effort can be low, medium or high. ".repeat(n);
  const output = `Tool \`fetch\` called with {"url":"https://a.example/up-to-100-domains"}:\n\n${pad(2000)}\n- \`search_context_size: optional "low" or "medium" or "high" (default: "medium")\`\n${pad(2000)}\nYou can configure up to 100 \`allowed_domains\` in filters.\n${pad(500)}`;
  const view = shownToJudges(prompt, criteria, output);
  assert.ok(view.length <= 40_000);
  assert.ok(view.includes('search_context_size: optional "low"'));
  assert.ok(view.includes("up to 100 `allowed_domains`"));
  assert.deepEqual(missingFacts(criteria, view), []);
  assert.equal(shownToJudges(prompt, criteria, "Tool `x` called with {}:\n\nshort"), "Tool `x` called with {}:\n\nshort");
});

test("a shared word is not the fact: Europe is not Stockholm, HTTP is not HTTP Semantics", () => {
  const regions = marking("US East (N. Virginia) and US West (Oregon)", "Europe (Stockholm)", "values low, medium and high");
  assert.deepEqual(missingFacts(regions, answer("US East (N. Virginia), Europe (Frankfurt). Priority: high.")), ["US East (N. Virginia) and US West (Oregon)", "Europe (Stockholm)", "values low, medium and high"]);
  assert.deepEqual(missingFacts(regions, answer("US East (N. Virginia), US West (Oregon) and Europe (Stockholm). One of low, medium or high.")), []);
  assert.deepEqual(missingFacts(marking("title: HTTP Semantics"), answer("over HTTP")), ["title: HTTP Semantics"]);
});

/**
 * The check of the check (30 Dec 2026). A looked-up fact that is "found" in many answers to other questions is looked for
 * too loosely, and our tester then stops before it has the answer. It happened with a range and with Region names.
 */
test("no looked-up fact is found all over answers to other questions", () => {
  const read = (p: string) => JSON.parse(fs.readFileSync(p, "utf8"));
  const seen: [string, string][] = fs.readdirSync("data/results").filter((f) => f.endsWith(".json")).flatMap((f) => read(`data/results/${f}`).runs.flatMap((r: { tasks: TaskResult[] }) => r.tasks.filter((t) => t.output?.startsWith("Tool `")).map((t): [string, string] => [t.taskId, t.output])));
  assert.ok(seen.length > 50);
  const facts = new Map<string, string>();
  for (const a of read("data/agents.json")) for (const t of a.tasks ?? []) for (const f of listedFacts(t.criteria)) facts.set(f, t.id);
  const loose = [...facts].map(([f, id]) => {
    const others = seen.filter(([q]) => q !== id);
    return { f, id, share: others.filter(([, o]) => !missingFacts(marking(f), o).length).length / others.length };
  });
  assert.deepEqual(loose.filter((x) => x.share > 0.2).map((x) => `${x.id}: ${x.f} (${Math.round(x.share * 100)}%)`), []);
});

test("the page that fits the question is opened, from the server's own addresses only", () => {
  const prompt = "Find AWS's announcement of the Amazon S3 Express One Zone storage class: the date it was posted and the four AWS Regions where it was generally available at launch.";
  assert.ok(partSearches(prompt).some((p) => /S3 Express/.test(p) && /Regions/.test(p)), "each part keeps its subject");
  assert.ok(partSearches(prompt).some((p) => p.includes("One Zone")));
  const page = "https://aws.example/blogs/new-amazon-s3-express-one-zone-high-performance-storage-class/";
  const calls = [{ arguments: { q: "x" }, text: `{"url":"https://aws.example/whats-new/s3-express-one-zone-4-additional-regions/"},{"url":"${page}"},{"url":"https://aws.example/faqs/"}` }];
  const list = { name: "read_documentation", inputSchema: { properties: { requests: { type: "array", items: { properties: { url: {} } } } }, required: [] } } as unknown as McpTool;
  const one = { name: "fetch", inputSchema: { properties: { url: { type: "string" }, max: { type: "integer" } }, required: ["url"] } } as unknown as McpTool;
  assert.deepEqual(bestPage([{ name: "search" }, list], prompt, calls), { tool: "read_documentation", arguments: { requests: [{ url: page }] } });
  assert.deepEqual(bestPage([one], prompt, calls)?.arguments, { url: page });
  assert.notDeepEqual(bestPage([one], prompt, [...calls, { arguments: { url: page }, text: "" }])?.arguments, { url: page }, "never twice");
  assert.equal(bestPage([one], prompt, [{ arguments: {}, text: "https://aws.example/faqs/" }]), null);
  assert.equal(bestPage([{ name: "search" }], prompt, calls), null);
});

test("the page listed for one part of a question is opened (31 Dec 2026)", () => {
  const fetch = [{ name: "fetch_doc", inputSchema: { properties: { url: { type: "string" } }, required: ["url"] } } as unknown as McpTool];
  const at = "https://docs.example/api/guides";
  const search = {
    arguments: { query: "x" },
    text: JSON.stringify({ hits: [{ url: `${at}/latest-model`, title: "Using the API" }, { url: `${at}/speech-to-text#longer-inputs`, snippet: "The <b>Transcriptions</b> API <b>accepts</b> files" }, { url: `${at}/webhooks#creating`, title: "Webhooks" }, { url: `${at}/images`, title: "Images" }] }),
  };
  const open = (part: string, calls: { arguments: unknown; text: string }[] = [search]) => pageForPart(fetch, part, calls)?.arguments.url;
  assert.equal(open("largest audio file the Transcriptions API accepts"), `${at}/speech-to-text`);
  assert.equal(open("how long a failed webhook delivery is tried again"), `${at}/webhooks`);
  assert.notEqual(open("how long a failed webhook delivery is tried again", [search, { arguments: { url: `${at}/webhooks.md` }, text: "" }]), `${at}/webhooks`, "never twice");
  assert.equal(pageForPart([{ name: "search" }], "webhook delivery", [search]), null);

  // The wrong version is never opened. A list of everything leads to the right one.
  const models = { arguments: { url: "https://docs.example/api/models" }, text: "[Alpha-5.2](/api/models/alpha-5.2.md) and [all models](/api/models/all.md)" };
  assert.equal(open("Alpha-5.1 context window", [models]), "https://docs.example/api/models/all.md");
  assert.equal(open("Alpha-5.1 context window", [models, { arguments: { url: "https://docs.example/api/models/all.md" }, text: "[Alpha-5.1](/api/models/alpha-5.1.md)" }]), "https://docs.example/api/models/alpha-5.1.md");
});

test("the place to look is never a search of its own (31 Dec 2026)", () => {
  assert.ok(!partSearches("In Acme's API docs, find the size limit, and the retry window.").some((p) => /^Acme's API$/.test(p)));
  assert.ok(partSearches("For Acme's self-serve tuning API, find the date it shut down, and the cutoff.").some((p) => /self-serve tuning/.test(p)));
});

test("a number and its word must stand in one sentence (1 Jan 2027)", () => {
  const fact = marking("batch: 500 parcels");
  assert.deepEqual(missingFacts(fact, answer("Tools that can read parcels. `maxItems: 500`")), ["batch: 500 parcels"]);
  assert.deepEqual(missingFacts(fact, answer("A shelf holds 500. Parcels go below.")), ["batch: 500 parcels"]);
  for (const page of ["up to 500 parcels", "Parcels: 500", "500 small parcels", "Parcels per batch | 500"]) assert.deepEqual(missingFacts(fact, answer(page)), [], page);
});

test("a whole price with or without .00 is one price (1 Jan 2027)", () => {
  assert.deepEqual(missingFacts(marking("price at the shop: £529"), answer("Shop £529.00 (in stock)")), []);
  assert.deepEqual(missingFacts(marking("price at the shop: 129"), answer('"price":"129.00","currency":"NOK"')), []);
  for (const other of ["£529.99", "£1,529.00", "£529.001", "£5290"]) assert.equal(missingFacts(marking("price at the shop: £529"), answer(`Shop ${other}`)).length, 1, other);
});

test("a price needs its currency beside it, so a price difference or a picture's address is no price (1 Jan 2027)", () => {
  const marking = "Checked right answer: (1) Zorb tube, in SEK: 89; (2) Zorb box, in AUD: 1,079.90. Full marks need all 2 facts.";
  const gone = (text: string) => missingFacts(marking, `Tool \`x\` called with {}:\n\n${text}`).map((f) => f.slice(0, 9));
  assert.deepEqual(gone('{"image":"https://a.example/75/89/x.jpg","price_difference":89,"savings_amount":89,"price_rows":[]}'), ["Zorb tube", "Zorb box,"]);
  assert.deepEqual(gone('{"total":89,"price":89,"currency":"DKK"} 1079.90 GBP'), ["Zorb tube", "Zorb box,"], "another currency is another price");
  for (const ok of ['{"price":89,"currency":"SEK"}', '{"currency":"SEK","price":"89.00"}', "89 SEK incl. shipping", "89 kr", "kr 89", "89,00 kr", "89:-", "SEK 89"]) assert.deepEqual(gone(ok), ["Zorb box,"], ok);
  for (const ok of ["$1,079.90", "A$1079.9", '{"amount":1079.90,"currency":"AUD"}', "1 079,90 AUD"]) assert.deepEqual(gone(ok), ["Zorb tube"], ok);
  assert.deepEqual(gone("189 SEK, 89.50 SEK, 890 kr"), ["Zorb tube", "Zorb box,"]);
});

test("the label of a plain-word fact is ours, so only its value has to be there (Svelte test hire, 1 Jan 2027)", () => {
  const marking = "Checked right answer: (1) count property: size; (2) complex form: $derived.by; (3) equivalence: equivalent to $derived.by(() => expression). Full marks need all 3 facts.";
  const say = (body: string) => missingFacts(marking, `Tool \`docs\` called with {"q":"count property size"}:\n\n${body}`);
  assert.deepEqual(say("The size property holds a number. In essence, `$derived(expression)` is equivalent to `$derived.by(() => expression)`."), []);
  assert.deepEqual(say("Text of any size. Use $derived for simple values."), ["count property: size", "complex form: $derived.by", "equivalence: equivalent to $derived.by(() => expression)"]);
  assert.deepEqual(say("A resize property and $derived.bypass."), ["count property: size", "complex form: $derived.by", "equivalence: equivalent to $derived.by(() => expression)"]);
});

test("a fact under a question is its value alone, symbols and all (Svelte test hire, 1 Jan 2027)", () => {
  const facts = ["What opening syntax starts a branch: {#if expression}", "What syntax adds a condition: {:else if expression}", "Which file runs on the server: +page.server.js", "What is the default port: 5173"];
  const marking = `Checked right answer: ${facts.map((f, i) => `(${i + 1}) ${f}`).join("; ")}. Full marks need all 4 facts.`;
  const say = (body: string) => missingFacts(marking, `Tool \`docs\` called with {"q":"x"}:\n\n${body}`);
  assert.deepEqual(say("```svelte\n{#if expression}...{:else if expression}...{/if}\n```\nA `+page.server.js` file. Port: 5173."), []);
  assert.deepEqual(say("What this is. Which one? A page about other things."), facts, "the question's own words are no answer");
  assert.doesNotMatch(missingNote(marking, "Tool `docs` called with {}:\n\n{#if expression} {:else if expression} +page.server.js 5173"), /did not find/);
});
