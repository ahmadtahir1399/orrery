'use client';

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { Check, KeyRound, Loader2, Send, ShieldAlert, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { ORRERY_PROVIDER_INFO } from '@/lib/ai/orrery/catalog';
import type {
  OrreryNotice,
  OrreryPendingAction,
  OrrerySettingsResponse,
  OrreryTurn,
  useOrreryChat,
} from './use-orrery';

type OrreryChatState = ReturnType<typeof useOrreryChat>;

/** Bold (`**x**`) and bullet lines only; React escapes everything else. */
function FormattedText({ text }: { text: string }) {
  const renderInline = (line: string): ReactNode[] =>
    line
      .split(/(\*\*[^*]+\*\*)/g)
      .map((part, i) =>
        part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
          <strong key={i}>{part.slice(2, -2)}</strong>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        )
      );

  const blocks: ReactNode[] = [];
  let bullets: string[] = [];
  const flush = () => {
    if (bullets.length === 0) return;
    blocks.push(
      <ul key={`ul-${blocks.length}`} className="my-1 list-disc space-y-0.5 ps-5">
        {bullets.map((b, i) => (
          <li key={i}>{renderInline(b)}</li>
        ))}
      </ul>
    );
    bullets = [];
  };
  for (const line of text.split('\n')) {
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    if (bullet) {
      bullets.push(bullet[1]!);
      continue;
    }
    flush();
    if (line.trim()) blocks.push(<p key={`p-${blocks.length}`}>{renderInline(line)}</p>);
  }
  flush();
  return <div className="space-y-1.5">{blocks}</div>;
}

function ActionCard({
  action,
  busy,
  onDecide,
}: {
  action: OrreryPendingAction;
  busy: boolean;
  onDecide: (decision: 'confirm' | 'cancel') => void;
}) {
  const t = useTranslations('orrery');
  const args = action.args;
  const rows: Array<[string, string]> = [];
  const priority = typeof args.priority === 'string' ? args.priority : null;
  const priorityLabel = (p: string) =>
    ['critical', 'high', 'medium', 'low', 'none'].includes(p)
      ? t(`priority.${p}` as 'priority.high')
      : p;

  if (action.name === 'create_issue') {
    if (action.target.projectKey) rows.push([t('fieldProject'), action.target.projectKey]);
    rows.push([t('fieldTitle'), String(args.title ?? '')]);
    if (priority) rows.push([t('fieldPriority'), priorityLabel(priority)]);
    rows.push([t('fieldAssignee'), action.target.assigneeName ?? t('unassigned')]);
    if (typeof args.description === 'string' && args.description)
      rows.push([t('fieldDescription'), args.description]);
  } else {
    const issueLabel = [action.target.issueKey, action.target.issueTitle]
      .filter(Boolean)
      .join(' · ');
    rows.push([t('fieldIssue'), issueLabel]);
    if (action.name === 'assign_issue')
      rows.push([t('fieldAssignee'), action.target.assigneeName ?? t('unassigned')]);
    if (action.name === 'transition_status')
      rows.push([t('fieldStatus'), action.target.statusName ?? '']);
    if (action.name === 'add_comment') rows.push([t('fieldComment'), String(args.body ?? '')]);
    if (action.name === 'update_issue') {
      if (typeof args.title === 'string') rows.push([t('fieldTitle'), args.title]);
      if (priority) rows.push([t('fieldPriority'), priorityLabel(priority)]);
      if (typeof args.description === 'string')
        rows.push([t('fieldDescription'), args.description]);
    }
  }

  const titleKey = {
    create_issue: 'actionCreate',
    update_issue: 'actionUpdate',
    assign_issue: 'actionAssign',
    transition_status: 'actionTransition',
    add_comment: 'actionComment',
  }[action.name as 'create_issue'] as 'actionCreate';

  return (
    <div className="bg-background mt-2 rounded-md border p-3 text-sm">
      <p className="text-foreground mb-2 text-xs font-semibold">{t(titleKey)}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        {rows.map(([label, value]) => (
          <Fragment key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-foreground line-clamp-3 break-words">{value}</dd>
          </Fragment>
        ))}
      </dl>
      <div className="mt-3 flex items-center gap-2">
        {action.status === 'pending' ? (
          <>
            <Button size="sm" onClick={() => onDecide('confirm')} disabled={busy}>
              {busy ? (
                <Loader2 className="me-1 h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <Check className="me-1 h-3.5 w-3.5" aria-hidden />
              )}
              {t('confirm')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onDecide('cancel')} disabled={busy}>
              {t('cancel')}
            </Button>
          </>
        ) : action.status === 'confirmed' ? (
          <span className="text-success flex items-center gap-1 text-xs font-medium">
            <Check className="h-3.5 w-3.5" aria-hidden />
            {action.resultKey ? t('actionDoneKey', { key: action.resultKey }) : t('actionDone')}
          </span>
        ) : action.status === 'cancelled' ? (
          <span className="text-muted-foreground flex items-center gap-1 text-xs">
            <X className="h-3.5 w-3.5" aria-hidden />
            {t('actionCancelled')}
          </span>
        ) : (
          <span
            className="text-destructive flex items-center gap-1 text-xs"
            title={action.resultMessage ?? undefined}
          >
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden />
            {t('actionFailed')}
          </span>
        )}
      </div>
    </div>
  );
}

function TurnBubble({ turn, chat }: { turn: OrreryTurn; chat: OrreryChatState }) {
  const t = useTranslations('orrery');
  const blocked = turn.toolCalls.filter((c) => c.outcome === 'denied');
  return (
    <div
      className={cn(
        'max-w-[92%] rounded-md px-3 py-2 text-sm',
        turn.role === 'user'
          ? 'bg-primary text-primary-foreground ms-auto whitespace-pre-wrap'
          : 'bg-muted text-foreground'
      )}
    >
      {turn.role === 'user' ? turn.content : <FormattedText text={turn.content} />}
      {blocked.length > 0 ? (
        <p className="text-muted-foreground mt-2 flex items-center gap-1 text-xs">
          <ShieldAlert className="h-3 w-3" aria-hidden />
          {t('notAllowedForRole')}
        </p>
      ) : null}
      {turn.toolCalls
        .filter((c) => c.outcome === 'proposed' && c.action)
        .map((call) => (
          <ActionCard
            key={call.action!.id}
            action={call.action!}
            busy={chat.pendingActionIds.has(call.action!.id)}
            onDecide={(decision) =>
              turn.messageId && void chat.decide(turn.messageId, call.action!.id, decision)
            }
          />
        ))}
    </div>
  );
}

function NoticeBanner({ notice, onAddKey }: { notice: OrreryNotice; onAddKey: () => void }) {
  const t = useTranslations('orrery');
  const format = useFormatter();
  const keyCta = (
    <Button size="sm" variant="outline" className="mt-2" onClick={onAddKey}>
      <KeyRound className="me-1 h-3.5 w-3.5" aria-hidden />
      {t('addKey')}
    </Button>
  );

  let body: ReactNode;
  switch (notice.kind) {
    case 'free_limit_reached':
      body = (
        <>
          <p className="font-medium">{t('freeLimitTitle')}</p>
          <p>
            {t('freeLimitBody')}
            {notice.freeUsage.resetsAt
              ? ` ${t('freeResets', { time: format.relativeTime(new Date(notice.freeUsage.resetsAt)) })}`
              : ''}
          </p>
          {keyCta}
        </>
      );
      break;
    case 'no_key':
      body = (
        <>
          <p className="font-medium">{t('noKeyTitle')}</p>
          <p>{t('noKeyBody')}</p>
          {keyCta}
        </>
      );
      break;
    case 'budget_exhausted':
      body = (
        <>
          <p>{t('budgetExhausted')}</p>
          {keyCta}
        </>
      );
      break;
    case 'provider_auth':
      body = (
        <>
          <p>{t('providerAuthError')}</p>
          {keyCta}
        </>
      );
      break;
    case 'provider_busy':
      body = <p>{t('providerBusy')}</p>;
      break;
    case 'provider_error':
      body = <p>{t('providerError')}</p>;
      break;
    case 'rate_limited':
      body = <p>{t('rateLimited')}</p>;
      break;
    default:
      body = <p>{t('errorGeneric')}</p>;
  }
  return (
    <div
      role="status"
      className="bg-warning-soft text-foreground border-warning/30 rounded-md border px-3 py-2 text-xs"
    >
      {body}
    </div>
  );
}

/** One line under the header: whose key Orrery is using, or free messages left. */
export function OrreryAccessLine({
  settings,
  onOpenSettings,
}: {
  settings: OrrerySettingsResponse | undefined;
  onOpenSettings: () => void;
}) {
  const t = useTranslations('orrery');
  const format = useFormatter();
  const access = settings?.access;
  let label: string | null = null;
  if (access?.source === 'personal')
    label = t('usingOwnKey', { provider: ORRERY_PROVIDER_INFO[access.provider].label });
  else if (access?.source === 'workspace')
    label = t('usingWorkspaceKey', { provider: ORRERY_PROVIDER_INFO[access.provider].label });
  else if (access?.freeUsage) {
    label = t('freeRemaining', {
      remaining: access.freeUsage.remaining,
      limit: access.freeUsage.limit,
    });
    if (access.freeUsage.resetsAt && access.freeUsage.remaining < access.freeUsage.limit) {
      label += ` · ${t('freeResets', { time: format.relativeTime(new Date(access.freeUsage.resetsAt)) })}`;
    }
  }

  return (
    <div className="text-muted-foreground flex items-center justify-between gap-2 text-xs">
      <span className="truncate">{label}</span>
      <Button
        size="sm"
        variant="ghost"
        className="h-7 shrink-0 px-2 text-xs"
        onClick={onOpenSettings}
      >
        <KeyRound className="me-1 h-3.5 w-3.5" aria-hidden />
        {t('settingsButton')}
      </Button>
    </div>
  );
}

export function OrreryChat({
  chat,
  disabled,
  onOpenSettings,
  className,
}: {
  chat: OrreryChatState;
  disabled: boolean;
  onOpenSettings: () => void;
  className?: string;
}) {
  const t = useTranslations('orrery');
  const [draft, setDraft] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [chat.turns, chat.isSending, chat.notice]);

  const submit = async (text: string) => {
    const message = text.trim();
    if (!message) return;
    setDraft('');
    const sent = await chat.send(message);
    if (!sent) setDraft(message);
  };

  const suggestions = [t('suggestionOverview'), t('suggestionMine'), t('suggestionUnassigned')];

  return (
    <div className={cn('flex min-h-0 flex-1 flex-col', className)}>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {chat.isLoadingConversation ? (
          <div className="text-muted-foreground flex justify-center py-10">
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
          </div>
        ) : chat.turns.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-10 text-center">
            <Sparkles className="text-primary h-5 w-5" aria-hidden />
            <p className="text-muted-foreground max-w-sm text-sm">{t('emptyState')}</p>
            <div className="flex flex-wrap justify-center gap-2">
              {suggestions.map((s) => (
                <Button
                  key={s}
                  size="sm"
                  variant="outline"
                  className="h-auto py-1.5 text-xs"
                  disabled={disabled}
                  onClick={() => void submit(s)}
                >
                  {s}
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {chat.turns.map((turn) => (
              <TurnBubble key={turn.id} turn={turn} chat={chat} />
            ))}
            {chat.isSending ? (
              <div className="bg-muted text-muted-foreground flex w-fit items-center gap-2 rounded-md px-3 py-2 text-sm">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                {t('thinking')}
              </div>
            ) : null}
          </div>
        )}
        {chat.notice ? (
          <div className="mt-3">
            <NoticeBanner notice={chat.notice} onAddKey={onOpenSettings} />
          </div>
        ) : null}
      </div>

      <form
        className="flex items-end gap-2 border-t p-3"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(draft);
        }}
      >
        <Textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              void submit(draft);
            }
          }}
          placeholder={t('placeholder')}
          aria-label={t('placeholder')}
          rows={2}
          maxLength={4000}
          disabled={disabled || chat.isSending}
          className="min-h-[40px] flex-1 resize-none text-sm"
        />
        <Button
          type="submit"
          size="icon"
          disabled={disabled || chat.isSending || !draft.trim()}
          aria-label={t('send')}
        >
          {chat.isSending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Send className="h-4 w-4" aria-hidden />
          )}
        </Button>
      </form>
    </div>
  );
}
