import { db, users } from '@orrery/db';
import { getLoginOAuthAvailability } from '@/lib/auth/login-oauth-providers';

export type LoginOAuthProviderFlags = { github: boolean; google: boolean };

export interface AuthEntryState {
  /** True only on a fresh installation with no accounts yet. */
  setupRequired: boolean;
  oauthProviders: LoginOAuthProviderFlags;
}

/**
 * Server-side equivalent of the `/api/setup` + `/api/auth/oauth-providers`
 * pair the sign-in and sign-up forms used to fetch after hydration. Resolving
 * it while the page renders lets the form paint immediately instead of
 * showing a spinner for two extra round trips.
 */
export async function getAuthEntryState(): Promise<AuthEntryState> {
  const [setupRequired, oauthProviders] = await Promise.all([
    db
      .select({ id: users.id })
      .from(users)
      .limit(1)
      .then((rows) => rows.length === 0)
      .catch((error: unknown) => {
        console.error('[auth-entry] setup status check failed', error);
        return false;
      }),
    getLoginOAuthAvailability().catch((error: unknown) => {
      console.error('[auth-entry] failed to resolve login providers', error);
      return { github: false, google: false };
    }),
  ]);

  return {
    setupRequired,
    oauthProviders: {
      github: Boolean(oauthProviders.github),
      google: Boolean(oauthProviders.google),
    },
  };
}
