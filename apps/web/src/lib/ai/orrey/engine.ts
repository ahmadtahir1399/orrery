/**
 * Picks the provider, model and key Orrey uses for a user, in this order:
 *
 *   1. The user's own key (Orrey settings). Unlimited.
 *   2. The workspace's own key (Settings → AI & Agents). Unlimited.
 *   3. The platform default key (Admin → Agent control, or server env).
 *      Counted against the user's free daily allowance.
 *
 * Returns null when no key exists at any level.
 */

import { db, eq, organizations, orreyUserSettings } from '@orrery/db';
import { getSystemAgentControlSettingsFromDb } from '@/lib/agents/system';
import {
  getProviderCredentialStatusFromSettings,
  openProviderKey,
  resolveProviderApiKeyFromSettings,
  sealProviderKey,
} from '@/lib/agents/credentials';
import { normalizeWorkspaceAgentSettings } from '@/lib/agents/config';
import { ORREY_PROVIDER_INFO, type OrreyProvider } from './catalog';

export type OrreyEngineSource = 'personal' | 'workspace' | 'platform';

export interface OrreyEngine {
  source: OrreyEngineSource;
  provider: OrreyProvider;
  model: string;
  apiKey: string;
}

/** Providers the workspace and platform credential stores can hold. */
const SHARED_STORE_PROVIDERS = ['gemini', 'anthropic', 'openai'] as const;
type SharedStoreProvider = (typeof SHARED_STORE_PROVIDERS)[number];

export interface OrreyPersonalSettings {
  provider: OrreyProvider;
  model: string;
  keyPreview: string;
  updatedAt: string;
}

export async function getPersonalSettings(userId: string): Promise<OrreyPersonalSettings | null> {
  const row = await db.query.orreyUserSettings.findFirst({
    where: (table, { eq: eqOp }) => eqOp(table.userId, userId),
  });
  if (!row) return null;
  return {
    provider: row.provider as OrreyProvider,
    model: row.model,
    keyPreview: row.keyPreview,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class OrreyKeyRequiredError extends Error {
  constructor() {
    super('An API key is required when choosing a new provider.');
    this.name = 'OrreyKeyRequiredError';
  }
}

/**
 * Save the user's provider and model. `apiKey` may be omitted only to change
 * the model of the provider whose key is already saved.
 */
export async function savePersonalSettings(
  userId: string,
  input: { provider: OrreyProvider; model: string; apiKey?: string | null }
): Promise<OrreyPersonalSettings> {
  const existing = await db.query.orreyUserSettings.findFirst({
    where: (table, { eq: eqOp }) => eqOp(table.userId, userId),
  });
  const model = input.model.trim() || ORREY_PROVIDER_INFO[input.provider].defaultModel;
  const now = new Date();

  if (!input.apiKey) {
    if (!existing || existing.provider !== input.provider) throw new OrreyKeyRequiredError();
    await db
      .update(orreyUserSettings)
      .set({ model, updatedAt: now })
      .where(eq(orreyUserSettings.userId, userId));
  } else {
    const sealed = sealProviderKey(input.apiKey);
    const values = {
      provider: input.provider,
      model,
      keyIv: sealed.iv,
      keyAuthTag: sealed.authTag,
      keyCiphertext: sealed.ciphertext,
      keyPreview: sealed.preview,
      updatedAt: now,
    };
    await db
      .insert(orreyUserSettings)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: orreyUserSettings.userId, set: values });
  }

  const saved = await getPersonalSettings(userId);
  if (!saved) throw new Error('Failed to save Orrey settings');
  return saved;
}

export async function deletePersonalSettings(userId: string): Promise<void> {
  await db.delete(orreyUserSettings).where(eq(orreyUserSettings.userId, userId));
}

async function personalEngine(userId: string): Promise<OrreyEngine | null> {
  const row = await db.query.orreyUserSettings.findFirst({
    where: (table, { eq: eqOp }) => eqOp(table.userId, userId),
  });
  if (!row) return null;
  try {
    const apiKey = openProviderKey({
      iv: row.keyIv,
      authTag: row.keyAuthTag,
      ciphertext: row.keyCiphertext,
    });
    return {
      source: 'personal',
      provider: row.provider as OrreyProvider,
      model: row.model,
      apiKey,
    };
  } catch {
    // Undecryptable (e.g. AUTH_SECRET rotated): behave as if no key is saved.
    return null;
  }
}

function modelFor(
  provider: SharedStoreProvider,
  workspaceProvider: string,
  workspaceModel: string
): string {
  if (workspaceProvider !== provider || !workspaceModel)
    return ORREY_PROVIDER_INFO[provider].defaultModel;
  // Retired Gemini 1.x/2.x ids 404 for new accounts; use the current alias instead.
  if (
    provider === 'gemini' &&
    (!workspaceModel.startsWith('gemini') || /^gemini-[12]\./.test(workspaceModel))
  ) {
    return ORREY_PROVIDER_INFO.gemini.defaultModel;
  }
  return workspaceModel;
}

export async function resolveOrreyEngine(
  userId: string,
  organizationId: string
): Promise<OrreyEngine | null> {
  const personal = await personalEngine(userId);
  if (personal) return personal;

  const [[org], system] = await Promise.all([
    db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1),
    getSystemAgentControlSettingsFromDb(),
  ]);
  const orgSettings = (org?.settings as Record<string, unknown> | null) ?? null;
  const workspace = normalizeWorkspaceAgentSettings(
    (orgSettings as { aiAgents?: unknown } | null)?.aiAgents
  );
  const platformStore = system.providerCredentials ?? null;

  // Prefer the provider the workspace chose, then the others.
  const order: SharedStoreProvider[] = [
    ...SHARED_STORE_PROVIDERS.filter((p) => p === workspace.provider),
    ...SHARED_STORE_PROVIDERS.filter((p) => p !== workspace.provider),
  ];

  for (const provider of order) {
    const status = getProviderCredentialStatusFromSettings(orgSettings, provider, platformStore);
    if (status.source !== 'workspace') continue;
    const apiKey = resolveProviderApiKeyFromSettings(orgSettings, provider, null);
    if (apiKey) {
      return {
        source: 'workspace',
        provider,
        model: modelFor(provider, workspace.provider, workspace.model),
        apiKey,
      };
    }
  }

  // Platform default: Gemini first, since its free tier costs nothing.
  for (const provider of SHARED_STORE_PROVIDERS) {
    const apiKey = resolveProviderApiKeyFromSettings(null, provider, platformStore);
    if (apiKey) {
      return {
        source: 'platform',
        provider,
        model: ORREY_PROVIDER_INFO[provider].defaultModel,
        apiKey,
      };
    }
  }

  return null;
}
