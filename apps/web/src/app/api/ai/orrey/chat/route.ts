/**
 * POST /api/ai/orrey/chat — Orrey chat assistant.
 *
 * Body: { message: string; organizationId: string; conversationId?: string }
 * Response: { conversationId, reply, toolCalls, provider }
 *
 * Open to every authenticated org member (and admin) — Orrey itself does
 * no permission gating. Every tool call it makes re-enters the exact same
 * REST routes (`/api/issues`, `/api/projects`, ...) with the caller's own
 * session, so a member without edit rights gets the same 403 a normal UI
 * action would give them; Orrey just has to report that plainly rather
 * than silently failing.
 *
 * Rate-limited per-user (abuse guard, independent of cost) and additionally
 * gated by the shared org-wide AI Cost Guard budget (ai-cost-guard.ts) —
 * when that budget is exhausted, every user in the org sees the same
 * "ask an admin to connect a key" message until an admin does, or the
 * budget's period rolls over. The native (no-LLM) fallback path never
 * touches that budget, so simple issue creation stays available for free
 * even once the shared allowance is spent.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { auth } from '@/auth';
import { aiDisabledResponse, isAiFeatureEnabled } from '@/lib/ai/feature-gate';
import { consumeRateLimit } from '@/lib/server/rate-limit';
import { resolveOrganizationAccess } from '@/lib/auth/access-control';
import { runOrrey, OrreyUpstreamBudgetExhaustedError } from '@/lib/ai/orrey/orchestrator';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({
  message: z.string().min(1).max(4000),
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
      return NextResponse.json({ error: 'Invalid input', details: err.issues }, { status: 400 });
    }
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const access = await resolveOrganizationAccess(session.user.id, payload.organizationId);
  if (!access.allowed) {
    return NextResponse.json(
      { error: 'No accessible organization for this user.', code: 'no_org' },
      { status: 403 }
    );
  }

  // Abuse guard — independent of, and tighter than, the shared cost-guard
  // budget below. Keeps one user's chattiness from starving everyone
  // else's share of the org's free allowance before the budget check even
  // runs.
  const rl = await consumeRateLimit({
    bucket: 'orrey-chat',
    key: session.user.id,
    limit: 20,
    windowSec: 60,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error: 'You are sending messages too quickly — please slow down.',
        code: 'rate_limited',
        retryAfter: rl.retryAfterSec,
      },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
    );
  }

  try {
    const result = await runOrrey({
      request,
      organizationId: payload.organizationId,
      userId: session.user.id,
      userName: session.user.name ?? 'there',
      conversationId: payload.conversationId ?? null,
      message: payload.message,
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof OrreyUpstreamBudgetExhaustedError) {
      return NextResponse.json(
        { error: err.message, code: 'budget_exhausted' },
        { status: 429 }
      );
    }
    console.error('Orrey chat failed:', err);
    return NextResponse.json({ error: 'Unexpected error' }, { status: 500 });
  }
}
