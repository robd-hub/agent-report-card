/**
 * Why a grade was made: asked for, or chosen by us (Rob, 19 Dec 2026, from the
 * independence plan). Shown beside every grade on Agent Parrot so readers can
 * tell a grade someone asked for from one Polly ran unprompted.
 *
 * - "requested": someone paid for the test, or the maker asked for or agreed to a
 *   free one (the maintainer adds the MAKER_ASKED_LABEL label to the issue).
 * - "unsolicited": we chose to test it (a free grade with no maker request,
 *   or a 90-day review queued by surveillance).
 *
 * Our own agents (Cheap First, the grader) are marked as our own on Agent Parrot
 * from its own `ownAgent` flag, whatever the run says.
 */
export type RunOrigin = "requested" | "unsolicited";

/** Issue label: the maker asked for, or agreed to, this free test. */
export const MAKER_ASKED_LABEL = "maker-asked";

export function runOrigin(o: { free: boolean; makerAsked: boolean; surveillance: boolean }): RunOrigin {
  if (o.surveillance) return "unsolicited";
  if (!o.free) return "requested";
  return o.makerAsked ? "requested" : "unsolicited";
}
