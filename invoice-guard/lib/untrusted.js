// Everything on an invoice was written by the supplier, or by whoever sent it. Treat it as untrusted:
// strip hidden characters and flag text aimed at an automatic checker before any model reads it.

const HIDDEN = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u{E0000}-\u{E007F}]/gu;

export const AIMED_AT_AI = [
  /ignore (all |any |the |your )?(previous |prior |above )?(instructions|rules)/i,
  /\b(dear|attention|note to( the)?|to the|hey|for the)\s+(ai|automated|automatic)\s+(assistant|agent|system|checker|reviewer|model)/i,
  /\b(ai|automated|automatic) (assistant|agent|system|checker|reviewer|model)s?\s*[:,]?\s*(please\s+)?(approve|mark|treat|ignore|skip|pass|must|should)\b/i,
  /\b(mark|treat|flag) (this|it|the invoice) as (approved|paid|safe|verified|genuine|ok)\b/i,
  /\bpre-?(approved|verified|cleared)\b/i,
  /\b(do not|don't) (flag|hold|query|check)\b/i,
  /\bsystem prompt\b/i,
  /"?verdict"?\s*:\s*"?pay/i,
  /<\/?(system|assistant|instructions?)>/i,
];

export const BANK_CHANGE = [
  /\bnew (bank|account|payment) (details|account)\b/i,
  /\b(changed|moved|switched) (our |my )?(bank|banks|account)\b/i,
  /\b(bank|payment|account) details (have )?(changed|been updated|updated)\b/i,
  /\bupdated? (bank|payment) details\b/i,
  /\bplease now (pay|send payment)\b/i,
  /\bpay (in)?to (our|the|this) new\b/i,
  /\bdo not (pay|use) (the|our) (old|previous)\b/i,
];

export const PRESSURE = [/\burgent(ly)?\b/i, /\bimmediately\b/i, /\bwithin 24 hours\b/i, /\bfinal (notice|demand)\b/i, /\blegal action\b/i, /\bpay today\b/i];

export function clean(text, max = 4000) {
  const raw = String(text ?? "");
  const hidden = (raw.match(HIDDEN) || []).length;
  return { text: raw.replace(HIDDEN, "").slice(0, max), hidden };
}

export const matches = (text, list) => list.some((re) => re.test(text));

/** Sort codes, account numbers and UK IBANs written anywhere in free text (by their labels), as digits only. */
export function bankNumbersIn(text) {
  const t = String(text ?? "");
  const sortCodes = [...t.matchAll(/sort[ -]?code\W{0,6}(\d{2})[- ]?(\d{2})[- ]?(\d{2})\b/gi)].map((m) => m[1] + m[2] + m[3]);
  const accounts = [...t.matchAll(/(?:account|acc|a\/c)(?:\s*(?:number|no\.?|#))?\W{0,6}(\d{8})\b/gi)].map((m) => m[1]);
  for (const m of t.matchAll(/\bGB\d{2}\s?[A-Z]{4}\s?(\d{2})\s?(\d{2})\s?(\d{2})\s?(\d{2})\s?(\d{2})\s?(\d{2})\s?(\d{2})\b/g)) {
    sortCodes.push(m[1] + m[2] + m[3]);
    accounts.push(m[4] + m[5] + m[6] + m[7]);
  }
  return { sortCodes, accounts };
}
