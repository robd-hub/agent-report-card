/** Minimal client for the SERV Reasoning API (OpenAI-compatible chat completions). */
import { scoringRules } from "./grade";
import { checkedFacts, judgeView } from "./judgeView";
const SERV_URL = "https://inference-api.openserv.ai/v1/chat/completions";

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
  const request = () =>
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
    });
  // SERV sometimes returns a brief upstream 5xx; retry a few times before giving up.
  let res = await request();
  for (let attempt = 1; attempt <= 3 && res.status >= 500; attempt++) {
    await new Promise((r) => setTimeout(r, attempt * 5000));
    res = await request();
  }
  if (!res.ok) throw new Error(`SERV Reasoning returned ${res.status}: ${await res.text()}`);
  const body = (await res.json()) as { choices: { message: { content: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  opts.onUsage?.({ inputTokens: Number(body.usage?.prompt_tokens) || 0, outputTokens: Number(body.usage?.completion_tokens) || 0 });
  return body.choices[0]?.message.content ?? "";
}

/** Ask SERV Reasoning to score an answer against the task's criteria. */
export async function servCheck(prompt: string, criteria: string, output: string, model?: string, opts: ServChatOptions = {}): Promise<{ score: number; summary: string }> {
  const system =
    "You are a strict, fair evaluator of AI agent answers. " +
    'Reply with JSON only: {"score": <integer 0-100>, "summary": "<one or two sentences>"}.';
  const user = `Task given to the agent:\n${prompt}\n\nWhat a good answer looks like:\n${criteria}\n\n${scoringRules()}\n\nThe agent's answer:\n${judgeView(output, undefined, checkedFacts(criteria))}`;
  const text = await servChat(system, user, model, opts);
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error(`SERV check did not return JSON: ${text}`);
  const parsed = JSON.parse(match[0]) as { score: number; summary: string };
  return { score: Math.max(0, Math.min(100, Math.round(parsed.score))), summary: parsed.summary };
}
