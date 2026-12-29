import { shownToJudges } from "../src/lib/judgeView";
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
    ["values low, medium and high", "nothing a search can settle"],
  ];
  for (const [fact, page] of there) assert.deepEqual(missingFacts(marking(fact), answer(page)), [], `${fact} in ${page}`);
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

test("judges are told, and only then", () => {
  const m = marking("retention 31 days", "document 6 KiB");
  assert.equal(missingNote(m, answer("31 days, 6 KiB")), "");
  const note = missingNote(m, answer("31 days"));
  assert.ok(note.includes('"document 6 KiB"') && !note.includes("31 days"));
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
