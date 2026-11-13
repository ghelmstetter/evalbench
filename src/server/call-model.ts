import "server-only";
import { streamText, type LanguageModel, type ModelMessage } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import { createXai } from "@ai-sdk/xai";
import { createMistral } from "@ai-sdk/mistral";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { createGroq } from "@ai-sdk/groq";
import { createTogetherAI } from "@ai-sdk/togetherai";
import { createFireworks } from "@ai-sdk/fireworks";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import type { ChatMessage } from "@/lib/suite-types";
import { getProvider } from "@/lib/providers";
import { providerBaseUrl, providerKey } from "./env";
import { callMock } from "./mock-models";

export interface CallRequest {
  providerId: string;
  modelId: string;
  system?: string;
  messages: ChatMessage[];
  /** Images sent with the last user message. */
  attachments?: { data: Buffer; mediaType: string }[];
  temperature?: number;
  maxOutputTokens: number;
  signal?: AbortSignal;
  /** The case's known-good answer. Only the mock models use it. */
  reference?: string;
}

/** Chat messages for the SDK, with any attached images on the last user message. */
export function toModelMessages(messages: ChatMessage[], attachments: { data: Buffer; mediaType: string }[] = []): ModelMessage[] {
  const last = messages.length - 1;
  return messages.map((m, i): ModelMessage => {
    if (m.role === "assistant") return { role: "assistant", content: m.content };
    if (i !== last || !attachments.length) return { role: "user", content: m.content };
    return { role: "user", content: [...attachments.map((a) => ({ type: "image" as const, image: a.data, mediaType: a.mediaType })), { type: "text" as const, text: m.content }] };
  });
}

export interface CallResult {
  text: string;
  finishReason: string;
  inputTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
}

export interface TimedCallResult extends CallResult {
  latencyMs: number;
  ttftMs: number | null;
}

export function languageModel(providerId: string, modelId: string): LanguageModel {
  const p = getProvider(providerId);
  if (!p) throw new Error(`Unknown provider "${providerId}"`);
  const apiKey = providerKey(p);
  if (p.keyEnv && !apiKey) throw new Error(`${p.name} has no API key. Set ${p.keyEnv} in .env.local.`);
  const baseURL = providerBaseUrl(p);
  switch (p.id) {
    case "openai":
      return createOpenAI({ apiKey })(modelId);
    case "anthropic":
      return createAnthropic({ apiKey })(modelId);
    case "google":
      return createGoogle({ apiKey })(modelId);
    case "xai":
      return createXai({ apiKey })(modelId);
    case "mistral":
      return createMistral({ apiKey })(modelId);
    case "deepseek":
      return createDeepSeek({ apiKey })(modelId);
    case "groq":
      return createGroq({ apiKey })(modelId);
    case "together":
      return createTogetherAI({ apiKey })(modelId);
    case "fireworks":
      return createFireworks({ apiKey })(modelId);
    case "openrouter":
      return createOpenRouter({ apiKey })(modelId);
    case "ollama":
      return createOpenAICompatible({ name: "ollama", baseURL: `${baseURL}/v1` })(modelId);
    case "lmstudio":
      return createOpenAICompatible({ name: "lmstudio", baseURL })(modelId);
    default:
      throw new Error(`No adapter for provider "${providerId}"`);
  }
}

/** Short, readable error text, without anything that looks like a key. */
export function describeError(err: unknown): string {
  const e = err as { message?: string; statusCode?: number; responseBody?: string; lastError?: unknown; errors?: unknown[] };
  // Retry wrappers keep the real cause inside.
  if (e?.lastError) return describeError(e.lastError);
  let msg = e?.message ?? String(err);
  if (e?.statusCode) msg = `HTTP ${e.statusCode}: ${msg}`;
  return msg.replace(/(sk|key|pk|gsk|xai)-[\w-]{8,}/gi, "•••").slice(0, 500);
}

/** One call to a model, streamed so time-to-first-token can be measured. */
export async function callModel(req: CallRequest): Promise<TimedCallResult> {
  const started = performance.now();
  let firstAt: number | null = null;
  const markFirst = () => {
    firstAt ??= performance.now();
  };

  if (req.providerId === "mock") {
    const r = await callMock(req, markFirst);
    return { ...r, latencyMs: Math.round(performance.now() - started), ttftMs: firstAt ? Math.round(firstAt - started) : null };
  }

  let streamError: unknown = null;
  const result = streamText({
    model: languageModel(req.providerId, req.modelId),
    instructions: req.system,
    messages: toModelMessages(req.messages, req.attachments),
    temperature: req.temperature,
    maxOutputTokens: req.maxOutputTokens,
    // The SDK retries rate limits and server errors with backoff.
    maxRetries: 4,
    abortSignal: req.signal,
    timeout: { totalMs: 10 * 60_000, firstChunkMs: 3 * 60_000 },
    onError: ({ error }) => {
      streamError = error;
    },
  });

  let text = "";
  for await (const delta of result.textStream) {
    if (delta) markFirst();
    text += delta;
  }
  if (streamError) throw new Error(describeError(streamError));

  const [usage, finishReason] = await Promise.all([result.usage, result.finishReason]);
  return {
    text,
    finishReason,
    inputTokens: usage.inputTokens ?? null,
    outputTokens: usage.outputTokens ?? null,
    reasoningTokens: usage.outputTokenDetails?.reasoningTokens ?? null,
    latencyMs: Math.round(performance.now() - started),
    ttftMs: firstAt ? Math.round(firstAt - started) : null,
  };
}
