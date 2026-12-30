/**
 * Client-safe contract for workflow transition failures. The server policy
 * (`issue-transition-policy.ts`) throws these codes with their HTTP statuses;
 * REST routes return `{ error: code, code }`; UI surfaces map each code to a
 * `workflowTransitionErrors.<key>` translation.
 */

export const WORKFLOW_TRANSITION_ERROR_STATUS = {
  workflow_transition_issue_not_found: 404,
  workflow_transition_workflow_not_found: 409,
  workflow_transition_status_invalid: 400,
  workflow_transition_not_allowed: 409,
  workflow_transition_actor_forbidden: 403,
  workflow_transition_approval_required: 409,
  workflow_transition_policy_invalid: 422,
  workflow_transition_policy_unsupported: 422,
  workflow_transition_relationship_invalid: 400,
  workflow_transition_conflict: 409,
} as const;

export type WorkflowTransitionErrorCode = keyof typeof WORKFLOW_TRANSITION_ERROR_STATUS;

const MESSAGE_KEYS = {
  workflow_transition_issue_not_found: 'issueNotFound',
  workflow_transition_workflow_not_found: 'workflowNotFound',
  workflow_transition_status_invalid: 'statusInvalid',
  workflow_transition_not_allowed: 'notAllowed',
  workflow_transition_actor_forbidden: 'actorForbidden',
  workflow_transition_approval_required: 'approvalRequired',
  workflow_transition_policy_invalid: 'policyInvalid',
  workflow_transition_policy_unsupported: 'policyUnsupported',
  workflow_transition_relationship_invalid: 'relationshipInvalid',
  workflow_transition_conflict: 'conflict',
} as const satisfies Record<WorkflowTransitionErrorCode, string>;

/** Key inside the `workflowTransitionErrors` translation namespace. */
export type WorkflowTransitionMessageKey = (typeof MESSAGE_KEYS)[WorkflowTransitionErrorCode];

export function isWorkflowTransitionErrorCode(
  value: unknown
): value is WorkflowTransitionErrorCode {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(WORKFLOW_TRANSITION_ERROR_STATUS, value)
  );
}

/**
 * Translation key for a workflow transition code returned by the API, or null
 * when the value is not one (callers then show their generic error).
 */
export function workflowTransitionMessageKey(code: unknown): WorkflowTransitionMessageKey | null {
  return isWorkflowTransitionErrorCode(code) ? MESSAGE_KEYS[code] : null;
}
