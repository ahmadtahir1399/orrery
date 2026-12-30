const authMock = jest.fn();
const isSuperAdminMock = jest.fn();
const getSettingsMock = jest.fn();
const upsertSettingsMock = jest.fn();
const auditInsertValues = jest.fn();

// Defined inside the factory: jest.mock is hoisted above module-level classes.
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
jest.mock('@/lib/auth/permissions', () => ({ isSuperAdmin: () => isSuperAdminMock() }));
jest.mock('@/lib/ai/feature-gate', () => ({ invalidateAiFeatureCache: jest.fn() }));
jest.mock('@paralleldrive/cuid2', () => ({ createId: () => 'audit-id' }));
jest.mock('@/lib/agents/system', () => ({
  SYSTEM_AGENT_CONTROL_ADVISORY_LOCK: 'lock',
  getSystemAgentControlSettingsFromDb: (...args: unknown[]) => getSettingsMock(...args),
  upsertSystemAgentControlSettings: (...args: unknown[]) => upsertSettingsMock(...args),
}));
jest.mock('@orrery/db', () => ({
  sql: (strings: TemplateStringsArray) => strings.join(''),
  systemAuditLogs: { table: 'system_audit_logs' },
  db: {
    transaction: async (fn: (tx: unknown) => unknown) =>
      fn({
        execute: jest.fn(),
        insert: () => ({ values: (v: unknown) => auditInsertValues(v) }),
      }),
  },
}));

import { DELETE, GET, POST } from '../route';

function request(body: unknown) {
  return {
    json: async () => body,
    headers: { get: () => null },
  } as unknown as import('next/server').NextRequest;
}

describe('/api/admin/agent-control/credentials', () => {
  const originalSecret = process.env.AUTH_SECRET;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.AUTH_SECRET = 'test-secret-that-is-long-enough-123';
    authMock.mockResolvedValue({ user: { id: 'admin-1' } });
    isSuperAdminMock.mockResolvedValue(true);
    getSettingsMock.mockResolvedValue({ globalEnabled: true, providerCredentials: {} });
  });

  afterAll(() => {
    process.env.AUTH_SECRET = originalSecret;
  });

  it('rejects non super admins', async () => {
    isSuperAdminMock.mockResolvedValue(false);
    const response = await GET();
    expect(response.status).toBe(403);
  });

  it('stores an encrypted Gemini key and only returns its preview', async () => {
    const response = await POST(
      request({ provider: 'gemini', apiKey: 'AIzaSyTestKey-1234567890abcd' })
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      credentials: Record<string, { preview: string } | null>;
    };
    expect(body.credentials.gemini?.preview).toBe('••••abcd');
    expect(JSON.stringify(body)).not.toContain('AIzaSyTestKey');

    const saved = upsertSettingsMock.mock.calls[0]?.[0] as {
      providerCredentials: Record<string, { ciphertext: string }>;
    };
    expect(saved.providerCredentials.gemini?.ciphertext).toBeTruthy();
    expect(JSON.stringify(saved)).not.toContain('AIzaSyTestKey');
    // The audit row names the provider but never the key.
    expect(JSON.stringify(auditInsertValues.mock.calls[0]?.[0])).not.toContain('AIzaSy');
  });

  it('validates the provider and key length', async () => {
    const response = await POST(request({ provider: 'azure', apiKey: 'short' }));
    expect(response.status).toBe(400);
    expect(upsertSettingsMock).not.toHaveBeenCalled();
  });

  it('removes a stored key', async () => {
    getSettingsMock.mockResolvedValue({
      globalEnabled: true,
      providerCredentials: {
        gemini: {
          iv: 'a',
          authTag: 'b',
          ciphertext: 'c',
          preview: '••••abcd',
          updatedAt: '2026-11-23T00:00:00.000Z',
          updatedBy: 'admin-1',
        },
      },
    });

    const response = await DELETE(request({ provider: 'gemini' }));
    expect(response.status).toBe(200);
    const saved = upsertSettingsMock.mock.calls[0]?.[0] as {
      providerCredentials: Record<string, unknown>;
    };
    expect(saved.providerCredentials.gemini).toBeUndefined();
  });
});
