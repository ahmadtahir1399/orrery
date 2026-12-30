'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { ToastAction } from '@/components/ui/toast';
import { useGlobalVoice } from '@/components/chat/global-voice-provider';
import { useToast } from '@/hooks/use-toast';
import type { GlobalLiveCall } from '@/lib/hooks/use-chat';
import {
  claimAlert,
  getDesktopPermission,
  showDesktopNotification,
} from '@/lib/notifications/desktop';
import { playNotificationSound, primeNotificationAudio } from '@/lib/notifications/sound';
import {
  setRealtimeKeepAliveWhileHidden,
  subscribeToRealtimeEvents,
  type RealtimeEvent,
} from '@/lib/realtime/event-stream-client';
import { useNotificationAlertStore } from '@/lib/stores/notification-alert-store';

type NotificationPayload = NonNullable<RealtimeEvent['notification']>;

function isViewingRoom(roomId: string | undefined) {
  if (!roomId || typeof window === 'undefined') return false;
  if (document.visibilityState !== 'visible') return false;
  return new URLSearchParams(window.location.search).get('roomId') === roomId;
}

function isSafeInternalLink(link: string | null): link is string {
  return Boolean(link && link.startsWith('/') && !link.startsWith('//'));
}

/** Room link that opens the voice setup panel on arrival (`join=1`). */
export function buildJoinCallHref(roomHref: string) {
  return `${roomHref}${roomHref.includes('?') ? '&' : '?'}join=1`;
}

async function fetchLiveCalls(): Promise<GlobalLiveCall[] | null> {
  try {
    const response = await fetch('/api/chat/live-calls');
    if (!response.ok) return null;
    const payload = (await response.json()) as { calls?: GlobalLiveCall[] };
    return Array.isArray(payload.calls) ? payload.calls : null;
  } catch {
    return null;
  }
}

/**
 * App-wide listener for personal realtime notifications (`notification.created`
 * on the shared SSE stream) and for calls starting in rooms the user can see
 * (`call.started`). It refreshes the bell/inbox/live-call caches immediately
 * and announces each item once per browser: a sound, an in-app toast and —
 * when the tab is in the background and the user opted in — an OS
 * notification. Renders nothing.
 */
export function RealtimeNotificationListener() {
  const t = useTranslations('notifications.realtime');
  const router = useRouter();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const desktopEnabled = useNotificationAlertStore((state) => state.desktopEnabled);
  const voice = useGlobalVoice();
  const voiceRoomId = voice.currentTarget?.roomId ?? null;

  // Read the freshest values inside the long-lived stream subscription
  // without resubscribing on every render.
  const latest = useRef({ t, router, toast, voiceRoomId });
  useEffect(() => {
    latest.current = { t, router, toast, voiceRoomId };
  });

  useEffect(() => primeNotificationAudio(), []);

  useEffect(() => {
    setRealtimeKeepAliveWhileHidden(desktopEnabled && getDesktopPermission() === 'granted');
    return () => setRealtimeKeepAliveWhileHidden(false);
  }, [desktopEnabled]);

  useEffect(() => {
    if (!userId) return;

    async function announce(notification: NotificationPayload, roomId: string | undefined) {
      if (!(await claimAlert(notification.notificationId))) return;
      const { t: translate, router: nav, toast: showToast } = latest.current;
      const prefs = useNotificationAlertStore.getState();
      const viewing = isViewingRoom(roomId);
      const actor = notification.actorName || translate('someone');
      const where = notification.roomTitle || notification.projectName || '';
      const title = where
        ? translate('mentionTitleIn', { name: actor, place: where })
        : translate('mentionTitle', { name: actor });
      const body = notification.preview || translate('mentionFallbackBody');
      const link = isSafeInternalLink(notification.link) ? notification.link : null;

      if (prefs.soundEnabled) {
        playNotificationSound('mention', prefs.volume);
      }

      if (document.visibilityState !== 'visible' && prefs.desktopEnabled) {
        showDesktopNotification({
          title,
          body,
          tag: notification.notificationId,
          icon: notification.actorImage,
          onClick: link ? () => nav.push(link) : undefined,
        });
      }

      // The message is already on screen when the user is in that room.
      if (viewing) return;

      showToast({
        title,
        description: body,
        action: link ? (
          <ToastAction altText={translate('open')} onClick={() => nav.push(link)}>
            {translate('open')}
          </ToastAction>
        ) : undefined,
      });
    }

    async function announceCall(roomId: string) {
      // The live-calls endpoint is access-checked, so a call in a room this
      // user cannot see never resolves here and is never announced.
      const calls = await fetchLiveCalls();
      if (!calls) return;
      queryClient.setQueryData(['live-calls'], calls);

      const call = calls.find((entry) => entry.roomId === roomId);
      const prefs = useNotificationAlertStore.getState();
      const {
        t: translate,
        router: nav,
        toast: showToast,
        voiceRoomId: inCallRoomId,
      } = latest.current;
      if (!call || call.isParticipant || !prefs.callAlerts || inCallRoomId === roomId) return;
      if (!(await claimAlert(`call:${call.id}`))) return;

      const starter = call.startedBy?.name || translate('someone');
      const place = call.room.kind === 'channel' ? `#${call.room.title}` : call.room.title;
      const title = translate('callStartedTitle', { name: starter, place });
      const body = translate('callStartedBody', { project: call.project.name });
      const joinHref = buildJoinCallHref(call.room.href);

      // Don't ring over a call the user is already in; the toast still shows.
      if (prefs.soundEnabled && !inCallRoomId) {
        playNotificationSound('call', prefs.volume);
      }
      if (document.visibilityState !== 'visible' && prefs.desktopEnabled) {
        showDesktopNotification({
          title,
          body,
          tag: `call:${call.id}`,
          icon: call.startedBy?.image,
          onClick: () => nav.push(joinHref),
        });
      }
      // The room's own banner already offers Join while it is open.
      if (isViewingRoom(roomId)) return;

      showToast({
        title,
        description: body,
        action: (
          <ToastAction altText={translate('joinCall')} onClick={() => nav.push(joinHref)}>
            {translate('joinCall')}
          </ToastAction>
        ),
      });
    }

    return subscribeToRealtimeEvents(userId, (event) => {
      if (event.type === 'call.started' || event.type === 'call.ended') {
        void queryClient.invalidateQueries({ queryKey: ['live-calls'] });
        if (event.type === 'call.started' && event.roomId) {
          void announceCall(event.roomId);
        }
        return;
      }
      if (event.type !== 'notification.created' || event.targetUserId !== userId) return;
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      void queryClient.invalidateQueries({ queryKey: ['inbox'] });
      if (event.notification) {
        void announce(event.notification, event.roomId);
      }
    });
  }, [queryClient, userId]);

  return null;
}
