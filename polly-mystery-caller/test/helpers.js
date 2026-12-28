import { LedgerCore } from "../src/ledger-core.js";

export function mapStorage() {
  const m = new Map();
  return { m, get: async (k) => (m.has(k) ? structuredClone(m.get(k)) : undefined), put: async (k, v) => { m.set(k, structuredClone(v)); }, delete: async (k) => m.delete(k) };
}

/** An env whose LEDGER binding behaves like the Durable Object, backed by a Map. */
export function fakeEnv(extra = {}) {
  const core = new LedgerCore(mapStorage());
  return { core, env: { LEDGER: { idFromName: () => "main", get: () => core }, TWILIO_AUTH_TOKEN: "test-token", ...extra } };
}

export function fakeTimers() {
  const list = [];
  let id = 0;
  return {
    list,
    set: (fn, ms) => { list.push({ id: ++id, fn, ms }); return id; },
    clear: (i) => { const k = list.findIndex((t) => t.id === i); if (k >= 0) list.splice(k, 1); },
    runAll() { while (list.length) list.shift().fn(); },
  };
}

/** A stream() stand-in that speaks the given pieces in order, one reply per call. */
export function scriptedStream(replies) {
  let n = 0;
  const calls = [];
  const fn = async ({ system, messages, onToken }) => {
    calls.push({ system, messages });
    const pieces = replies[n++] ?? ["Okay."];
    for (const p of pieces) onToken(p);
    return pieces.join("");
  };
  fn.calls = calls;
  return fn;
}
