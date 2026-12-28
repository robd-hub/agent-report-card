// SERV (OpenServ) model calls. Polly's lines are streamed so she starts speaking before the
// whole sentence is written; the judges get one JSON reply each.

export const SERV_BASE = "https://inference-api.openserv.ai/v1";
export const VOICE_TIMEOUT_MS = 12_000;
export const JUDGE_TIMEOUT_MS = 45_000;

const tokenField = (model) => (model.startsWith("gpt") ? "max_completion_tokens" : "max_tokens");

/**
 * Streams one chat reply. Calls onToken(text) for each piece and resolves with the whole text.
 * messages: [{role, content}] without the system message.
 */
export async function streamChat({ key, model, system, messages, maxTokens = 300, onToken = () => {}, fetchImpl = fetch, signal }) {
  const res = await fetchImpl(`${SERV_BASE}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, stream: true, messages: [{ role: "system", content: system }, ...messages], [tokenField(model)]: maxTokens }),
    signal: signal || AbortSignal.timeout(VOICE_TIMEOUT_MS),
  });
  if (!res.ok || !res.body) throw new Error(`${model} ${res.status}`);
  let whole = "";
  for await (const piece of sseText(res.body)) {
    whole += piece;
    onToken(piece);
  }
  return whole;
}

/** Reads an OpenAI-style server-sent event stream and yields each content delta. */
export async function* sseText(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      try {
        const piece = JSON.parse(data)?.choices?.[0]?.delta?.content;
        if (typeof piece === "string" && piece) yield piece;
      } catch { /* a partial or keep-alive line */ }
    }
  }
}

/** One JSON reply (the judges and the scenario writer). */
export async function chatJson({ key, model, system, user, maxTokens = 3000, fetchImpl = fetch, timeoutMs = JUDGE_TIMEOUT_MS }) {
  const res = await fetchImpl(`${SERV_BASE}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages: [{ role: "system", content: system }, { role: "user", content: user }], [tokenField(model)]: maxTokens }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`${model} ${res.status}`);
  const d = await res.json();
  const parsed = firstJson(d.choices?.[0]?.message?.content ?? "");
  if (!parsed) throw new Error(`${model} gave no JSON`);
  return parsed;
}

export function firstJson(text) {
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}
