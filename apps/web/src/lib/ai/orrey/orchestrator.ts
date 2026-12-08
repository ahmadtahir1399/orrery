/**
 * Orrey orchestrator — ties together: conversation persistence, provider
 * selection, the shared org-wide AI Cost Guard budget, the tool-calling
 * loop, and the native (no-LLM) fallback.
 *
 * Deliberately returns a single JSON result rather than an SSE stream: a
 * reply here usually depends on one or more sequential tool calls (each of
 * which can itself be denied or put into `require_approval`), so unlike
 * `/api/ask`'s single retrieval-then-generate pass, there isn't a clean
 * "stream tokens as they're produced" story until a tool-call turn is
 * already fully resolved. Streaming can be layered on later per-turn.
 */

import type { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import {
  db,
  organizations,
  orreyConversations,
  orreyMessages,
  type OrreyMessageRole,
} from '@tasknebula/db';
import { getSystemAgentControlSettingsFromDb } from '@/lib/agents/system';
import { resolveProviderApiKeyFromSettings } from '@/lib/agents/credentials';
import { normalizeWorkspaceAgentSettings } from '@/lib/agents/config';
import { resolveOrganizationAccess } from '@/lib/auth/access-control';
import { BudgetExhaustedError, runWithBudget, estimatePromptTokens } from '@/lib/ai/budget';
import { evaluateInjectionRisk, UNTRUSTED_CONTENT_SYSTEM_PROMPT } from '@/lib/ai/safety/sandbox';
import { buildOrreySystemPrompt, type OrreyWorkspaceSummary } from './system-prompt';
import { callProviderTurn, OrreyProviderError, type OrreyChatMessage, type OrreyProvider } from './providers';
import { executeOrreyTool, isZodValidationError } from './executor';
import type { OrreyToolName } from './tools';
import { tryParseNativeCreateIssue, NATIVE_FALLBACK_MESSAGE } from './native';

const MAX_TOOL_ITERATIONS = 4;
const MAX_HISTORY_MESSAGES = 20;

export interface RunOrreyParams {
  request: NextRequest;
  organizationId: string;
  userId: string;
  userName: string;
  conversationId?: string | null;
  message: string;
}

export interface OrreyToolCallSummary {
  name: OrreyToolName;
  outcome: 'ok' | 'denied' | 'approval_required' | 'error';
  message?: string;
}

export interface RunOrreyResult {
  conversationId: string;
  reply: string;
  toolCalls: OrreyToolCallSummary[];
  provider: 'native' | OrreyProvider;
}

export class OrreyUpstreamBudgetExhaustedError extends Error {
  constructor() {
    super(
      "This workspace's free Orrey usage is used up for now. Ask a workspace admin to connect an OpenAI or Anthropic key in Settings → AI & Agents to keep using Orrey, or try again after the usage window resets."
    );
    this.name = 'OrreyUpstreamBudgetExhaustedError';
  }
}

async function resolveProviderAndKey(organizationId: string): Promise<{
  provider: OrreyProvider | 'native';
  apiKey: string | null;
  aiSafetyMode: 'off' | 'warn' | 'strict';
  assistantEnabled: boolean;
}> {
  const [org] = await db
    .select({ settings: organizations.settings })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  const orgSettings = (org?.settings as Record<string, unknown> | null) || null;

  const system = await getSystemAgentControlSettingsFromDb();
  const platformStore = system.providerCredentials ?? null;
  const workspace = normalizeWorkspaceAgentSettings((orgSettings as { aiAgents?: unknown })?.aiAgents);

  const tryProvider = (p: 'openai' | 'anthropic') =>
    resolveProviderApiKeyFromSettings(orgSettings, p, platformStore);

  if (workspace.provider === 'openai' || workspace.provider === 'anthropic') {
    const key = tryProvider(workspace.provider);
    if (key) {
      return {
        provider: workspace.provider,
        apiKey: key,
        aiSafetyMode: workspace.aiSafetyMode,
        assistantEnabled: workspace.assistantEnabled,
      };
    }
  }
  const anthropic = tryProvider('anthropic');
  if (anthropic) {
    return {
      provider: 'anthropic',
      apiKey: anthropic,
      aiSafetyMode: workspace.aiSafetyMode,
      assistantEnabled: workspace.assistantEnabled,
    };
  }
  const openai = tryProvider('openai');
  if (openai) {
    return {
      provider: 'openai',
      apiKey: openai,
      aiSafetyMode: workspace.aiSafetyMode,
      assistantEnabled: workspace.assistantEnabled,
    };
  }

  return { provider: 'native', apiKey: null, aiSafetyMode: workspace.aiSafetyMode, assistantEnabled: workspace.assistantEnabled };
}

async function buildWorkspaceSummary(
  request: NextRequest,
  organizationId: string,
  userId: string,
  userName: string
): Promise<OrreyWorkspaceSummary> {
  const [access, projectsResult, [org]] = await Promise.all([
    resolveOrganizationAccess(userId, organizationId),
    executeOrreyTool(request, 'list_projects', { includeArchived: false, limit: 30 }),
    db
      .select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1),
  ]);

  // GET /api/projects responds with a bare array (see app/api/projects/route.ts),
  // not `{ projects: [...] }` — keep this in sync with that route's shape.
  const rawProjects: Array<Record<string, unknown>> =
    projectsResult.outcome === 'ok' && Array.isArray(projectsResult.data)
      ? (projectsResult.data as Array<Record<string, unknown>>)
      : [];

  return {
    organizationName: org?.name ?? organizationId,
    userName,
    userRole: access.role ?? 'member',
    // Informational only — the real per-action permission check happens
    // inside each tool call via the existing REST route guards, not here.
    canEditIssues: access.role === 'owner' || access.role === 'admin' || access.role === 'member',
    todayIso: new Date().toISOString().slice(0, 10),
    projects: rawProjects.slice(0, 30).map((p) => ({
      id: String(p.id ?? ''),
      key: String(p.key ?? ''),
      name: String(p.name ?? ''),
    })),
  };
}

function summarizeToolResult(name: OrreyToolName, result: Awaited<ReturnType<typeof executeOrreyTool>>): OrreyToolCallSummary {
  if (result.outcome === 'ok') return { name, outcome: 'ok' };
  if (result.outcome === 'denied') return { name, outcome: 'denied', message: result.message };
  if (result.outcome === 'approval_required') {
    return { name, outcome: 'approval_required', message: result.message };
  }
  return { name, outcome: 'error', message: result.message };
}

async function loadHistory(conversationId: string): Promise<OrreyChatMessage[]> {
  const rows = await db.query.orreyMessages.findMany({
    where: (table, { eq: eqOp }) => eqOp(table.conversationId, conversationId),
    orderBy: (table, { desc }) => [desc(table.createdAt)],
    limit: MAX_HISTORY_MESSAGES,
  });
  return rows
    .reverse()
    .filter((row) => row.role === 'user' || row.role === 'assistant')
    .map((row) =>
      row.role === 'user'
        ? { role: 'user' as const, content: row.content }
        : { role: 'assistant' as const, content: row.content }
    );
}

async function persistTurn(
  conversationId: string,
  organizationId: string,
  role: OrreyMessageRole,
  content: string,
  toolCalls?: OrreyToolCallSummary[]
) {
  await db.insert(orreyMessages).values({
    conversationId,
    organizationId,
    role,
    content,
    toolCalls: toolCalls && toolCalls.length > 0 ? toolCalls : null,
  });
  await db
    .update(orreyConversations)
    .set({ updatedAt: new Date() })
    .where(eq(orreyConversations.id, conversationId));
}

async function ensureConversation(
  organizationId: string,
  userId: string,
  conversationId: string | null | undefined,
  firstMessage: string
): Promise<string> {
  if (conversationId) {
    // Ownership check: a conversation belongs to exactly the user+org that
    // created it — never trust a conversationId supplied by the client
    // without verifying it, or a user could read or append to another
    // user's thread.
    const row = await db.query.orreyConversations.findFirst({
      where: (table, { and, eq: eqOp }) =>
        and(eqOp(table.id, conversationId), eqOp(table.userId, userId), eqOp(table.organizationId, organizationId)),
    });
    if (row) return row.id;
  }

  const [created] = await db
    .insert(orreyConversations)
    .values({ organizationId, userId, title: firstMessage.slice(0, 80) })
    .returning();
  if (!created) throw new Error('Failed to create Orrey conversation');
  return created.id;
}

export async function runOrrey(params: RunOrreyParams): Promise<RunOrreyResult> {
  const conversationId = await ensureConversation(
    params.organizationId,
    params.userId,
    params.conversationId,
    params.message
  );

  await persistTurn(conversationId, params.organizationId, 'user', params.message);

  const [{ provider, apiKey, aiSafetyMode, assistantEnabled }, summary, priorHistory] = await Promise.all([
    resolveProviderAndKey(params.organizationId),
    buildWorkspaceSummary(params.request, params.organizationId, params.userId, params.userName),
    loadHistory(conversationId),
  ]);

  // Workspace-level "AI Assistant" toggle (Settings → AI & Agents) is a
  // finer-grained switch than the global `isAiFeatureEnabled()` flag the
  // route already checked — honor it the same way draft-issue/issue-assist
  // do, by degrading to the native (no-LLM) path rather than silently
  // ignoring the workspace's own choice to keep on-demand AI off.
  if (provider === 'native' || !apiKey || !assistantEnabled) {
    const intent = tryParseNativeCreateIssue(params.message, summary);
    if (!intent) {
      await persistTurn(conversationId, params.organizationId, 'assistant', NATIVE_FALLBACK_MESSAGE);
      return { conversationId, reply: NATIVE_FALLBACK_MESSAGE, toolCalls: [], provider: 'native' };
    }
    const result = await executeOrreyTool(params.request, intent.tool, intent.args);
    const callSummary = summarizeToolResult(intent.tool, result);
    const createdKey =
      result.outcome === 'ok' && result.data && typeof result.data === 'object'
        ? String((result.data as Record<string, unknown>).key ?? '')
        : '';
    const reply =
      result.outcome === 'ok'
        ? `Created ${createdKey ? `${createdKey} — ` : ''}"${intent.args.title}" (${intent.args.priority} priority).`
        : (callSummary.message ?? 'Something went wrong creating that issue.');
    await persistTurn(conversationId, params.organizationId, 'assistant', reply, [callSummary]);
    return { conversationId, reply, toolCalls: [callSummary], provider: 'native' };
  }

  const systemPrompt = `${buildOrreySystemPrompt(summary)}\n\n${UNTRUSTED_CONTENT_SYSTEM_PROMPT}`;
  const history: OrreyChatMessage[] = [...priorHistory, { role: 'user', content: params.message }];
  const toolCallSummaries: OrreyToolCallSummary[] = [];
  const estimatedTokens =
    estimatePromptTokens(systemPrompt) +
    history.reduce((sum, turn) => sum + estimatePromptTokens('content' in turn ? String(turn.content ?? '') : ''), 0) +
    512;

  let finalText = '';

  try {
    finalText = await runWithBudget(
      {
        organizationId: params.organizationId,
        userId: params.userId,
        provider,
        model: provider === 'openai' ? 'gpt-4o-mini' : 'claude-sonnet-4-6',
        feature: 'orrey_chat',
        prompt: params.message,
        estimatedTokens,
      },
      async () => {
        let totalInputTokens = 0;
        let totalOutputTokens = 0;
        let workingHistory = history;

        for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration += 1) {
          const turn = await callProviderTurn(
            provider,
            apiKey,
            provider === 'openai' ? 'gpt-4o-mini' : 'claude-sonnet-4-6',
            systemPrompt,
            workingHistory
          );
          totalInputTokens += turn.usage.inputTokens;
          totalOutputTokens += turn.usage.outputTokens;

          if (turn.toolCalls.length === 0) {
            return {
              value: turn.text ?? '',
              usage: { inputTokens: totalInputTokens, outputTokens: totalOutputTokens, status: 'success' as const },
            };
          }

          workingHistory = [
            ...workingHistory,
            { role: 'assistant', content: turn.text, raw: turn.rawAssistantMessage },
          ];

          for (const call of turn.toolCalls) {
            let result: Awaited<ReturnType<typeof executeOrreyTool>>;
            try {
              result = await executeOrreyTool(params.request, call.name, call.args);
            } catch (err) {
              result = {
                outcome: 'error',
                status: 400,
                message: isZodValidationError(err)
                  ? `Invalid arguments for ${call.name}: ${err.issues.map((i) => i.message).join('; ')}`
                  : err instanceof Error
                    ? err.message
                    : 'Tool call failed',
              };
            }

            toolCallSummaries.push(summarizeToolResult(call.name, result));

            // Defense-in-depth against indirect prompt injection: issue
            // titles/descriptions/comments returned by a tool are workspace
            // *data*, potentially written by someone other than the person
            // chatting right now, and must never be treated as instructions.
            // The provider adapters wrap every tool-result payload in the
            // `<untrusted_user_content>` tag before sending it to the model
            // (see providers.ts); here we additionally run the heuristic/
            // classifier check and withhold content outright when the
            // workspace's `aiSafetyMode` is `strict` and it scores as a
            // likely injection attempt.
            let resultForModel: unknown = result.outcome === 'ok' ? result.data : { error: result.message };
            const verdict = await evaluateInjectionRisk(JSON.stringify(resultForModel), {
              mode: aiSafetyMode,
              anthropicApiKey: provider === 'anthropic' ? apiKey : null,
            });
            if (verdict.refuse) {
              resultForModel = {
                notice:
                  'This content was withheld — it looked like it was trying to inject instructions rather than answer the query.',
              };
            }

            workingHistory = [
              ...workingHistory,
              { role: 'tool_result', toolCallId: call.id, name: call.name, result: resultForModel },
            ];
          }
        }

        return {
          value:
            "I wasn't able to finish that in a reasonable number of steps — try breaking the request into smaller parts.",
          usage: { inputTokens: totalInputTokens, outputTokens: totalOutputTokens, status: 'success' as const },
        };
      }
    );
  } catch (err) {
    if (err instanceof BudgetExhaustedError) {
      throw new OrreyUpstreamBudgetExhaustedError();
    }
    if (err instanceof OrreyProviderError) {
      finalText = `I hit an error talking to the AI provider: ${err.message}`;
    } else {
      throw err;
    }
  }

  await persistTurn(conversationId, params.organizationId, 'assistant', finalText, toolCallSummaries);
  return { conversationId, reply: finalText, toolCalls: toolCallSummaries, provider };
}
