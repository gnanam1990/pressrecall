import { MAX_PROGRAM_CHARS } from "./program.js";

/** One model call: system prompt and user message in, OpenUI Lang text out. */
export type LiveModel = (system: string, user: string) => Promise<string>;

export interface LiveModelOptions {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutMs: number;
}

/** Takes the first fenced block when the model wrapped its program, otherwise the whole reply. */
export function extractProgram(content: string): string {
  const fenced = /```[^\n`]*\n([\s\S]*?)```/.exec(content);
  if (fenced?.[1] !== undefined) return fenced[1].trim();
  return content.replace(/^\s*```[^\n`]*\n/, "").trim();
}

/**
 * An OpenAI-compatible chat completion (Thesys by default), bounded in time
 * and size, with no tools and no retries. The caller validates the result.
 */
export function createLiveModel(options: LiveModelOptions): LiveModel {
  return async (system, user) => {
    const response = await fetch(`${options.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${options.apiKey}` },
      body: JSON.stringify({
        model: options.model,
        stream: false,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    if (!response.ok) throw new Error(`provider status ${response.status}`);
    const raw = await response.text();
    if (raw.length > MAX_PROGRAM_CHARS * 8) throw new Error("provider response too large");
    const body = JSON.parse(raw) as { choices?: { message?: { content?: unknown } }[] };
    const content = body.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new Error("provider returned no program");
    return extractProgram(content);
  };
}

const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_TIMEOUT_MS = 60_000;

/** A positive whole number of milliseconds, at most one minute; anything else is the default. */
export function parseTimeoutMs(value: string | undefined): number {
  const n = Number(value);
  if (value === undefined || !Number.isInteger(n) || n <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.min(n, MAX_TIMEOUT_MS);
}

export interface ModelBudget {
  maxInFlight: number;
  perMinute: number;
  now?: () => number;
}

/**
 * Bounds paid inference for the whole process: a few calls at once and a
 * fixed number per minute. Over either limit the call throws, and the route
 * answers with the replay program (provider_unavailable).
 */
export function budgetModel(model: LiveModel, budget: ModelBudget): LiveModel {
  const now = budget.now ?? Date.now;
  let inFlight = 0;
  let started: number[] = [];
  return async (system, user) => {
    const t = now();
    started = started.filter((s) => t - s < 60_000);
    if (inFlight >= budget.maxInFlight) throw new Error("live model busy");
    if (started.length >= budget.perMinute) throw new Error("live model budget used for this minute");
    inFlight += 1;
    started = [...started, t];
    try {
      return await model(system, user);
    } finally {
      inFlight -= 1;
    }
  };
}

/**
 * Live mode only when explicitly asked for and fully configured. Anything
 * less returns undefined and the route answers in replay mode.
 */
export function liveModelFromEnv(env: NodeJS.ProcessEnv): LiveModel | undefined {
  if (env.PRESSRECALL_ASK_MODE !== "live") return undefined;
  const apiKey = env.THESYS_API_KEY;
  const model = env.MODEL_NAME;
  if (!apiKey || !model) return undefined;
  const live = createLiveModel({
    baseUrl: env.MODEL_BASE_URL ?? "https://api.thesys.dev/v1",
    model,
    apiKey,
    timeoutMs: parseTimeoutMs(env.PRESSRECALL_ASK_TIMEOUT_MS),
  });
  return budgetModel(live, { maxInFlight: 2, perMinute: 20 });
}
