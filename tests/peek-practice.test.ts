import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { datesIn, requestProblem, withoutMemory, PLAIN_CRITERIA } from "../src/lib/peekRequest";

/**
 * A free practice run of both Peeks from start to finish: the real script, with every model and the server played by
 * tests/practice/peek-stand-ins.mjs. Each scene is a mistake that failed a real server in December 2026.
 */
interface Scene {
  tool: { name: string; description: string; inputSchema: unknown };
  /** What the writer asks the first time, the second time and so on. */
  core: { request: string; arguments: Record<string, unknown>; criteria: string; fallback_arguments?: Record<string, unknown> }[];
  driver: Record<string, unknown>;
  reply: string;
  fact: string;
  remembered?: string;
}
interface Call {
  to: string;
  user?: string;
  args?: Record<string, unknown>;
}

const tool = (name: string, description: string, ...inputs: string[]) => ({ name, description, annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: Object.fromEntries(inputs.map((i) => [i, { type: "string" }])), required: [inputs[0]] } });
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

function run(mode: "peek" | "deep", scene: Scene) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "peek-practice-"));
  fs.mkdirSync(path.join(dir, "data/peek-batch"), { recursive: true });
  fs.writeFileSync(path.join(dir, "data/peek-batch/probe.json"), JSON.stringify([{ name: "s1", endpoint: "https://practice.example.com/mcp", whatItDoes: "Looks things up.", open: true }]));
  const log = path.join(dir, "log");
  fs.writeFileSync(log, "");
  const r = spawnSync(path.resolve("node_modules/.bin/tsx"), [path.resolve("scripts/peek-batch.ts"), mode, "--max", "1"], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, NODE_OPTIONS: `--import ${path.resolve("tests/practice/peek-stand-ins.mjs")}`, NODE_USE_ENV_PROXY: "", SERV_API_KEY: "x", GRADE_RETRY_MS: "20", PRACTICE_LOG: log, PRACTICE_SCENE: JSON.stringify(scene), PEEK_BATCH_SECRET: "", GITHUB_STEP_SUMMARY: "", DEEP_SEAL_KEY: "", DEEP_OUT: "" },
  });
  const calls = fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Call);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, `data/peek-batch/${mode === "peek" ? "peeks" : "deep"}.json`), "utf8"))[0];
  const core = mode === "peek" ? saved?.tasks[0] : saved?.checks.find((c: { id: string }) => c.id === "core");
  return { log: r.stdout + r.stderr, saved, core, asked: calls.filter((c) => c.to === "server").map((c) => c.args!), to: (who: string) => calls.filter((c) => c.to === who) };
}

const dns = tool("dns_lookup", "DNS records of a domain", "domain");
const good = { request: "Which mail servers does wikipedia.org use?", arguments: { domain: "wikipedia.org" }, criteria: "Names the mail servers of the domain." };
const records = '{"records":[{"type":"MX","host":"mx-in1001.wikimedia.org"}],"ttl":3600}';
const plain: Scene = { tool: dns, core: [good], driver: { domain: "wikipedia.org" }, reply: records, fact: "mx-in1001" };

for (const mode of ["peek", "deep"] as const) {
  const what = mode === "peek" ? "Polly Peek" : "Deep Peek";

  test(`${what}: a correct raw JSON reply passes a judge that dislikes raw output`, () => {
    const r = run(mode, plain);
    assert.equal(r.core.score, 92, r.log);
  });

  test(`${what}: a request about example.com is written again, and never reaches the server`, () => {
    const r = run(mode, { ...plain, core: [{ ...good, request: "Which mail servers does example.com use?", arguments: { domain: "example.com" } }, good] });
    assert.equal(r.core.score, 92, r.log);
    // A Peek that scores Strong writes one more request for its second real call (lite-2).
    assert.equal(r.to("writer").length, mode === "peek" ? 3 : 2);
    assert.match(r.to("writer")[1].user!, /can't be used.*placeholder/);
    assert.deepEqual(r.asked, mode === "peek" ? [{ domain: "wikipedia.org" }, { domain: "wikipedia.org" }] : [{ domain: "wikipedia.org" }]);
  });

  test(`${what}: a writer that won't stop asking about example.com costs the server nothing`, () => {
    const r = run(mode, { ...plain, core: [{ ...good, request: "Which mail servers does example.com use?", arguments: { domain: "example.com" } }] });
    assert.equal(r.asked.length, 0);
    assert.equal(r.to("judge").length, 0);
    if (mode === "peek") assert.equal(r.saved, undefined, "our fault, so no result is saved");
    else assert.equal(r.saved.ran, false, r.log);
  });

  test(`${what}: a hotel stay that is over is written again, and the writer knows today's date`, () => {
    const hotels = tool("search_hotels", "Hotels with a free room", "city", "check_in");
    const stay = (d: string) => ({ request: `Find a hotel in Lisbon with check-in on ${d}.`, arguments: { city: "Lisbon", check_in: d }, criteria: "Names a hotel in the city." });
    const r = run(mode, { tool: hotels, core: [stay("2026-06-01"), stay(day(10))], driver: { city: "Lisbon", check_in: day(10) }, reply: '[{"hotel":"Casa do Rio"}]', fact: "Casa do Rio" });
    assert.equal(r.core.score, 92, r.log);
    assert.deepEqual(r.asked, Array(mode === "peek" ? 2 : 1).fill({ city: "Lisbon", check_in: day(10) }));
    const first = r.to("writer")[0] as Call & { system: string };
    assert.ok(`${first.system}${first.user}`.includes(day(0)));
  });

  test(`${what}: a right answer the writer remembered never reaches the judge`, () => {
    const r = run(mode, { ...plain, core: [{ ...good, criteria: "Says the mail server is mx9.oldhost.net, run by Oldhost." }], remembered: "oldhost" });
    assert.equal(r.core.score, 92, r.log);
    assert.doesNotMatch(r.to("judge")[0].user!, /oldhost/i);
  });

  test(`${what}: a judge is told when the fact may be in a part we cut`, () => {
    const r = run(mode, { ...plain, reply: `${"x".repeat(50_000)}mx-in1001` });
    assert.equal(r.core.score, 92, r.log);
  });
}

test("Deep Peek: the judge is shown the simpler call when that is the one that worked", () => {
  const r = run("deep", { ...plain, core: [{ ...good, arguments: { domain: "wikipedia.org" }, fallback_arguments: { domain: "wikimedia.org" } }], reply: "[]" });
  assert.deepEqual(r.asked, [{ domain: "wikipedia.org" }, { domain: "wikimedia.org" }]);
  assert.match(r.to("judge")[0].user!, /called with \{"domain":"wikimedia\.org"\}/);
});

test("Polly Peek: a placeholder our driver puts in is our fault, not the server's", () => {
  const r = run("peek", { ...plain, driver: { domain: "example.com" } });
  assert.equal(r.asked.length, 0);
  assert.equal(r.saved, undefined);
});

test("fair requests are left alone", () => {
  const now = new Date("2027-01-01T00:00:00Z");
  const ok = (request: string, args: Record<string, unknown>, tools: string) => assert.equal(requestProblem(request, args, tools, now), null, request);
  ok("Earthquakes in Japan during 2024", { from: "2024-01-01", to: "2024-12-31" }, "quakes: Earthquakes by date");
  ok("What did the ECB announce on 12 December 2026?", {}, "news: Press releases");
  ok("Hotels in Lisbon from 30 December 2026 to 4 January 2027", {}, "hotels: Hotel search");
  ok("Weather in Oslo on 2025-03-01", { date: "2025-03-01" }, "weather: Forecasts and historical weather");
  ok("Compare the iPhone 15 and the Pixel 8", {}, "compare_phones: Compares two phones");
  ok("Find a guide explaining balance transfer fees", {}, "search: Search articles");
  ok("Is March a recommended time to visit Vietnam?", {}, "season: Best months");
  ok("Public holidays in Spain in 2027", { year: 2027 }, "holidays: Public holidays");
});

test("unfair requests are refused", () => {
  const now = new Date("2027-01-01T00:00:00Z");
  const no = (why: RegExp, request: string, args: Record<string, unknown> = {}, tools = "get: Gets a page") => assert.match(requestProblem(request, args, tools, now) ?? "fine", why, request);
  no(/placeholder/, "Check the page", { urls: ["https://www.example.org/a"] });
  no(/placeholder/, "Check the site", { site: "yourdomain.com" });
  no(/has passed/, "Flights to Rome on June 3, 2026");
  no(/has passed/, "Concerts in Boston in March 2026");
  no(/has passed/, "A room in Rome", { check_in: "2026-06-01" });
  no(/comparison/, "Get the rate in Ohio, and compare it with Texas");
  no(/summary/, "Find the methodology page and summarise it");
});

test("dates are read however they are written", () => {
  assert.deepEqual(datesIn("2026-02-03, 4 March 2026, April 5, 2026 and June 2026").sort(), ["2026-02-03", "2026-03-04", "2026-04-05", "2026-06-31"]);
  assert.deepEqual(datesIn("2026-13-45, version 2026"), []);
});

test("only criteria that hold a remembered figure or name are replaced", () => {
  const known = "What is Apple's latest share price?\nget_quote: price in USD";
  for (const c of ["Gives a price for Apple in USD.", "A price. It is about the right company."]) assert.equal(withoutMemory(c, known), c);
  for (const c of ["Gives a price near 231.", "Says the company is led by Tim Cook."]) assert.equal(withoutMemory(c, known), PLAIN_CRITERIA);
});
