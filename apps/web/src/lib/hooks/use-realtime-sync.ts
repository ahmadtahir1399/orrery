'use client';

import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSession } from 'next-auth/react';
import { invalidateIssueCaches } from '@/lib/realtime/issue-cache';
import { subscribeToRealtimeEvents, type RealtimeEvent } from '@/lib/realtime/event-stream-client';

/**
 * Keep React Query caches live from the tab's shared SSE stream.
 *
 * The EventSource itself lives in `event-stream-client` (one per tab,
 * reference-counted, closed only after a grace period), so remounting this
 * hook on navigation never reopens the stream.
 */
export function useRealtimeSync() {
  const queryClient = useQueryClient();
  const { data: session } = useSession();
  const userId = session?.user?.id;

  useEffect(() => {
    if (!userId) return;

    function handleEvent(event: RealtimeEvent) {
      const { type, projectId, sprintId, issueId } = event;

      switch (type) {
        case 'issue.created':
        case 'issue.deleted':
        case 'issue.updated':
          // Route every issue-shaped event through the shared cache helper so
          // the SSE path stays in lock-step with the mutation hooks.
          invalidateIssueCaches(queryClient, { projectId, sprintId, issueId });
          break;

        case 'issue.commented':
          if (issueId) {
            queryClient.invalidateQueries({ queryKey: ['issue', issueId] });
            queryClient.invalidateQueries({ queryKey: ['comments', issueId] });
            queryClient.invalidateQueries({ queryKey: ['activity', issueId] });
          }
          break;

        case 'sprint.created':
        case 'sprint.updated':
        case 'sprint.deleted':
          if (projectId) {
            queryClient.invalidateQueries({ queryKey: ['sprints', projectId] });
          }
          if (sprintId) {
            queryClient.invalidateQueries({ queryKey: ['sprint', sprintId] });
            queryClient.invalidateQueries({ queryKey: ['sprint-issues', sprintId] });
          }
          break;

        case 'sprint.issues.changed':
          invalidateIssueCaches(queryClient, { projectId, sprintId });
          break;

        case 'project.created':
        case 'project.updated':
        case 'project.deleted':
          queryClient.invalidateQueries({ queryKey: ['projects'] });
          if (projectId) {
            queryClient.invalidateQueries({ queryKey: ['project', projectId] });
          }
          break;

        case 'member.added':
        case 'member.updated':
        case 'member.removed':
          queryClient.invalidateQueries({ queryKey: ['organization-members'] });
          queryClient.invalidateQueries({ queryKey: ['org-members-for-project-add'] });
          queryClient.invalidateQueries({ queryKey: ['projects'] });
          queryClient.invalidateQueries({ queryKey: ['project-members'] });
          if (projectId) {
            queryClient.invalidateQueries({ queryKey: ['project', projectId] });
            queryClient.invalidateQueries({ queryKey: ['project-members', projectId] });
            queryClient.invalidateQueries({ queryKey: ['project-permissions', projectId] });
          }
          break;
      }
    }

    return subscribeToRealtimeEvents(userId, handleEvent);
  }, [userId, queryClient]);
}
