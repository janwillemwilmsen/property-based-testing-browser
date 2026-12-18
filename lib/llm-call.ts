/**
 * Calls a chat model and returns its full text. Keep this file free of runtime
 * imports, so that the tests can load it.
 *
 * The answer is streamed. A long answer is normal (a model can think for
 * minutes), so there is no short limit on the whole call: it only stops when
 * nothing at all arrives for a while.
 */
export type LlmEndpoint = { mode: string; label: string; model: string; apiKey: string; baseUrl: string };

export type ModelImage = { type: string; base64: string };
/** What the user says: text, with images for models that can see them. */
export type UserTurn = string | { text: string; images: ModelImage[] };

export type CallLimits = { idleMs: number; totalMs: number; retries: number; backoffMs: number };

export const LIMITS: CallLimits = { idleMs: 180_000, totalMs: 900_000, retries: 2, backoffMs: 3_000 };

// Thinking counts towards this limit on current Claude models.
const MAX_TOKENS = 32_000;
const FALLBACK_MAX_TOKENS = 8_000;

class ModelError extends Error {
  readonly retryable: boolean;
  readonly waitMs: number;
  readonly status: number;

  constructor(message: string, retryable: boolean, waitMs = 0, status = 0) {
    super(message);
    this.retryable = retryable;
    this.waitMs = waitMs;
    this.status = status;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function callModel(
  endpoint: LlmEndpoint,
  system: string,
  user: UserTurn,
  limits: CallLimits = LIMITS,
  signal?: AbortSignal,
): Promise<string> {
  let maxTokens = MAX_TOKENS;
  // Anthropic and OpenAI models take images. Of another endpoint, nobody knows.
  let turn: UserTurn = typeof user !== "string" && endpoint.mode === "compatible" ? user.text : user;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await callOnce(endpoint, system, turn, maxTokens, limits, signal);
    } catch (error) {
      if (!(error instanceof ModelError)) throw error;
      if (error.status === 400 && /max_tokens/.test(error.message) && maxTokens !== FALLBACK_MAX_TOKENS) {
        maxTokens = FALLBACK_MAX_TOKENS; // an older model with a lower limit
        continue;
      }
      if (error.status === 400 && typeof turn !== "string" && turn.images.length) {
        turn = turn.text; // a model that cannot look at images
        continue;
      }
      if (!error.retryable || attempt >= limits.retries) throw error;
      await sleep(Math.min(error.waitMs || limits.backoffMs * 2 ** attempt, 60_000));
    }
  }
}

async function callOnce(
  endpoint: LlmEndpoint,
  system: string,
  user: UserTurn,
  maxTokens: number,
  limits: CallLimits,
  signal?: AbortSignal,
): Promise<string> {
  const anthropic = endpoint.mode === "anthropic";
  const name = anthropic ? "Anthropic" : endpoint.label;
  const abort = new AbortController();
  let stopped = "";
  const stop = (reason: string) => {
    stopped = reason;
    abort.abort();
  };
  const seconds = (ms: number) => `${Math.round(ms / 1000)} seconds`;
  const total = setTimeout(() => stop(`${name} was still answering after ${seconds(limits.totalMs)}`), limits.totalMs);
  let idle: ReturnType<typeof setTimeout> | undefined;
  const alive = () => {
    clearTimeout(idle);
    idle = setTimeout(() => stop(`${name} sent nothing for ${seconds(limits.idleMs)}`), limits.idleMs);
  };
  alive();
  const cancel = () => stop("Stopped");
  if (signal?.aborted) cancel();
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    const response = await fetch(anthropic ? endpoint.baseUrl : `${endpoint.baseUrl}/chat/completions`, {
      method: "POST",
      signal: abort.signal,
      headers: {
        "content-type": "application/json",
        ...(anthropic
          ? { "x-api-key": endpoint.apiKey, "anthropic-version": "2023-06-01" }
          : endpoint.apiKey ? { authorization: `Bearer ${endpoint.apiKey}` } : {}),
      },
      body: JSON.stringify(
        anthropic
          ? { model: endpoint.model, max_tokens: maxTokens, stream: true, system, messages: [{ role: "user", content: anthropicContent(user) }] }
          : {
              model: endpoint.model,
              temperature: 0.2,
              stream: true,
              ...(endpoint.mode === "openai" ? { response_format: { type: "json_object" } } : {}),
              messages: [{ role: "system", content: system }, { role: "user", content: openAiContent(user) }],
            },
      ),
    });
    if (!response.ok) throw await refusal(name, response);
    const answer = { text: "", cutOff: false };
    const read = anthropic ? readAnthropic : readChat;
    if (!/event-stream/.test(response.headers.get("content-type") ?? "") || !response.body) {
      read(name, (await response.json()) as Json, answer); // the endpoint does not stream
    } else {
      const decoder = new TextDecoder();
      let buffer = "";
      const line = (value: string) => {
        const data = /^data:\s*(.*)$/.exec(value.trim())?.[1];
        if (!data || data === "[DONE]") return;
        let event: Json;
        try {
          event = JSON.parse(data) as Json;
        } catch {
          return;
        }
        read(name, event, answer);
      };
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        alive();
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        lines.forEach(line);
      }
      line(buffer);
    }
    if (answer.cutOff) throw new ModelError(`${name} reached its output limit before the spec was complete`, false);
    return answer.text;
  } catch (error) {
    if (stopped) throw new ModelError(stopped, false);
    if (error instanceof ModelError) throw error;
    const cause = (error as { cause?: { code?: string } }).cause?.code;
    throw new ModelError(`could not reach ${name}${cause ? `: ${cause}` : ""}`, true);
  } finally {
    clearTimeout(total);
    clearTimeout(idle);
    signal?.removeEventListener("abort", cancel);
  }
}

type Json = any;
function anthropicContent(user: UserTurn): unknown {
  if (typeof user === "string" || !user.images.length) return typeof user === "string" ? user : user.text;
  return [
    ...user.images.map((image) => ({ type: "image", source: { type: "base64", media_type: image.type, data: image.base64 } })),
    { type: "text", text: user.text },
  ];
}

function openAiContent(user: UserTurn): unknown {
  if (typeof user === "string" || !user.images.length) return typeof user === "string" ? user : user.text;
  return [
    ...user.images.map((image) => ({ type: "image_url", image_url: { url: `data:${image.type};base64,${image.base64}` } })),
    { type: "text", text: user.text },
  ];
}

type Answer = { text: string; cutOff: boolean };

function explain(name: string, status: number, type: string, detail: string): ModelError {
  const tail = detail ? `: ${detail.slice(0, 200)}` : "";
  if (status === 529 || type === "overloaded_error") {
    return new ModelError(`${name} is overloaded right now (529). Try again in a few minutes`, true, 0, 529);
  }
  if (status === 429 || type === "rate_limit_error") {
    return new ModelError(`${name} refused the request because of a rate or spend limit (429)${tail}`, true, 0, 429);
  }
  if (status === 401 || status === 403) {
    return new ModelError(`${name} refused the API key (${status}). Check it under Settings`, false, 0, status);
  }
  return new ModelError(`${name} returned ${status || type || "an error"}${tail}`, status >= 500, 0, status);
}

async function refusal(name: string, response: Response): Promise<ModelError> {
  const body = (await response.json().catch(() => null)) as Json;
  const error = explain(name, response.status, String(body?.error?.type ?? ""), String(body?.error?.message ?? ""));
  const wait = Number(response.headers.get("retry-after")) * 1000;
  return new ModelError(error.message, error.retryable, wait > 0 ? wait : 0, response.status);
}

/** Handles a stream event as well as a whole answer. Thinking is skipped. */
function readAnthropic(name: string, event: Json, answer: Answer): void {
  if (event.type === "error") throw explain(name, 0, String(event.error?.type ?? ""), String(event.error?.message ?? ""));
  if (event.delta?.type === "text_delta") answer.text += event.delta.text ?? "";
  if (Array.isArray(event.content)) {
    answer.text += event.content.filter((part: Json) => part.type === "text").map((part: Json) => part.text).join("\n");
  }
  if ((event.delta?.stop_reason ?? event.stop_reason) === "max_tokens") answer.cutOff = true;
}

function readChat(name: string, event: Json, answer: Answer): void {
  if (event.error) throw explain(name, Number(event.error.code) || 0, String(event.error.type ?? ""), String(event.error.message ?? ""));
  const choice = event.choices?.[0];
  answer.text += choice?.delta?.content ?? choice?.message?.content ?? "";
  if (choice?.finish_reason === "length") answer.cutOff = true;
}
