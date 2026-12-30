import enMessages from '../../../../messages/en.json';
import {
  WORKFLOW_TRANSITION_ERROR_STATUS,
  isWorkflowTransitionErrorCode,
  workflowTransitionMessageKey,
} from '../transition-error-codes';

describe('workflow transition error codes', () => {
  it('maps every policy code to an existing translated message', () => {
    const messages = enMessages.workflowTransitionErrors as Record<string, string>;
    for (const code of Object.keys(WORKFLOW_TRANSITION_ERROR_STATUS)) {
      const key = workflowTransitionMessageKey(code);
      expect(key).not.toBeNull();
      expect(messages[key!]).toEqual(expect.any(String));
    }
    expect(Object.keys(messages)).toHaveLength(
      Object.keys(WORKFLOW_TRANSITION_ERROR_STATUS).length
    );
  });

  it('ignores unknown or inherited values', () => {
    expect(workflowTransitionMessageKey(undefined)).toBeNull();
    expect(workflowTransitionMessageKey('workflow_transition_made_up')).toBeNull();
    expect(workflowTransitionMessageKey('toString')).toBeNull();
    expect(isWorkflowTransitionErrorCode(409)).toBe(false);
  });
});
