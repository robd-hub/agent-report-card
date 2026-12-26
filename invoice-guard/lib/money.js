// Money in whole pence, so no sum is ever off by floating point.

/** "£1,234.56", "1234.5", 1234.56 -> 123456. Returns null for anything that is not a plain amount. */
export function toPence(v) {
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 100) : null;
  if (typeof v !== "string") return null;
  const s = v.replace(/[£,\s]/g, "").replace(/^GBP/i, "");
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

export const pounds = (p) => `${p < 0 ? "-" : ""}£${(Math.abs(p) / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
