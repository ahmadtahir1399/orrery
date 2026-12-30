/**
 * /api/ai/orrey/settings — the caller's own Orrey key and model.
 *
 * GET ?organizationId=  → { personal, access }
 *   personal: the saved provider/model/key preview, or null (never the key)
 *   access:   what Orrey runs on for this user in this workspace right now,
 *             including the free allowance when on the platform key
 * PUT { provider, model, apiKey? } → save (apiKey optional only to change
 *   the model of the provider already saved)
 * DELETE → remove the saved key; the user falls back to workspace or free use
 *
 * Settings are per user, not per workspace, so PUT/DELETE take no org id.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { auth } from '@/auth';
import { aiDisabledResponse, isAiFeatureEnabled } from '@/lib/ai/feature-gate';
import { resolveOrganizationAccess } from '@/lib/auth/access-control';
import { consumeRateLimit } from '@/lib/server/rate-limit';
import { ORREY_PROVIDERS } from '@/lib/ai/orrey/catalog';
import {
  deletePersonalSettings,
  getPersonalSettings,
  OrreyKeyRequiredError,
  savePersonalSettings,
} from '@/lib/ai/orrey/engine';
import { getOrreyAccess } from '@/lib/ai/orrey/orchestrator';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const querySchema = z.object({ organizationId: z.string().min(1).max(64) });

const saveSchema = z.object({
  provider: z.enum(ORREY_PROVIDERS),
  model: z
    .string()
    .trim()
    .max(200)
    .regex(/^[A-Za-z0-9._:/@-]*$/, 'Invalid model id'),
  apiKey: z.string().trim().min(8).max(500).optional().nullable(),
});

async function requireUser() {
  const session = await auth();
  return session?.user?.id ?? null;
}

export async function GET(request: NextRequest) {
  if (!(await isAiFeatureEnabled())) return aiDisabledResponse();
  const userId = await requireUser();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const query = querySchema.safeParse({
    organizationId: request.nextUrl.searchParams.get('organizationId'),
  });
  if (!query.success) {
    return NextResponse.json(
      { error: 'Invalid input', code: 'VALIDATION_FAILED' },
      { status: 400 }
    );
  }
  const access = await resolveOrganizationAccess(userId, query.data.organizationId);
  if (!access.allowed) {
    return NextResponse.json(
      { error: 'No accessible organization for this user.' },
      { status: 403 }
    );
  }

  const [personal, current] = await Promise.all([
    getPersonalSettings(userId),
    getOrreyAccess(userId, query.data.organizationId),
  ]);
  return NextResponse.json({ personal, access: current });
}

export async function PUT(request: NextRequest) {
  if (!(await isAiFeatureEnabled())) return aiDisabledResponse();
  const userId = await requireUser();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const rl = await consumeRateLimit({
    bucket: 'orrey-settings',
    key: userId,
    limit: 10,
    windowSec: 60,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many requests.', code: 'rate_limited' },
      { status: 429 }
    );
  }

  const body = saveSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json(
      { error: 'Invalid input', code: 'VALIDATION_FAILED', details: body.error.issues },
      { status: 400 }
    );
  }

  try {
    const personal = await savePersonalSettings(userId, body.data);
    return NextResponse.json({ personal });
  } catch (err) {
    if (err instanceof OrreyKeyRequiredError) {
      return NextResponse.json({ error: err.message, code: 'key_required' }, { status: 400 });
    }
    console.error('Saving Orrey settings failed:', err);
    return NextResponse.json({ error: 'Unexpected error' }, { status: 500 });
  }
}

export async function DELETE() {
  if (!(await isAiFeatureEnabled())) return aiDisabledResponse();
  const userId = await requireUser();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  await deletePersonalSettings(userId);
  return NextResponse.json({ personal: null });
}
