/**
 * Sends a batch's Polly Peek notes to Agent Parrot's private POST /api/peek-batch (scripts/peek-batch.ts).
 * The repo is public, so notes go there and never into a file here.
 */
import { PARROT_URL } from "./links";

export type PeekNote = Record<string, unknown> & { name: string; endpoint: string; band: string };

/** Cuts long strings (answers, judge notes) so one batch stays well under the site's body limit. */
export function clip(v: unknown, max = 1500): unknown {
  if (typeof v === "string") return v.length > max ? `${v.slice(0, max)}…` : v;
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => clip(x, max));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clip(x, max)]));
  return v;
}

export interface SendCount {
  saved: number;
  /** Notes Agent Parrot took but didn't keep (it answers { saved, skipped }). */
  skipped: number;
  /** Notes in a batch it refused or that never arrived. */
  failed: number;
}

/**
 * Sends the notes to Agent Parrot, 50 at a time. Off without PEEK_BATCH_SECRET. Every batch is
 * tried; the caller fails the run when any note didn't arrive, and skipped notes are warned about
 * (before 29 Dec 2026 both were a quiet log line and the run stayed green).
 */
export async function sendToParrot(results: PeekNote[], post: typeof fetch = fetch): Promise<SendCount> {
  const count: SendCount = { saved: 0, skipped: 0, failed: 0 };
  const secret = process.env.PEEK_BATCH_SECRET;
  if (!secret) {
    console.log("PEEK_BATCH_SECRET not set: notes kept in the run's artifact only.");
    return count;
  }
  const url = `${process.env.PARROT_URL || PARROT_URL}/api/peek-batch`;
  const date = new Date().toISOString().slice(0, 10);
  for (let i = 0; i < results.length; i += 50) {
    const peeks = results.slice(i, i + 50).map((r) => clip({ name: r.name, endpoint: r.endpoint, band: r.band, average: r.average, reason: r.reason, checks: r.checks, tasks: r.tasks, findings: r.findings }));
    const which = `${i + 1}-${i + peeks.length}`;
    try {
      const res = await post(url, { method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" }, body: JSON.stringify({ date, peeks }), signal: AbortSignal.timeout(30_000) });
      if (!res.ok) {
        count.failed += peeks.length;
        console.log(`::error::Agent Parrot refused notes ${which}: ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`);
        continue;
      }
      const body = (await res.json().catch(() => null)) as { saved?: unknown; skipped?: unknown } | null;
      const saved = Number(body?.saved);
      if (!Number.isFinite(saved)) {
        // An answer without a count can't be trusted to mean the notes were kept.
        count.failed += peeks.length;
        console.log(`::error::Agent Parrot answered notes ${which} without saying how many it saved.`);
        continue;
      }
      const kept = Math.max(0, Math.min(peeks.length, saved));
      count.saved += kept;
      count.skipped += peeks.length - kept;
      if (kept < peeks.length) console.log(`::warning::Agent Parrot skipped ${peeks.length - kept} of notes ${which} (a name or band it didn't accept).`);
    } catch (e) {
      count.failed += peeks.length;
      console.log(`::error::Could not send notes ${which}: ${(e as Error).message}`);
    }
  }
  console.log(`Sent ${count.saved} of ${results.length} Peek notes to Agent Parrot (private)${count.skipped ? `, ${count.skipped} skipped` : ""}${count.failed ? `, ${count.failed} not delivered` : ""}.`);
  return count;
}
