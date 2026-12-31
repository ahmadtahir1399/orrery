'use client';

import { useState } from 'react';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Bot } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { stripLocalePrefix } from '@/components/layout/nav-paths';
import { OrreryPanel } from './orrery-panel';

/**
 * Mounts Orrery's floating launcher and slide-in panel once in the app shell,
 * so it is reachable from every page. Kept separate from the read-only Ask
 * sidecar because Orrery can change data (with confirmation), which the
 * sidecar never does. Hidden on /orrery, which is the full-page chat.
 */
export function OrreryProvider({ enabled }: { enabled: boolean }) {
  const t = useTranslations('orrery');
  const pathname = stripLocalePrefix(usePathname());
  const [open, setOpen] = useState(false);

  if (!enabled || pathname === '/orrery' || pathname.startsWith('/orrery/')) return null;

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
      <OrreryPanel open={open} onOpenChange={setOpen} />
    </>
  );
}
