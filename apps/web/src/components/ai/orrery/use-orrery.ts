'use client';

import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateIssueCaches } from '@/lib/realtime/issue-cache';
import type {
  OrreryAccessInfo,
  OrreryPendingAction,
  OrreryToolCallSummary,
} from '@/lib/ai/orrery/orchestrator';
import type { OrreryPersonalSettings } from '@/lib/ai/orrery/engine';
import type { OrreryFreeUsage } from '@/lib/ai/orrery/usage';

export type {
  OrreryAccessInfo,
  OrreryPendingAction,
  OrreryToolCallSummary,
  OrreryPersonalSettings,
  OrreryFreeUsage,
};

/** A chat notice the UI renders from a server error code. */
export type OrreryNotice =
  | { kind: 'free_limit_reached'; freeUsage: OrreryFreeUsage }
  | { kind: 'no_key' }
  | { kind: 'budget_exhausted' }
  | { kind: 'rate_limited' }
  | { kind: 'provider_auth' }
  | { kind: 'provider_busy' }
  | { kind: 'provider_error' }
  | { kind: 'error' };

export interface OrreryTurn {
  id: string;
  /** Server message id, needed to confirm actions on assistant turns. */
  messageId: string | null;
  role: 'user' | 'assistant';
  content: string;
  toolCalls: OrreryToolCallSummary[];
}

export interface OrrerySettingsResponse {
  personal: OrreryPersonalSettings | null;
  access: OrreryAccessInfo | null;
}

interface ConversationListItem {
  id: string;
  title: string | null;
  updatedAt: string;
}

const settingsKey = (organizationId: string | null) =>
  ['orrery', 'settings', organizationId] as const;
const conversationsKey = (organizationId: string | null) =>
  ['orrery', 'conversations', organizationId] as const;

export function useOrrerySettings(organizationId: string | null) {
  return useQuery({
    queryKey: settingsKey(organizationId),
    enabled: Boolean(organizationId),
    queryFn: async (): Promise<OrrerySettingsResponse> => {
      const response = await fetch(
        `/api/ai/orrery/settings?organizationId=${encodeURIComponent(organizationId!)}`
      );
      if (!response.ok) throw new Error(`settings ${response.status}`);
      return (await response.json()) as OrrerySettingsResponse;
    },
    staleTime: 30_000,
  });
}

export function useOrreryConversations(organizationId: string | null) {
  return useQuery({
    queryKey: conversationsKey(organizationId),
    enabled: Boolean(organizationId),
    queryFn: async (): Promise<ConversationListItem[]> => {
      const response = await fetch(
        `/api/ai/orrery/conversations?organizationId=${encodeURIComponent(organizationId!)}`
      );
      if (!response.ok) throw new Error(`conversations ${response.status}`);
      const body = (await response.json()) as { conversations: ConversationListItem[] };
      return body.conversations;
    },
  });
}

function noticeFromError(
  status: number,
  body: { code?: string; freeUsage?: OrreryFreeUsage } | null
): OrreryNotice {
  switch (body?.code) {
    case 'free_limit_reached':
      return body.freeUsage
        ? { kind: 'free_limit_reached', freeUsage: body.freeUsage }
        : { kind: 'error' };
    case 'no_key':
      return { kind: 'no_key' };
    case 'budget_exhausted':
      return { kind: 'budget_exhausted' };
    case 'rate_limited':
      return { kind: 'rate_limited' };
    case 'provider_auth':
      return { kind: 'provider_auth' };
    case 'provider_busy':
      return { kind: 'provider_busy' };
    case 'provider_error':
    case 'network_error':
      return { kind: 'provider_error' };
    default:
      return status === 429 ? { kind: 'rate_limited' } : { kind: 'error' };
  }
}

let localId = 0;
const nextLocalId = () => `local-${Date.now()}-${(localId += 1)}`;

/** Chat state for one conversation, shared by the panel and the full page. */
export function useOrreryChat(organizationId: string | null) {
  const queryClient = useQueryClient();
  const [turns, setTurns] = useState<OrreryTurn[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [isLoadingConversation, setIsLoadingConversation] = useState(false);
  const [notice, setNotice] = useState<OrreryNotice | null>(null);
  const [pendingActionIds, setPendingActionIds] = useState<Set<string>>(new Set());

  const refreshSidebar = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: settingsKey(organizationId) });
    void queryClient.invalidateQueries({ queryKey: conversationsKey(organizationId) });
  }, [queryClient, organizationId]);

  const startNew = useCallback(() => {
    setTurns([]);
    setConversationId(null);
    setNotice(null);
  }, []);

  const openConversation = useCallback(
    async (id: string) => {
      if (!organizationId) return;
      setIsLoadingConversation(true);
      setNotice(null);
      try {
        const response = await fetch(
          `/api/ai/orrery/conversations/${encodeURIComponent(id)}?organizationId=${encodeURIComponent(organizationId)}`
        );
        if (!response.ok) throw new Error(`conversation ${response.status}`);
        const body = (await response.json()) as {
          messages: Array<{
            id: string;
            role: string;
            content: string;
            toolCalls: OrreryToolCallSummary[] | null;
          }>;
        };
        setConversationId(id);
        setTurns(
          body.messages
            .filter((m) => m.role === 'user' || m.role === 'assistant')
            .map((m) => ({
              id: m.id,
              messageId: m.id,
              role: m.role as 'user' | 'assistant',
              content: m.content,
              toolCalls: m.toolCalls ?? [],
            }))
        );
      } catch {
        setNotice({ kind: 'error' });
      } finally {
        setIsLoadingConversation(false);
      }
    },
    [organizationId]
  );

  const send = useCallback(
    async (text: string) => {
      const message = text.trim();
      if (!message || !organizationId || isSending) return false;
      setIsSending(true);
      setNotice(null);
      const userTurnId = nextLocalId();
      setTurns((prev) => [
        ...prev,
        { id: userTurnId, messageId: null, role: 'user', content: message, toolCalls: [] },
      ]);

      try {
        const response = await fetch('/api/ai/orrery/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message, organizationId, conversationId }),
        });
        const body = (await response.json().catch(() => null)) as {
          code?: string;
          freeUsage?: OrreryFreeUsage;
          conversationId?: string;
          messageId?: string;
          reply?: string;
          toolCalls?: OrreryToolCallSummary[];
        } | null;

        if (!response.ok || !body?.conversationId) {
          // Nothing was saved server-side, so take the message back out.
          setTurns((prev) => prev.filter((t) => t.id !== userTurnId));
          setNotice(noticeFromError(response.status, body));
          if (body?.code === 'free_limit_reached') refreshSidebar();
          return false;
        }

        setConversationId(body.conversationId);
        setTurns((prev) => [
          ...prev,
          {
            id: body.messageId ?? nextLocalId(),
            messageId: body.messageId ?? null,
            role: 'assistant',
            content: body.reply ?? '',
            toolCalls: body.toolCalls ?? [],
          },
        ]);
        refreshSidebar();
        return true;
      } catch {
        setTurns((prev) => prev.filter((t) => t.id !== userTurnId));
        setNotice({ kind: 'error' });
        return false;
      } finally {
        setIsSending(false);
      }
    },
    [organizationId, conversationId, isSending, refreshSidebar]
  );

  const decide = useCallback(
    async (messageId: string, actionId: string, decision: 'confirm' | 'cancel') => {
      if (!organizationId) return;
      setPendingActionIds((prev) => new Set(prev).add(actionId));
      try {
        const response = await fetch('/api/ai/orrery/actions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ organizationId, messageId, actionId, decision }),
        });
        const body = (await response.json().catch(() => null)) as {
          action?: OrreryPendingAction;
        } | null;
        const updated = body?.action;
        if (!updated) {
          setNotice({ kind: 'error' });
          return;
        }
        setTurns((prev) =>
          prev.map((turn) =>
            turn.messageId !== messageId
              ? turn
              : {
                  ...turn,
                  toolCalls: turn.toolCalls.map((call) =>
                    call.action?.id === actionId ? { ...call, action: updated } : call
                  ),
                }
          )
        );
        if (updated.status === 'confirmed') {
          // Other tabs and users get the change through realtime events;
          // this refreshes what this tab has cached.
          invalidateIssueCaches(queryClient);
        }
      } catch {
        setNotice({ kind: 'error' });
      } finally {
        setPendingActionIds((prev) => {
          const next = new Set(prev);
          next.delete(actionId);
          return next;
        });
      }
    },
    [organizationId, queryClient]
  );

  return {
    turns,
    conversationId,
    isSending,
    isLoadingConversation,
    notice,
    dismissNotice: () => setNotice(null),
    pendingActionIds,
    send,
    decide,
    startNew,
    openConversation,
  };
}

export async function saveOrrerySettings(input: {
  provider: string;
  model: string;
  apiKey?: string | null;
}): Promise<{ ok: true } | { ok: false; code: string | null }> {
  const response = await fetch('/api/ai/orrery/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (response.ok) return { ok: true };
  const body = (await response.json().catch(() => null)) as { code?: string } | null;
  return { ok: false, code: body?.code ?? null };
}

export async function removeOrreryKey(): Promise<boolean> {
  const response = await fetch('/api/ai/orrery/settings', { method: 'DELETE' });
  return response.ok;
}

export function invalidateOrrerySettings(
  queryClient: ReturnType<typeof useQueryClient>,
  organizationId: string | null
) {
  return queryClient.invalidateQueries({ queryKey: settingsKey(organizationId) });
}
