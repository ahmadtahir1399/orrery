/**
 * Contract for `GET /api/issues/[issueId]/detail`, shared by the route and the
 * client hook that seeds the per-part React Query caches from it.
 */

export const ISSUE_DETAIL_PARTS = [
  'issue',
  'comments',
  'activities',
  'attachments',
  'links',
  'docs',
  'customFields',
  'versions',
  'components',
  'timeInStatus',
  'watchers',
  'subtasks',
] as const;

export type IssueDetailPart = (typeof ISSUE_DETAIL_PARTS)[number];

/**
 * Server budget for one part. A part that has not answered by then is
 * returned as 504 so the bundle always responds; the client then loads that
 * part from its own endpoint instead of waiting on the whole bundle.
 */
export const ISSUE_DETAIL_PART_TIMEOUT_MS = 6_000;

/**
 * Parts produced at the same time. Each part runs a few sequential queries,
 * so this keeps one bundle well under the database pool (10 connections by
 * default). With all 12 parts at once the pool saturated and postgres.js
 * pipelined extra queries onto busy connections; behind Supabase's
 * transaction pooler such a query could stall until the statement timeout
 * (one part lost per issue open on production).
 */
export const ISSUE_DETAIL_PART_CONCURRENCY = 4;

/** One part, exactly as that part's own endpoint answered. */
export type IssueDetailPartResult = { status: number; body: unknown };

export type IssueDetailBundleResponse = {
  parts: Partial<Record<IssueDetailPart, IssueDetailPartResult>>;
};
