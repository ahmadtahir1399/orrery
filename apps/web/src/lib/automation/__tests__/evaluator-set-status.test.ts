/** @jest-environment node */

/**
 * Automation `set_status` must move issues only through the canonical
 * workflow transition policy, inside one transaction, and record the typed
 * policy code when the workflow rejects the move.
 */

const mockSelect = jest.fn();
const mockTransaction = jest.fn();
const mockInsertValues = jest.fn();
const mockPrepare = jest.fn();
const mockApply = jest.fn();

jest.mock('@orrery/db', () => {
  const table = (name: string) =>
    new Proxy({ __name: name } as Record<string, string>, {
      get(target, property: string) {
        return target[property] ?? `${name}.${property}`;
      },
    });
  return {
    db: {
      select: (...args: unknown[]) => mockSelect(...args),
      transaction: (...args: unknown[]) => mockTransaction(...args),
      insert: () => ({ values: (...args: unknown[]) => mockInsertValues(...args) }),
    },
    automationRules: table('automation_rules'),
    issues: table('issues'),
    issueComments: table('issue_comments'),
    notifications: table('notifications'),
    and: (...conditions: unknown[]) => ({ op: 'and', conditions }),
    or: (...conditions: unknown[]) => ({ op: 'or', conditions }),
    eq: (left: unknown, right: unknown) => ({ op: 'eq', left, right }),
    isNull: (column: unknown) => ({ op: 'isNull', column }),
    sql: () => ({}),
  };
});
jest.mock('@orrery/db/src/schema/automation-executions', () => ({
  automationExecutions: { __name: 'automation_executions' },
}));
jest.mock('@/lib/webhooks/dispatcher', () => ({
  triggerWebhooks: jest.fn().mockResolvedValue(undefined),
  WEBHOOK_EVENTS: [],
}));
jest.mock('@/lib/workflows/issue-transition-policy', () => {
  const { WORKFLOW_TRANSITION_ERROR_STATUS } = jest.requireActual(
    '@/lib/workflows/transition-error-codes'
  ) as { WORKFLOW_TRANSITION_ERROR_STATUS: Record<string, number> };
  class MockWorkflowTransitionError extends Error {
    code: string;
    httpStatus: number;
    constructor(code: string) {
      super(code);
      this.code = code;
      this.httpStatus = WORKFLOW_TRANSITION_ERROR_STATUS[code] ?? 500;
    }
  }
  return {
    WorkflowTransitionError: MockWorkflowTransitionError,
    prepareIssueStatusTransition: (...args: unknown[]) => mockPrepare(...args),
    applyPreparedIssueStatusTransition: (...args: unknown[]) => mockApply(...args),
  };
});

import { runAutomations } from '../evaluator';

const RULE = {
  id: 'rule-1',
  organizationId: 'org-1',
  projectId: 'project-1',
  name: 'Close on merge',
  enabled: true,
  trigger: { type: 'issue.updated' },
  conditions: [],
  actions: [{ type: 'set_status', statusId: 'status-done' }],
};

function rows(result: unknown[]) {
  const chain = {
    from: () => chain,
    where: () => chain,
    limit: () => Promise.resolve(result),
    then: (resolve: (value: unknown[]) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  return chain;
}

const TX = { select: () => rows([{ projectId: 'project-1' }]) };

function run(actorUserId: string | null = 'user-1') {
  return runAutomations({
    trigger: 'issue.updated',
    organizationId: 'org-1',
    projectId: 'project-1',
    payload: { issueId: 'issue-1' },
    actorUserId,
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSelect.mockReturnValue(rows([RULE]));
  mockTransaction.mockImplementation(async (callback: (tx: unknown) => unknown) => callback(TX));
  mockInsertValues.mockResolvedValue(undefined);
  mockPrepare.mockResolvedValue({ changed: true, toStatusId: 'status-done' });
  mockApply.mockResolvedValue({ id: 'issue-1', statusId: 'status-done' });
});

it('moves the issue through prepare/apply inside one transaction', async () => {
  const [result] = await run();

  expect(result).toMatchObject({ status: 'success' });
  expect(mockTransaction).toHaveBeenCalledTimes(1);
  expect(mockPrepare).toHaveBeenCalledWith(TX, {
    organizationId: 'org-1',
    projectId: 'project-1',
    issueId: 'issue-1',
    toStatusId: 'status-done',
    actorUserId: 'user-1',
  });
  expect(mockApply).toHaveBeenCalledWith(
    TX,
    expect.objectContaining({ actorUserId: 'user-1', reason: 'automation' })
  );
});

it('records the typed workflow code when the policy rejects the move', async () => {
  const { WorkflowTransitionError } = jest.requireMock(
    '@/lib/workflows/issue-transition-policy'
  ) as { WorkflowTransitionError: new (code: string) => Error };
  mockPrepare.mockRejectedValueOnce(new WorkflowTransitionError('workflow_transition_not_allowed'));
  jest.spyOn(console, 'error').mockImplementation(() => undefined);

  const [result] = await run();

  expect(result).toMatchObject({
    status: 'failed',
    actionResults: [
      { actionType: 'set_status', ok: false, error: 'workflow_transition_not_allowed' },
    ],
  });
  expect(mockApply).not.toHaveBeenCalled();
});

it('refuses an actorless rule run before opening a transaction', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);

  const [result] = await run(null);

  expect(result).toMatchObject({
    status: 'failed',
    actionResults: [
      { actionType: 'set_status', ok: false, error: 'workflow_transition_actor_forbidden' },
    ],
  });
  expect(mockTransaction).not.toHaveBeenCalled();
  expect(mockPrepare).not.toHaveBeenCalled();
});
