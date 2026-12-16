/**
 * Keys for MCP servers that need a sign-in before their tools answer.
 *
 * Some servers list their tools to anyone but refuse every tools/call
 * without a key (dotsy, 16 Dec 2026: 128 tools listed, every call 401).
 * The maker sends us a test key; the maintainer puts it in the repository
 * secret MCP_SERVER_KEYS, which auto-grade.yml passes to the grader. This
 * repository is public, so a key never goes in a file, an issue or a log.
 *
 * MCP_SERVER_KEYS is JSON keyed by the server's origin:
 *   {"https://mcp.example.com": "Bearer abc123"}
 *   {"https://mcp.example.com": {"X-API-Key": "abc123"}}
 * A string is sent as the Authorization header. Keys are only sent to the
 * exact origin they are listed under, never to another site.
 */

const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/;
// Printable ASCII, no CR or LF, so a value can't add a header of its own.
const HEADER_VALUE = /^[\x20-\x7e]{1,4000}$/;
// Never let a key replace the headers the client itself relies on.
const RESERVED = new Set(["content-type", "accept", "user-agent", "mcp-session-id", "mcp-protocol-version", "host", "content-length"]);

export type ServerKeys = Map<string, Record<string, string>>;

/** Reads MCP_SERVER_KEYS. A bad entry is skipped (with its origin, never its value, in the warning). */
export function parseServerKeys(raw: string | undefined, warn: (msg: string) => void = console.warn): ServerKeys {
  const keys: ServerKeys = new Map();
  if (!raw?.trim()) return keys;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    warn("MCP_SERVER_KEYS is not valid JSON; no server keys are used.");
    return keys;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    warn("MCP_SERVER_KEYS should be a JSON object keyed by server origin; no server keys are used.");
    return keys;
  }
  for (const [where, value] of Object.entries(parsed as Record<string, unknown>)) {
    let origin: string;
    try {
      const u = new URL(where);
      if (u.protocol !== "https:") throw new Error("not https");
      origin = u.origin;
    } catch {
      warn(`MCP_SERVER_KEYS: skipped an entry whose key is not an https origin.`);
      continue;
    }
    const headers: Record<string, string> = {};
    const entries = typeof value === "string" ? [["Authorization", value] as const] : value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value as Record<string, unknown>) : [];
    let ok = entries.length > 0;
    for (const [name, v] of entries) {
      if (typeof v !== "string" || !HEADER_NAME.test(name) || !HEADER_VALUE.test(v) || RESERVED.has(name.toLowerCase())) {
        ok = false;
        break;
      }
      headers[name] = v;
    }
    if (!ok) {
      warn(`MCP_SERVER_KEYS: skipped the entry for ${origin} (each header needs a plain name and a one-line value).`);
      continue;
    }
    keys.set(origin, headers);
  }
  return keys;
}

let cached: { raw: string | undefined; keys: ServerKeys } | null = null;

/** The extra headers to send to this address, from MCP_SERVER_KEYS. Empty for any other site. */
export function keyHeadersFor(url: string, env: Record<string, string | undefined> = process.env): Record<string, string> {
  const raw = env.MCP_SERVER_KEYS;
  if (!cached || cached.raw !== raw) cached = { raw, keys: parseServerKeys(raw) };
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return {};
  }
  return { ...(cached.keys.get(origin) ?? {}) };
}

/** Every key value in use, so it can be blanked out of any text we keep or show. */
export function keyValues(env: Record<string, string | undefined> = process.env): string[] {
  const raw = env.MCP_SERVER_KEYS;
  if (!cached || cached.raw !== raw) cached = { raw, keys: parseServerKeys(raw) };
  const out: string[] = [];
  for (const headers of cached.keys.values()) {
    for (const v of Object.values(headers)) {
      out.push(v);
      // A "Bearer abc" value: blank the bare token too, in case a server echoes it.
      const bare = v.replace(/^(Bearer|Basic|Token)\s+/i, "");
      if (bare !== v && bare.length >= 6) out.push(bare);
    }
  }
  return out.sort((a, b) => b.length - a.length);
}

/** Replaces any key value in the text with [key hidden]. */
export function hideKeys(text: string, env: Record<string, string | undefined> = process.env): string {
  let out = text;
  for (const v of keyValues(env)) if (v.length >= 6) out = out.split(v).join("[key hidden]");
  return out;
}
