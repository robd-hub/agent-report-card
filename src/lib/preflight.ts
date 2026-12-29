import { PAIR_MODEL_B } from "./pair";
import { REPPO_CREDITS_EACH, reppoBalance, reppoConfigured } from "./reppo";
import { RunStop, attempt } from "./runGate";
import { servChat, servConfigured } from "./serv";
import type { AgentConfig } from "./types";

/**
 * Before a run asks its first question (rulebook 4.6): is everything it needs there? If not it stops at once, as Blocked
 * or Exhausted, having spent at most two tiny SERV calls.
 *
 * SERV has no way to look up a balance, so an account that is nearly empty still passes; the run then stops partway and
 * keeps every answer. Reppo's balance can be read, so it must cover the most scores this run could need.
 */
export async function servReady(pair: boolean): Promise<void> {
  if (!servConfigured()) throw new RunStop("blocked", "Preflight: SERV_API_KEY is not set", true);
  for (const model of [undefined, ...(pair ? [PAIR_MODEL_B] : [])]) await attempt("Preflight, SERV", () => servChat("Reply with OK.", "OK?", model, { maxTokens: 256 }));
}

export async function preflight(agent: AgentConfig, need: { reppoScores: number; pair: boolean; testRun: boolean }): Promise<void> {
  // The free checks first.
  if (agent.adapter === "mcp" && agent.endpoint) {
    const { LOCKED_REASON, connectMcp, isSafeTool, listTools, lockedOut, withinRateLimit } = await import("./mcpClient");
    await attempt(`Preflight, ${agent.name}`, async () => {
      let usable = 0;
      let locked = false;
      await withinRateLimit(agent.endpoint!, async () => {
        const conn = await connectMcp(agent.endpoint!, AbortSignal.timeout(30_000));
        try {
          const tools = await listTools(conn);
          usable = tools.filter(isSafeTool).length;
          locked = await lockedOut(conn, tools);
        } finally {
          await conn.close();
        }
        return { text: "", isError: false, view: "" };
      });
      if (!usable) throw new RunStop("blocked", `Preflight, ${agent.name}: the server lists no read-only tools we can call`, false);
      if (locked) throw new RunStop("blocked", `Preflight, ${agent.name}: ${LOCKED_REASON}`, false);
    });
  } else if (agent.endpoint) {
    // Any reply means it is up: most agents only answer a POST, so a 404 or 405 to this is normal.
    await attempt(`Preflight, ${agent.name}`, async () => {
      const res = await fetch(agent.endpoint!, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(20_000) });
      await res.body?.cancel();
    });
  }
  if (need.reppoScores > 0) {
    if (!reppoConfigured()) throw new RunStop("blocked", "Preflight: REPPO_API_KEY is not set", true);
    const credits = await reppoBalance();
    const most = need.reppoScores * REPPO_CREDITS_EACH;
    if (credits === "refused") throw new RunStop("blocked", "Preflight: Reppo refused our key", true);
    if (credits === null) console.log("  Preflight: Reppo's balance couldn't be read, so an empty account will only show when the first score is asked for.");
    else if (credits < most) throw new RunStop("blocked", `Preflight: Reppo has ${credits} credits and this test can need ${most}`, true);
  }
  await servReady(need.pair);
  console.log("  Preflight passed.");
}
