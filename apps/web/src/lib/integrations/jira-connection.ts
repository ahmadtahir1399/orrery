/**
 * Server-only access to an organization's connected Jira (Atlassian 3LO)
 * account. The OAuth callback stores encrypted tokens plus the site's cloudId;
 * this module turns that row into a ready-to-use API base URL and bearer
 * header, refreshing the short-lived access token when it has expired.
 *
 * Atlassian rotates refresh tokens, so every refresh persists the new pair.
 *
 * Docs: https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/
 */

import { and, db, eq, integrationConnections } from '@orrery/db';
import { JIRA_PROVIDER, JIRA_TOKEN_URL, getJiraClientCredentials } from './jira';
import { asTokenEnvelope, decryptToken, encryptToken } from './token-crypto';

/** Refresh slightly early so a token never expires mid-import. */
const EXPIRY_SKEW_MS = 60_000;

export type JiraConnectionAuth = {
  /** e.g. https://api.atlassian.com/ex/jira/{cloudId} — append /rest/api/3/... */
  apiBaseUrl: string;
  authorization: string;
  siteUrl: string | null;
  siteName: string | null;
};

export class JiraConnectionError extends Error {
  readonly code: 'not_connected' | 'invalid_connection' | 'refresh_failed';

  constructor(code: JiraConnectionError['code'], message: string) {
    super(message);
    this.name = 'JiraConnectionError';
    this.code = code;
  }
}

type RefreshResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
};

async function refreshAccessToken(refreshToken: string): Promise<RefreshResponse> {
  const { clientId, clientSecret } = await getJiraClientCredentials();
  const response = await fetch(JIRA_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
    }),
  });
  if (!response.ok) {
    throw new JiraConnectionError(
      'refresh_failed',
      `Jira session expired (${response.status}). Reconnect Jira in Settings → Integrations.`
    );
  }
  return (await response.json()) as RefreshResponse;
}

/**
 * Resolve usable Jira API credentials for an organization's connection.
 * Callers must already have authorized the actor for this organization.
 */
export async function getJiraConnectionAuth(organizationId: string): Promise<JiraConnectionAuth> {
  const [row] = await db
    .select({
      id: integrationConnections.id,
      accessTokenEnc: integrationConnections.accessTokenEnc,
      refreshTokenEnc: integrationConnections.refreshTokenEnc,
      metadata: integrationConnections.metadata,
    })
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.organizationId, organizationId),
        eq(integrationConnections.provider, JIRA_PROVIDER)
      )
    )
    .limit(1);

  if (!row) {
    throw new JiraConnectionError(
      'not_connected',
      'Jira is not connected. Connect it in Settings → Integrations.'
    );
  }

  const metadata = (row.metadata ?? {}) as Record<string, unknown>;
  const cloudId = typeof metadata.cloudId === 'string' ? metadata.cloudId : null;
  const accessEnvelope = asTokenEnvelope(row.accessTokenEnc);
  if (!cloudId || !accessEnvelope) {
    throw new JiraConnectionError(
      'invalid_connection',
      'The Jira connection is incomplete. Reconnect Jira in Settings → Integrations.'
    );
  }

  let accessToken = decryptToken(accessEnvelope);
  const expiresAt =
    typeof metadata.accessTokenExpiresAt === 'string'
      ? Date.parse(metadata.accessTokenExpiresAt)
      : Number.NaN;
  const expired = Number.isFinite(expiresAt) && expiresAt - EXPIRY_SKEW_MS <= Date.now();

  if (expired) {
    const refreshEnvelope = asTokenEnvelope(row.refreshTokenEnc);
    if (!refreshEnvelope) {
      throw new JiraConnectionError(
        'refresh_failed',
        'Jira session expired. Reconnect Jira in Settings → Integrations.'
      );
    }
    const refreshed = await refreshAccessToken(decryptToken(refreshEnvelope));
    accessToken = refreshed.access_token;
    const now = new Date();
    await db
      .update(integrationConnections)
      .set({
        accessTokenEnc: encryptToken(refreshed.access_token),
        ...(refreshed.refresh_token
          ? { refreshTokenEnc: encryptToken(refreshed.refresh_token) }
          : {}),
        ...(refreshed.scope ? { scope: refreshed.scope } : {}),
        metadata: {
          ...metadata,
          expiresInSeconds: refreshed.expires_in ?? null,
          accessTokenExpiresAt: refreshed.expires_in
            ? new Date(now.getTime() + refreshed.expires_in * 1000).toISOString()
            : null,
        },
        updatedAt: now,
      })
      .where(eq(integrationConnections.id, row.id));
  }

  return {
    apiBaseUrl: `https://api.atlassian.com/ex/jira/${encodeURIComponent(cloudId)}`,
    authorization: `Bearer ${accessToken}`,
    siteUrl: typeof metadata.siteUrl === 'string' ? metadata.siteUrl : null,
    siteName: typeof metadata.siteName === 'string' ? metadata.siteName : null,
  };
}
