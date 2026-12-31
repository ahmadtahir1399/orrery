/**
 * GET /api/ai/orrery/conversations?organizationId=...
 *
 * Lists the current user's own Orrery conversations (most recent first).
 * Scoped to `userId` AND `organizationId` — a conversation is never
 * visible to anyone but the person who started it, even another admin in
 * the same org (the shared resource across users is the AI budget, not
 * the transcripts).
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { eq, and, desc } from 'drizzle-orm';
import { db, orreryConversations } from '@orrery/db';
import { auth } from '@/auth';
import { aiDisabledResponse, isAiFeatureEnabled } from '@/lib/ai/feature-gate';
import { resolveOrganizationAccess } from '@/lib/auth/access-control';

export const dynamic = 'force-dynamic';

const querySchema = z.object({ organizationId: z.string().min(1).max(64) });

export async function GET(request: NextRequest) {
  if (!(await isAiFeatureEnabled())) {
    return aiDisabledResponse();
  }

  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const parsed = querySchema.safeParse({
    organizationId: request.nextUrl.searchParams.get('organizationId'),
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid input', details: parsed.error.issues },
      { status: 400 }
    );
  }

  const access = await resolveOrganizationAccess(session.user.id, parsed.data.organizationId);
  if (!access.allowed) {
    return NextResponse.json(
      { error: 'No accessible organization for this user.' },
      { status: 403 }
    );
  }

  const rows = await db
    .select({
      id: orreryConversations.id,
      title: orreryConversations.title,
      updatedAt: orreryConversations.updatedAt,
      createdAt: orreryConversations.createdAt,
    })
    .from(orreryConversations)
    .where(
      and(
        eq(orreryConversations.userId, session.user.id),
        eq(orreryConversations.organizationId, parsed.data.organizationId)
      )
    )
    .orderBy(desc(orreryConversations.updatedAt))
    .limit(30);

  return NextResponse.json({ conversations: rows });
}
