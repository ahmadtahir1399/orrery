import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import {
  ISSUE_DETAIL_PARTS,
  ISSUE_DETAIL_PART_CONCURRENCY,
  ISSUE_DETAIL_PART_TIMEOUT_MS,
  type IssueDetailPart,
  type IssueDetailPartResult,
} from '@/lib/issues/issue-detail-bundle';
import { GET as getIssue } from '../route';
import { GET as getComments } from '../comments/route';
import { GET as getActivities } from '../activities/route';
import { GET as getAttachments } from '../attachments/route';
import { GET as getLinks } from '../links/route';
import { GET as getDocs } from '../docs/route';
import { GET as getCustomFields } from '../custom-fields/route';
import { GET as getVersions } from '../versions/route';
import { GET as getComponents } from '../components/route';
import { GET as getTimeInStatus } from '../time-in-status/route';
import { GET as getWatchers } from '../../../watchers/route';
import { GET as listIssues } from '../../route';
import { runWithConcurrency } from '@/lib/utils/run-with-concurrency';

export const dynamic = 'force-dynamic';

type IssueRouteContext = { params: Promise<{ issueId: string }> };
type IssueScopedHandler = (request: NextRequest, context: IssueRouteContext) => Promise<Response>;
type CollectionHandler = (request: NextRequest) => Promise<Response>;

const ISSUE_SCOPED: Partial<Record<IssueDetailPart, [IssueScopedHandler, string]>> = {
  issue: [getIssue, ''],
  comments: [getComments, '/comments'],
  activities: [getActivities, '/activities'],
  attachments: [getAttachments, '/attachments'],
  links: [getLinks, '/links'],
  docs: [getDocs, '/docs'],
  customFields: [getCustomFields, '/custom-fields'],
  versions: [getVersions, '/versions'],
  components: [getComponents, '/components'],
  timeInStatus: [getTimeInStatus, '/time-in-status'],
};

async function settle(
  part: IssueDetailPart,
  issueId: string,
  start: () => Promise<Response>
): Promise<IssueDetailPartResult> {
  const answered = (async (): Promise<IssueDetailPartResult> => {
    try {
      const result = await start();
      const body: unknown = await result.json().catch(() => null);
      return { status: result.status, body };
    } catch {
      return { status: 500, body: null };
    }
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<IssueDetailPartResult>((resolve) => {
    timer = setTimeout(() => {
      console.warn('[issue-detail] part timed out', { part, issueId });
      resolve({ status: 504, body: null });
    }, ISSUE_DETAIL_PART_TIMEOUT_MS);
  });
  try {
    return await Promise.race([answered, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * GET /api/issues/[issueId]/detail
 *
 * Everything the issue detail view loads for one issue, in one round trip:
 * `{ parts: { issue, comments, activities, attachments, links, docs,
 * customFields, versions, components, timeInStatus, watchers, subtasks } }`,
 * each `{ status, body }` exactly as its own endpoint would answer.
 *
 * Each part is produced by that endpoint's handler, called in-process with
 * the caller's headers, so authentication, tenant scoping and permission
 * checks are the endpoint's own; nothing here widens access. When the issue
 * itself is not readable, only that part is returned.
 */
export async function GET(request: NextRequest, context: IssueRouteContext) {
  // Browser-only aggregate for the detail view; programmatic clients call
  // the individual endpoints.
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { issueId } = await context.params;
  const base = new URL(`/api/issues/${encodeURIComponent(issueId)}`, request.url);
  const forward = (url: URL) => new NextRequest(url, { headers: request.headers });

  // Each part starts only when a slot is free (see ISSUE_DETAIL_PART_CONCURRENCY),
  // and its time budget starts with it.
  const pending: Array<[IssueDetailPart, () => Promise<IssueDetailPartResult>]> = [];
  for (const part of ISSUE_DETAIL_PARTS) {
    const scoped = ISSUE_SCOPED[part];
    if (scoped) {
      const [handler, suffix] = scoped;
      pending.push([
        part,
        () =>
          settle(part, issueId, () =>
            handler(forward(new URL(`${base.pathname}${suffix}`, base)), {
              params: Promise.resolve({ issueId }),
            })
          ),
      ]);
    }
  }
  const collection: Array<[IssueDetailPart, CollectionHandler, string]> = [
    ['watchers', getWatchers, `/api/watchers?issueId=${encodeURIComponent(issueId)}`],
    ['subtasks', listIssues, `/api/issues?parentId=${encodeURIComponent(issueId)}`],
  ];
  for (const [part, handler, path] of collection) {
    pending.push([
      part,
      () => settle(part, issueId, () => handler(forward(new URL(path, request.url)))),
    ]);
  }

  const results = await runWithConcurrency(
    pending.map(([, task]) => task),
    ISSUE_DETAIL_PART_CONCURRENCY
  );
  const parts = Object.fromEntries(
    pending.map(([part], index) => [part, results[index]])
  ) as Record<IssueDetailPart, IssueDetailPartResult>;

  if (parts.issue.status !== 200) {
    return NextResponse.json({ parts: { issue: parts.issue } }, { status: parts.issue.status });
  }
  return NextResponse.json({ parts });
}
