const selectMock = jest.fn();
const registrationPolicyMock = jest.fn();

jest.mock('@orrery/db', () => ({
  db: { select: (...args: unknown[]) => selectMock(...args) },
  users: { id: 'users.id', isSuperAdmin: 'users.isSuperAdmin', status: 'users.status' },
  organizationMembers: { userId: 'om.userId', role: 'om.role' },
}));

jest.mock('drizzle-orm', () => ({
  and: (...args: unknown[]) => ({ and: args }),
  eq: (left: unknown, right: unknown) => ({ eq: [left, right] }),
  count: () => 'count(*)',
}));

jest.mock('@/lib/auth/registration-policy', () => ({
  getRegistrationPolicy: () => registrationPolicyMock(),
}));

import {
  getOrganizationCreationDecision,
  MAX_OWNED_ORGANIZATIONS,
} from '@/lib/auth/organization-creation';

function actorQuery(rows: unknown[]) {
  return {
    from: () => ({ where: () => ({ limit: () => Promise.resolve(rows) }) }),
  };
}

function ownedQuery(value: number) {
  return { from: () => ({ where: () => Promise.resolve([{ value }]) }) };
}

describe('getOrganizationCreationDecision', () => {
  beforeEach(() => {
    selectMock.mockReset();
    registrationPolicyMock.mockReset();
    registrationPolicyMock.mockResolvedValue({ mode: 'allow_registration' });
  });

  it('always allows super admins, regardless of policy', async () => {
    registrationPolicyMock.mockResolvedValue({ mode: 'invite_only' });
    selectMock.mockReturnValueOnce(actorQuery([{ isSuperAdmin: true, status: 'active' }]));

    await expect(getOrganizationCreationDecision('admin')).resolves.toEqual({ allowed: true });
  });

  it('allows a regular active user while registration is open', async () => {
    selectMock
      .mockReturnValueOnce(actorQuery([{ isSuperAdmin: false, status: 'active' }]))
      .mockReturnValueOnce(ownedQuery(0));

    await expect(getOrganizationCreationDecision('user')).resolves.toEqual({ allowed: true });
  });

  it('keeps creation admin-only on invite-only installations', async () => {
    registrationPolicyMock.mockResolvedValue({ mode: 'invite_only' });
    selectMock.mockReturnValueOnce(actorQuery([{ isSuperAdmin: false, status: 'active' }]));

    await expect(getOrganizationCreationDecision('user')).resolves.toEqual({
      allowed: false,
      reason: 'policy',
    });
  });

  it('enforces the owned-organization limit for regular users', async () => {
    selectMock
      .mockReturnValueOnce(actorQuery([{ isSuperAdmin: false, status: 'active' }]))
      .mockReturnValueOnce(ownedQuery(MAX_OWNED_ORGANIZATIONS));

    await expect(getOrganizationCreationDecision('user')).resolves.toEqual({
      allowed: false,
      reason: 'limit',
    });
  });

  it('rejects inactive or unknown users', async () => {
    selectMock.mockReturnValueOnce(actorQuery([{ isSuperAdmin: false, status: 'invited' }]));
    await expect(getOrganizationCreationDecision('user')).resolves.toEqual({
      allowed: false,
      reason: 'inactive',
    });

    selectMock.mockReturnValueOnce(actorQuery([]));
    await expect(getOrganizationCreationDecision('ghost')).resolves.toEqual({
      allowed: false,
      reason: 'inactive',
    });
  });
});
