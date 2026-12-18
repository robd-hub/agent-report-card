/**
 * New servers in the Official MCP Registry, for the daily Polly Peek
 * (workflow peek-daily.yml, `npm run peek-batch -- new`).
 *
 * Same pool rules as the batch waves (10-18 Dec 2026): the latest active
 * version, a streamable-http remote, and the remote's host on the maker's own
 * domain (the reversed first part of the registry name), so a server can't
 * borrow someone else's address. "New" means the server's first version was
 * published inside the window, so a version bump of an old server is skipped.
 */
export const REGISTRY_URL = "https://registry.modelcontextprotocol.io";

export interface RegistryEntry {
  server: { name: string; description?: string; title?: string; remotes?: { type?: string; url?: string }[] };
  _meta?: Record<string, { status?: string; publishedAt?: string; isLatest?: boolean } | undefined>;
}

export interface NewServer {
  name: string;
  endpoint: string;
  whatItDoes: string;
}

const OFFICIAL = "io.modelcontextprotocol.registry/official";

/** The server's remote on its own domain, or null if it has none. */
export function ownDomainRemote(e: RegistryEntry): string | null {
  const meta = e._meta?.[OFFICIAL];
  if (!meta?.isLatest || meta.status !== "active") return null;
  const remote = (e.server.remotes ?? []).find((r) => r.type === "streamable-http" && r.url);
  if (!remote?.url) return null;
  let host: string;
  try {
    const u = new URL(remote.url);
    if (u.protocol !== "https:") return null;
    host = u.hostname.toLowerCase();
  } catch {
    return null;
  }
  const domain = e.server.name.split("/")[0].toLowerCase().split(".").reverse().join(".");
  if (!domain.includes(".")) return null;
  return host === domain || host.endsWith(`.${domain}`) ? remote.url : null;
}

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "AgentParrotPeek/1.0 (+https://agentparrot.app/peek-bot)" }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${res.status} from ${url}`);
  return res.json();
}

/** Every own-domain entry updated since `since` (ISO time), one per name. */
export async function updatedSince(since: string, base = REGISTRY_URL): Promise<RegistryEntry[]> {
  const out = new Map<string, RegistryEntry>();
  let cursor = "";
  for (let page = 0; page < 500; page++) {
    const q = new URLSearchParams({ limit: "100", updated_since: since, ...(cursor ? { cursor } : {}) });
    const d = (await getJson(`${base}/v0/servers?${q}`)) as { servers?: RegistryEntry[]; metadata?: { nextCursor?: string } };
    for (const e of d.servers ?? []) if (ownDomainRemote(e)) out.set(e.server.name, e);
    cursor = d.metadata?.nextCursor ?? "";
    if (!cursor || !d.servers?.length) break;
  }
  return [...out.values()];
}

/** When the server's first version was published, or null if the registry won't say. */
export async function firstPublished(name: string, base = REGISTRY_URL): Promise<string | null> {
  try {
    const d = (await getJson(`${base}/v0/servers/${encodeURIComponent(name)}/versions`)) as { servers?: RegistryEntry[] };
    const dates = (d.servers ?? []).map((e) => e._meta?.[OFFICIAL]?.publishedAt).filter((x): x is string => !!x).sort();
    return dates[0] ?? null;
  } catch {
    return null;
  }
}

/** Servers first published inside the window, newest first. */
export async function newServers(since: string, base = REGISTRY_URL, parallel = 6): Promise<NewServer[]> {
  const entries = await updatedSince(since, base);
  const kept: { e: RegistryEntry; first: string }[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: parallel }, async () => {
      while (next < entries.length) {
        const e = entries[next++];
        const first = await firstPublished(e.server.name, base);
        if (first && first >= since) kept.push({ e, first });
      }
    }),
  );
  return kept
    .sort((a, b) => b.first.localeCompare(a.first))
    .map(({ e }) => ({ name: e.server.name, endpoint: ownDomainRemote(e)!, whatItDoes: (e.server.description || e.server.title || e.server.name).slice(0, 300) }));
}
