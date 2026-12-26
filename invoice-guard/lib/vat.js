// UK VAT numbers. The checksum only proves the number is well formed; HMRC's free
// "Check a UK VAT number" API proves it is registered (a later step, needs an HMRC developer sign-up).

export const VAT_RATES = [20, 5, 0];

export function normaliseVat(v) {
  return String(v ?? "").toUpperCase().replace(/[\s.-]/g, "");
}

/** Weighted sum of the first seven digits, as HMRC's published check uses. */
function weighted(d) {
  let s = 0;
  for (let i = 0; i < 7; i++) s += Number(d[i]) * (8 - i);
  return s;
}

/** True when the number passes the HMRC checksum (old mod-97 or the newer mod-97 with 55). */
export function vatNumberValid(raw) {
  const v = normaliseVat(raw);
  const gov = v.match(/^GB(GD|HA)(\d{3})$/);
  if (gov) return gov[1] === "GD" ? Number(gov[2]) < 500 : Number(gov[2]) >= 500;
  const m = v.match(/^GB(\d{9})(\d{3})?$/);
  if (!m) return false;
  const d = m[1];
  if (/^0+$/.test(d)) return false;
  const total = weighted(d) + Number(d.slice(7));
  return total % 97 === 0 || (total + 55) % 97 === 0;
}

/** Two check digits that make the first seven valid (used to build test data). */
export function withCheckDigits(seven) {
  const s = weighted(seven);
  const c = (97 - (s % 97)) % 97;
  return `GB${seven}${String(c).padStart(2, "0")}`;
}
