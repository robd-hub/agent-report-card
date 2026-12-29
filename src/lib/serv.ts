/** Minimal client for the SERV Reasoning API (OpenAI-compatible chat completions). */
import { scoringRules } from "./grade";
import { checkedFacts, judgeView } from "./judgeView";
import { verdictJson } from "./json";
import { missingNote } from "./missingFacts";
import { countServ } from "./meter";
const SERV_URL = "https://inference-api.openserv.ai/v1/chat/completions";

/** Longest one SERV call may take. */
const SERV_TIMEOUT_MS = 180_000;

export function servConfigured(): boolean {
  return Boolean(process.env.SERV_API_KEY);
}

/** Tokens one SERV call used, as SERV reports them (0 when it doesn't). */
export interface ServUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface ServChatOptions {
  /** The most tokens the reply may use. Defaults to 8,000. */
  maxTokens?: number;
  /** Told how many tokens the call used. */
  onUsage?: (usage: ServUsage) => void;
}

export async function servChat(system: string, user: string, model = process.env.SERV_MODEL || "gpt-5.4-mini", opts: ServChatOptions = {}): Promise<string> {
  const key = process.env.SERV_API_KEY;
  if (!key) throw new Error("SERV_API_KEY is not set");
  const send = () =>
    fetch(SERV_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        max_completion_tokens: opts.maxTokens ?? 8000,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
      // Without a limit, one lost reply would hang the whole run until the job is killed.
      signal: AbortSignal.timeout(SERV_TIMEOUT_MS),
    }).catch((e: Error & { cause?: { code?: string } }) => new Error(`SERV Reasoning could not be reached: ${e.message}${e.cause?.code ? ` (${e.cause.code})` : ""}`));
  // SERV sometimes returns a brief upstream 5xx, asks us to slow down, or drops a call; try a few more times before giving up.
  const passing = (r: Response | Error) => r instanceof Error || r.status === 429 || r.status >= 500;
  let res = await send();
  for (let n = 1; n <= 3 && passing(res); n++) {
    await new Promise((r) => setTimeout(r, n * (Number(process.env.GRADE_RETRY_MS) || 5000)));
    res = await send();
  }
  if (res instanceof Error) throw res;
  if (!res.ok) throw new Error(`SERV Reasoning returned ${res.status}: ${await res.text()}`);
  const body = (await res.json()) as { choices: { message: { content: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  const usage = { inputTokens: Number(body.usage?.prompt_tokens) || 0, outputTokens: Number(body.usage?.completion_tokens) || 0 };
  countServ(model, usage);
  opts.onUsage?.(usage);
  return body.choices[0]?.message.content ?? "";
}

/** Ask SERV Reasoning to score an answer against the task's criteria. */
export async function servCheck(prompt: string, criteria: string, output: string, model?: string, opts: ServChatOptions = {}): Promise<{ score: number; summary: string }> {
  const system =
    "You are a strict, fair evaluator of AI agent answers. " +
    'Reply with JSON only: {"score": <integer 0-100>, "summary": "<one or two sentences>"}.';
  const user = `Task given to the agent:\n${prompt}\n\nWhat a good answer looks like:\n${criteria}\n\n${scoringRules()}\n\nThe agent's answer:\n${judgeView(output, undefined, checkedFacts(criteria))}${missingNote(criteria, output)}`;
  const text = await servChat(system, user, model, opts);
  const parsed = verdictJson(text, "SERV check");
  if (!parsed) throw new Error(`SERV check did not return JSON with a score: ${text.slice(0, 300)}`);
  // A score that isn't a number was saved as "null" and quietly left out of the average.
  if (typeof parsed.score !== "number" || !Number.isFinite(parsed.score)) throw new Error("SERV check did not return JSON with a score");
  return { score: Math.max(0, Math.min(100, Math.round(parsed.score))), summary: String(parsed.summary ?? "") };
}
