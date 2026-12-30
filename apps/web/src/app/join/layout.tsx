import type { ReactNode } from 'react';
import { ScopedIntlProvider } from '@/lib/i18n/scoped-intl-provider';

/** Project invite-link landing pages. Ships only this area's translation namespaces to the browser. */
export default function JoinLayout({ children }: { children: ReactNode }) {
  return <ScopedIntlProvider area="join">{children}</ScopedIntlProvider>;
}
