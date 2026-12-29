/** Counts the SERV tokens this process has used, by model, until a script puts them in the books (src/lib/spend.ts). */
export interface ModelUse {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** Calls SERV gave no token count for. */
  unreported?: number;
}
export type Meter = Record<string, ModelUse>;

let meter: Meter = {};

export function countServ(model: string, usage: { inputTokens: number; outputTokens: number }): void {
  const m = (meter[model] ??= { calls: 0, inputTokens: 0, outputTokens: 0 });
  m.calls++;
  m.inputTokens += usage.inputTokens;
  m.outputTokens += usage.outputTokens;
  if (!usage.inputTokens && !usage.outputTokens) m.unreported = (m.unreported ?? 0) + 1;
}

/** Everything counted since the last call, and starts again from nothing. */
export function takeMeter(): Meter {
  const m = meter;
  meter = {};
  return m;
}
