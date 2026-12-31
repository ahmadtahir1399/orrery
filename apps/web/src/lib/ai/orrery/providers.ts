/**
 * Provider adapters for Orrery's tool-calling loop.
 *
 * Each adapter speaks exactly one round of "send messages + tool specs,
 * get back either final text or a list of tool calls to run" — the actual
 * multi-turn loop (run tool, feed result back, call again) lives in
 * `orchestrator.ts`, not here, so adding a provider never touches loop
 * logic.
 *
 * Gemini, OpenAI, xAI and OpenRouter all speak the OpenAI Chat Completions
 * format, so they share one adapter. Anthropic has its own. Requests send no
 * sampling parameters (`temperature`): current Claude models and newer
 * OpenAI models reject non-default values.
 */

import { wrapUntrustedContent } from '@/lib/ai/safety/sandbox';
import { geminiFallbackModel } from '@/lib/ai/llm-providers';
import type { OrreryProvider } from './catalog';
import { buildOrreryToolSpecs, type OrreryToolName } from './tools';

export type { OrreryProvider } from './catalog';

export interface ProviderToolCall {
  id: string;
  name: OrreryToolName;
  args: unknown;
}

export interface ProviderTurnResult {
  /** Final assistant text, when the model did not request any tool calls. */
  text: string | null;
  toolCalls: ProviderToolCall[];
  /** Opaque per-provider message to append to history representing this turn. */
  rawAssistantMessage: unknown;
  usage: { inputTokens: number; outputTokens: number };
}

export type OrreryChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; raw?: unknown }
  | { role: 'tool_result'; toolCallId: string; name: OrreryToolName; result: unknown };

export class OrreryProviderError extends Error {
  constructor(
    public code: 'network_error' | 'provider_busy' | 'provider_auth' | 'provider_error',
    message: string
  ) {
    super(message);
    this.name = 'OrreryProviderError';
  }
}

type OpenAiCompatibleProvider = Exclude<OrreryProvider, 'anthropic'>;

const CHAT_COMPLETIONS_URL: Record<OpenAiCompatibleProvider, string> = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  openai: 'https://api.openai.com/v1/chat/completions',
  xai: 'https://api.x.ai/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
};

const PROVIDER_LABEL: Record<OrreryProvider, string> = {
  gemini: 'Gemini',
  openai: 'OpenAI',
  xai: 'xAI',
  openrouter: 'OpenRouter',
  anthropic: 'Anthropic',
};

const MAX_TOOL_RESULT_CHARS = 8000;

/**
 * fetch() only rejects on network-level failure (DNS, TLS, connection
 * refused, timeout) — it resolves normally for a non-2xx HTTP response, so
 * callers still check `response.ok` themselves. Without this wrapper a
 * transient network error surfaces as a raw TypeError the orchestrator does
 * not recognize, which turns a flaky connection into an unhandled 500.
 */
async function fetchOrThrowProviderError(
  url: string,
  init: RequestInit,
  provider: OrreryProvider
): Promise<Response> {
  try {
    return await fetch(url, { ...init, cache: 'no-store' });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new OrreryProviderError(
      'network_error',
      `Could not reach ${PROVIDER_LABEL[provider]}: ${message}`
    );
  }
}

async function throwForStatus(response: Response, provider: OrreryProvider): Promise<never> {
  const detail = await response.text().catch(() => '');
  const code =
    response.status === 401 || response.status === 403
      ? 'provider_auth'
      : response.status === 429 || response.status === 503
        ? 'provider_busy'
        : 'provider_error';
  throw new OrreryProviderError(
    code,
    `${PROVIDER_LABEL[provider]} returned ${response.status}: ${detail.slice(0, 200)}`
  );
}

function toolResultContent(result: unknown): string {
  return wrapUntrustedContent(JSON.stringify(result).slice(0, MAX_TOOL_RESULT_CHARS));
}

async function callOpenAiCompatible(
  provider: OpenAiCompatibleProvider,
  apiKey: string,
  model: string,
  system: string,
  history: OrreryChatMessage[],
  allowedTools: ReadonlySet<OrreryToolName>
): Promise<ProviderTurnResult> {
  const tools = buildOrreryToolSpecs(allowedTools).map((spec) => ({
    type: 'function',
    function: { name: spec.name, description: spec.description, parameters: spec.parameters },
  }));

  const messages: Array<Record<string, unknown>> = [{ role: 'system', content: system }];
  for (const turn of history) {
    if (turn.role === 'user') messages.push({ role: 'user', content: turn.content });
    else if (turn.role === 'assistant') {
      messages.push(
        (turn.raw as Record<string, unknown> | undefined) ?? {
          role: 'assistant',
          content: turn.content,
        }
      );
    } else if (turn.role === 'tool_result') {
      messages.push({
        role: 'tool',
        tool_call_id: turn.toolCallId,
        content: toolResultContent(turn.result),
      });
    }
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };
  if (provider === 'openrouter') headers['X-Title'] = 'Orrery';

  const response = await fetchOrThrowProviderError(
    CHAT_COMPLETIONS_URL[provider],
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages,
        ...(tools.length > 0 ? { tools, tool_choice: 'auto' } : {}),
      }),
    },
    provider
  );
  if (!response.ok) await throwForStatus(response, provider);

  const payload = (await response.json()) as {
    choices?: Array<{ message?: Record<string, unknown> }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const message = payload.choices?.[0]?.message ?? {};
  const rawToolCalls =
    (message.tool_calls as
      | Array<{ id?: string; function?: { name?: string; arguments?: string } }>
      | undefined) ?? [];

  const toolCalls: ProviderToolCall[] = rawToolCalls.map((call, index) => ({
    id: call.id || `call_${index}`,
    name: call.function?.name as OrreryToolName,
    args: safeJsonParse(call.function?.arguments ?? '{}'),
  }));

  return {
    text: toolCalls.length === 0 ? ((message.content as string | null) ?? '') : null,
    toolCalls,
    rawAssistantMessage: { role: 'assistant', ...message },
    usage: {
      inputTokens: payload.usage?.prompt_tokens ?? 0,
      outputTokens: payload.usage?.completion_tokens ?? 0,
    },
  };
}

async function callAnthropic(
  apiKey: string,
  model: string,
  system: string,
  history: OrreryChatMessage[],
  allowedTools: ReadonlySet<OrreryToolName>
): Promise<ProviderTurnResult> {
  const tools = buildOrreryToolSpecs(allowedTools).map((spec) => ({
    name: spec.name,
    description: spec.description,
    input_schema: spec.parameters,
  }));

  const messages: Array<Record<string, unknown>> = [];
  for (const turn of history) {
    if (turn.role === 'user') messages.push({ role: 'user', content: turn.content });
    else if (turn.role === 'assistant') {
      // Within a turn, `raw` is the full content array (thinking + text +
      // tool_use blocks), passed back unchanged as the API requires.
      messages.push({ role: 'assistant', content: turn.raw ?? turn.content ?? '' });
    } else if (turn.role === 'tool_result') {
      const last = messages[messages.length - 1];
      const block = {
        type: 'tool_result',
        tool_use_id: turn.toolCallId,
        content: toolResultContent(turn.result),
      };
      if (last && last.role === 'user' && Array.isArray(last.content)) {
        (last.content as unknown[]).push(block);
      } else {
        messages.push({ role: 'user', content: [block] });
      }
    }
  }

  const response = await fetchOrThrowProviderError(
    'https://api.anthropic.com/v1/messages',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 16000,
        system,
        messages,
        ...(tools.length > 0 ? { tools } : {}),
      }),
    },
    'anthropic'
  );
  if (!response.ok) await throwForStatus(response, 'anthropic');

  const payload = (await response.json()) as {
    content?: Array<Record<string, unknown>>;
    stop_reason?: string;
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  const blocks = payload.content ?? [];
  const toolCalls: ProviderToolCall[] = blocks
    .filter((b) => b.type === 'tool_use')
    .map((block) => ({
      id: String(block.id),
      name: block.name as OrreryToolName,
      args: block.input,
    }));
  const text = blocks
    .filter((b) => b.type === 'text')
    .map((b) => String(b.text ?? ''))
    .join('\n');

  return {
    text:
      toolCalls.length === 0 ? (payload.stop_reason === 'refusal' && !text ? null : text) : null,
    toolCalls,
    rawAssistantMessage: blocks,
    usage: {
      inputTokens: payload.usage?.input_tokens ?? 0,
      outputTokens: payload.usage?.output_tokens ?? 0,
    },
  };
}

function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

export async function callProviderTurn(
  provider: OrreryProvider,
  apiKey: string,
  model: string,
  system: string,
  history: OrreryChatMessage[],
  allowedTools: ReadonlySet<OrreryToolName>
): Promise<ProviderTurnResult> {
  if (provider === 'anthropic') return callAnthropic(apiKey, model, system, history, allowedTools);
  if (provider === 'gemini') {
    try {
      return await callOpenAiCompatible('gemini', apiKey, model, system, history, allowedTools);
    } catch (err) {
      // Free-tier Gemini models are often briefly busy; the sibling alias rarely is.
      if (err instanceof OrreryProviderError && err.code === 'provider_busy') {
        return callOpenAiCompatible(
          'gemini',
          apiKey,
          geminiFallbackModel(model),
          system,
          history,
          allowedTools
        );
      }
      throw err;
    }
  }
  return callOpenAiCompatible(provider, apiKey, model, system, history, allowedTools);
}
