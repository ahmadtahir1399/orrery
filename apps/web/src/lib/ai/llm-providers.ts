/**
 * Providers that speak the OpenAI Chat Completions wire format.
 *
 * Google Gemini exposes an OpenAI-compatible endpoint, so every feature that
 * already talks to OpenAI can use Gemini's free tier by swapping the URL,
 * key and model. Keep provider branching here instead of in each feature.
 */

/**
 * Stable Google aliases rather than dated ids: Google retires dated models
 * for new accounts (gemini-2.5-* already 404s), while "-latest" aliases keep
 * pointing at the current free-tier model. Flash-Lite is the default because
 * it has the most free-tier capacity; Flash is smarter but more often busy.
 */
export const GEMINI_DEFAULT_MODEL = 'gemini-flash-lite-latest';
/** Tried when the requested model stays busy; the two aliases rarely peak together. */
export function geminiFallbackModel(model: string | undefined): string {
  return model === 'gemini-flash-lite-latest' ? 'gemini-flash-latest' : 'gemini-flash-lite-latest';
}
export const OPENAI_DEFAULT_CHAT_MODEL = 'gpt-4o-mini';

/** Providers with no per-request cost on their free tier. */
export const FREE_AI_PROVIDERS = ['native', 'gemini'] as const;

const CHAT_COMPLETIONS_URL = {
  openai: 'https://api.openai.com/v1/chat/completions',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
} as const;

export type OpenAiCompatibleProvider = keyof typeof CHAT_COMPLETIONS_URL;

export function isOpenAiCompatibleProvider(
  provider: string | null | undefined
): provider is OpenAiCompatibleProvider {
  return provider === 'openai' || provider === 'gemini';
}

export function chatCompletionsUrl(provider: OpenAiCompatibleProvider): string {
  return CHAT_COMPLETIONS_URL[provider];
}

export function defaultChatModel(provider: OpenAiCompatibleProvider): string {
  return provider === 'gemini' ? GEMINI_DEFAULT_MODEL : OPENAI_DEFAULT_CHAT_MODEL;
}

/**
 * The model to send. A model id saved for another provider (for example a
 * `gpt-*` id left over after switching to Gemini) would be rejected, so it
 * falls back to the provider default.
 */
export function resolveChatModel(
  provider: OpenAiCompatibleProvider,
  requested: string | null | undefined
): string {
  const model = requested?.trim();
  if (!model) return defaultChatModel(provider);
  if (provider === 'gemini') {
    // Other vendors' ids and retired Gemini 1.x/2.x ids fall back to the default.
    return model.startsWith('gemini') && !/^gemini-[12]./.test(model)
      ? model
      : GEMINI_DEFAULT_MODEL;
  }
  return model.startsWith('gemini') || model.startsWith('claude')
    ? OPENAI_DEFAULT_CHAT_MODEL
    : model;
}

/** Shared headers for an OpenAI-compatible request. */
export function chatCompletionsHeaders(apiKey: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };
}

const RETRYABLE_STATUS = new Set([500, 502, 503, 504]);
const GEMINI_RETRY_DELAYS_MS = [500, 1500, 3000];

function sleep(ms: number, signal?: AbortSignal | null) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/**
 * POST to a provider's chat-completions endpoint. Gemini's free tier often
 * answers "high demand" (503) for a moment, so those requests are retried with
 * backoff and, as a last resort, re-sent to the most available free model.
 * Quota errors (429) and client errors are returned immediately.
 */
export async function fetchChatCompletion(
  provider: OpenAiCompatibleProvider,
  init: RequestInit,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const url = chatCompletionsUrl(provider);
  if (provider !== 'gemini') return fetchImpl(url, init);

  let response = await fetchImpl(url, init);
  for (const delay of GEMINI_RETRY_DELAYS_MS) {
    if (!RETRYABLE_STATUS.has(response.status) || init.signal?.aborted) return response;
    await sleep(delay, init.signal);
    response = await fetchImpl(url, init);
  }

  if (!RETRYABLE_STATUS.has(response.status) || init.signal?.aborted) return response;
  try {
    const body = JSON.parse(String(init.body)) as { model?: string };
    return fetchImpl(url, {
      ...init,
      body: JSON.stringify({ ...body, model: geminiFallbackModel(body.model) }),
    });
  } catch {
    // Non-JSON body: nothing to swap.
  }
  return response;
}

export interface ChatCompletionResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

/**
 * One system + user turn against an OpenAI-compatible provider. Throws with
 * the provider name and HTTP status on failure; callers decide whether to
 * degrade to their deterministic fallback.
 */
export async function callChatCompletion(args: {
  provider: OpenAiCompatibleProvider;
  apiKey: string;
  model?: string | null;
  system: string;
  user: string;
  json?: boolean;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<ChatCompletionResult> {
  const model = resolveChatModel(args.provider, args.model);
  const response = await fetchChatCompletion(args.provider, {
    method: 'POST',
    headers: chatCompletionsHeaders(args.apiKey),
    ...(args.signal ? { signal: args.signal } : {}),
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: args.system },
        { role: 'user', content: args.user },
      ],
      ...(args.json ? { response_format: { type: 'json_object' } } : {}),
      ...(args.temperature !== undefined ? { temperature: args.temperature } : {}),
      ...(args.maxTokens ? { max_tokens: args.maxTokens } : {}),
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    const name = args.provider === 'gemini' ? 'Gemini' : 'OpenAI';
    throw new Error(`${name} returned ${response.status}: ${detail.slice(0, 200)}`);
  }
  const body = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const text = body.choices?.[0]?.message?.content ?? '';
  return {
    text,
    inputTokens:
      body.usage?.prompt_tokens ?? Math.ceil((args.system.length + args.user.length) / 4),
    outputTokens: body.usage?.completion_tokens ?? Math.ceil(text.length / 4),
  };
}

/** Strip optional ```json fences that some models wrap around JSON replies. */
export function stripJsonFences(text: string): string {
  return text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
}
