/**
 * A model's refusal or apology instead of a description. On 18 Dec 2026 the
 * one-line description call answered "I'm sorry, but I can't help with that
 * request." for COMPASS, and it was published as the agent's description.
 */
export function looksLikeRefusal(line: string): boolean {
  return /\b(sorry|apologi[sz]e|can[’']?t help|cannot help|unable to|i can[’']?t|i cannot|as an ai)\b/i.test(line);
}
