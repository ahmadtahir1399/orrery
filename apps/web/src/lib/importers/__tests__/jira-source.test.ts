/**
 * @jest-environment node
 */

const hasPermissionMock = jest.fn();
const getJiraConnectionAuthMock = jest.fn();

jest.mock('@/lib/auth/permissions', () => ({
  hasPermission: (...args: unknown[]) => hasPermissionMock(...args),
}));

jest.mock('@/lib/integrations/jira-connection', () => {
  class JiraConnectionError extends Error {
    code: string;
    constructor(code: string, message: string) {
      super(message);
      this.code = code;
    }
  }
  return {
    JiraConnectionError,
    getJiraConnectionAuth: (...args: unknown[]) => getJiraConnectionAuthMock(...args),
  };
});

import { JiraSourceError, resolveJiraSourceInput } from '../jira-source';

describe('resolveJiraSourceInput', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    hasPermissionMock.mockResolvedValue(true);
    getJiraConnectionAuthMock.mockResolvedValue({
      apiBaseUrl: 'https://api.atlassian.com/ex/jira/cloud-1',
      authorization: 'Bearer oauth-token',
      siteUrl: 'https://acme.atlassian.net',
      siteName: 'acme',
    });
  });

  it('drops a client-supplied connection so callers cannot pick the host or auth header', async () => {
    const input = await resolveJiraSourceInput(
      {
        site: 'acme.atlassian.net',
        email: 'a@example.com',
        apiToken: 'token',
        connection: { apiBaseUrl: 'https://evil.example', authorization: 'Bearer stolen' },
      },
      'org-1'
    );

    expect(input).toEqual({
      site: 'acme.atlassian.net',
      email: 'a@example.com',
      apiToken: 'token',
    });
    expect(getJiraConnectionAuthMock).not.toHaveBeenCalled();
  });

  it('resolves the stored OAuth connection when useConnection is set', async () => {
    const input = await resolveJiraSourceInput(
      { workspaceId: 'org-1', useConnection: true, jql: 'project = ACME', apiToken: 'ignored' },
      'org-1'
    );

    expect(hasPermissionMock).toHaveBeenCalledWith('org-1', 'org:settings');
    expect(getJiraConnectionAuthMock).toHaveBeenCalledWith('org-1');
    expect(input).toMatchObject({
      workspaceId: 'org-1',
      jql: 'project = ACME',
      apiToken: undefined,
      connection: {
        apiBaseUrl: 'https://api.atlassian.com/ex/jira/cloud-1',
        authorization: 'Bearer oauth-token',
      },
    });
    expect(input).not.toHaveProperty('useConnection', true);
  });

  it('refuses to lend the connection to actors without integration permission', async () => {
    hasPermissionMock.mockResolvedValue(false);

    await expect(resolveJiraSourceInput({ useConnection: true }, 'org-1')).rejects.toMatchObject({
      status: 403,
      code: 'jira_settings_permission',
    });
    expect(getJiraConnectionAuthMock).not.toHaveBeenCalled();
  });

  it('turns a missing connection into a 400 with a readable message', async () => {
    const { JiraConnectionError } = jest.requireMock('@/lib/integrations/jira-connection') as {
      JiraConnectionError: new (code: string, message: string) => Error;
    };
    getJiraConnectionAuthMock.mockRejectedValue(
      new JiraConnectionError('not_connected', 'Jira is not connected.')
    );

    const error = await resolveJiraSourceInput({ useConnection: true }, 'org-1').catch(
      (err: unknown) => err
    );
    expect(error).toBeInstanceOf(JiraSourceError);
    expect(error).toMatchObject({
      status: 400,
      message: 'Jira is not connected.',
      code: 'jira_not_connected',
    });
  });
});
