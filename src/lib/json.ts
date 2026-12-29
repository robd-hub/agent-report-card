/**
 * Reading JSON out of a model's reply. Models wrap it in words, code fences or a second example, and taking everything
 * from the first "{" to the last "}" then fails on a good reply or, worse, joins two objects.
 */

/** Where the object opened at `start` closes, minding braces inside strings, or -1 when it never does. */
function closes(text: string, start: number): number {
  let depth = 0;
  let quoted = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i;
  }
  return -1;
}

/**
 * Every whole JSON object in the text, in order. Never one from inside another: when an object is broken or cut short,
 * its inner pieces are not the answer (a cut judge reply holds a score for each step before its real one).
 */
export function jsonObjects(text: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (let at = text.indexOf("{"); at >= 0; at = text.indexOf("{", at)) {
    const end = closes(text, at);
    if (end < 0) {
      // An object that was cut short ends the search. A stray brace in a sentence doesn't.
      if (/^\{\s*"/.test(text.slice(at, at + 200))) break;
      at++;
      continue;
    }
    try {
      out.push(JSON.parse(text.slice(at, end + 1)) as Record<string, unknown>);
    } catch {
      // Not JSON, such as {this}: look after it.
    }
    at = end + 1;
  }
  return out;
}

/** The first whole JSON object, or the first one holding `key` when given. Null when there is none. */
export function firstJson(text: string, key?: string): Record<string, unknown> | null {
  return jsonObjects(text).find((o) => key === undefined || key in o) ?? null;
}

/**
 * A judge's verdict: the object holding a score. Two that disagree is no verdict (one may be quoted from the answer
 * being judged), so this throws and the judge is asked again.
 */
export function verdictJson(text: string, who: string): Record<string, unknown> | null {
  const all = jsonObjects(text).filter((o) => "score" in o);
  if (new Set(all.map((o) => String(o.score))).size > 1) throw new Error(`${who} gave two different scores in one reply`);
  return all[0] ?? null;
}
