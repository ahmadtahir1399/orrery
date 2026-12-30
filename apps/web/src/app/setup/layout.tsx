import type { ReactNode } from 'react';
import { ScopedIntlProvider } from '@/lib/i18n/scoped-intl-provider';

/** First-run setup. Ships only this area's translation namespaces to the browser. */
export default function SetupLayout({ children }: { children: ReactNode }) {
  return <ScopedIntlProvider area="setup">{children}</ScopedIntlProvider>;
}
