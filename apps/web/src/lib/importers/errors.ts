/**
 * Typed import failures. Preview and run routes return `{ error, code }`, so
 * the import wizard can show a translated reason (`settings.import.errors.*`)
 * instead of a bare HTTP status. `error` stays an English sentence for API
 * callers and logs; never put tokens or upstream response bodies in it.
 */

export const IMPORT_ERROR_CODES = [
  'invalid_request',
  'forbidden',
  'project_not_found',
  'unknown_source',
  'jira_not_connected',
  'jira_connection_invalid',
  'jira_session_expired',
  'jira_settings_permission',
  'jira_credentials_missing',
  'jira_auth_failed',
  'jira_forbidden',
  'jira_site_not_found',
  'jira_query_invalid',
  'jira_rate_limited',
  'jira_unavailable',
  'jira_too_many_issues',
  'source_request_failed',
] as const;

export type ImportErrorCode = (typeof IMPORT_ERROR_CODES)[number];

export class ImportSourceError extends Error {
  readonly code: ImportErrorCode;
  readonly status: number;

  constructor(code: ImportErrorCode, message: string, status = 400) {
    super(message);
    this.name = 'ImportSourceError';
    this.code = code;
    this.status = status;
  }
}

export function isImportErrorCode(value: unknown): value is ImportErrorCode {
  return typeof value === 'string' && (IMPORT_ERROR_CODES as readonly string[]).includes(value);
}

/** Map a failed Jira REST response onto a typed, user-actionable error. */
export function jiraHttpError(status: number): ImportSourceError {
  if (status === 400) {
    return new ImportSourceError(
      'jira_query_invalid',
      'Jira rejected the search. Check the JQL query.'
    );
  }
  if (status === 401) {
    return new ImportSourceError(
      'jira_auth_failed',
      'Jira did not accept the credentials. Check the email and API token, or reconnect Jira.'
    );
  }
  if (status === 403) {
    return new ImportSourceError(
      'jira_forbidden',
      'The Jira account cannot browse these projects.'
    );
  }
  if (status === 404) {
    return new ImportSourceError('jira_site_not_found', 'The Jira site was not found.');
  }
  if (status === 429) {
    return new ImportSourceError(
      'jira_rate_limited',
      'Jira is rate limiting requests. Try again in a few minutes.',
      503
    );
  }
  return new ImportSourceError(
    'jira_unavailable',
    `Jira is unavailable right now (${status}). Try again later.`,
    502
  );
}

/** Response body + status for any error thrown while previewing or running. */
export function importErrorResponse(error: unknown): {
  body: { error: string; code: ImportErrorCode };
  status: number;
} {
  if (error instanceof ImportSourceError) {
    return { body: { error: error.message, code: error.code }, status: error.status };
  }
  // Adapters without typed errors (Linear, GitHub, CSV) keep their message.
  return {
    body: {
      error: error instanceof Error ? error.message : 'Import source request failed',
      code: 'source_request_failed',
    },
    status: 400,
  };
}
