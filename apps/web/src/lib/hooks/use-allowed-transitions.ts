'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';

export interface AllowedStatusTransition {
  id: string;
  fromStatusId: string;
  toStatusId: string;
}

/**
 * GET /api/projects/[projectId]/workflow-transitions. The workflow builder and
 * sub-issue controls share this query key, so the raw response is cached once.
 */
export interface WorkflowTransitionGraphResponse {
  statuses: Array<{ id: string; name: string; category: string; position: number }>;
  transitions: Array<{ id: string; name: string; fromStatusId: string; toStatusId: string }>;
  /** Edges the current user can move issues along directly. */
  allowedTransitions?: AllowedStatusTransition[];
}

export function workflowTransitionsQueryKey(projectId: string | undefined) {
  return ['workflow-transitions', projectId] as const;
}

export async function fetchWorkflowTransitionGraph(
  projectId: string
): Promise<WorkflowTransitionGraphResponse> {
  const response = await fetch(`/api/projects/${projectId}/workflow-transitions`);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as WorkflowTransitionGraphResponse;
}

export interface AllowedTransitionLookup {
  /** False until the caller's allowed edges have loaded. */
  ready: boolean;
  /**
   * Whether an issue in `fromStatusId` may move to `toStatusId`. Staying put
   * is always allowed. Until the edges load (or if they fail to load) every
   * move is offered; the server still enforces the workflow on each change.
   */
  isAllowed: (fromStatusId: string | null | undefined, toStatusId: string) => boolean;
}

export function buildAllowedTransitionLookup(
  allowed: readonly AllowedStatusTransition[] | undefined
): AllowedTransitionLookup {
  if (!allowed) {
    return { ready: false, isAllowed: () => true };
  }
  const targetsByStatus = new Map<string, Set<string>>();
  for (const edge of allowed) {
    const targets = targetsByStatus.get(edge.fromStatusId) ?? new Set<string>();
    targets.add(edge.toStatusId);
    targetsByStatus.set(edge.fromStatusId, targets);
  }
  return {
    ready: true,
    isAllowed: (fromStatusId, toStatusId) => {
      // An issue without a (known) status is placed, not transitioned.
      if (!fromStatusId || fromStatusId === toStatusId) return true;
      return targetsByStatus.get(fromStatusId)?.has(toStatusId) ?? false;
    },
  };
}

/** The workflow moves the current user can make in a project. */
export function useAllowedStatusTransitions(
  projectId: string | undefined
): AllowedTransitionLookup {
  const { data } = useQuery({
    queryKey: workflowTransitionsQueryKey(projectId),
    queryFn: () => fetchWorkflowTransitionGraph(projectId as string),
    enabled: Boolean(projectId),
    staleTime: 60_000,
  });
  return useMemo(
    () => buildAllowedTransitionLookup(data?.allowedTransitions),
    [data?.allowedTransitions]
  );
}
