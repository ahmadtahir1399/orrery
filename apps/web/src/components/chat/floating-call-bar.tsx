'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Loader2, Mic, MicOff, PhoneOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CallTimer } from '@/components/chat/call-timer';
import { useGlobalVoice } from '@/components/chat/global-voice-provider';
import { useLiveCalls } from '@/lib/hooks/use-chat';
import { useMuteShortcutLabel } from '@/lib/chat/mute-shortcut';
import { cn } from '@/lib/utils';

/**
 * Compact call controls pinned above the mobile navigation while you are in a
 * call. On desktop the same controls live in the sidebar's live-call card, so
 * this bar only renders below the `md` breakpoint.
 */
export function FloatingCallBar() {
  const t = useTranslations('layoutNav');
  const router = useRouter();
  const voice = useGlobalVoice();
  const shortcut = useMuteShortcutLabel();
  const inCall = Boolean(voice.currentSession && voice.currentTarget);
  const { data: liveCalls } = useLiveCalls({ enabled: inCall });

  // Reserve room under the page content (the app layout reads this variable
  // on mobile) so the bar never covers the chat composer or page footer.
  useEffect(() => {
    const root = document.documentElement;
    if (!inCall) return;
    root.style.setProperty('--floating-call-bar-space', '4.5rem');
    return () => {
      root.style.removeProperty('--floating-call-bar-space');
    };
  }, [inCall]);

  if (!voice.currentSession || !voice.currentTarget) {
    return null;
  }

  const target = voice.currentTarget;
  const call = liveCalls?.find((entry) => entry.roomId === target.roomId) || null;
  const isConnected = voice.connectionState === 'connected';
  const participantCount = Math.max(call?.participantCount ?? 0, voice.participantCount, 1);
  const muteLabel = voice.isMicrophoneEnabled ? t('voice.muteMic') : t('voice.unmuteMic');

  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 md:hidden">
      <div
        role="region"
        aria-label={t('voice.callControls')}
        className="surface-card animate-pop-in pointer-events-auto flex items-center gap-2 rounded-lg px-3 py-2 shadow-md"
      >
        <button
          type="button"
          onClick={() => router.push(target.roomHref)}
          className="focus-visible:ring-ring min-w-0 flex-1 rounded-sm text-start focus-visible:outline-none focus-visible:ring-2"
          aria-label={t('voice.openCall', { room: target.roomTitle })}
        >
          <div className="flex items-center gap-1.5">
            <span
              className={cn('status-dot shrink-0', isConnected ? 'status-live' : 'status-warn')}
              aria-hidden="true"
            />
            <span className="text-foreground truncate text-sm font-medium">{target.roomTitle}</span>
          </div>
          <div className="text-muted-foreground flex items-center gap-1 truncate text-xs">
            {isConnected ? (
              <CallTimer startedAt={call?.startedAt} />
            ) : (
              <span>{t('voice.connecting')}</span>
            )}
            <span aria-hidden="true">·</span>
            <span className="truncate">{t('voice.inCall', { count: participantCount })}</span>
          </div>
        </button>

        <Button
          type="button"
          size="icon"
          variant="ghost"
          onClick={() => void voice.toggleMicrophone()}
          disabled={voice.isTogglingMicrophone || !isConnected}
          aria-pressed={!voice.isMicrophoneEnabled}
          aria-label={muteLabel}
          title={`${muteLabel} · ${t('voice.muteShortcut', { shortcut })}`}
          className={cn(
            'h-10 w-10 shrink-0 rounded-full',
            voice.isMicrophoneEnabled
              ? 'bg-primary/10 text-primary hover:bg-primary/15'
              : 'bg-destructive/10 text-destructive hover:bg-destructive/15'
          )}
        >
          {voice.isTogglingMicrophone ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : voice.isMicrophoneEnabled ? (
            <Mic className="h-4 w-4" />
          ) : (
            <MicOff className="h-4 w-4" />
          )}
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          onClick={() => void voice.leaveCurrentCall()}
          aria-label={t('voice.leaveCall')}
          title={t('voice.leaveCall')}
          className="bg-destructive text-destructive-foreground hover:bg-destructive/90 h-10 w-10 shrink-0 rounded-full"
        >
          <PhoneOff className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
