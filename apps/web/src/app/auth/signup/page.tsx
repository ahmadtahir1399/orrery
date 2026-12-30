import { redirect } from 'next/navigation';
import { SignUpForm } from '@/components/auth/signup-form';
import { AuthShell } from '@/components/auth/auth-shell';
import { getAuthEntryState } from '@/lib/auth/auth-entry-state';

// Setup status and OAuth providers are resolved per request so the form can
// render immediately without client-side round trips.
export const dynamic = 'force-dynamic';

export default async function SignUpPage() {
  const entry = await getAuthEntryState();
  if (entry.setupRequired) {
    redirect('/setup');
  }

  return (
    <AuthShell>
      <SignUpForm initialOAuthProviders={entry.oauthProviders} />
    </AuthShell>
  );
}
