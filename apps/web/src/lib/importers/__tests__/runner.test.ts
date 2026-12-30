/**
 * @jest-environment node
 */

type Row = Record<string, unknown>;

const selectQueue: Row[][] = [];
const inserts: Array<{ table: string; values: unknown }> = [];
const updates: Row[] = [];
const resolveUserMock = jest.fn();
const resolveSprintMock = jest.fn();
const storeAttachmentMock = jest.fn();
const downloadMock = jest.fn();
const parseSourceMock = jest.fn();

jest.mock('@orrery/db', () => {
  const table = (name: string) =>
    new Proxy({ __name: name } as Record<string, string>, {
      get: (target, property: string) => target[property] ?? `${name}.${property}`,
    });
  const chain = () => {
    const rows = selectQueue.shift() ?? [];
    const query = {
      from: () => query,
      where: () => query,
      orderBy: () => query,
      limit: () => query,
      then: (resolve: (value: Row[]) => unknown) => Promise.resolve(rows).then(resolve),
    };
    return query;
  };
  return {
    db: {
      select: () => chain(),
      insert: (target: { __name: string }) => ({
        values: (values: unknown) => {
          inserts.push({ table: target.__name, values });
          const result = Promise.resolve() as Promise<void> & {
            returning: () => Promise<Row[]>;
          };
          result.returning = () => Promise.resolve([{ id: `${target.__name}-id` }]);
          return result;
        },
      }),
      update: () => ({
        set: (values: Row) => ({
          where: () => {
            updates.push(values);
            return Promise.resolve();
          },
        }),
      }),
    },
    importJobs: table('import_jobs'),
    issueComments: table('issue_comments'),
    issues: table('issues'),
    workflows: table('workflows'),
    workflowStatuses: table('workflow_statuses'),
    projects: table('projects'),
    eq: () => ({}),
    and: () => ({}),
    asc: () => ({}),
  };
});

jest.mock('../import-entities', () => ({
  IMPORT_ATTACHMENT_MAX_BYTES: 1024,
  createImportUserResolver: () => resolveUserMock,
  createImportSprintResolver: () => resolveSprintMock,
  storeImportedAttachment: (...args: unknown[]) => storeAttachmentMock(...args),
}));

jest.mock('../index', () => ({
  getImporter: () => ({
    name: 'jira',
    parseSource: (...args: unknown[]) => parseSourceMock(...args),
    mapRecord: (record: Row) => record,
    downloadAttachment: (...args: unknown[]) => downloadMock(...args),
  }),
}));

import { executeImportJob } from '../runner';

const record = {
  sourceKey: 'ACME-1',
  title: 'Imported',
  description: null,
  type: 'bug',
  status: 'Done',
  priority: 'high',
  labels: [],
  assigneeEmail: null,
  assigneeAccountId: 'acc-1',
  assigneeName: 'Ada',
  parentSourceKey: null,
  createdAt: null,
  sprint: { sourceId: '5', name: 'Sprint 4', state: 'active', goal: null },
  comments: [
    {
      authorEmail: null,
      authorAccountId: 'acc-2',
      authorName: 'Grace',
      body: 'Hi',
      createdAt: null,
    },
    { authorEmail: null, authorAccountId: null, authorName: 'Ext', body: 'Yo', createdAt: null },
  ],
  attachments: [
    { sourceId: '1', filename: 'ok.txt', mimeType: 'text/plain', size: 2, createdAt: null },
    { sourceId: '2', filename: 'big.bin', mimeType: 'application/zip', size: 9, createdAt: null },
  ],
};

describe('executeImportJob', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    selectQueue.length = 0;
    inserts.length = 0;
    updates.length = 0;
  });

  it('imports comments, attachments, sprint and assignee alongside the issue', async () => {
    selectQueue.push(
      [
        {
          id: 'job-1',
          source: 'jira',
          workspaceId: 'org-1',
          createdBy: 'user-1',
          mapping: { projectId: 'p-1' },
        },
      ],
      [{ key: 'ACME', defaultWorkflowId: 'wf-1' }],
      [{ id: 'status-done', name: 'Done' }],
      []
    );
    parseSourceMock.mockResolvedValue([record]);
    resolveUserMock.mockImplementation(async (person: Row) =>
      person.accountId === 'acc-1' ? 'user-ada' : person.accountId === 'acc-2' ? 'user-grace' : null
    );
    resolveSprintMock.mockResolvedValue('sprint-4');
    downloadMock.mockImplementation(async (_input: unknown, attachment: Row) => {
      if (attachment.sourceId === '2') throw new Error('too big');
      return { body: Buffer.from('ok'), contentType: 'text/plain' };
    });

    await executeImportJob('job-1', { connection: { apiBaseUrl: 'x', authorization: 'y' } });

    const issueInsert = inserts.find((entry) => entry.table === 'issues')?.values as Row;
    expect(issueInsert).toMatchObject({
      assigneeId: 'user-ada',
      sprintId: 'sprint-4',
      statusId: 'status-done',
      type: 'bug',
    });

    const comments = inserts.find((entry) => entry.table === 'issue_comments')?.values as Row[];
    expect(comments).toEqual([
      expect.objectContaining({ issueId: 'issues-id', content: 'Hi', createdBy: 'user-grace' }),
      expect.objectContaining({ content: 'Ext:\nYo', createdBy: 'user-1' }),
    ]);

    expect(storeAttachmentMock).toHaveBeenCalledTimes(1);
    expect(storeAttachmentMock).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: 'issues-id', uploadedById: 'user-1' })
    );

    const final = updates.at(-1) as Row;
    expect(final.status).toBe('completed');
    expect(final.errors).toEqual([
      expect.objectContaining({
        key: 'ACME-1',
        message: expect.stringMatching(/big\.bin: too big/),
      }),
    ]);
  });
});
