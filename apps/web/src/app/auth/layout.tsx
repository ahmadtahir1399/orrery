import type { ReactNode } from 'react';
import { ScopedIntlProvider } from '@/lib/i18n/scoped-intl-provider';

/** Sign-in, sign-up and account recovery pages. Ships only this area's translation namespaces to the browser. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return <ScopedIntlProvider area="auth">{children}</ScopedIntlProvider>;
}
