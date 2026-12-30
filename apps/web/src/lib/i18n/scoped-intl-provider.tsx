import type { ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages } from 'next-intl/server';
import {
  SCOPED_CLIENT_NAMESPACES,
  type ScopedClientArea,
} from '@/lib/i18n/scoped-namespaces.generated';

type Messages = Awaited<ReturnType<typeof getMessages>>;

type MessageTree = Record<string, unknown>;

const isTree = (value: unknown): value is MessageTree =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Copy only the requested namespaces. A namespace may be a dotted path
 * (`issuesViews.status`), in which case just that subtree is kept, nested
 * under its parents so a hook scoped to that path still resolves.
 */
export function pickNamespaces(messages: Messages, namespaces: readonly string[]): Messages {
  const picked: MessageTree = {};
  for (const namespace of namespaces) {
    const segments = namespace.split('.');
    let source: unknown = messages;
    for (const segment of segments) {
      source = isTree(source) ? source[segment] : undefined;
    }
    if (source === undefined) continue;

    let target = picked;
    segments.forEach((segment, index) => {
      if (index === segments.length - 1) {
        target[segment] = source;
        return;
      }
      if (!isTree(target[segment])) target[segment] = {};
      target = target[segment] as MessageTree;
    });
  }
  return picked as Messages;
}

/**
 * Supplies client components in a public route area with only the message
 * namespaces that area can reach (see scripts/i18n-client-namespaces.mjs),
 * instead of serializing the full catalog into every page.
 */
export async function ScopedIntlProvider({
  area,
  children,
}: {
  area: ScopedClientArea;
  children: ReactNode;
}) {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={pickNamespaces(messages, SCOPED_CLIENT_NAMESPACES[area])}
    >
      {children}
    </NextIntlClientProvider>
  );
}
