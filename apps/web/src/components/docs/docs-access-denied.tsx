'use client';

import { useTranslations } from 'next-intl';
import { Lock } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Shown when GET /api/docs/pages answers 403: the caller is signed in but
 * cannot browse the selected workspace's docs (for example a guest).
 */
export function DocsAccessDenied({ className }: { className?: string }) {
  const t = useTranslations('collab');
  return (
    <div
      role="status"
      data-testid="docs-access-denied"
      className={cn(
        'animate-fade-up flex flex-col items-center gap-3 py-16 text-center',
        className
      )}
    >
      <div className="bg-surface text-muted-foreground flex h-10 w-10 items-center justify-center rounded-md">
        <Lock className="h-5 w-5" aria-hidden="true" />
      </div>
      <p className="text-sm font-medium">{t('docs.accessDenied.title')}</p>
      <p className="text-muted-foreground max-w-sm text-xs">{t('docs.accessDenied.description')}</p>
    </div>
  );
}
