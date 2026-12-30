import type { ReactNode } from 'react';
import { ScopedIntlProvider } from '@/lib/i18n/scoped-intl-provider';

/** Offline fallback page. Ships only this area's translation namespaces to the browser. */
export default function OfflineLayout({ children }: { children: ReactNode }) {
  return <ScopedIntlProvider area="offline">{children}</ScopedIntlProvider>;
}
