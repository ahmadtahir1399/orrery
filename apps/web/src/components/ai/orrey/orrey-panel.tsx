'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Bot, Loader2, Send, ShieldAlert, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Badge } from '@/components/ui/badge';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import { useOrganization } from '@/lib/hooks/use-organization';
import { cn } from '@/lib/utils';

type ToolCallOutcome = 'ok' | 'denied' | 'approval_required' | 'error';

interface ToolCallSummary {
  name: string;
  outcome: ToolCallOutcome;
  message?: string;
}

interface OrreyTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: ToolCallSummary[];
  isError?: boolean;
}

interface ChatResponse {
  conversationId: string;
  reply: string;
  toolCalls: ToolCallSummary[];
  provider: string;
}

function outcomeBadgeVariant(outcome: ToolCallOutcome): 'default' | 'secondary' | 'destructive' {
  if (outcome === 'ok') return 'secondary';
  if (outcome === 'approval_required') return 'default';
  return 'destructive';
}

export function OrreyPanel({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations('orrey');
  const organizationId = useOrganization((s) => s.currentOrganizationId);
  const [turns, setTurns] = useState<OrreyTurn[]>([]);
  const [draft, setDraft] = useState('');
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [quotaNotice, setQuotaNotice] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [turns]);

  const send = useCallback(async () => {
    const message = draft.trim();
    if (!message || !organizationId || isSending) return;

    const userTurn: OrreyTurn = { id: `${Date.now()}-user`, role: 'user', content: message };
    setTurns((prev) => [...prev, userTurn]);
    setDraft('');
    setIsSending(true);
    setQuotaNotice(null);

    try {
      const response = await fetch('/api/ai/orrey/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, organizationId, conversationId }),
      });

      if (response.status === 429) {
        const body = await response.json().catch(() => null);
        const code = body?.code as string | undefined;
        if (code === 'budget_exhausted') {
          setQuotaNotice(body?.error ?? t('budgetExhausted'));
        } else {
          setQuotaNotice(t('rateLimited'));
        }
        setTurns((prev) => [
          ...prev,
          { id: `${Date.now()}-err`, role: 'assistant', content: body?.error ?? t('errorGeneric'), isError: true },
        ]);
        return;
      }

      if (!response.ok) {
        const body = await response.json().catch(() => null);
        setTurns((prev) => [
          ...prev,
          { id: `${Date.now()}-err`, role: 'assistant', content: body?.error ?? t('errorGeneric'), isError: true },
        ]);
        return;
      }

      const data = (await response.json()) as ChatResponse;
      setConversationId(data.conversationId);
      setTurns((prev) => [
        ...prev,
        {
          id: `${Date.now()}-assistant`,
          role: 'assistant',
          content: data.reply,
          toolCalls: data.toolCalls,
        },
      ]);
    } catch {
      setTurns((prev) => [
        ...prev,
        { id: `${Date.now()}-err`, role: 'assistant', content: t('errorGeneric'), isError: true },
      ]);
    } finally {
      setIsSending(false);
    }
  }, [draft, organizationId, conversationId, isSending, t]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-[400px] max-w-full flex-col gap-0 p-0 sm:w-[420px]">
        <SheetHeader className="border-b px-4 py-3 text-left">
          <SheetTitle className="flex items-center gap-2 text-base">
            <Bot className="h-4 w-4" aria-hidden />
            {t('title')}
          </SheetTitle>
          <SheetDescription>{t('subtitle')}</SheetDescription>
        </SheetHeader>

        <ScrollArea className="flex-1 px-4 py-3" ref={scrollRef as never}>
          {turns.length === 0 ? (
            <div className="text-muted-foreground flex flex-col items-center gap-2 py-10 text-center text-sm">
              <Sparkles className="h-5 w-5" aria-hidden />
              <p>{t('emptyState')}</p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {turns.map((turn) => (
                <div
                  key={turn.id}
                  className={cn(
                    'max-w-[90%] rounded-md px-3 py-2 text-sm',
                    turn.role === 'user'
                      ? 'bg-primary text-primary-foreground ml-auto'
                      : turn.isError
                        ? 'bg-destructive/10 text-destructive border-destructive/30 border'
                        : 'bg-muted text-foreground'
                  )}
                >
                  <p className="whitespace-pre-wrap">{turn.content}</p>
                  {turn.toolCalls && turn.toolCalls.length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {turn.toolCalls.map((call, idx) => (
                        <Badge key={`${turn.id}-${idx}`} variant={outcomeBadgeVariant(call.outcome)} className="text-[10px]">
                          {call.outcome === 'denied' || call.outcome === 'approval_required' ? (
                            <ShieldAlert className="mr-1 h-3 w-3" aria-hidden />
                          ) : null}
                          {call.name}
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                </div>
              ))}
              {isSending ? (
                <div className="bg-muted text-muted-foreground flex items-center gap-2 rounded-md px-3 py-2 text-sm">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  {t('thinking')}
                </div>
              ) : null}
            </div>
          )}
        </ScrollArea>

        {quotaNotice ? (
          <div className="border-t bg-amber-50 px-4 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            {quotaNotice}
          </div>
        ) : null}

        <div className="flex items-end gap-2 border-t p-3">
          <Textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t('placeholder')}
            rows={2}
            disabled={isSending || !organizationId}
            className="min-h-[40px] flex-1 resize-none text-sm"
          />
          <Button
            size="icon"
            onClick={() => void send()}
            disabled={isSending || !draft.trim() || !organizationId}
            aria-label={t('send')}
          >
            {isSending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
