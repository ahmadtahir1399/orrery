'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Bot, Maximize2, SquarePen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useOrganization } from '@/lib/hooks/use-organization';
import { OrreryAccessLine, OrreryChat } from './orrery-chat';
import { OrrerySettingsDialog } from './orrery-settings-dialog';
import { useOrreryChat, useOrrerySettings } from './use-orrery';

/** Slide-in Orrery chat, reachable from every page. The full page is /orrery. */
export function OrreryPanel({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('orrery');
  const organizationId = useOrganization((s) => s.currentOrganizationId);
  const chat = useOrreryChat(organizationId);
  const settings = useOrrerySettings(open ? organizationId : null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="right"
          className="flex w-[420px] max-w-full flex-col gap-0 p-0 sm:w-[440px]"
        >
          <SheetHeader className="space-y-2 border-b px-4 py-3 text-start">
            <div className="flex items-center justify-between gap-2 pe-6">
              <SheetTitle className="flex items-center gap-2 text-base">
                <Bot className="h-4 w-4" aria-hidden />
                {t('title')}
              </SheetTitle>
              <div className="flex items-center gap-1">
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7"
                  onClick={chat.startNew}
                  aria-label={t('newChat')}
                  title={t('newChat')}
                >
                  <SquarePen className="h-4 w-4" aria-hidden />
                </Button>
                <Button size="icon" variant="ghost" className="h-7 w-7" asChild>
                  <Link
                    href="/orrery"
                    onClick={() => onOpenChange(false)}
                    aria-label={t('openFullPage')}
                    title={t('openFullPage')}
                  >
                    <Maximize2 className="h-4 w-4" aria-hidden />
                  </Link>
                </Button>
              </div>
            </div>
            <SheetDescription className="sr-only">{t('subtitle')}</SheetDescription>
            <OrreryAccessLine
              settings={settings.data}
              onOpenSettings={() => setSettingsOpen(true)}
            />
          </SheetHeader>
          <OrreryChat
            chat={chat}
            disabled={!organizationId}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        </SheetContent>
      </Sheet>
      <OrrerySettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        organizationId={organizationId}
        settings={settings.data}
      />
    </>
  );
}
