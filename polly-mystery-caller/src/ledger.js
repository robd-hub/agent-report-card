// The Durable Object wrapper around LedgerCore (see ledger-core.js).
import { DurableObject } from "cloudflare:workers";
import { LedgerCore } from "./ledger-core.js";

export class Ledger extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.core = new LedgerCore(ctx.storage); }
  getRun(id) { return this.core.getRun(id); }
  putRun(run) { return this.core.putRun(run); }
  updateRun(id, patch) { return this.core.updateRun(id, patch); }
  findByCode(code) { return this.core.findByCode(code); }
  claimCode(id) { return this.core.claimCode(id); }
  recentRuns(n) { return this.core.recentRuns(n); }
  allow(kind, limit) { return this.core.allow(kind, limit); }
  setNote(key, value) { return this.core.setNote(key, value); }
  takeNote(key) { return this.core.takeNote(key); }
  linkCall(callSid, runId) { return this.core.linkCall(callSid, runId); }
  runForCall(callSid) { return this.core.runForCall(callSid); }
  addError(entry) { return this.core.addError(entry); }
  recentErrors() { return this.core.recentErrors(); }
}
