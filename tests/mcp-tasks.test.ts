import { test } from "node:test";
import assert from "node:assert/strict";
import { isAboutTheServer, needsWriting } from "../scripts/auto-grade";

test("isAboutTheServer spots tasks that ask an MCP server about itself", () => {
  // Real prompts SERV wrote on 7 Dec 2026 that no tool could answer.
  assert.ok(isAboutTheServer("Use the server to determine which tool is meant for evaluating Wolfram Language code"));
  assert.ok(isAboutTheServer("Use the server to find a current, public fact about Wolfram's own toolset"));
  assert.ok(isAboutTheServer("Find the public note about tool selection on the Exa MCP server and identify the rule it gives"));
  assert.ok(isAboutTheServer("Using public Exa information, identify the special multi-step tool mentioned in the server notes"));
});

test("isAboutTheServer keeps real requests", () => {
  assert.ok(!isAboutTheServer("Use the server to compute a basic mathematical result: evaluate 17 times 23."));
  assert.ok(!isAboutTheServer("What does Cloudflare docs say KV is best suited for, at a high level?"));
  assert.ok(!isAboutTheServer("Find a Microsoft Learn page about Azure Functions triggers and identify one supported trigger"));
  assert.ok(!isAboutTheServer("Search Microsoft Learn for a code sample showing how to create an Azure storage account"));
});

test("needsWriting spots tasks raw tool output can't answer, and keeps look-ups", () => {
  // Real prompts SERV wrote for OpenAI's docs server on 28 Dec 2026.
  assert.ok(needsWriting("This is a two-step documentation comparison task. First, find the docs page for the Responses API"));
  assert.ok(needsWriting("Search the OpenAI developer docs for guidance on prompt caching. Summarize three items"));
  assert.ok(needsWriting("Do a three-call lookup with the docs tools. Your final answer should compare the two pages"));
  assert.ok(!needsWriting("Find the Responses API page on prompt caching and the minimum prompt length it gives"));
  assert.ok(!needsWriting("Look up the context window and knowledge cutoff of two models: GPT-5.4 and GPT-5.4 mini"));
});
