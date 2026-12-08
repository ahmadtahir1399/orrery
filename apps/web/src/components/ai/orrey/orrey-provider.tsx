'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Bot } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { OrreyPanel } from './orrey-panel';

/**
 * Mounts Orrey's floating launcher + slide-in chat panel once, at the
 * authenticated app shell level, so it's reachable from every page —
 * mirrors how `AiSidecarProvider` is mounted for the read-only Ask
 * sidecar. Deliberately a separate, distinctly-labeled launcher rather
 * than merged into that sidecar: Orrey can take actions (create/update/
 * assign issues) and has its own free-tier budget semantics, which the
 * read-only cited-Q&A sidecar does not, so conflating the two UIs would
 * make it unclear to a user which affordance might change their data.
 */
export function OrreyProvider({ enabled }: { enabled: boolean }) {
  const t = useTranslations('orrey');
  const [open, setOpen] = useState(false);

  if (!enabled) return null;

  return (
    <>
      <Button
        onClick={() => setOpen(true)}
        className="fixed bottom-6 right-6 z-50 h-12 w-12 rounded-full p-0 shadow-lg md:bottom-8 md:right-8"
        aria-label={t('openButton')}
        title={t('openButton')}
      >
        <Bot className="h-5 w-5" aria-hidden />
      </Button>
      <OrreyPanel open={open} onOpenChange={setOpen} />
    </>
  );
}
