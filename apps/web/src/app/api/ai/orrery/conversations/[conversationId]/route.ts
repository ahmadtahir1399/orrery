/**
 * GET /api/ai/orrery/conversations/:conversationId?organizationId=...
 *
 * Returns one conversation's messages, owner-checked against the caller —
 * never trusts the path param alone.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { eq, and, asc } from 'drizzle-orm';
import { db, orreryMessages } from '@orrery/db';
import { auth } from '@/auth';
import { aiDisabledResponse, isAiFeatureEnabled } from '@/lib/ai/feature-gate';
import { resolveOrganizationAccess } from '@/lib/auth/access-control';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({ conversationId: z.string().min(1).max(64) });
const querySchema = z.object({ organizationId: z.string().min(1).max(64) });

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ conversationId: string }> }
) {
  if (!(await isAiFeatureEnabled())) {
    return aiDisabledResponse();
  }

  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const resolvedParams = paramsSchema.safeParse(await params);
  const query = querySchema.safeParse({
    organizationId: request.nextUrl.searchParams.get('organizationId'),
  });
  if (!resolvedParams.success || !query.success) {
    return NextResponse.json({ error: 'Invalid input' }, { status: 400 });
  }

  const access = await resolveOrganizationAccess(session.user.id, query.data.organizationId);
  if (!access.allowed) {
    return NextResponse.json(
      { error: 'No accessible organization for this user.' },
      { status: 403 }
    );
  }

  const conversation = await db.query.orreryConversations.findFirst({
    where: (table, { and: andOp, eq: eqOp }) =>
      andOp(
        eqOp(table.id, resolvedParams.data.conversationId),
        eqOp(table.userId, session.user!.id),
        eqOp(table.organizationId, query.data.organizationId)
      ),
  });
  if (!conversation) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const messages = await db
    .select({
      id: orreryMessages.id,
      role: orreryMessages.role,
      content: orreryMessages.content,
      toolCalls: orreryMessages.toolCalls,
      createdAt: orreryMessages.createdAt,
    })
    .from(orreryMessages)
    .where(
      and(
        eq(orreryMessages.conversationId, conversation.id),
        eq(orreryMessages.organizationId, query.data.organizationId)
      )
    )
    .orderBy(asc(orreryMessages.createdAt))
    .limit(200);

  return NextResponse.json({ conversation, messages });
}
