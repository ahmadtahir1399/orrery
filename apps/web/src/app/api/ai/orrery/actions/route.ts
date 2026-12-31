/**
 * POST /api/ai/orrery/actions — confirm or cancel a change Orrery proposed.
 *
 * Body: { organizationId, messageId, actionId, decision: 'confirm' | 'cancel' }
 *
 * The action must belong to one of the caller's own conversations. On
 * confirm it runs through the normal issue routes as the caller, so their
 * project role is enforced again at this point.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { auth } from '@/auth';
import { aiDisabledResponse, isAiFeatureEnabled } from '@/lib/ai/feature-gate';
import { resolveOrganizationAccess } from '@/lib/auth/access-control';
import { consumeRateLimit } from '@/lib/server/rate-limit';
import { confirmOrreryAction } from '@/lib/ai/orrery/orchestrator';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({
  organizationId: z.string().min(1).max(64),
  messageId: z.string().min(1).max(64),
  actionId: z.string().min(1).max(64),
  decision: z.enum(['confirm', 'cancel']),
});

export async function POST(request: NextRequest) {
  if (!(await isAiFeatureEnabled())) return aiDisabledResponse();

  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json(
      { error: 'Invalid input', code: 'VALIDATION_FAILED', details: body.error.issues },
      { status: 400 }
    );
  }

  const access = await resolveOrganizationAccess(session.user.id, body.data.organizationId);
  if (!access.allowed) {
    return NextResponse.json(
      { error: 'No accessible organization for this user.' },
      { status: 403 }
    );
  }

  const rl = await consumeRateLimit({
    bucket: 'orrery-actions',
    key: session.user.id,
    limit: 30,
    windowSec: 60,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many requests.', code: 'rate_limited' },
      { status: 429 }
    );
  }

  try {
    const result = await confirmOrreryAction({
      request,
      userId: session.user.id,
      organizationId: body.data.organizationId,
      messageId: body.data.messageId,
      actionId: body.data.actionId,
      decision: body.data.decision,
    });
    if (result.kind === 'not_found')
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    if (result.kind === 'already_handled') {
      return NextResponse.json({ action: result.action, code: 'already_handled' }, { status: 409 });
    }
    return NextResponse.json({ action: result.action });
  } catch (err) {
    console.error('Orrery action failed:', err);
    return NextResponse.json({ error: 'Unexpected error' }, { status: 500 });
  }
}
