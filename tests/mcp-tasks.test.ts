import { test } from "node:test";
import assert from "node:assert/strict";
import { isAboutTheServer } from "../scripts/auto-grade";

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
