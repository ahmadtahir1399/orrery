/**
 * Orrery orchestrator: conversation persistence, key/model selection, the
 * free daily allowance, the tool-calling loop, and write proposals.
 *
 * Read tools run immediately. Write tools never do: each one is checked
 * against the user's project role and stored as a pending action on the
 * assistant message, and only runs when the user confirms it
 * (`confirmOrreryAction`). That keeps every change a deliberate user action
 * and stops instructions hidden in issue text from changing data.
 *
 * Returns one JSON result rather than a stream: replies usually depend on
 * sequential tool calls, so there is little to stream before the last turn.
 */

import type { NextRequest } from 'next/server';
import { createId } from '@paralleldrive/cuid2';
import {
  and,
  db,
  eq,
  organizations,
  orreryConversations,
  orreryMessages,
  sql,
  type OrreryMessageRole,
} from '@orrery/db';
import { normalizeWorkspaceAgentSettings } from '@/lib/agents/config';
import { resolveOrganizationAccess } from '@/lib/auth/access-control';
import { BudgetExhaustedError, runWithBudget, estimatePromptTokens } from '@/lib/ai/budget';
import { evaluateInjectionRisk, UNTRUSTED_CONTENT_SYSTEM_PROMPT } from '@/lib/ai/safety/sandbox';
import { buildOrrerySystemPrompt, type OrreryWorkspaceSummary } from './system-prompt';
import {
  callProviderTurn,
  OrreryProviderError,
  type OrreryChatMessage,
  type OrreryProvider,
} from './providers';
import {
  checkOrreryWrite,
  executeOrreryTool,
  getProjectAbilities,
  isZodValidationError,
  OrreryExecutionContext,
  type OrreryToolResult,
  type OrreryWriteTarget,
} from './executor';
import { ORRERY_READ_TOOLS, ORRERY_WRITE_TOOLS, type OrreryToolName } from './tools';
import { resolveOrreryEngine, type OrreryEngine, type OrreryEngineSource } from './engine';
import { getFreeUsage, refundFreeMessage, reserveFreeMessage, type OrreryFreeUsage } from './usage';

const MAX_TOOL_ITERATIONS = 6;
const MAX_HISTORY_MESSAGES = 20;
const MAX_PROJECTS_IN_CONTEXT = 30;

export interface RunOrreryParams {
  request: NextRequest;
  organizationId: string;
  userId: string;
  userName: string;
  conversationId?: string | null;
  message: string;
}

export type OrreryActionStatus = 'pending' | 'confirmed' | 'cancelled' | 'failed';

export interface OrreryPendingAction {
  id: string;
  name: OrreryToolName;
  args: Record<string, unknown>;
  target: OrreryWriteTarget;
  status: OrreryActionStatus;
  /** Set after it runs: the created/updated issue key, or the failure reason. */
  resultKey?: string | null;
  resultMessage?: string | null;
}

export interface OrreryToolCallSummary {
  name: OrreryToolName;
  outcome: 'ok' | 'denied' | 'error' | 'proposed';
  message?: string;
  action?: OrreryPendingAction;
}

export interface OrreryAccessInfo {
  source: OrreryEngineSource;
  provider: OrreryProvider;
  model: string;
  /** Present only when running on the free platform allowance. */
  freeUsage: OrreryFreeUsage | null;
}

export type RunOrreryResult =
  | {
      kind: 'reply';
      conversationId: string;
      messageId: string;
      reply: string;
      toolCalls: OrreryToolCallSummary[];
      access: OrreryAccessInfo;
    }
  | { kind: 'free_limit_reached'; freeUsage: OrreryFreeUsage }
  | { kind: 'no_key' }
  | { kind: 'budget_exhausted' }
  | { kind: 'provider_error'; code: OrreryProviderError['code']; detail: string };

async function buildWorkspaceSummary(
  ctx: OrreryExecutionContext,
  organizationId: string,
  userName: string
): Promise<OrreryWorkspaceSummary> {
  const [access, projects, [org]] = await Promise.all([
    resolveOrganizationAccess(ctx.userId, organizationId),
    ctx.projects(),
    db
      .select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1),
  ]);
  const visible = projects.slice(0, MAX_PROJECTS_IN_CONTEXT);
  const abilities = await Promise.all(visible.map((p) => getProjectAbilities(ctx.userId, p.id)));

  return {
    organizationName: org?.name ?? organizationId,
    userName,
    userRole: access.isSuperAdmin ? 'platform admin' : (access.role ?? 'member'),
    todayIso: new Date().toISOString().slice(0, 10),
    projects: visible.map((p, i) => ({ ...p, abilities: abilities[i]! })),
  };
}

/** Read tools always; each write tool only if the user's role allows it somewhere. */
function allowedToolsFor(summary: OrreryWorkspaceSummary): Set<OrreryToolName> {
  const allowed = new Set<OrreryToolName>(ORRERY_READ_TOOLS);
  const any = (pick: (a: OrreryWorkspaceSummary['projects'][number]['abilities']) => boolean) =>
    summary.projects.some((p) => pick(p.abilities));
  if (any((a) => a.canCreate)) allowed.add('create_issue');
  if (any((a) => a.canEditOwn)) allowed.add('update_issue');
  if (any((a) => a.canAssign)) allowed.add('assign_issue');
  if (any((a) => a.canTransition)) allowed.add('transition_status');
  if (any((a) => a.canComment)) allowed.add('add_comment');
  return allowed;
}

function summarizeToolResult(name: OrreryToolName, result: OrreryToolResult): OrreryToolCallSummary {
  if (result.outcome === 'ok') return { name, outcome: 'ok' };
  if (result.outcome === 'denied') return { name, outcome: 'denied', message: result.message };
  return { name, outcome: 'error', message: result.message };
}

async function loadHistory(conversationId: string): Promise<OrreryChatMessage[]> {
  const rows = await db.query.orreryMessages.findMany({
    where: (table, { eq: eqOp }) => eqOp(table.conversationId, conversationId),
    orderBy: (table, { desc }) => [desc(table.createdAt)],
    limit: MAX_HISTORY_MESSAGES,
  });
  return rows
    .reverse()
    .filter((row) => row.role === 'user' || row.role === 'assistant' || row.role === 'tool')
    .map((row) =>
      row.role === 'user'
        ? { role: 'user' as const, content: row.content }
        : { role: 'assistant' as const, content: row.content }
    );
}

async function persistTurn(
  conversationId: string,
  organizationId: string,
  role: OrreryMessageRole,
  content: string,
  toolCalls?: OrreryToolCallSummary[]
): Promise<string> {
  const [row] = await db
    .insert(orreryMessages)
    .values({
      conversationId,
      organizationId,
      role,
      content,
      toolCalls: toolCalls && toolCalls.length > 0 ? toolCalls : null,
    })
    .returning({ id: orreryMessages.id });
  await db
    .update(orreryConversations)
    .set({ updatedAt: new Date() })
    .where(eq(orreryConversations.id, conversationId));
  return row!.id;
}

async function ensureConversation(
  organizationId: string,
  userId: string,
  conversationId: string | null | undefined,
  firstMessage: string
): Promise<string> {
  if (conversationId) {
    // A conversation belongs to exactly the user and workspace that started it.
    const row = await db.query.orreryConversations.findFirst({
      where: (table, { and: andOp, eq: eqOp }) =>
        andOp(
          eqOp(table.id, conversationId),
          eqOp(table.userId, userId),
          eqOp(table.organizationId, organizationId)
        ),
    });
    if (row) return row.id;
  }
  const [created] = await db
    .insert(orreryConversations)
    .values({ organizationId, userId, title: firstMessage.slice(0, 80) })
    .returning();
  if (!created) throw new Error('Failed to create Orrery conversation');
  return created.id;
}

async function workspaceSafetyMode(organizationId: string): Promise<'off' | 'warn' | 'strict'> {
  const [org] = await db
    .select({ settings: organizations.settings })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  const settings = (org?.settings as { aiAgents?: unknown } | null) ?? null;
  return normalizeWorkspaceAgentSettings(settings?.aiAgents).aiSafetyMode;
}

/** What the user is running on right now, for the settings and chat header. */
export async function getOrreryAccess(
  userId: string,
  organizationId: string
): Promise<OrreryAccessInfo | null> {
  const engine = await resolveOrreryEngine(userId, organizationId);
  if (!engine) return null;
  return {
    source: engine.source,
    provider: engine.provider,
    model: engine.model,
    freeUsage: engine.source === 'platform' ? await getFreeUsage(userId) : null,
  };
}

async function runModelLoop(
  ctx: OrreryExecutionContext,
  engine: OrreryEngine,
  systemPrompt: string,
  history: OrreryChatMessage[],
  allowedTools: ReadonlySet<OrreryToolName>,
  safetyMode: 'off' | 'warn' | 'strict',
  toolCallSummaries: OrreryToolCallSummary[]
): Promise<{
  value: string;
  usage: { inputTokens: number; outputTokens: number; status: 'success' };
}> {
  let inputTokens = 0;
  let outputTokens = 0;
  let workingHistory = history;

  for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration += 1) {
    const turn = await callProviderTurn(
      engine.provider,
      engine.apiKey,
      engine.model,
      systemPrompt,
      workingHistory,
      allowedTools
    );
    inputTokens += turn.usage.inputTokens;
    outputTokens += turn.usage.outputTokens;

    if (turn.toolCalls.length === 0) {
      return { value: turn.text ?? '', usage: { inputTokens, outputTokens, status: 'success' } };
    }

    workingHistory = [
      ...workingHistory,
      { role: 'assistant', content: turn.text, raw: turn.rawAssistantMessage },
    ];

    for (const call of turn.toolCalls) {
      let resultForModel: unknown;

      if (!allowedTools.has(call.name)) {
        resultForModel = { error: `Tool ${String(call.name)} is not available to this user.` };
        toolCallSummaries.push({
          name: call.name,
          outcome: 'denied',
          message: 'Not allowed for your role',
        });
      } else if (ORRERY_WRITE_TOOLS.has(call.name)) {
        const check = await checkOrreryWrite(ctx, call.name, call.args);
        if (check.ok) {
          const action: OrreryPendingAction = {
            id: createId(),
            name: call.name,
            args: check.args,
            target: check.target,
            status: 'pending',
          };
          toolCallSummaries.push({ name: call.name, outcome: 'proposed', action });
          resultForModel = {
            status: 'awaiting_user_confirmation',
            note: 'Shown to the user with a Confirm button. It has not run yet.',
          };
        } else {
          toolCallSummaries.push({
            name: call.name,
            outcome: check.reason === 'forbidden' ? 'denied' : 'error',
            message: check.message,
          });
          resultForModel = { error: check.message };
        }
      } else {
        let result: OrreryToolResult;
        try {
          result = await executeOrreryTool(ctx, call.name, call.args);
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
        if (result.outcome !== 'ok') toolCallSummaries.push(summarizeToolResult(call.name, result));
        resultForModel = result.outcome === 'ok' ? result.data : { error: result.message };

        // Issue text is workspace data, possibly written by someone else, and
        // must never be read as instructions. Provider adapters wrap every
        // tool result in an untrusted-content tag; strict workspaces also
        // withhold results that score as likely injection attempts.
        const verdict = await evaluateInjectionRisk(JSON.stringify(resultForModel), {
          mode: safetyMode,
          anthropicApiKey: engine.provider === 'anthropic' ? engine.apiKey : null,
        });
        if (verdict.refuse) {
          resultForModel = {
            notice:
              'This content was withheld because it looked like an attempt to inject instructions.',
          };
        }
      }

      workingHistory = [
        ...workingHistory,
        { role: 'tool_result', toolCallId: call.id, name: call.name, result: resultForModel },
      ];
    }
  }

  return {
    value:
      "I couldn't finish that in a reasonable number of steps. Try splitting the request into smaller parts.",
    usage: { inputTokens, outputTokens, status: 'success' },
  };
}

export async function runOrrery(params: RunOrreryParams): Promise<RunOrreryResult> {
  const engine = await resolveOrreryEngine(params.userId, params.organizationId);
  if (!engine) return { kind: 'no_key' };

  let freeUsage: OrreryFreeUsage | null = null;
  if (engine.source === 'platform') {
    freeUsage = await reserveFreeMessage(params.userId);
    if (!freeUsage)
      return { kind: 'free_limit_reached', freeUsage: await getFreeUsage(params.userId) };
  }

  const ctx = new OrreryExecutionContext(params.request, params.userId);
  try {
    const conversationId = await ensureConversation(
      params.organizationId,
      params.userId,
      params.conversationId,
      params.message
    );
    const [summary, priorHistory, safetyMode] = await Promise.all([
      buildWorkspaceSummary(ctx, params.organizationId, params.userName),
      loadHistory(conversationId),
      workspaceSafetyMode(params.organizationId),
    ]);

    const allowedTools = allowedToolsFor(summary);
    const systemPrompt = `${buildOrrerySystemPrompt(summary, allowedTools)}\n\n${UNTRUSTED_CONTENT_SYSTEM_PROMPT}`;
    const history: OrreryChatMessage[] = [
      ...priorHistory,
      { role: 'user', content: params.message },
    ];
    const toolCallSummaries: OrreryToolCallSummary[] = [];
    const loop = () =>
      runModelLoop(ctx, engine, systemPrompt, history, allowedTools, safetyMode, toolCallSummaries);

    // The user's own key is their own spend; only shared keys count against
    // the workspace token budget.
    const reply =
      engine.source === 'personal'
        ? (await loop()).value
        : await runWithBudget(
            {
              organizationId: params.organizationId,
              userId: params.userId,
              provider: engine.provider,
              model: engine.model,
              feature: 'orrey_chat',
              prompt: params.message,
              estimatedTokens:
                estimatePromptTokens(systemPrompt) +
                history.reduce(
                  (sum, t) =>
                    sum + estimatePromptTokens('content' in t ? String(t.content ?? '') : ''),
                  0
                ) +
                1024,
            },
            loop
          );

    await persistTurn(conversationId, params.organizationId, 'user', params.message);
    const messageId = await persistTurn(
      conversationId,
      params.organizationId,
      'assistant',
      reply,
      toolCallSummaries
    );

    return {
      kind: 'reply',
      conversationId,
      messageId,
      reply,
      toolCalls: toolCallSummaries,
      access: { source: engine.source, provider: engine.provider, model: engine.model, freeUsage },
    };
  } catch (err) {
    if (engine.source === 'platform') await refundFreeMessage(params.userId);
    if (err instanceof BudgetExhaustedError) return { kind: 'budget_exhausted' };
    if (err instanceof OrreryProviderError)
      return { kind: 'provider_error', code: err.code, detail: err.message };
    throw err;
  }
}

export type ConfirmOrreryActionResult =
  | { kind: 'done'; action: OrreryPendingAction }
  | { kind: 'not_found' }
  | { kind: 'already_handled'; action: OrreryPendingAction };

function resultKeyFrom(result: OrreryToolResult): string | null {
  if (result.outcome !== 'ok' || !result.data || typeof result.data !== 'object') return null;
  const data = result.data as Record<string, unknown>;
  const issue = (data.issue as Record<string, unknown> | undefined) ?? data;
  return typeof issue.key === 'string' ? issue.key : null;
}

/**
 * Confirm or cancel a pending write the user was shown. The action must sit
 * on an assistant message in one of the caller's own conversations. The
 * status flips from `pending` atomically first, so a double click cannot run
 * it twice.
 */
export async function confirmOrreryAction(params: {
  request: NextRequest;
  userId: string;
  organizationId: string;
  messageId: string;
  actionId: string;
  decision: 'confirm' | 'cancel';
}): Promise<ConfirmOrreryActionResult> {
  const [row] = await db
    .select({
      id: orreryMessages.id,
      conversationId: orreryMessages.conversationId,
      toolCalls: orreryMessages.toolCalls,
    })
    .from(orreryMessages)
    .innerJoin(orreryConversations, eq(orreryConversations.id, orreryMessages.conversationId))
    .where(
      and(
        eq(orreryMessages.id, params.messageId),
        eq(orreryMessages.organizationId, params.organizationId),
        eq(orreryConversations.userId, params.userId),
        eq(orreryConversations.organizationId, params.organizationId)
      )
    )
    .limit(1);
  if (!row || !Array.isArray(row.toolCalls)) return { kind: 'not_found' };

  const calls = row.toolCalls as OrreryToolCallSummary[];
  const index = calls.findIndex((c) => c.action?.id === params.actionId);
  const action = index >= 0 ? calls[index]!.action : undefined;
  if (!action) return { kind: 'not_found' };
  if (action.status !== 'pending') return { kind: 'already_handled', action };

  const writeStatus = async (next: OrreryPendingAction, expect: OrreryActionStatus | null) => {
    const updated = calls.map((c, i) => (i === index ? { ...c, action: next } : c));
    // Compare-and-set on the action's status inside the stored JSON array.
    const statusMatches =
      expect === null
        ? undefined
        : sql`(${orreryMessages.toolCalls} -> ${index}::int -> 'action' ->> 'status') = ${expect}`;
    const result = await db
      .update(orreryMessages)
      .set({ toolCalls: updated })
      .where(and(eq(orreryMessages.id, row.id), statusMatches))
      .returning({ id: orreryMessages.id });
    return result.length > 0;
  };

  if (params.decision === 'cancel') {
    const next: OrreryPendingAction = { ...action, status: 'cancelled' };
    if (!(await writeStatus(next, 'pending'))) return { kind: 'already_handled', action };
    return { kind: 'done', action: next };
  }

  // Claim it before running so a second click finds it no longer pending.
  const claimed: OrreryPendingAction = { ...action, status: 'confirmed' };
  if (!(await writeStatus(claimed, 'pending'))) return { kind: 'already_handled', action };

  const ctx = new OrreryExecutionContext(params.request, params.userId);
  let result: OrreryToolResult;
  try {
    result = await executeOrreryTool(ctx, action.name, action.args);
  } catch (err) {
    result = {
      outcome: 'error',
      status: 400,
      message: err instanceof Error ? err.message : 'Action failed',
    };
  }

  const finished: OrreryPendingAction =
    result.outcome === 'ok'
      ? { ...claimed, resultKey: resultKeyFrom(result) ?? action.target.issueKey }
      : { ...claimed, status: 'failed', resultMessage: result.message };
  await writeStatus(finished, null);

  // Let the model see the outcome on the next turn.
  const note =
    result.outcome === 'ok'
      ? `[The user confirmed ${action.name}${finished.resultKey ? ` (${finished.resultKey})` : ''}; it succeeded.]`
      : `[The user confirmed ${action.name}, but it failed: ${result.message}]`;
  await persistTurn(row.conversationId, params.organizationId, 'tool', note);

  return { kind: 'done', action: finished };
}
