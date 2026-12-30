'use client';

import { useTranslations } from 'next-intl';
import type { TypingParticipant } from '@/lib/hooks/use-chat';

/** "Ada is typing…" line under the timeline; reserves its height to avoid jumps. */
export function ChatTypingIndicator({ participants }: { participants: TypingParticipant[] }) {
  const t = useTranslations('workspaceTools');
  const names = participants.map((participant) => participant.name || t('chat.typing.someone'));

  let label = '';
  if (names.length === 1) {
    label = t('chat.typing.one', { name: names[0] ?? '' });
  } else if (names.length === 2) {
    label = t('chat.typing.two', { first: names[0] ?? '', second: names[1] ?? '' });
  } else if (names.length > 2) {
    label = t('chat.typing.many');
  }

  return (
    <div
      className="text-muted-foreground flex h-5 items-center gap-2 px-1 text-xs"
      aria-live="polite"
    >
      {label ? (
        <>
          <span className="flex items-center gap-0.5" aria-hidden="true">
            <span className="bg-muted-foreground/70 h-1 w-1 animate-bounce rounded-full [animation-delay:-0.3s]" />
            <span className="bg-muted-foreground/70 h-1 w-1 animate-bounce rounded-full [animation-delay:-0.15s]" />
            <span className="bg-muted-foreground/70 h-1 w-1 animate-bounce rounded-full" />
          </span>
          <span className="truncate">{label}</span>
        </>
      ) : null}
    </div>
  );
}
