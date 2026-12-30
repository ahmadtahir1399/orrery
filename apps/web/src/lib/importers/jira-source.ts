import { hasPermission } from '@/lib/auth/permissions';
import { getJiraConnectionAuth, JiraConnectionError } from '@/lib/integrations/jira-connection';
import { ImportSourceError, type ImportErrorCode } from './errors';

/** A Jira source could not be resolved; carries a code the wizard translates. */
export class JiraSourceError extends ImportSourceError {
  constructor(status: 400 | 403, message: string, code: ImportErrorCode) {
    super(code, message, status);
    this.name = 'JiraSourceError';
  }
}

const CONNECTION_ERROR_CODES: Record<JiraConnectionError['code'], ImportErrorCode> = {
  not_connected: 'jira_not_connected',
  invalid_connection: 'jira_connection_invalid',
  refresh_failed: 'jira_session_expired',
};

/**
 * Turn a Jira preview/run request body into importer input.
 *
 * A client-supplied `connection` is always dropped: it would let a caller aim
 * the importer at an arbitrary host with an arbitrary Authorization header.
 * With `useConnection: true`, the organization's stored OAuth connection is
 * resolved server-side. Only actors who can manage the organization's
 * integrations may borrow that connection, matching who can see it.
 */
export async function resolveJiraSourceInput(
  body: Record<string, unknown>,
  workspaceId: string
): Promise<Record<string, unknown>> {
  const rest: Record<string, unknown> = { ...body };
  const useConnection = rest.useConnection === true;
  delete rest.connection;
  delete rest.useConnection;
  if (!useConnection) {
    return rest;
  }

  if (!(await hasPermission(workspaceId, 'org:settings'))) {
    throw new JiraSourceError(
      403,
      'Using the connected Jira site requires organization settings permission.',
      'jira_settings_permission'
    );
  }

  try {
    const auth = await getJiraConnectionAuth(workspaceId);
    return {
      ...rest,
      site: undefined,
      email: undefined,
      apiToken: undefined,
      connection: { apiBaseUrl: auth.apiBaseUrl, authorization: auth.authorization },
    };
  } catch (err) {
    if (err instanceof JiraConnectionError) {
      throw new JiraSourceError(
        400,
        err.message,
        CONNECTION_ERROR_CODES[err.code] ?? 'jira_connection_invalid'
      );
    }
    throw err;
  }
}
