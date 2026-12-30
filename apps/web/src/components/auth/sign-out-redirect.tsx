'use client';

import { useEffect } from 'react';
import { signOut } from 'next-auth/react';

/**
 * Signs the visitor out as soon as /auth/signout renders. NextAuth sends
 * `GET /api/auth/signout` here because `pages.signOut` points at this route.
 */
export function SignOutRedirect() {
  useEffect(() => {
    void signOut({ callbackUrl: '/auth/signin' });
  }, []);
  return null;
}
