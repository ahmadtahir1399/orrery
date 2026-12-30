'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  BellRing,
  MessageSquare,
  MonitorSmartphone,
  PhoneIncoming,
  Users2,
  Volume2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  getDesktopPermission,
  requestDesktopPermission,
  showDesktopNotification,
  type DesktopPermission,
} from '@/lib/notifications/desktop';
import { playNotificationSound } from '@/lib/notifications/sound';
import { useNotificationAlertStore } from '@/lib/stores/notification-alert-store';

/**
 * Per-device alert controls: notification sounds, chat message sounds, volume
 * and OS desktop notifications. Stored in the browser (see
 * `notification-alert-store`), so they apply instantly with no save step.
 */
export function NotificationAlertSettings() {
  const t = useTranslations('settingsConfig');
  const {
    soundEnabled,
    chatMessageSounds,
    volume,
    desktopEnabled,
    callAlerts,
    callSounds,
    setSoundEnabled,
    setChatMessageSounds,
    setVolume,
    setDesktopEnabled,
    setCallAlerts,
    setCallSounds,
  } = useNotificationAlertStore();
  const [permission, setPermission] = useState<DesktopPermission>('default');

  useEffect(() => {
    setPermission(getDesktopPermission());
  }, []);

  async function handleDesktopToggle(checked: boolean) {
    if (!checked) {
      setDesktopEnabled(false);
      return;
    }
    const result =
      getDesktopPermission() === 'granted' ? 'granted' : await requestDesktopPermission();
    setPermission(result);
    setDesktopEnabled(result === 'granted');
    if (result === 'granted') {
      showDesktopNotification({
        title: t('notifications.alerts_desktop_test_title'),
        body: t('notifications.alerts_desktop_test_body'),
        tag: 'orrery-desktop-test',
      });
    }
  }

  const desktopHint =
    permission === 'unsupported'
      ? t('notifications.alerts_desktop_unsupported')
      : permission === 'denied'
        ? t('notifications.alerts_desktop_denied')
        : t('notifications.alerts_desktop_desc');

  return (
    <section aria-labelledby="alerts-heading" className="border-border/60 border-b pb-6">
      <div className="mb-4">
        <h3 id="alerts-heading" className="text-base font-semibold tracking-tight">
          {t('notifications.alerts_heading')}
        </h3>
        <p className="text-muted-foreground mt-1 text-sm">{t('notifications.alerts_desc')}</p>
      </div>

      <div className="divide-border/60 bg-card divide-y overflow-hidden rounded-lg border">
        <AlertRow
          icon={BellRing}
          title={t('notifications.alerts_sound_title')}
          description={t('notifications.alerts_sound_desc')}
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8"
            onClick={() => playNotificationSound('mention', volume, { force: true })}
            disabled={!soundEnabled}
          >
            {t('notifications.alerts_test_sound')}
          </Button>
          <Switch
            checked={soundEnabled}
            onCheckedChange={setSoundEnabled}
            aria-label={t('notifications.alerts_sound_title')}
          />
        </AlertRow>

        <AlertRow
          icon={MessageSquare}
          title={t('notifications.alerts_chat_title')}
          description={t('notifications.alerts_chat_desc')}
        >
          <Switch
            checked={soundEnabled && chatMessageSounds}
            onCheckedChange={setChatMessageSounds}
            disabled={!soundEnabled}
            aria-label={t('notifications.alerts_chat_title')}
          />
        </AlertRow>

        <AlertRow
          icon={PhoneIncoming}
          title={t('notifications.alerts_call_title')}
          description={t('notifications.alerts_call_desc')}
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8"
            onClick={() => playNotificationSound('call', volume, { force: true })}
            disabled={!callAlerts}
            aria-label={t('notifications.alerts_test_call_sound')}
          >
            {t('notifications.alerts_test_sound')}
          </Button>
          <Switch
            checked={callAlerts}
            onCheckedChange={setCallAlerts}
            aria-label={t('notifications.alerts_call_title')}
          />
        </AlertRow>

        <AlertRow
          icon={Users2}
          title={t('notifications.alerts_call_sounds_title')}
          description={t('notifications.alerts_call_sounds_desc')}
        >
          <Switch
            checked={callSounds}
            onCheckedChange={setCallSounds}
            aria-label={t('notifications.alerts_call_sounds_title')}
          />
        </AlertRow>

        <AlertRow
          icon={Volume2}
          title={t('notifications.alerts_volume_title')}
          description={t('notifications.alerts_volume_desc', {
            percent: Math.round(volume * 100),
          })}
        >
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={Math.round(volume * 100)}
            disabled={!soundEnabled}
            onChange={(event) => setVolume(Number(event.target.value) / 100)}
            onPointerUp={() =>
              playNotificationSound('message', useNotificationAlertStore.getState().volume, {
                force: true,
              })
            }
            aria-label={t('notifications.alerts_volume_title')}
            className="accent-primary h-1.5 w-32 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
          />
        </AlertRow>

        <AlertRow
          icon={MonitorSmartphone}
          title={t('notifications.alerts_desktop_title')}
          description={desktopHint}
        >
          <Switch
            checked={desktopEnabled && permission === 'granted'}
            onCheckedChange={(checked) => void handleDesktopToggle(checked)}
            disabled={permission === 'unsupported' || permission === 'denied'}
            aria-label={t('notifications.alerts_desktop_title')}
          />
        </AlertRow>
      </div>
    </section>
  );
}

function AlertRow({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: typeof BellRing;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <div
          className="bg-muted/60 text-muted-foreground flex h-9 w-9 shrink-0 items-center justify-center rounded-md"
          aria-hidden="true"
        >
          <Icon className="h-4 w-4" />
        </div>
        <div className="min-w-0 space-y-1">
          <Label className="text-sm font-medium">{title}</Label>
          <p className="text-muted-foreground text-xs">{description}</p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3 ps-12 sm:ps-0">{children}</div>
    </div>
  );
}
