const authMock = jest.fn();
const dbSelectMock = jest.fn();
const dbInsertMock = jest.fn();
const dbTransactionMock = jest.fn();
const decisionMock = jest.fn();

class MockNextRequest {
  private readonly bodyValue: string;

  constructor(
    public readonly url: string,
    private readonly init?: { method?: string; body?: string }
  ) {
    this.bodyValue = init?.body || '';
  }

  async json() {
    return JSON.parse(this.bodyValue || '{}');
  }
}

class MockNextResponse {
  constructor(
    private readonly payload: unknown,
    init?: { status?: number }
  ) {
    this.status = init?.status || 200;
  }

  status: number;

  async json() {
    return this.payload;
  }

  static json(payload: unknown, init?: { status?: number }) {
    return new MockNextResponse(payload, init);
  }
}

jest.mock('next/server', () => ({
  NextRequest: MockNextRequest,
  NextResponse: MockNextResponse,
}));

jest.mock('@/auth', () => ({
  auth: (...args: unknown[]) => authMock(...args),
}));

jest.mock('@/lib/auth/organization-creation', () => ({
  getOrganizationCreationDecision: (...args: unknown[]) => decisionMock(...args),
}));

jest.mock('@paralleldrive/cuid2', () => ({
  createId: () => 'generated-id',
}));

jest.mock('drizzle-orm', () => ({
  and: (...args: unknown[]) => ({ type: 'and', args }),
  eq: (left: unknown, right: unknown) => ({ type: 'eq', left, right }),
  ne: (left: unknown, right: unknown) => ({ type: 'ne', left, right }),
}));

jest.mock('@orrery/db', () => ({
  db: {
    select: (...args: unknown[]) => dbSelectMock(...args),
    insert: (...args: unknown[]) => dbInsertMock(...args),
    transaction: (...args: unknown[]) => dbTransactionMock(...args),
  },
  organizations: {
    id: 'organizations.id',
    slug: 'organizations.slug',
    status: 'organizations.status',
  },
  organizationMembers: {
    userId: 'organizationMembers.userId',
    organizationId: 'organizationMembers.organizationId',
    role: 'organizationMembers.role',
    status: 'organizationMembers.status',
  },
  workflows: { table: 'workflows' },
  workflowStatuses: { table: 'workflowStatuses' },
}));

function limitBuilder(result: unknown) {
  return {
    from: jest.fn().mockReturnValue({
      where: jest.fn().mockReturnValue({
        limit: jest.fn().mockResolvedValue(result),
      }),
    }),
  };
}

/** Transaction stub that records every insert and returns canned rows. */
function recordingTransaction() {
  const inserts: Array<{ table: unknown; values: unknown }> = [];
  const tx = {
    insert: (table: unknown) => ({
      values: (values: unknown) => {
        inserts.push({ table, values });
        const row = Array.isArray(values) ? values[0] : values;
        const result = Promise.resolve(undefined) as Promise<unknown> & {
          returning: () => Promise<unknown[]>;
        };
        result.returning = () => Promise.resolve([row]);
        return result;
      },
    }),
  };
  dbTransactionMock.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));
  return inserts;
}

function postRequest(
  NextRequestCtor: typeof import('next/server').NextRequest,
  body: Record<string, unknown>
) {
  return new NextRequestCtor('http://localhost:3002/api/organizations', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

describe('/api/organizations route', () => {
  let NextRequestCtor: typeof import('next/server').NextRequest;
  let POST: typeof import('./route').POST;

  beforeAll(async () => {
    ({ NextRequest: NextRequestCtor } = await import('next/server'));
    ({ POST } = await import('./route'));
  });

  beforeEach(() => {
    jest.clearAllMocks();
    authMock.mockResolvedValue({ user: { id: 'user-1' } });
  });

  it('rejects unauthenticated requests', async () => {
    authMock.mockResolvedValue(null);

    const response = await POST(postRequest(NextRequestCtor, { name: 'Acme', slug: 'acme' }));

    expect(response.status).toBe(401);
    expect(decisionMock).not.toHaveBeenCalled();
  });

  it('blocks creation when the installation keeps organizations admin-only', async () => {
    decisionMock.mockResolvedValue({ allowed: false, reason: 'policy' });

    const response = await POST(postRequest(NextRequestCtor, { name: 'Acme', slug: 'acme' }));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ code: 'ORG_CREATION_DISABLED' });
    expect(dbTransactionMock).not.toHaveBeenCalled();
  });

  it('blocks creation once the user owns the maximum number of organizations', async () => {
    decisionMock.mockResolvedValue({ allowed: false, reason: 'limit' });

    const response = await POST(postRequest(NextRequestCtor, { name: 'Acme', slug: 'acme' }));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ code: 'ORG_LIMIT_REACHED' });
    expect(dbTransactionMock).not.toHaveBeenCalled();
  });

  it('returns 409 when the slug is already taken', async () => {
    decisionMock.mockResolvedValue({ allowed: true });
    dbSelectMock.mockReturnValueOnce(limitBuilder([{ id: 'org-existing' }]));

    const response = await POST(postRequest(NextRequestCtor, { name: 'Acme', slug: 'acme' }));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ code: 'SLUG_TAKEN' });
    expect(dbTransactionMock).not.toHaveBeenCalled();
  });

  it('lets a regular user create an organization and makes them its owner', async () => {
    decisionMock.mockResolvedValue({ allowed: true });
    dbSelectMock.mockReturnValueOnce(limitBuilder([]));
    const inserts = recordingTransaction();

    const response = await POST(postRequest(NextRequestCtor, { name: 'Acme', slug: 'acme' }));

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({ name: 'Acme', slug: 'acme' });
    expect(decisionMock).toHaveBeenCalledWith('user-1');
    expect(dbTransactionMock).toHaveBeenCalledTimes(1);

    const membership = inserts.find(
      (entry) => (entry.values as { role?: string }).role === 'owner'
    );
    expect(membership?.values).toMatchObject({
      userId: 'user-1',
      role: 'owner',
      status: 'active',
    });
    const statuses = inserts.find((entry) => Array.isArray(entry.values));
    expect(statuses?.values).toHaveLength(6);
  });

  it('maps a concurrent unique-slug violation to 409', async () => {
    decisionMock.mockResolvedValue({ allowed: true });
    dbSelectMock.mockReturnValueOnce(limitBuilder([]));
    dbTransactionMock.mockRejectedValue(Object.assign(new Error('duplicate'), { code: '23505' }));

    const response = await POST(postRequest(NextRequestCtor, { name: 'Acme', slug: 'acme' }));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ code: 'SLUG_TAKEN' });
  });
});
