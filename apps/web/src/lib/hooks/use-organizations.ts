'use client';

import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { throwApiResponseError } from '@/lib/client-api-errors';

export interface OrganizationSummary {
  id: string;
  name: string;
  slug: string;
  role: string;
  memberCount?: number;
}

export interface OrganizationsResponse {
  organizations: OrganizationSummary[];
  canCreateOrganizations?: boolean;
}

export const ORGANIZATIONS_QUERY_KEY = ['organizations'] as const;

/**
 * The signed-in user's organizations (`GET /api/organizations`). Every caller
 * shares this one query, so the header switcher, dashboard and projects page
 * no longer fetch the list separately.
 */
export function useOrganizations(options: { enabled?: boolean } = {}) {
  return useQuery<OrganizationsResponse>({
    queryKey: ORGANIZATIONS_QUERY_KEY,
    queryFn: async () => {
      const response = await fetch('/api/organizations');
      if (!response.ok) {
        await throwApiResponseError(response);
      }
      return (await response.json()) as OrganizationsResponse;
    },
    enabled: options.enabled ?? true,
    staleTime: 5 * 60_000,
  });
}

const subscribeNoop = () => () => {};

/**
 * False during server rendering and the hydration pass, true afterwards.
 *
 * The persisted organization store hydrates through useSyncExternalStore,
 * whose hydration pass renders the initial (null) organization. Queries keyed
 * by the organization wait for this so they do not fire once with no
 * organization and again with the stored one.
 */
export function useIsClientReady(): boolean {
  return useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false
  );
}
