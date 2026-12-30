import { createElement, type ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  ISSUE_DETAIL_BUNDLE_TIMEOUT_MS,
  seedIssueDetailCaches,
  useIssueDetailBundle,
} from '../use-issue-detail-bundle';

describe('seedIssueDetailCaches', () => {
  it("stores each successful part under the key and shape its panel's hook uses", () => {
    const queryClient = new QueryClient();
    seedIssueDetailCaches(queryClient, 'PRB-1', {
      parts: {
        issue: { status: 200, body: { id: 'issue-cuid', key: 'PRB-1' } },
        comments: { status: 200, body: { comments: [{ id: 'c1' }] } },
        subtasks: { status: 200, body: { issues: [{ id: 's1' }] } },
        watchers: { status: 200, body: { watchers: [] } },
        components: { status: 200, body: { components: [{ id: 'k1' }] } },
        docs: { status: 403, body: { error: 'Forbidden' } },
      },
    });

    for (const id of ['PRB-1', 'issue-cuid']) {
      expect(queryClient.getQueryData(['issue', id])).toEqual({ id: 'issue-cuid', key: 'PRB-1' });
      expect(queryClient.getQueryData(['comments', id])).toEqual([{ id: 'c1' }]);
      expect(queryClient.getQueryData(['subtasks', id])).toEqual([{ id: 's1' }]);
      expect(queryClient.getQueryData(['watchers', id, undefined])).toEqual({ watchers: [] });
      expect(queryClient.getQueryData(['issue-components', id])).toEqual([{ id: 'k1' }]);
    }
    // A failed part is left for the panel to fetch (and report) itself.
    expect(queryClient.getQueryData(['issue-docs', 'PRB-1'])).toBeUndefined();
  });
});

describe('useIssueDetailBundle', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
    jest.useRealTimers();
  });

  it('stops waiting on a stalled bundle so the panels can load on their own', async () => {
    jest.useFakeTimers();
    let aborted = false;
    global.fetch = jest.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            aborted = true;
            reject(new DOMException('aborted', 'AbortError'));
          });
        })
    ) as typeof fetch;
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);

    const { result } = renderHook(() => useIssueDetailBundle('issue-1'), { wrapper });
    expect(result.current.ready).toBe(false);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(ISSUE_DETAIL_BUNDLE_TIMEOUT_MS);
    });
    // React Query flushes state changes on a timer of its own.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(50);
    });

    expect(aborted).toBe(true);
    expect(result.current.ready).toBe(true);
  });
});
