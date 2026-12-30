'use client';

import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { IssueDetailBundleResponse, IssueDetailPart } from '@/lib/issues/issue-detail-bundle';

type Seed = (queryClient: QueryClient, issueId: string, body: unknown) => void;

function field(body: unknown, key: string): unknown {
  return body && typeof body === 'object' ? (body as Record<string, unknown>)[key] : undefined;
}

/**
 * Where each part lands: the same query key and shape the panel's own hook
 * stores, so the panel finds fresh data on mount and does not fetch.
 */
const SEEDS: Record<IssueDetailPart, Seed> = {
  issue: (qc, id, body) => qc.setQueryData(['issue', id], body),
  comments: (qc, id, body) => qc.setQueryData(['comments', id], field(body, 'comments') ?? []),
  activities: (qc, id, body) =>
    qc.setQueryData(['activities', id], field(body, 'activities') ?? []),
  attachments: (qc, id, body) =>
    qc.setQueryData(['attachments', id], field(body, 'attachments') ?? []),
  links: (qc, id, body) => qc.setQueryData(['issue-links', id], body),
  docs: (qc, id, body) => qc.setQueryData(['issue-docs', id], field(body, 'docs') ?? []),
  customFields: (qc, id, body) => qc.setQueryData(['custom-field-values', id], body),
  versions: (qc, id, body) => qc.setQueryData(['issue-versions', id], body),
  components: (qc, id, body) =>
    qc.setQueryData(['issue-components', id], field(body, 'components') ?? []),
  timeInStatus: (qc, id, body) => qc.setQueryData(['time-in-status', id], body),
  // Same key shape as WatchersList / the header toggle.
  watchers: (qc, id, body) => qc.setQueryData(['watchers', id, undefined], body),
  subtasks: (qc, id, body) => qc.setQueryData(['subtasks', id], field(body, 'issues') ?? []),
};

export function seedIssueDetailCaches(
  queryClient: QueryClient,
  issueId: string,
  response: IssueDetailBundleResponse
): void {
  const issueBody = response.parts.issue?.status === 200 ? response.parts.issue.body : null;
  const canonicalId = field(issueBody, 'id');
  // Panels key by the issue's id; the route may have been opened by key.
  const ids = new Set([issueId]);
  if (typeof canonicalId === 'string') ids.add(canonicalId);

  for (const [part, result] of Object.entries(response.parts) as Array<
    [IssueDetailPart, { status: number; body: unknown } | undefined]
  >) {
    if (!result || result.status !== 200 || result.body === null) continue;
    for (const id of ids) SEEDS[part]?.(queryClient, id, result.body);
  }
}

/**
 * The detail view waits for the bundle before mounting its panels. Past this
 * limit it stops waiting and the panels load from their own endpoints, so a
 * slow or stalled bundle can never leave the view on its loading skeleton.
 */
export const ISSUE_DETAIL_BUNDLE_TIMEOUT_MS = 9_000;

/**
 * Load the issue detail view's data in one request
 * (`GET /api/issues/[issueId]/detail`) and seed every panel's cache.
 *
 * `ready` turns true once panels can mount without firing their own requests:
 * when the bundle has settled, or immediately when the issue is already
 * cached. If the bundle fails, panels fall back to their own endpoints.
 */
export function useIssueDetailBundle(issueId: string | null): { ready: boolean } {
  const queryClient = useQueryClient();
  const bundle = useQuery({
    queryKey: ['issue-detail-bundle', issueId],
    queryFn: async ({ signal }) => {
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal?.addEventListener('abort', abort);
      const timer = setTimeout(abort, ISSUE_DETAIL_BUNDLE_TIMEOUT_MS);
      let data: IssueDetailBundleResponse;
      try {
        const response = await fetch(
          `/api/issues/${encodeURIComponent(issueId as string)}/detail`,
          { signal: controller.signal }
        );
        if (!response.ok && response.status !== 404 && response.status !== 403) {
          throw new Error(`HTTP ${response.status}`);
        }
        data = (await response.json()) as IssueDetailBundleResponse;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
      }
      seedIssueDetailCaches(queryClient, issueId as string, data);
      return true;
    },
    enabled: Boolean(issueId),
    staleTime: 30_000,
    retry: false,
  });

  const issueCached =
    Boolean(issueId) && queryClient.getQueryData(['issue', issueId]) !== undefined;
  return { ready: !bundle.isPending || issueCached || !issueId };
}
