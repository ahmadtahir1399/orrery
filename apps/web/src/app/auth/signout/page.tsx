import { getTranslations } from 'next-intl/server';
import { AuthShell } from '@/components/auth/auth-shell';
import { AuthIntro } from '@/components/auth/auth-ui';
import { SignOutRedirect } from '@/components/auth/sign-out-redirect';

export const dynamic = 'force-dynamic';

/**
 * /auth/signout
 *
 * `auth.config.ts` sets `pages.signOut` to this route, so NextAuth's
 * `GET /api/auth/signout` lands here. It used to 404; now it signs the
 * visitor out and returns them to the sign-in page.
 */
export default async function SignOutPage() {
  const t = await getTranslations('authPages');
  return (
    <AuthShell>
      <AuthIntro title={t('signOut.title')} description={t('signOut.description')} />
      <SignOutRedirect />
    </AuthShell>
  );
}
