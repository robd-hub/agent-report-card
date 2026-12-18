import { test } from "node:test";
import assert from "node:assert/strict";
import { ownDomainRemote, type RegistryEntry } from "../src/lib/registryNew";

const entry = (name: string, url: string, meta = { status: "active", isLatest: true }): RegistryEntry => ({
  server: { name, remotes: [{ type: "streamable-http", url }] },
  _meta: { "io.modelcontextprotocol.registry/official": meta },
});

test("keeps a server on its maker's own domain", () => {
  assert.equal(ownDomainRemote(entry("ae.ovation/properties", "https://mcp.ovation.ae/mcp")), "https://mcp.ovation.ae/mcp");
  assert.equal(ownDomainRemote(entry("com.acme/x", "https://acme.com/mcp")), "https://acme.com/mcp");
});

test("skips borrowed hosts, look-alike domains, plain http and old versions", () => {
  assert.equal(ownDomainRemote(entry("com.acme/x", "https://acme.vercel.app/mcp")), null);
  assert.equal(ownDomainRemote(entry("com.acme/x", "https://notacme.com/mcp")), null);
  assert.equal(ownDomainRemote(entry("com.acme/x", "http://acme.com/mcp")), null);
  assert.equal(ownDomainRemote(entry("com.acme/x", "https://acme.com/mcp", { status: "active", isLatest: false })), null);
  assert.equal(ownDomainRemote(entry("com.acme/x", "https://acme.com/mcp", { status: "deprecated", isLatest: true })), null);
});

test("skips GitHub-style names with no domain", () => {
  assert.equal(ownDomainRemote(entry("io.github.someone/x", "https://someone.github.io/mcp")), "https://someone.github.io/mcp");
  assert.equal(ownDomainRemote(entry("acme/x", "https://acme/mcp")), null);
});
