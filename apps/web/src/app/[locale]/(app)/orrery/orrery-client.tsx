'use client';

import { useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { Bot, MessageSquare, SquarePen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useOrganization } from '@/lib/hooks/use-organization';
import { OrreryAccessLine, OrreryChat } from '@/components/ai/orrery/orrery-chat';
import { OrrerySettingsDialog } from '@/components/ai/orrery/orrery-settings-dialog';
import {
  useOrreryChat,
  useOrreryConversations,
  useOrrerySettings,
} from '@/components/ai/orrery/use-orrery';

export function OrreryClient() {
  const t = useTranslations('orrery');
  const format = useFormatter();
  const organizationId = useOrganization((s) => s.currentOrganizationId);
  const chat = useOrreryChat(organizationId);
  const settings = useOrrerySettings(organizationId);
  const conversations = useOrreryConversations(organizationId);
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <div className="flex h-full min-h-0 w-full">
      <aside className="hidden w-64 shrink-0 flex-col border-e md:flex">
        <div className="flex items-center justify-between gap-2 border-b px-3 py-3">
          <h2 className="text-sm font-semibold">{t('conversations')}</h2>
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={chat.startNew}>
            <SquarePen className="me-1 h-3.5 w-3.5" aria-hidden />
            {t('newChat')}
          </Button>
        </div>
        <nav aria-label={t('conversations')} className="min-h-0 flex-1 overflow-y-auto p-2">
          {conversations.data && conversations.data.length === 0 ? (
            <p className="text-muted-foreground px-2 py-3 text-xs">{t('noConversations')}</p>
          ) : null}
          <ul className="space-y-0.5">
            {conversations.data?.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => void chat.openConversation(c.id)}
                  aria-current={chat.conversationId === c.id ? 'true' : undefined}
                  className={cn(
                    'hover:bg-muted flex w-full flex-col items-start rounded-md px-2 py-1.5 text-start transition-colors duration-150',
                    chat.conversationId === c.id && 'bg-muted'
                  )}
                >
                  <span className="flex w-full items-center gap-1.5 text-sm">
                    <MessageSquare
                      className="text-muted-foreground h-3.5 w-3.5 shrink-0"
                      aria-hidden
                    />
                    <span className="truncate">{c.title || t('untitledChat')}</span>
                  </span>
                  <span className="text-muted-foreground ps-5 text-[11px]">
                    {format.relativeTime(new Date(c.updatedAt))}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </nav>
      </aside>

      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="space-y-1 border-b px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <h1 className="flex items-center gap-2 text-base font-semibold">
              <Bot className="text-primary h-4 w-4" aria-hidden />
              {t('title')}
              <span className="text-muted-foreground text-sm font-normal">· {t('subtitle')}</span>
            </h1>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs md:hidden"
              onClick={chat.startNew}
            >
              <SquarePen className="me-1 h-3.5 w-3.5" aria-hidden />
              {t('newChat')}
            </Button>
          </div>
          <OrreryAccessLine settings={settings.data} onOpenSettings={() => setSettingsOpen(true)} />
        </header>
        <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
          <OrreryChat
            chat={chat}
            disabled={!organizationId}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        </div>
      </section>

      <OrrerySettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        organizationId={organizationId}
        settings={settings.data}
      />
    </div>
  );
}
