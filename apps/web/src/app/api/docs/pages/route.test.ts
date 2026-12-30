/**
 * @jest-environment node
 */

const authMock = jest.fn();
const getOrganizationRoleMock = jest.fn();
const resolveOrganizationIdForUserMock = jest.fn();
const ensureOrganizationDocumentSpaceMock = jest.fn();

jest.mock('@/auth', () => ({ auth: (...args: unknown[]) => authMock(...args) }));
jest.mock('@orrery/db', () => ({
  and: jest.fn(),
  createAuditLog: jest.fn(),
  db: {},
  documentPages: {},
  eq: jest.fn(),
}));
jest.mock('@/lib/docs/content', () => ({}));
jest.mock('@/lib/docs/server', () => ({
  buildDocumentPageResponse: jest.fn(),
  createInitialRevision: jest.fn(),
  ensureOrganizationDocumentSpace: (...args: unknown[]) =>
    ensureOrganizationDocumentSpaceMock(...args),
  ensureProjectDocumentSpace: jest.fn(),
  ensureUniqueDocumentSlug: jest.fn(),
  getNextDocumentPosition: jest.fn(),
  getOrganizationRole: (...args: unknown[]) => getOrganizationRoleMock(...args),
  getOrgDocumentPermissions: (role: string | null) => ({ canBrowse: role === 'member' }),
  getProjectDocumentPermissions: jest.fn(),
  getUserFlags: jest.fn().mockResolvedValue({ isSuperAdmin: false }),
  resolveDocumentSpaceAccess: jest.fn(),
  resolveOrganizationIdForUser: (...args: unknown[]) => resolveOrganizationIdForUserMock(...args),
  resolveProjectId: jest.fn(),
  replaceDocumentLinks: jest.fn(),
}));

import { GET } from './route';

function request(query: string) {
  return { url: `http://localhost/api/docs/pages${query}` } as never;
}

describe('GET /api/docs/pages', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    authMock.mockResolvedValue({ user: { id: 'user-1' } });
    resolveOrganizationIdForUserMock.mockImplementation(
      async (_userId: string, organizationId?: string | null) => organizationId ?? null
    );
  });

  it('refuses a named organization the caller cannot browse', async () => {
    getOrganizationRoleMock.mockResolvedValue(null);

    const response = await GET(request('?organizationId=org-foreign'));

    expect(response.status).toBe(403);
    expect(getOrganizationRoleMock).toHaveBeenCalledWith('user-1', 'org-foreign');
    expect(ensureOrganizationDocumentSpaceMock).not.toHaveBeenCalled();
  });

  it('keeps the empty answer for a user without any organization', async () => {
    const response = await GET(request(''));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ pages: [], space: null });
  });
});
