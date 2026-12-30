import type { ReactNode } from 'react';
import { ScopedIntlProvider } from '@/lib/i18n/scoped-intl-provider';

/** Public share links. Ships only this area's translation namespaces to the browser. */
export default function ShareLayout({ children }: { children: ReactNode }) {
  return <ScopedIntlProvider area="share">{children}</ScopedIntlProvider>;
}
