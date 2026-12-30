/** @jest-environment node */

/**
 * Issue-triggered automation actions must find the issue in the payloads the
 * issue routes actually send (the created row, or `{ before, after }`), and
 * every write must stay inside the rule's organization.
 */

const mockSelect = jest.fn();
const mockUpdateWhere = jest.fn();
const mockInsertValues = jest.fn();
const mockSyncLabels = jest.fn();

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
      update: (target: { __name: string }) => ({
        set: (values: unknown) => ({
          where: (condition: unknown) => mockUpdateWhere(target.__name, values, condition),
        }),
      }),
      insert: (target: { __name: string }) => ({
        values: (values: unknown) => mockInsertValues(target.__name, values),
      }),
      transaction: jest.fn(),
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
jest.mock('@/lib/labels/sync', () => ({
  syncIssueLabelsBestEffort: (...args: unknown[]) => mockSyncLabels(...args),
}));
jest.mock('@/lib/workflows/issue-transition-policy', () => ({
  WorkflowTransitionError: class extends Error {},
  prepareIssueStatusTransition: jest.fn(),
  applyPreparedIssueStatusTransition: jest.fn(),
}));

import { getIssueIdFromPayload, runAutomations } from '../evaluator';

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

function rule(actions: unknown[]) {
  return {
    id: 'rule-1',
    organizationId: 'org-1',
    projectId: 'project-1',
    name: 'Rule',
    enabled: true,
    trigger: { type: 'issue.created' },
    conditions: [{ field: 'type', operator: 'eq', value: 'bug' }],
    actions,
  };
}

const ORG_SCOPE = {
  op: 'and',
  conditions: [
    { op: 'eq', left: 'issues.id', right: 'issue-1' },
    { op: 'eq', left: 'issues.organizationId', right: 'org-1' },
  ],
};

beforeEach(() => {
  jest.clearAllMocks();
  mockInsertValues.mockResolvedValue(undefined);
  mockUpdateWhere.mockResolvedValue(undefined);
});

describe('getIssueIdFromPayload', () => {
  it('reads the created issue row for issue.created', () => {
    expect(getIssueIdFromPayload('issue.created', { id: 'issue-1', type: 'bug' })).toBe('issue-1');
  });

  it('reads after.id for update, status and assignee triggers', () => {
    const payload = { before: { id: 'issue-1' }, after: { id: 'issue-1' }, changedFields: [] };
    expect(getIssueIdFromPayload('issue.updated', payload)).toBe('issue-1');
    expect(getIssueIdFromPayload('issue.status_changed', payload)).toBe('issue-1');
    expect(getIssueIdFromPayload('issue.assigned', payload)).toBe('issue-1');
  });

  it('prefers the explicit conventions', () => {
    expect(getIssueIdFromPayload('issue.created', { issueId: 'a', id: 'b' })).toBe('a');
    expect(getIssueIdFromPayload('issue.updated', { issue: { id: 'c' }, after: { id: 'd' } })).toBe(
      'c'
    );
  });

  it('never treats a sprint or project id as an issue id', () => {
    expect(getIssueIdFromPayload('sprint.started', { sprint: { id: 's1' }, id: 'x' })).toBe(
      undefined
    );
    expect(getIssueIdFromPayload('project.created', { project: { id: 'p1' } })).toBe(undefined);
  });
});

describe('issue.created actions', () => {
  const payload = { id: 'issue-1', type: 'bug', priority: 'critical', organizationId: 'org-1' };

  it('adds a comment to the created issue, scoped to the organization', async () => {
    mockSelect
      .mockReturnValueOnce(
        rows([rule([{ type: 'add_comment', content: 'Triage within 4 hours.' }])])
      )
      .mockReturnValueOnce(rows([{ reporterId: 'user-reporter' }]));

    const [result] = await runAutomations({
      trigger: 'issue.created',
      organizationId: 'org-1',
      projectId: 'project-1',
      payload,
      actorUserId: 'user-1',
    });

    expect(result).toMatchObject({ status: 'success' });
    expect(mockInsertValues).toHaveBeenCalledWith('issue_comments', {
      issueId: 'issue-1',
      content: 'Triage within 4 hours.',
      createdBy: 'user-1',
      updatedBy: 'user-1',
    });
  });

  it('refuses to comment on an issue outside the organization', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockSelect
      .mockReturnValueOnce(rows([rule([{ type: 'add_comment', content: 'Hi' }])]))
      .mockReturnValueOnce(rows([]));

    const [result] = await runAutomations({
      trigger: 'issue.created',
      organizationId: 'org-1',
      projectId: 'project-1',
      payload,
      actorUserId: 'user-1',
    });

    expect(result).toMatchObject({
      status: 'failed',
      actionResults: [
        { actionType: 'add_comment', ok: false, error: 'add_comment: issue not found' },
      ],
    });
    expect(mockInsertValues).not.toHaveBeenCalledWith('issue_comments', expect.anything());
  });

  it('labels the created issue inside the organization and mirrors the label layer', async () => {
    mockSelect
      .mockReturnValueOnce(rows([rule([{ type: 'add_label', label: 'bug' }])]))
      .mockReturnValueOnce(rows([{ labels: ['bug'], reporterId: 'user-reporter' }]));

    const [result] = await runAutomations({
      trigger: 'issue.created',
      organizationId: 'org-1',
      projectId: 'project-1',
      payload,
      actorUserId: 'user-1',
    });

    expect(result).toMatchObject({ status: 'success' });
    expect(mockUpdateWhere).toHaveBeenCalledWith('issues', expect.anything(), ORG_SCOPE);
    expect(mockSyncLabels).toHaveBeenCalledWith({
      organizationId: 'org-1',
      issueId: 'issue-1',
      labels: ['bug'],
      createdBy: 'user-1',
    });
  });

  it('sets priority on an updated issue through the after snapshot', async () => {
    mockSelect.mockReturnValueOnce(
      rows([
        {
          ...rule([{ type: 'set_priority', priority: 'high' }]),
          trigger: { type: 'issue.updated' },
          conditions: [],
        },
      ])
    );

    const [result] = await runAutomations({
      trigger: 'issue.updated',
      organizationId: 'org-1',
      projectId: 'project-1',
      payload: { before: { id: 'issue-1' }, after: { id: 'issue-1' }, changedFields: ['title'] },
      actorUserId: 'user-1',
    });

    expect(result).toMatchObject({ status: 'success' });
    expect(mockUpdateWhere).toHaveBeenCalledWith(
      'issues',
      expect.objectContaining({ priority: 'high' }),
      ORG_SCOPE
    );
  });
});
