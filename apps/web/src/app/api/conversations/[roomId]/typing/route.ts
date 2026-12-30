import { NextResponse } from 'next/server';
import { z } from 'zod';
import { auth } from '@/auth';
import { withValidation } from '@/lib/api-validation';
import { publishRoomEvent } from '@/lib/chat/realtime';
import { ChatAccessError, resolveConversationRoomAccess } from '@/lib/chat/server';

const typingParamsSchema = z.object({ roomId: z.string().min(1).max(64) });
const typingBodySchema = z.object({ isTyping: z.boolean() });

/**
 * Ephemeral "is typing" signal. Nothing is persisted: the event is fanned out
 * to the room's SSE subscribers and clients expire it after a few seconds.
 * Clients throttle calls while the user types.
 */
export const POST = withValidation({
  body: typingBodySchema,
  params: typingParamsSchema,
})(async (_request, { body, params }) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const access = await resolveConversationRoomAccess(session.user.id, params.roomId);
    if (!access) {
      return NextResponse.json({ error: 'Conversation not found or unavailable' }, { status: 404 });
    }
    if (!access.context.permissions.canPostMessages) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    await publishRoomEvent(params.roomId, {
      type: 'typing',
      data: {
        roomId: params.roomId,
        userId: session.user.id,
        name: session.user.name || session.user.email?.split('@')[0] || null,
        isTyping: body.isTyping,
      },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof ChatAccessError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }

    console.error('Failed to publish typing state:', error);
    return NextResponse.json({ error: 'Failed to publish typing state' }, { status: 500 });
  }
});
