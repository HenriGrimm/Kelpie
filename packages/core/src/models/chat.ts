/**
 * OpenAI-compatible chat client with llama.cpp extensions (grammar,
 * cache_prompt, chat_template_kwargs, timings). Used for the bundled
 * llama-server and for a user-configured endpoint or provider (§5.10).
 */

import { apiUrl } from '@kelpie/protocol';

export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ContentPart[];
}

export interface ChatRequest {
  messages: ChatMessage[];
  grammar?: string;
  maxTokens: number;
  temperature?: number;
  thinking?: boolean;
  stop?: string[];
  signal?: AbortSignal;
  /** Streams visible content as it arrives. */
  onText?: (delta: string, soFar: string) => void;
}

export interface ChatTimings {
  promptTokens: number;
  promptMs: number;
  /** Tokens actually evaluated (prompt minus cache hits). */
  promptEvaluated: number;
  predictedTokens: number;
  predictedMs: number;
  totalMs: number;
  firstTokenMs: number | null;
}

export interface ChatResponse {
  text: string;
  reasoning: string;
  finishReason: string | null;
  timings: ChatTimings;
}

export interface ChatEndpoint {
  url: string; // base, e.g. http://127.0.0.1:8123
  apiKey?: string;
  model?: string;
  /** True for llama-server: send grammar/cache_prompt/kwargs. */
  llamaExtensions: boolean;
}

export class ChatError extends Error {
  status: number | null;
  constructor(message: string, status: number | null) {
    super(message);
    this.name = 'ChatError';
    this.status = status;
  }
}

export async function chat(endpoint: ChatEndpoint, req: ChatRequest): Promise<ChatResponse> {
  const started = performance.now();
  const body: Record<string, unknown> = {
    model: endpoint.model ?? 'pilot',
    messages: req.messages,
    max_tokens: req.maxTokens,
    temperature: req.temperature ?? 0,
    stream: true,
    stream_options: { include_usage: true },
  };
  if (req.stop) body.stop = req.stop;
  if (endpoint.llamaExtensions) {
    body.cache_prompt = true;
    body.top_k = 20;
    body.top_p = 0.95;
    if (req.grammar) body.grammar = req.grammar;
    body.chat_template_kwargs = { enable_thinking: req.thinking ?? false };
    body.timings_per_token = false;
  }
  const res = await fetch(apiUrl(endpoint.url, 'chat/completions'), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(endpoint.apiKey ? { authorization: `Bearer ${endpoint.apiKey}` } : {}),
    },
    body: JSON.stringify(body),
    signal: req.signal,
  });
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => '');
    throw new ChatError(`chat ${res.status}: ${detail.slice(0, 400)}`, res.status);
  }

  let text = '';
  let reasoning = '';
  let finishReason: string | null = null;
  let firstTokenMs: number | null = null;
  let usage: { prompt_tokens?: number; completion_tokens?: number } = {};
  let timings: Record<string, number> = {};
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') continue;
      let json: any;
      try {
        json = JSON.parse(data);
      } catch {
        continue;
      }
      if (json.error) throw new ChatError(String(json.error.message ?? json.error), null);
      if (json.timings) timings = json.timings;
      if (json.usage) usage = json.usage;
      const choice = json.choices?.[0];
      if (!choice) continue;
      const delta = choice.delta ?? {};
      if (typeof delta.reasoning_content === 'string') reasoning += delta.reasoning_content;
      if (typeof delta.content === 'string' && delta.content) {
        if (firstTokenMs === null) firstTokenMs = performance.now() - started;
        text += delta.content;
        req.onText?.(delta.content, text);
      }
      if (choice.finish_reason) finishReason = choice.finish_reason;
    }
  }
  const promptTokens = usage.prompt_tokens ?? timings.prompt_n ?? 0;
  return {
    text,
    reasoning,
    finishReason,
    timings: {
      promptTokens: (timings.cache_n ?? 0) + (timings.prompt_n ?? promptTokens),
      promptEvaluated: timings.prompt_n ?? promptTokens,
      promptMs: timings.prompt_ms ?? 0,
      predictedTokens: timings.predicted_n ?? usage.completion_tokens ?? 0,
      predictedMs: timings.predicted_ms ?? 0,
      totalMs: performance.now() - started,
      firstTokenMs,
    },
  };
}
