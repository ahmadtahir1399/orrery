'use client';

import { useState } from 'react';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Bot } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { stripLocalePrefix } from '@/components/layout/nav-paths';
import { OrreyPanel } from './orrey-panel';

/**
 * Mounts Orrey's floating launcher and slide-in panel once in the app shell,
 * so it is reachable from every page. Kept separate from the read-only Ask
 * sidecar because Orrey can change data (with confirmation), which the
 * sidecar never does. Hidden on /orrey, which is the full-page chat.
 */
export function OrreyProvider({ enabled }: { enabled: boolean }) {
  const t = useTranslations('orrey');
  const pathname = stripLocalePrefix(usePathname());
  const [open, setOpen] = useState(false);

  if (!enabled || pathname === '/orrey' || pathname.startsWith('/orrey/')) return null;

  return (
    <>
      <Button
        onClick={() => setOpen(true)}
        className="fixed bottom-6 end-6 z-50 h-12 w-12 rounded-full p-0 shadow-lg md:bottom-8 md:end-8"
        aria-label={t('openButton')}
        title={t('openButton')}
      >
        <Bot className="h-5 w-5" aria-hidden />
      </Button>
      <OrreyPanel open={open} onOpenChange={setOpen} />
    </>
  );
}
