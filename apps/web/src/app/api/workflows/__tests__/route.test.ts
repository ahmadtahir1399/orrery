/** @jest-environment node */

const authMock = jest.fn();
const hasPermissionMock = jest.fn();
const inserts: Array<{ table: string; values: unknown }> = [];

jest.mock('next/server', () => {
  class MockNextResponse {
    status: number;
    constructor(
      private readonly payload: unknown,
      init?: { status?: number }
    ) {
      this.status = init?.status || 200;
    }
    async json() {
      return this.payload;
    }
    static json(payload: unknown, init?: { status?: number }) {
      return new MockNextResponse(payload, init);
    }
  }
  return { NextResponse: MockNextResponse };
});
jest.mock('@/auth', () => ({ auth: () => authMock() }));
jest.mock('@/lib/auth/permissions', () => ({
  hasPermission: (...args: unknown[]) => hasPermissionMock(...args),
}));
jest.mock('@/lib/auth/access-control', () => ({ isActiveOrganizationMember: jest.fn() }));
jest.mock('@orrery/db', () => {
  const table = (name: string) => ({ __name: name, id: `${name}.id`, name: `${name}.name` });
  const tx = {
    update: () => ({ set: () => ({ where: () => Promise.resolve() }) }),
    insert: (target: { __name: string }) => ({
      values: (values: unknown) => {
        inserts.push({ table: target.__name, values });
        const rows = Array.isArray(values) ? values : [values];
        const returned = rows.map((row, index) => ({
          id: `${target.__name}-${index}`,
          ...(row as Record<string, unknown>),
        }));
        const result = Promise.resolve(undefined) as Promise<undefined> & {
          returning: () => Promise<unknown[]>;
        };
        result.returning = () => Promise.resolve(returned);
        return result;
      },
    }),
  };
  return {
    db: { transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) },
    workflows: table('workflows'),
    workflowStatuses: table('workflow_statuses'),
    workflowTransitions: table('workflow_transitions'),
    workflowStatusCategoryEnum: {
      enumValues: ['backlog', 'in_progress', 'in_review', 'done', 'blocked'],
    },
  };
});

import { POST } from '../route';

function request(body: unknown) {
  return { json: async () => body } as unknown as import('next/server').NextRequest;
}

describe('POST /api/workflows', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    inserts.length = 0;
    authMock.mockResolvedValue({ user: { id: 'user-1' } });
    hasPermissionMock.mockResolvedValue(true);
  });

  it('seeds open transitions between the initial statuses', async () => {
    const response = await POST(
      request({
        organizationId: 'org-1',
        name: 'Delivery',
        statuses: [
          { name: 'Todo', category: 'backlog' },
          { name: 'Doing', category: 'in_progress' },
          { name: 'Done', category: 'done' },
        ],
      })
    );

    expect(response.status).toBe(201);
    const transitionInsert = inserts.find((entry) => entry.table === 'workflow_transitions');
    const edges = transitionInsert?.values as Array<{ fromStatusId: string; toStatusId: string }>;
    // 3 statuses → every ordered pair except self-loops.
    expect(edges).toHaveLength(6);
    expect(edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fromStatusId: 'workflow_statuses-1',
          toStatusId: 'workflow_statuses-2',
        }),
        expect.objectContaining({
          fromStatusId: 'workflow_statuses-2',
          toStatusId: 'workflow_statuses-0',
        }),
      ])
    );
  });

  it('rejects an invalid status category before touching the database', async () => {
    const response = await POST(
      request({
        organizationId: 'org-1',
        name: 'Delivery',
        statuses: [{ name: 'Todo', category: 'nope' }],
      })
    );

    expect(response.status).toBe(400);
    expect(hasPermissionMock).not.toHaveBeenCalled();
    expect(inserts).toHaveLength(0);
  });

  it('requires org settings permission', async () => {
    hasPermissionMock.mockResolvedValue(false);
    const response = await POST(request({ organizationId: 'org-1', name: 'Delivery' }));
    expect(response.status).toBe(403);
    expect(inserts).toHaveLength(0);
  });
});
