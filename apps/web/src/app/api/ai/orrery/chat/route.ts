/**
 * POST /api/ai/orrery/chat — send a message to Orrery.
 *
 * Body: { message, organizationId, conversationId? }
 *
 * Open to every active workspace member. Orrery adds no permission layer of
 * its own: reads and confirmed writes go through the normal REST routes as
 * this user, so their project role decides what happens.
 *
 * Error responses carry a `code` the client translates:
 *   free_limit_reached (429, with freeUsage) · no_key (409) ·
 *   budget_exhausted (429) · rate_limited (429) ·
 *   provider_auth / provider_busy / provider_error / network_error (502)
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { auth } from '@/auth';
import { aiDisabledResponse, isAiFeatureEnabled } from '@/lib/ai/feature-gate';
import { consumeRateLimit } from '@/lib/server/rate-limit';
import { resolveOrganizationAccess } from '@/lib/auth/access-control';
import { runOrrery } from '@/lib/ai/orrery/orchestrator';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({
  message: z.string().trim().min(1).max(4000),
  organizationId: z.string().min(1).max(64),
  conversationId: z.string().min(1).max(64).optional().nullable(),
});

export async function POST(request: NextRequest) {
  if (!(await isAiFeatureEnabled())) {
    return aiDisabledResponse();
  }

  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let payload: z.infer<typeof bodySchema>;
  try {
    payload = bodySchema.parse(await request.json());
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Invalid input', code: 'VALIDATION_FAILED', details: err.issues },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: 'Invalid JSON body', code: 'VALIDATION_FAILED' },
      { status: 400 }
    );
  }

  const access = await resolveOrganizationAccess(session.user.id, payload.organizationId);
  if (!access.allowed) {
    return NextResponse.json(
      { error: 'No accessible organization for this user.', code: 'no_org' },
      { status: 403 }
    );
  }

  // Abuse guard, independent of the free allowance and of whose key is used.
  const rl = await consumeRateLimit({
    bucket: 'orrery-chat',
    key: session.user.id,
    limit: 20,
    windowSec: 60,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many messages.', code: 'rate_limited', retryAfter: rl.retryAfterSec },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
    );
  }

  try {
    const result = await runOrrery({
      request,
      organizationId: payload.organizationId,
      userId: session.user.id,
      userName: session.user.name ?? 'there',
      conversationId: payload.conversationId ?? null,
      message: payload.message,
    });

    switch (result.kind) {
      case 'reply': {
        const { kind: _kind, ...body } = result;
        return NextResponse.json(body);
      }
      case 'free_limit_reached':
        return NextResponse.json(
          {
            error: 'Free messages used up.',
            code: 'free_limit_reached',
            freeUsage: result.freeUsage,
          },
          { status: 429 }
        );
      case 'no_key':
        return NextResponse.json(
          { error: 'No AI key configured.', code: 'no_key' },
          { status: 409 }
        );
      case 'budget_exhausted':
        return NextResponse.json(
          { error: 'Workspace AI budget used up.', code: 'budget_exhausted' },
          { status: 429 }
        );
      case 'provider_error':
        // Auth failures can echo part of the key, so their detail stays server-side.
        return NextResponse.json(
          {
            error:
              result.code === 'provider_auth' ? 'The AI provider rejected the key.' : result.detail,
            code: result.code,
          },
          { status: 502 }
        );
    }
  } catch (err) {
    console.error('Orrery chat failed:', err);
    return NextResponse.json({ error: 'Unexpected error', code: 'unexpected' }, { status: 500 });
  }
}
