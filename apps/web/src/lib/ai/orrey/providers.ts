/**
 * Provider adapters for Orrey's tool-calling loop.
 *
 * Each adapter speaks exactly one round of "send messages + tool specs,
 * get back either final text or a list of tool calls to run" — the actual
 * multi-turn loop (run tool, feed result back, call again) lives in
 * `orchestrator.ts`, not here, so adding a provider never touches loop
 * logic.
 */

import { wrapUntrustedContent } from '@/lib/ai/safety/sandbox';
import { buildOrreyToolSpecs, type OrreyToolName } from './tools';

export type OrreyProvider = 'openai' | 'anthropic';

export interface ProviderToolCall {
  id: string;
  name: OrreyToolName;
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

export type OrreyChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; raw?: unknown }
  | { role: 'tool_result'; toolCallId: string; name: OrreyToolName; result: unknown };

export class OrreyProviderError extends Error {
  constructor(
    public code: string,
    message: string
  ) {
    super(message);
    this.name = 'OrreyProviderError';
  }
}

/**
 * fetch() only rejects on network-level failure (DNS, TLS, connection
 * refused, timeout) — it resolves normally for a non-2xx HTTP response, so
 * callers still check `response.ok` themselves. Without this wrapper a
 * transient network error surfaces as a raw TypeError the orchestrator's
 * `catch (err) { if (err instanceof OrreyProviderError) ... }` doesn't
 * recognize, which turns a flaky connection into an unhandled 500 instead
 * of the graceful "I hit an error talking to the AI provider" reply.
 */
async function fetchOrThrowProviderError(
  url: string,
  init: RequestInit,
  providerLabel: string
): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new OrreyProviderError('network_error', `Could not reach ${providerLabel}: ${message}`);
  }
}

async function callOpenAi(
  apiKey: string,
  model: string,
  system: string,
  history: OrreyChatMessage[]
): Promise<ProviderTurnResult> {
  const specs = buildOrreyToolSpecs();
  const tools = specs.map((spec) => ({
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
        content: wrapUntrustedContent(JSON.stringify(turn.result).slice(0, 8000)),
      });
    }
  }

  const response = await fetchOrThrowProviderError(
    'https://api.openai.com/v1/chat/completions',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages, tools, tool_choice: 'auto', temperature: 0.2 }),
    },
    'OpenAI'
  );

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new OrreyProviderError(
      'provider_error',
      `OpenAI returned ${response.status}: ${detail.slice(0, 200)}`
    );
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: Record<string, unknown> }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const message = payload.choices?.[0]?.message ?? {};
  const rawToolCalls =
    (message.tool_calls as
      | Array<{
          id: string;
          function?: { name?: string; arguments?: string };
        }>
      | undefined) ?? [];

  const toolCalls: ProviderToolCall[] = rawToolCalls.map((call) => ({
    id: call.id,
    name: call.function?.name as OrreyToolName,
    args: safeJsonParse(call.function?.arguments ?? '{}'),
  }));

  return {
    text: toolCalls.length === 0 ? ((message.content as string | null) ?? '') : null,
    toolCalls,
    rawAssistantMessage: message,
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
  history: OrreyChatMessage[]
): Promise<ProviderTurnResult> {
  const specs = buildOrreyToolSpecs();
  const tools = specs.map((spec) => ({
    name: spec.name,
    description: spec.description,
    input_schema: spec.parameters,
  }));

  const messages: Array<Record<string, unknown>> = [];
  for (const turn of history) {
    if (turn.role === 'user') messages.push({ role: 'user', content: turn.content });
    else if (turn.role === 'assistant') {
      messages.push({ role: 'assistant', content: turn.raw ?? turn.content ?? '' });
    } else if (turn.role === 'tool_result') {
      const last = messages[messages.length - 1];
      const block = {
        type: 'tool_result',
        tool_use_id: turn.toolCallId,
        content: wrapUntrustedContent(JSON.stringify(turn.result).slice(0, 8000)),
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
      body: JSON.stringify({ model, max_tokens: 1024, temperature: 0.2, system, messages, tools }),
    },
    'Anthropic'
  );

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new OrreyProviderError(
      'provider_error',
      `Anthropic returned ${response.status}: ${detail.slice(0, 200)}`
    );
  }

  const payload = (await response.json()) as {
    content?: Array<Record<string, unknown>>;
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  const blocks = payload.content ?? [];
  const toolUseBlocks = blocks.filter((b) => b.type === 'tool_use');
  const textBlocks = blocks.filter((b) => b.type === 'text');

  const toolCalls: ProviderToolCall[] = toolUseBlocks.map((block) => ({
    id: String(block.id),
    name: block.name as OrreyToolName,
    args: block.input,
  }));

  return {
    text:
      toolCalls.length === 0 ? textBlocks.map((b) => String(b.text ?? '')).join('\n') || '' : null,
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
  provider: OrreyProvider,
  apiKey: string,
  model: string,
  system: string,
  history: OrreyChatMessage[]
): Promise<ProviderTurnResult> {
  if (provider === 'openai') return callOpenAi(apiKey, model, system, history);
  return callAnthropic(apiKey, model, system, history);
}
