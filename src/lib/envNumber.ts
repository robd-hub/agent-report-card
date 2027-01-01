/**
 * Money caps read from the environment. `Number("$1")` is NaN, and every
 * `price > NaN` test is false, so a typo in a cap used to switch the cap off.
 * These fall back to the default instead: a cap can be changed, never lost.
 */

/** A non-negative number from `raw`, or `fallback` when it is missing, blank or not a number. */
export function envNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw.trim());
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}
