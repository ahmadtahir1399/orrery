import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createId } from '@paralleldrive/cuid2';
import { db, sql, systemAuditLogs } from '@orrery/db';
import { auth } from '@/auth';
import { isSuperAdmin } from '@/lib/auth/permissions';
import {
  getSystemAgentControlSettingsFromDb,
  SYSTEM_AGENT_CONTROL_ADVISORY_LOCK,
  upsertSystemAgentControlSettings,
} from '@/lib/agents/system';
import {
  removePlatformSecretFromStore,
  sanitizePlatformSecretStore,
  upsertPlatformSecretInStore,
  type AgentSecretStore,
} from '@/lib/agents/credentials';
import { invalidateAiFeatureCache } from '@/lib/ai/feature-gate';
import type { PlatformProviderCredentialStore } from '@/lib/agents/config';

/**
 * Platform-default AI provider keys (super admin only).
 *
 * GET    → previews of the stored keys (never the secrets)
 * POST   → { provider, apiKey } encrypts and stores a key
 * DELETE → { provider } removes a key
 *
 * Keys are AES-GCM encrypted with AUTH_SECRET inside the
 * `agent_control_center` system setting and used by every workspace that has
 * not configured its own key.
 */

const providerSchema = z.enum(['gemini', 'openai', 'anthropic']);
const upsertSchema = z.object({
  provider: providerSchema,
  apiKey: z.string().trim().min(20).max(500),
});
const deleteSchema = z.object({ provider: providerSchema });

async function requireSuperAdmin() {
  const session = await auth();
  if (!session?.user?.id) {
    return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const;
  }
  if (!(await isSuperAdmin())) {
    return {
      error: NextResponse.json({ error: 'Super admin access required' }, { status: 403 }),
    } as const;
  }
  return { userId: session.user.id } as const;
}

function credentialsResponse(store: AgentSecretStore | undefined | null) {
  return NextResponse.json({ credentials: sanitizePlatformSecretStore(store) });
}

export async function GET() {
  const guard = await requireSuperAdmin();
  if ('error' in guard) return guard.error;

  const settings = await getSystemAgentControlSettingsFromDb();
  return credentialsResponse(settings.providerCredentials as AgentSecretStore | undefined);
}

async function mutateStore(
  request: NextRequest,
  userId: string,
  action: 'agent.credential.updated' | 'agent.credential.removed',
  provider: z.infer<typeof providerSchema>,
  change: (store: AgentSecretStore | undefined) => AgentSecretStore
) {
  const next = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${SYSTEM_AGENT_CONTROL_ADVISORY_LOCK}))`
    );
    const current = await getSystemAgentControlSettingsFromDb(tx);
    const store = change(current.providerCredentials as AgentSecretStore | undefined);
    await upsertSystemAgentControlSettings(
      { ...current, providerCredentials: store as PlatformProviderCredentialStore },
      userId,
      tx
    );
    await tx.insert(systemAuditLogs).values({
      id: createId(),
      userId,
      action,
      resourceType: 'system_setting',
      resourceId: 'agent_control_center',
      // Record which provider changed, never the key or its ciphertext.
      changes: { provider },
      metadata: { provider },
      ipAddress:
        request.headers.get('x-forwarded-for') || request.headers.get('x-real-ip') || undefined,
      userAgent: request.headers.get('user-agent') || undefined,
    });
    return store;
  });
  invalidateAiFeatureCache();
  return credentialsResponse(next);
}

export async function POST(request: NextRequest) {
  const guard = await requireSuperAdmin();
  if ('error' in guard) return guard.error;

  const parsed = upsertSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.errors },
      { status: 400 }
    );
  }

  try {
    return await mutateStore(
      request,
      guard.userId,
      'agent.credential.updated',
      parsed.data.provider,
      (store) =>
        upsertPlatformSecretInStore({
          store,
          provider: parsed.data.provider,
          apiKey: parsed.data.apiKey,
          userId: guard.userId,
        })
    );
  } catch (error) {
    console.error('Failed to store platform AI credential:', error);
    return NextResponse.json({ error: 'Failed to store credential' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const guard = await requireSuperAdmin();
  if ('error' in guard) return guard.error;

  const parsed = deleteSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.errors },
      { status: 400 }
    );
  }

  try {
    return await mutateStore(
      request,
      guard.userId,
      'agent.credential.removed',
      parsed.data.provider,
      (store) => removePlatformSecretFromStore({ store, provider: parsed.data.provider })
    );
  } catch (error) {
    console.error('Failed to remove platform AI credential:', error);
    return NextResponse.json({ error: 'Failed to remove credential' }, { status: 500 });
  }
}
