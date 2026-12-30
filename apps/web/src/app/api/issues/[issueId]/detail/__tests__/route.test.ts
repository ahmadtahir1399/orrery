/** @jest-environment node */

const authMock = jest.fn();
const calls: Array<{ part: string; url: string; params?: unknown; cookie: string | null }> = [];
const statuses: Record<string, number> = {};
// Parts whose handler never answers, to exercise the per-part budget.
const stalled = new Set<string>();
// Concurrency probe: handlers in flight now and at most, and an optional delay.
const inFlight = { now: 0, max: 0, delayMs: 0 };

function handler(part: string) {
  return async (request: Request, context?: { params: Promise<unknown> }) => {
    calls.push({
      part,
      url: request.url,
      params: context ? await context.params : undefined,
      cookie: request.headers.get('cookie'),
    });
    if (stalled.has(part)) return new Promise<Response>(() => undefined);
    inFlight.now += 1;
    inFlight.max = Math.max(inFlight.max, inFlight.now);
    if (inFlight.delayMs) await new Promise((resolve) => setTimeout(resolve, inFlight.delayMs));
    inFlight.now -= 1;
    const status = statuses[part] ?? 200;
    return new Response(JSON.stringify({ part }), { status });
  };
}

jest.mock('@/auth', () => ({ auth: () => authMock() }));
jest.mock('../../route', () => ({ GET: handler('issue') }));
jest.mock('../../comments/route', () => ({ GET: handler('comments') }));
jest.mock('../../activities/route', () => ({ GET: handler('activities') }));
jest.mock('../../attachments/route', () => ({ GET: handler('attachments') }));
jest.mock('../../links/route', () => ({ GET: handler('links') }));
jest.mock('../../docs/route', () => ({ GET: handler('docs') }));
jest.mock('../../custom-fields/route', () => ({ GET: handler('customFields') }));
jest.mock('../../versions/route', () => ({ GET: handler('versions') }));
jest.mock('../../components/route', () => ({ GET: handler('components') }));
jest.mock('../../time-in-status/route', () => ({ GET: handler('timeInStatus') }));
jest.mock('../../../../watchers/route', () => ({ GET: handler('watchers') }));
jest.mock('../../../route', () => ({ GET: handler('subtasks') }));

import { NextRequest } from 'next/server';
import { GET } from '../route';
import {
  ISSUE_DETAIL_PARTS,
  ISSUE_DETAIL_PART_CONCURRENCY,
  ISSUE_DETAIL_PART_TIMEOUT_MS,
} from '@/lib/issues/issue-detail-bundle';

function request() {
  return new NextRequest('http://localhost/api/issues/issue-1/detail', {
    headers: { cookie: 'session=abc' },
  });
}
const context = { params: Promise.resolve({ issueId: 'issue-1' }) };

describe('GET /api/issues/[issueId]/detail', () => {
  beforeEach(() => {
    calls.length = 0;
    for (const key of Object.keys(statuses)) delete statuses[key];
    stalled.clear();
    Object.assign(inFlight, { now: 0, max: 0, delayMs: 0 });
    authMock.mockResolvedValue({ user: { id: 'user-1' } });
  });

  it('requires a session', async () => {
    authMock.mockResolvedValue(null);
    const response = await GET(request(), context);
    expect(response.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("returns every part from that endpoint's own handler with the caller's headers", async () => {
    statuses.docs = 403;
    const response = await GET(request(), context);
    const { parts } = (await response.json()) as {
      parts: Record<string, { status: number; body: { part: string } }>;
    };

    expect(response.status).toBe(200);
    expect(Object.keys(parts).sort()).toEqual([...ISSUE_DETAIL_PARTS].sort());
    expect(parts.comments).toEqual({ status: 200, body: { part: 'comments' } });
    expect(parts.docs?.status).toBe(403);
    expect(calls.every((call) => call.cookie === 'session=abc')).toBe(true);
    expect(calls.find((call) => call.part === 'comments')).toMatchObject({
      url: 'http://localhost/api/issues/issue-1/comments',
      params: { issueId: 'issue-1' },
    });
    expect(calls.find((call) => call.part === 'subtasks')?.url).toBe(
      'http://localhost/api/issues?parentId=issue-1'
    );
    expect(calls.find((call) => call.part === 'watchers')?.url).toBe(
      'http://localhost/api/watchers?issueId=issue-1'
    );
  });

  it('returns only the issue part when the issue is not readable', async () => {
    statuses.issue = 404;
    const response = await GET(request(), context);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      parts: { issue: { status: 404, body: { part: 'issue' } } },
    });
  });

  it('answers within the part budget when one part stalls, marking only that part 504', async () => {
    jest.useFakeTimers();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      stalled.add('links');
      const pending = GET(request(), context);
      await jest.advanceTimersByTimeAsync(ISSUE_DETAIL_PART_TIMEOUT_MS);
      const response = await pending;
      const { parts } = (await response.json()) as {
        parts: Record<string, { status: number; body: unknown }>;
      };

      expect(response.status).toBe(200);
      expect(parts.links).toEqual({ status: 504, body: null });
      expect(parts.comments?.status).toBe(200);
      expect(console.warn).toHaveBeenCalledWith('[issue-detail] part timed out', {
        part: 'links',
        issueId: 'issue-1',
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('answers 504 when the issue part itself stalls', async () => {
    jest.useFakeTimers();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      stalled.add('issue');
      const pending = GET(request(), context);
      await jest.advanceTimersByTimeAsync(ISSUE_DETAIL_PART_TIMEOUT_MS);
      const response = await pending;

      expect(response.status).toBe(504);
    } finally {
      jest.useRealTimers();
    }
  });

  it('never produces more parts at once than the concurrency limit', async () => {
    inFlight.delayMs = 5;
    const response = await GET(request(), context);
    const { parts } = (await response.json()) as { parts: Record<string, { status: number }> };

    expect(response.status).toBe(200);
    expect(Object.keys(parts)).toHaveLength(ISSUE_DETAIL_PARTS.length);
    expect(inFlight.max).toBe(ISSUE_DETAIL_PART_CONCURRENCY);
  });
});
