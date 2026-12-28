// The Ledger: one Durable Object that keeps mystery-call runs, report codes and daily counts.
// Runs are deleted after KEEP_DAYS. Nothing else about callers is stored.
export const KEEP_DAYS = 30;
export const RECENT = 40;
export const ERRORS_KEPT = 20;

export const dayKey = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);

/** Storage logic, kept apart from the Durable Object class so tests can use a Map. */
export class LedgerCore {
  constructor(storage) { this.s = storage; }

  async getRun(id) { return (await this.s.get(`run:${id}`)) || null; }

  async putRun(run) {
    await this.s.put(`run:${run.id}`, run);
    const recent = (await this.s.get("recent")) || [];
    if (!recent.includes(run.id)) {
      recent.unshift(run.id);
      const keep = recent.slice(0, 200);
      await this.s.put("recent", keep);
      await this.prune(keep);
    }
    return run;
  }

  async updateRun(id, patch) {
    const run = await this.getRun(id);
    if (!run) return null;
    const next = { ...run, ...patch };
    await this.s.put(`run:${id}`, next);
    return next;
  }

  async findByCode(code) { const id = await this.s.get(`code:${code}`); return id ? this.getRun(id) : null; }
  async claimCode(id) {
    for (let i = 0; i < 20; i++) {
      const code = String(1000 + Math.floor(Math.random() * 9000));
      if (!(await this.s.get(`code:${code}`))) { await this.s.put(`code:${code}`, id); return code; }
    }
    return "";
  }

  async recentRuns(n = RECENT) {
    const ids = ((await this.s.get("recent")) || []).slice(0, n);
    const runs = [];
    for (const id of ids) { const r = await this.getRun(id); if (r) runs.push(r); }
    return runs;
  }

  /** Counts one use of `kind` today and says whether it is still under `limit`. */
  async allow(kind, limit, now = Date.now()) {
    const key = `count:${kind}:${dayKey(now)}`;
    const n = ((await this.s.get(key)) || 0) + 1;
    if (n > limit) return false;
    await this.s.put(key, n);
    return true;
  }

  /** A first-in, first-out list of short notes (which Bree variant the next sample call wants). */
  async setNote(key, value) { const q = (await this.s.get(`note:${key}`)) || []; q.push(value); await this.s.put(`note:${key}`, q.slice(-20)); }
  async takeNote(key) { const q = (await this.s.get(`note:${key}`)) || []; const v = q.shift(); await this.s.put(`note:${key}`, q); return v ?? null; }

  /** Which run a Twilio call belongs to, so the end-of-call callback can find it. */
  async linkCall(callSid, runId) { if (callSid) await this.s.put(`call:${callSid}`, { runId, at: Date.now() }); }
  async runForCall(callSid) { const v = callSid ? await this.s.get(`call:${callSid}`) : null; return v ? this.getRun(v.runId) : null; }

  /** The last few ConversationRelay errors (code and message only), for the /health page. */
  async addError(entry) { const q = (await this.s.get("errors")) || []; q.unshift(entry); await this.s.put("errors", q.slice(0, ERRORS_KEPT)); }
  async recentErrors() { return (await this.s.get("errors")) || []; }

  async prune(ids, now = Date.now()) {
    const cutoff = now - KEEP_DAYS * 86_400_000;
    const keep = [];
    for (const id of ids) {
      const r = await this.getRun(id);
      if (r && r.createdAt < cutoff) {
        await this.s.delete(`run:${id}`);
        if (r.code) await this.s.delete(`code:${r.code}`);
      } else if (r) keep.push(id);
    }
    if (keep.length !== ids.length) await this.s.put("recent", keep);
  }
}

